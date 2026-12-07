// Engine plumbing: Web Workers (pdf / image / archive) and the libraries loaded on the page.
// All files are processed in this tab. Library files are served from our own origin (public/vendor).
export type Payload = { name: string; type: string; data: ArrayBuffer | Uint8Array; note?: string };
export type Output = { name: string; type: string; data: Uint8Array; note?: string };

const at = (p: string) => new URL(p, location.href).href;
const workers: Record<string, Worker> = {};
const pending = new Map<number, { res: (v: Output[]) => void; rej: (e: Error) => void; w: string }>();
let seq = 0;

export function worker(name: string) {
  if (!workers[name]) {
    const w = new Worker(at(`workers/${name}.worker.js`));
    w.onmessage = ({ data }) => {
      const p = pending.get(data.id);
      if (!p) return;
      pending.delete(data.id);
      data.ok ? p.res(data.out) : p.rej(new Error(data.error));
    };
    w.onerror = e => {
      for (const [id, p] of pending) if (p.w === name) { pending.delete(id); p.rej(new Error(e.message || "worker crashed")); }
    };
    workers[name] = w;
  }
  return workers[name];
}

export function call(name: string, op: string, files: Payload[] = [], opts: Record<string, unknown> = {}): Promise<Output[]> {
  return new Promise((res, rej) => {
    const id = ++seq;
    pending.set(id, { res, rej, w: name });
    worker(name).postMessage({ id, op, files, opts }, files.map(f => f.data instanceof ArrayBuffer ? f.data : f.data.buffer) as Transferable[]);
  });
}

// drop worker memory (used by "Clear everything")
export function resetWorkers() {
  Object.values(workers).forEach(w => w.terminate());
  for (const k of Object.keys(workers)) delete workers[k];
  pending.clear();
}

export const toPayload = async (f: File): Promise<Payload> => ({ name: f.name, type: f.type, data: await f.arrayBuffer() });
export const payloads = (files: File[]) => Promise.all(files.map(toPayload));

export const isHeic = (f: File) => /\.(heic|heif)$/i.test(f.name) || /image\/hei[cf]/.test(f.type);
export const isPdf = (f: File) => /\.pdf$/i.test(f.name) || f.type === "application/pdf";
export const isImage = (f: File) => f.type.startsWith("image/") || isHeic(f) || /\.(jpe?g|png|webp|gif|bmp|avif)$/i.test(f.name);

let heicLib: Promise<any> | null = null;
export const heic = () => (heicLib ??= import(/* @vite-ignore */ at("vendor/heic/heic-to.js")));
async function decodeHeic(f: File) {
  const { heicTo } = await heic();
  const blob = await heicTo({ blob: f, type: "image/png" });
  return new File([blob], f.name.replace(/\.(heic|heif)$/i, ".png"), { type: "image/png" });
}
// PNG/JPEG pass through; HEIC and everything else become PNG (for PDF embedding / the canvas)
export async function normalizeImages(files: File[], keepJpegPng = true) {
  const out: File[] = [];
  for (let f of files) {
    if (isHeic(f)) f = await decodeHeic(f);
    if (keepJpegPng && /image\/(png|jpeg)/.test(f.type)) { out.push(f); continue; }
    if (keepJpegPng) {
      const [png] = await call("image", "convert", [await toPayload(f)], { format: "image/png", quality: 1 });
      out.push(new File([png.data as BlobPart], png.name, { type: png.type }));
    } else out.push(f);
  }
  return out;
}

let archiveLib: any = null;
export async function libarchive() {
  if (!archiveLib) {
    const { Archive } = await import(/* @vite-ignore */ at("vendor/libarchive/libarchive.js"));
    Archive.init({ workerUrl: at("vendor/libarchive/worker-bundle.js") });
    archiveLib = Archive;
  }
  return archiveLib;
}

// load the engines while the user is still choosing files
export function warmUp() {
  const idle = (window as any).requestIdleCallback || setTimeout;
  idle(() => { call("pdf", "warm").catch(() => {}); worker("image"); worker("archive"); heic().catch(() => {}); libarchive().catch(() => {}); });
}
