// Image tools on OffscreenCanvas. HEIC is decoded on the page first (its decoder needs the DOM) and arrives here as PNG.
const EXT = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };
const base = name => name.replace(/\.[^.]+$/, "");

async function convertOne(f, { format = "image/jpeg", quality = 0.85, maxSide = 0 }) {
  const max = Number(maxSide || 0);
  if (!(max >= 0)) throw new Error("The longest side must be a positive number of pixels, e.g. 1920.");
  const bmp = await createImageBitmap(new Blob([f.data], { type: f.type }))
    .catch(() => { throw new Error(`Couldn't read ${f.name}: it is damaged or not a picture this browser can open.`); });
  let { width: w, height: h } = bmp;
  if (max && Math.max(w, h) > max) { const s = max / Math.max(w, h); w = Math.max(1, Math.round(w * s)); h = Math.max(1, Math.round(h * s)); }
  const canvas = new OffscreenCanvas(w, h);
  const ctx = canvas.getContext("2d");
  if (format === "image/jpeg") { ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, w, h); } // JPEG has no transparency
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(bmp, 0, 0, w, h);
  bmp.close();
  const blob = await canvas.convertToBlob({ type: format, quality: Number(quality) });
  return { name: `${base(f.name)}.${EXT[format]}`, type: format, data: new Uint8Array(await blob.arrayBuffer()), note: `${w}×${h}` };
}

const ops = {
  async convert(files, opts) { const outs = []; for (const f of files) outs.push(await convertOne(f, opts)); return outs; },
  async warm() { return []; },
};

onmessage = async ({ data: { id, op, files = [], opts = {} } }) => {
  try {
    const out = await ops[op](files, opts);
    postMessage({ id, ok: true, out }, out.map(o => o.data.buffer));
  } catch (e) { postMessage({ id, ok: false, error: e?.message || String(e) }); }
};
