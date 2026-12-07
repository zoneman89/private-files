// Heavy engines, loaded only when a tool needs them. Their files come from our own origin and are kept offline after
// the first download (service worker "engines" cache).
import type { Output } from "./rpc";

const at = (p: string) => new URL(p, location.href).href;
export type EngineId = "ocr" | "office" | "video";
export type EngineProgress = (msg: string, pct?: number) => void;
export const ENGINE_INFO: Record<EngineId, { name: string; size: string }> = {
  ocr: { name: "Text recognition engine (Hebrew + English)", size: "≈ 6 MB" },
  office: { name: "Office engine (LibreOffice)", size: "≈ 60 MB" },
  video: { name: "Video engine", size: "built into your browser" },
};

// ---------- Office → PDF (LibreOffice compiled to WebAssembly, runs in its own worker)
let office: Promise<any> | null = null;
let officeProgress: EngineProgress = () => {};   // whoever is waiting right now: the engine card while loading, then each conversion
export function loadOffice(progress: EngineProgress = () => {}) {
  if (!office) officeProgress = progress;
  return (office ??= (async () => {
    const { WorkerBrowserConverter, createWasmPaths } = await import("@matbee/libreoffice-converter/browser");
    const conv = new WorkerBrowserConverter({
      ...createWasmPaths(at(`${__OFFICE_DIR__}/`)),
      browserWorkerJs: at(`${__OFFICE_DIR__}/browser.worker.global.js`),
      onProgress: (p: any) => officeProgress(p?.message || "Loading Office engine…", typeof p?.percent === "number" ? p.percent : undefined),
    });
    await conv.initialize();
    return conv;
  })().catch(e => { office = null; throw e; }));
}
export async function officeConvert(f: File, outputFormat: string, progress: EngineProgress): Promise<Output> {
  const conv = await loadOffice(progress);
  officeProgress = progress;
  progress(`Converting ${f.name}…`);
  const r = await conv.convert(new Uint8Array(await f.arrayBuffer()), { outputFormat }, f.name);
  return { name: f.name.replace(/\.[^.]+$/, "") + "." + outputFormat, type: r.mimeType || "application/pdf", data: new Uint8Array(r.data) };
}

// ---------- OCR (tesseract.js; its worker, cores and language models are self-hosted)
let ocr: { langs: string; worker: Promise<any> } | null = null;
let ocrProgress: EngineProgress = () => {};
export function loadOcr(langs = "heb+eng", progress: EngineProgress = () => {}) {
  ocrProgress = progress;
  if (ocr?.langs === langs) return ocr.worker;
  const prev = ocr;
  ocr = { langs, worker: (async () => {
    if (prev) (await prev.worker.catch(() => null))?.terminate();
    const { createWorker } = await import("tesseract.js");
    return createWorker(langs.split("+"), 1 /* LSTM only */, {
      workerPath: at(`${__OCR_DIR__}/worker.min.js`), corePath: at(`${__OCR_DIR__}/core`), langPath: at(`${__OCR_DIR__}/lang`),
      workerBlobURL: false,        // CSP: workers only from our own files
      cacheMethod: "none",         // no IndexedDB: the service worker already keeps the models offline
      gzip: true,
      logger: (m: any) => ocrProgress(m.status ? m.status[0].toUpperCase() + m.status.slice(1) + "…" : "", typeof m.progress === "number" ? Math.round(m.progress * 100) : undefined),
    });
  })() };
  ocr.worker.catch(() => { ocr = null; });
  return ocr.worker;
}
// image or canvas -> { text, pdf (one searchable page) }
export async function ocrPage(img: File | HTMLCanvasElement, langs: string, progress: EngineProgress) {
  const w = await loadOcr(langs, progress);
  const { data } = await w.recognize(img, { pdfTitle: "OCR" }, { text: true, pdf: true });
  return { text: data.text as string, pdf: new Uint8Array(data.pdf as number[]) };
}

// ---------- Video & audio (mediabunny + the browser's own WebCodecs encoders)
// mediabunny's helper workers (alpha merge, timers) load from our own file instead of a blob: URL, which the CSP blocks
function mediabunny() {
  (globalThis as any)[Symbol.for("mediabunny:workerUrl")] ??= new URL("vendor/mediabunny.worker.js", location.href).href;
  return import("mediabunny");
}
export type MediaJob = { container: "mp4" | "webm" | "m4a" | "wav"; maxHeight?: number; quality?: "high" | "medium" | "low" | "very-low"; start?: number; end?: number; audioOnly?: boolean };
export async function convertMedia(f: File, job: MediaJob, progress: EngineProgress): Promise<Output> {
  const mb = await mediabunny();
  if (!("VideoEncoder" in window) && !job.audioOnly) throw new Error("This browser can't encode video. Use a recent Chrome, Edge or Safari.");
  const input = new mb.Input({ source: new mb.BlobSource(f), formats: mb.ALL_FORMATS });
  const format = job.container === "webm" ? new mb.WebMOutputFormat() : job.container === "wav" ? new mb.WavOutputFormat()
    : new mb.Mp4OutputFormat({ fastStart: "in-memory" });
  const target = new mb.BufferTarget();
  const output = new mb.Output({ format, target });
  const Q = { high: mb.QUALITY_HIGH, medium: mb.QUALITY_MEDIUM, low: mb.QUALITY_LOW, "very-low": mb.QUALITY_VERY_LOW };
  const conv = await mb.Conversion.init({
    input, output,
    video: job.audioOnly ? { discard: true } : async (track: any) => ({
      ...(job.maxHeight && track.displayHeight > job.maxHeight ? { height: job.maxHeight } : {}),
      ...(job.quality ? { bitrate: Q[job.quality] } : {}),
    }),
    audio: job.quality ? { bitrate: Q[job.quality === "very-low" ? "low" : job.quality] } : {},
    ...(job.start !== undefined || job.end !== undefined ? { trim: { start: job.start, end: job.end } } : {}),
  });
  if (!conv.isValid) {
    const why = conv.discardedTracks.map((d: any) => `${d.track.type}: ${d.reason}`).join(", ");
    throw new Error(`Can't convert this file in this browser (${why}). Try another format.`);
  }
  conv.onProgress = (p: number) => progress(`Converting… ${Math.round(p * 100)}%`, Math.round(p * 100));
  await conv.execute();
  const ext = job.container;
  const type = { mp4: "video/mp4", webm: "video/webm", m4a: "audio/mp4", wav: "audio/wav" }[ext];
  return { name: f.name.replace(/\.[^.]+$/, "") + (job.start !== undefined || job.end !== undefined ? "-trimmed" : "") + "." + ext, type, data: new Uint8Array(target.buffer!) };
}
export async function mediaDuration(f: File) {
  const mb = await mediabunny();
  const input = new mb.Input({ source: new mb.BlobSource(f), formats: mb.ALL_FORMATS });
  return input.computeDuration();
}
