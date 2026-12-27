// pdf.js on the page: render PDF pages (PDF→JPG, thumbnails, previews). Loaded only when needed; all assets are local.
let lib = null;
const at = p => new URL(p, location.href).href;

export async function pdfjs() {
  if (!lib) {
    lib = await import(/* @vite-ignore */ at("vendor/pdfjs/pdf.min.mjs"));
    lib.GlobalWorkerOptions.workerSrc = at("vendor/pdfjs/pdf.worker.min.mjs");
  }
  return lib;
}

export async function openPdf(data, password) {
  const L = await pdfjs();
  const task = L.getDocument({
    data: new Uint8Array(data), password,
    isEvalSupported: false, enableXfa: false, disableAutoFetch: true,
    wasmUrl: at("vendor/pdfjs/wasm/"), standardFontDataUrl: at("vendor/pdfjs/standard_fonts/"),
    cMapUrl: at("vendor/pdfjs/cmaps/"), cMapPacked: true, iccUrl: at("vendor/pdfjs/iccs/"),
  });
  const doc = await task.promise.catch(e => {
    throw e?.name === "PasswordException" ? new Error("This PDF is password-protected. Open it with “Unlock PDF” first.") : e;
  });
  doc.close = () => task.destroy(); // free the document and its worker memory
  return doc;
}

// render page n (1-based) to a canvas; size by scale or by a target width in CSS px
export async function renderPage(doc, n, { scale, width } = {}) {
  const page = await doc.getPage(n);
  const base = page.getViewport({ scale: 1 });
  const vp = page.getViewport({ scale: scale ?? (width ? width / base.width : 1) });
  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil(vp.width); canvas.height = Math.ceil(vp.height);
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvas, canvasContext: ctx, viewport: vp }).promise;
  page.cleanup();
  return canvas;
}

export const canvasBlob = (canvas, type = "image/jpeg", quality = 0.9) =>
  new Promise((res, rej) => canvas.toBlob(b => b ? res(b) : rej(new Error("render failed")), type, quality));

// text drawn on a canvas -> PNG bytes (any language/script, used for watermarks and typed signatures)
export async function textPng(text, { font = "bold 160px system-ui, sans-serif", color = "#e5383b", pad = 20 } = {}) {
  const c = document.createElement("canvas"), g = c.getContext("2d");
  // the first letter decides the direction, as in the text box: it puts the "!" of "סודי!" on the left
  const direction = /^[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFC]/.test(text.replace(/^[^\p{L}]+/u, "")) ? "rtl" : "ltr";
  g.font = font; g.direction = direction; g.textAlign = "left";
  const m = g.measureText(text);
  const h = Math.ceil(m.actualBoundingBoxAscent + m.actualBoundingBoxDescent) || 160;
  c.width = Math.ceil(m.width) + pad * 2; c.height = h + pad * 2;
  g.font = font; g.fillStyle = color; g.textBaseline = "alphabetic"; g.direction = direction; g.textAlign = "left";
  g.fillText(text, pad, pad + (m.actualBoundingBoxAscent || h));
  return new Uint8Array(await (await canvasBlob(c, "image/png")).arrayBuffer());
}
