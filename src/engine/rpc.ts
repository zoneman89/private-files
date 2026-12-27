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
  const blob = await heicTo({ blob: f, type: "image/png" }).catch(() => { throw new Error(`Couldn't read ${f.name}: it is damaged or not really a HEIC photo.`); });
  return new File([blob], f.name.replace(/\.(heic|heif)$/i, ".png"), { type: "image/png" });
}
// EXIF orientation of a JPEG (1 = upright, 2-8 = flipped/rotated); 1 when absent
export function exifOrientation(b: Uint8Array): number {
  try { return readOrientation(b); } catch { return 1; }   // a truncated or odd header is treated as upright
}
function readOrientation(b: Uint8Array): number {
  if (b[0] !== 0xff || b[1] !== 0xd8) return 1;
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  for (let i = 2; i + 4 < b.length;) {
    if (b[i] !== 0xff) return 1;
    const marker = b[i + 1], len = v.getUint16(i + 2);
    if (marker === 0xe1 && v.getUint32(i + 4) === 0x45786966) {          // "Exif"
      const t = i + 10, le = v.getUint16(t) === 0x4949;
      const ifd = t + v.getUint32(t + 4, le), count = v.getUint16(ifd, le);
      for (let k = 0; k < count; k++) {
        const e = ifd + 2 + k * 12;
        if (e + 10 > b.length) return 1;
        if (v.getUint16(e, le) === 0x0112) return v.getUint16(e + 8, le);
      }
      return 1;
    }
    if (marker === 0xda) return 1;                                         // image data starts: no EXIF
    i += 2 + len;
  }
  return 1;
}

// what a picture really is, from its first bytes: "whatsapp.jpg" is often a WebP
async function realType(f: File) {
  const b = new Uint8Array(await f.slice(0, 4).arrayBuffer());
  return b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 ? "image/png" : b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff ? "image/jpeg" : "";
}

// PNG/JPEG pass through; HEIC and everything else become PNG (for PDF embedding / the canvas)
export async function normalizeImages(files: File[], keepJpegPng = true) {
  const out: File[] = [];
  for (let f of files) {
    if (isHeic(f)) f = await decodeHeic(f);
    // a phone photo taken upright is stored sideways plus an EXIF "rotate me" tag, which PDFs ignore:
    // such JPEGs are re-encoded upright (the image worker's decoder applies the tag)
    const type = keepJpegPng ? await realType(f) : "";
    if (type && type !== f.type) f = new File([f], f.name, { type });
    if (type === "image/png") { out.push(f); continue; }
    if (type === "image/jpeg") {
      if (exifOrientation(new Uint8Array(await f.slice(0, 128 * 1024).arrayBuffer())) <= 1) { out.push(f); continue; }
      const [jpg] = await call("image", "convert", [await toPayload(f)], { format: "image/jpeg", quality: 0.92 });
      out.push(new File([jpg.data as BlobPart], f.name, { type: "image/jpeg" }));
      continue;
    }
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
