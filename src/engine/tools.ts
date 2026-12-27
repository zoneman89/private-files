// Every tool: what it accepts, its options, and how it runs. The UI is generated from this list.
import { call, isImage, isPdf, libarchive, normalizeImages, payloads, toPayload, type Output } from "./rpc";
import { convertMedia, mediaDuration, ocrPage, officeConvert, type EngineId, type MediaJob } from "./engines";
import { convertDoc, forOffice, DOC_EXT, type Target } from "./docconvert";

export type Option = [value: string, label: string, hint?: string];
export type Field = {
  id: string; label: string; type: "select" | "text" | "number" | "password";
  options?: Option[]; value?: string; placeholder?: string;
  choice?: boolean;                                 // show as cards (Kibo Choicebox) instead of a dropdown
  showIf?: (o: Record<string, string>) => boolean;
};
export type PanelKind = "organize" | "sign" | "fill" | "edit";
export type Ctx = { progress: (msg: string, pct?: number) => void };
export type Tool = {
  group: string; id: string; title: string; desc: string; accept: string; multiple: boolean; check: (f: File) => boolean;
  fields?: Field[]; panel?: PanelKind; engine?: EngineId;
  run: (files: File[], o: Record<string, string>, panel: any, ctx: Ctx) => Promise<Output[]>;
};

const PDF = { accept: ".pdf,application/pdf", check: isPdf };
const IMG = { accept: "image/*,.heic,.heif", check: isImage };
const pagesField = (label: string, placeholder: string): Field => ({ id: "pages", label, type: "text", placeholder });
const one = async (f: File) => [await toPayload(f)];
const OFFICE_EXT = /\.(docx?|xlsx?|pptx?|od[tsp]|rtf|txt|csv|html?)$/i;
const isVideo = (f: File) => f.type.startsWith("video/") || /\.(mp4|m4v|mov|webm|mkv)$/i.test(f.name);
const isMedia = (f: File) => isVideo(f) || f.type.startsWith("audio/") || /\.(mp3|m4a|aac|wav|ogg|opus|flac)$/i.test(f.name);
const VIDEO = { accept: "video/*,.mov,.mkv,.m4v", check: isVideo };
// "1:05" or "65" -> seconds
function seconds(s: string | undefined) {
  s = String(s || "").trim();
  if (!s) return undefined;
  const parts = s.split(":").map(Number);
  if (parts.some(isNaN)) throw new Error(`"${s}" is not a time (use 1:05 or 65)`);
  return parts.reduce((a, b) => a * 60 + b, 0);
}
async function docs(files: File[], to: Target, opts: { perPage?: boolean }, ctx: Ctx) {
  const outs: Output[] = [];
  for (const [i, f] of files.entries()) outs.push(...await convertDoc(f, to, opts, (m, p) => ctx.progress(files.length > 1 ? `File ${i + 1}/${files.length}: ${m}` : m, p)));
  return outs;
}
async function media(files: File[], job: MediaJob, ctx: Ctx) {
  const outs: Output[] = [];
  for (const [i, f] of files.entries()) outs.push(await convertMedia(f, job, (m, p) => ctx.progress(files.length > 1 ? `File ${i + 1}/${files.length}: ${m}` : m, p)));
  return outs;
}

// 1-based page numbers from "1-3, 5" (empty = all)
export function pageList(spec: string | undefined, n: number) {
  spec = String(spec || "").trim();
  if (!spec) return [...Array(n)].map((_, i) => i + 1);
  const out = new Set<number>();
  for (const part of spec.split(",").map(x => x.trim()).filter(Boolean)) {
    const m = /^(\d*)\s*-\s*(\d*)$/.exec(part);
    const [a, b] = m ? [m[1] ? +m[1] : 1, m[2] ? +m[2] : n] : [+part, +part];
    if (!a || a < 1 || b > n || a > b) throw new Error(`Pages ${part} are outside 1–${n}`);
    for (let i = a; i <= b; i++) out.add(i);
  }
  return [...out].sort((x, y) => x - y);
}

function flatten(obj: Record<string, any>, prefix = "", out: { path: string; file: File }[] = []) {
  for (const [k, v] of Object.entries(obj)) {
    if (v instanceof File || v instanceof Blob) out.push({ path: prefix + k, file: v as File });
    else if (v && typeof v === "object") flatten(v, `${prefix}${k}/`, out);
  }
  return out;
}

// notes.txt.gz: one compressed file, not an archive (.tar.gz is), which libarchive does not open
async function singleFile(f: File): Promise<Output | null> {
  const kind = /\.(gz|bz2|xz)$/i.exec(f.name)?.[1].toLowerCase();
  if (!kind || /\.tar\.\w+$/i.test(f.name)) return null;
  if (kind !== "gz") throw new Error(`${f.name} is a single compressed file, not an archive. This tool opens .gz, .zip, .7z, .rar and .tar.${kind} files, but not a lone .${kind}.`);
  let data: Uint8Array;
  try { data = new Uint8Array(await new Response(f.stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer()); }
  catch { throw new Error(`Couldn't open ${f.name}: it is damaged or not really a .gz file.`); }
  if (new TextDecoder().decode(data.subarray(257, 262)) === "ustar") return null;   // a tar inside after all
  return { name: f.name.replace(/\.gz$/i, "") || "file", type: "application/octet-stream", data };
}

export const TOOLS: Tool[] = [
  // ----- Organize
  { group: "Organize", id: "merge", title: "Merge PDFs", desc: "Combine PDFs into one file, in the order listed.", ...PDF, multiple: true,
    run: async files => call("pdf", "merge", await payloads(files)) },
  { group: "Organize", id: "split", title: "Split PDF", desc: "Every page as its own file, or custom page ranges.", ...PDF, multiple: false,
    fields: [{ id: "mode", label: "Split into", type: "select", choice: true, options: [["each", "One file per page", "Every page becomes a PDF"], ["ranges", "Custom ranges", "e.g. 1-3, 4-6"]] },
             { id: "ranges", label: "Ranges", type: "text", placeholder: "1-3, 4-6, 7-", showIf: o => o.mode === "ranges" }],
    run: async (files, o) => call("pdf", "split", await payloads(files), o) },
  { group: "Organize", id: "organize", title: "Organize pages", desc: "See every page. Drag to reorder, rotate or delete, then save.", ...PDF, multiple: false,
    panel: "organize", run: async ([f], _o, st) => call("pdf", "organize", await one(f), { order: st.order() }) },
  { group: "Organize", id: "rotate", title: "Rotate pages", desc: "Rotate all pages or just some.", ...PDF, multiple: true,
    fields: [{ id: "angle", label: "Rotate", type: "select", choice: true, options: [["90", "90° right"], ["180", "180°"], ["270", "90° left"]] },
             pagesField("Pages (empty = all)", "e.g. 1, 3-5")],
    run: async (files, o) => call("pdf", "rotate", await payloads(files), o) },
  { group: "Organize", id: "remove", title: "Remove pages", desc: "Delete pages you don't need.", ...PDF, multiple: false,
    fields: [pagesField("Pages to remove", "e.g. 2, 5-7")],
    run: async (files, o) => call("pdf", "remove", await payloads(files), o) },
  { group: "Organize", id: "compress", title: "Compress PDF", desc: "Make PDFs smaller. Text stays sharp.", ...PDF, multiple: true,
    fields: [{ id: "mode", label: "Level", type: "select", choice: true, options: [["strong", "Strong", "Shrinks the photos inside"], ["extreme", "Extreme", "Smallest file"], ["lossless", "Lossless", "No quality change"]] }],
    run: async (files, o) => o.mode === "lossless" ? call("pdf", "compress", await payloads(files))
      : call("pdf", "shrinkImages", await payloads(files), o.mode === "extreme" ? { maxSide: 1100, quality: 0.5 } : { maxSide: 1600, quality: 0.7 }) },

  // ----- Convert
  { group: "Convert", id: "pdf2img", title: "PDF → JPG", desc: "Save every page (or chosen pages) as an image.", ...PDF, multiple: false,
    fields: [{ id: "format", label: "Format", type: "select", choice: true, options: [["image/jpeg", "JPG", "Smaller"], ["image/png", "PNG", "Lossless"]] },
             { id: "dpi", label: "Resolution", type: "select", options: [["150", "150 DPI (screen)"], ["72", "72 DPI (small)"], ["300", "300 DPI (print)"]] },
             pagesField("Pages (empty = all)", "e.g. 1-3")],
    run: async ([f], o, _st, ctx) => {
      const { openPdf, renderPage, canvasBlob } = await import("./pdfview.js");
      const doc = await openPdf(await f.arrayBuffer());
      const nums = pageList(o.pages, doc.numPages), ext = o.format === "image/png" ? "png" : "jpg", outs: Output[] = [];
      for (const n of nums) {
        ctx.progress(`Rendering page ${n} of ${doc.numPages}…`);
        const c = await renderPage(doc, n, { scale: Number(o.dpi) / 72 });
        const b = await canvasBlob(c, o.format, 0.9);
        outs.push({ name: `${f.name.replace(/\.pdf$/i, "")}-p${n}.${ext}`, type: o.format, data: new Uint8Array(await b.arrayBuffer()), note: `${c.width}×${c.height}` });
      }
      await doc.close();
      return outs;
    } },
  { group: "Convert", id: "images", title: "Images → PDF", desc: "Turn photos and scans (including iPhone HEIC) into one PDF.", ...IMG, multiple: true,
    fields: [{ id: "pageSize", label: "Page size", type: "select", choice: true, options: [["fit", "Same as image"], ["a4", "A4 with margins"]] }],
    run: async (files, o) => call("pdf", "images", await payloads(await normalizeImages(files)), o) },

  { group: "Convert", id: "pdf2word", title: "PDF → Word", desc: "Editable Word document: text, headings and tables, Hebrew right to left. Layout and images are not kept.", ...PDF, multiple: true,
    run: (files, _o, _st, ctx) => docs(files, "docx", {}, ctx) },
  { group: "Convert", id: "pdf2excel", title: "PDF → Excel", desc: "Tables in a PDF (statements, invoices, reports) to an Excel sheet. Hebrew right to left.", ...PDF, multiple: true,
    fields: [{ id: "sheets", label: "Sheets", type: "select", choice: true, options: [["one", "One sheet", "All pages together"], ["page", "Sheet per page"]] }],
    run: (files, o, _st, ctx) => docs(files, "xlsx", { perPage: o.sheets === "page" }, ctx) },
  { group: "Convert", id: "docconv", title: "Convert documents", desc: "Word, Excel, PowerPoint and PDF to each other, and to CSV, text or images. Runs LibreOffice inside this tab (one-time ≈60 MB download).",
    accept: ".pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.odt,.ods,.odp,.rtf,.txt,.csv", multiple: true, check: f => DOC_EXT.test(f.name), engine: "office",
    fields: [{ id: "to", label: "Convert to", type: "select", choice: true, options: [["docx", "Word", ".docx"], ["xlsx", "Excel", ".xlsx"], ["pdf", "PDF", ".pdf"], ["pptx", "PowerPoint", "from presentations"],
               ["csv", "CSV", "a file per table"], ["txt", "Text", ".txt"], ["jpg", "Images", "JPG per page"], ["odf", "OpenDocument", ".odt / .ods / .odp"]] },
             { id: "sheets", label: "PDF tables", type: "select", options: [["one", "All pages in one sheet"], ["page", "A sheet per page"]], showIf: o => o.to === "xlsx" || o.to === "csv" }],
    run: (files, o, _st, ctx) => docs(files, o.to as Target, { perPage: o.sheets === "page" }, ctx) },
  { group: "Convert", id: "office", title: "Office → PDF", desc: "Word, Excel and PowerPoint files to PDF. Runs LibreOffice inside this tab (one-time ≈60 MB download).",
    accept: ".doc,.docx,.xls,.xlsx,.ppt,.pptx,.odt,.ods,.odp,.rtf,.txt,.csv", multiple: true, check: f => OFFICE_EXT.test(f.name), engine: "office",
    run: async (files, _o, _st, ctx) => {
      const outs: Output[] = [];
      for (const [i, f] of files.entries()) outs.push(await officeConvert(await forOffice(f), "pdf", (m, p) => ctx.progress(files.length > 1 ? `File ${i + 1}/${files.length}: ${m}` : m, p)));
      return outs;
    } },

  // ----- Scan & OCR
  { group: "Scan & OCR", id: "ocr", title: "Make searchable (OCR)", desc: "Read the text in scans and photos. Get a searchable PDF and a text file. Hebrew and English.",
    accept: ".pdf,application/pdf,image/*,.heic,.heif", multiple: true, check: f => isPdf(f) || isImage(f), engine: "ocr",
    fields: [{ id: "langs", label: "Language", type: "select", choice: true, options: [["heb+eng", "Hebrew + English"], ["eng", "English"], ["heb", "Hebrew"]] },
             { id: "dpi", label: "Scan quality (PDF)", type: "select", options: [["200", "Normal (200 DPI)"], ["300", "Small print (300 DPI)"]] }],
    run: async (files, o, _st, ctx) => {
      const pdfs: Output[] = [], texts: string[] = [];
      const pages: { img: File | HTMLCanvasElement; label: string }[] = [];
      let total = 0;
      // collect pages: PDF pages are rendered with pdf.js, images are used directly
      for (const f of files) {
        if (isPdf(f)) {
          const { openPdf, renderPage } = await import("./pdfview.js");
          const doc = await openPdf(await f.arrayBuffer());
          for (let n = 1; n <= doc.numPages; n++) {
            ctx.progress(`Preparing page ${n} of ${doc.numPages}…`);
            pages.push({ img: await renderPage(doc, n, { scale: Number(o.dpi) / 72 }), label: `${f.name} p${n}` });
          }
          await doc.close();
        } else pages.push({ img: (await normalizeImages([f]))[0], label: f.name });
      }
      total = pages.length;
      for (const [i, p] of pages.entries()) {
        const r = await ocrPage(p.img, o.langs, (m, pct) => ctx.progress(`Reading page ${i + 1} of ${total}: ${m}`, pct));
        pdfs.push({ name: `p${i}.pdf`, type: "application/pdf", data: r.pdf });
        texts.push(total > 1 ? `===== ${p.label} =====\n${r.text.trim()}` : r.text.trim());
      }
      const base = files.length === 1 ? files[0].name.replace(/\.[^.]+$/, "") : "scans";
      const [merged] = pdfs.length > 1 ? await call("pdf", "merge", pdfs.map(p => ({ ...p, data: p.data.slice().buffer }))) : pdfs;
      const chars = texts.join("").replace(/\s/g, "").length;
      return [
        { name: `${base}-searchable.pdf`, type: "application/pdf", data: merged.data, note: `${total} page${total > 1 ? "s" : ""}` },
        { name: `${base}.txt`, type: "text/plain;charset=utf-8", data: new TextEncoder().encode(texts.join("\n\n") + "\n"), note: `${chars} characters` },
      ];
    } },

  // ----- Edit
  { group: "Edit", id: "edit", title: "Edit PDF", desc: "Add text in any language, highlight, white-out, redact private details for good, add an image or a line.", ...PDF, multiple: false,
    panel: "edit", run: async ([f], _o, st) => call("pdf", "edit", await one(f), await st.opts()) },
  { group: "Edit", id: "sign", title: "Sign PDF", desc: "Draw or type your signature and click where it goes. A visual signature, not a certified digital one.", ...PDF, multiple: false,
    panel: "sign", run: async ([f], _o, st) => call("pdf", "sign", await one(f), await st.opts()) },
  { group: "Edit", id: "fill", title: "Fill form", desc: "Fill in the form fields of a PDF form.", ...PDF, multiple: false,
    panel: "fill", fields: [{ id: "flatten", label: "After filling", type: "select", choice: true, options: [["no", "Keep editable"], ["yes", "Lock answers", "Flatten the fields"]] }],
    run: async ([f], o, st) => call("pdf", "fillForm", await one(f), { values: st.values(), flatten: o.flatten }) },
  { group: "Edit", id: "watermark", title: "Watermark", desc: "Stamp text across every page, in any language.", ...PDF, multiple: true,
    fields: [{ id: "text", label: "Text", type: "text", value: "CONFIDENTIAL" },
             { id: "color", label: "Color", type: "select", options: [["#e5383b", "Red"], ["#667085", "Gray"], ["#111827", "Black"], ["#2563eb", "Blue"]] },
             { id: "opacity", label: "Opacity", type: "select", options: [["0.18", "Light"], ["0.3", "Medium"], ["0.5", "Strong"]] },
             { id: "angle", label: "Angle", type: "select", options: [["45", "Diagonal"], ["0", "Horizontal"]] },
             { id: "size", label: "Size", type: "select", options: [["0.6", "Large"], ["0.4", "Medium"], ["0.25", "Small"]] },
             pagesField("Pages (empty = all)", "e.g. 1-3")],
    run: async (files, o) => {
      if (!o.text.trim()) throw new Error("Enter the watermark text");
      const { textPng } = await import("./pdfview.js");
      return call("pdf", "watermark", await payloads(files), { ...o, png: await textPng(o.text.trim(), { color: o.color }) });
    } },
  { group: "Edit", id: "numbers", title: "Page numbers", desc: "Add page numbers.", ...PDF, multiple: true,
    fields: [{ id: "position", label: "Position", type: "select", options: [["bottom-center", "Bottom center"], ["bottom-right", "Bottom right"], ["bottom-left", "Bottom left"], ["top-center", "Top center"], ["top-right", "Top right"], ["top-left", "Top left"]] },
             { id: "format", label: "Format", type: "select", options: [["n", "1"], ["nofN", "1 / 10"], ["page", "Page 1 of 10"]] },
             { id: "start", label: "Start at", type: "number", value: "1" },
             { id: "skipFirst", label: "Cover page", type: "select", options: [["no", "Number it"], ["yes", "Skip it"]] }],
    run: async (files, o) => call("pdf", "pageNumbers", await payloads(files), o) },
  { group: "Edit", id: "crop", title: "Crop margins", desc: "Trim the edges of pages (in millimetres).", ...PDF, multiple: true,
    fields: (["top", "bottom", "left", "right"].map(k => ({ id: k, label: `${k[0].toUpperCase() + k.slice(1)} (mm)`, type: "number", value: "10" })) as Field[]).concat([pagesField("Pages (empty = all)", "e.g. 2-5")]),
    run: async (files, o) => call("pdf", "crop", await payloads(files), o) },

  // ----- Security
  { group: "Security", id: "protect", title: "Protect PDF", desc: "Encrypt with a password (AES-256). Optionally block printing or copying.", ...PDF, multiple: true,
    fields: [{ id: "password", label: "Password to open", type: "password" },
             { id: "allowPrint", label: "Printing", type: "select", options: [["full", "Allowed"], ["low", "Low quality only"], ["none", "Not allowed"]] },
             { id: "allowCopy", label: "Copying text", type: "select", options: [["y", "Allowed"], ["n", "Not allowed"]] }],
    run: async (files, o) => call("pdf", "protect", await payloads(files), o) },
  { group: "Security", id: "unlock", title: "Unlock PDF", desc: "Remove the password from a PDF you're allowed to open.", ...PDF, multiple: true,
    fields: [{ id: "password", label: "Current password", type: "password" }],
    run: async (files, o) => call("pdf", "unlock", await payloads(files), o) },
  { group: "Security", id: "repair", title: "Repair PDF", desc: "Recover a damaged or corrupted PDF.", ...PDF, multiple: true,
    run: async files => call("pdf", "repair", await payloads(files)) },

  // ----- Images
  { group: "Images", id: "convert", title: "Convert & resize", desc: "JPG, PNG, WebP and iPhone HEIC. Optionally shrink large photos.", ...IMG, multiple: true,
    fields: [{ id: "format", label: "Convert to", type: "select", choice: true, options: [["image/jpeg", "JPG"], ["image/png", "PNG"], ["image/webp", "WebP"]] },
             { id: "maxSide", label: "Longest side (px, empty = keep)", type: "number", placeholder: "e.g. 1920" },
             { id: "quality", label: "Quality", type: "select", options: [["0.92", "High"], ["0.85", "Balanced"], ["0.7", "Small file"]], value: "0.85", showIf: o => o.format !== "image/png" }],
    run: async (files, o) => call("image", "convert", await payloads(await normalizeImages(files, false)), o) },
  { group: "Images", id: "shrink", title: "Compress images", desc: "Make photos small enough for email or upload forms.", ...IMG, multiple: true,
    fields: [{ id: "quality", label: "Quality", type: "select", choice: true, options: [["0.8", "Good"], ["0.65", "Smaller"], ["0.5", "Smallest"]], value: "0.8" },
             { id: "maxSide", label: "Longest side (px)", type: "number", value: "1600" }],
    run: async (files, o) => call("image", "convert", await payloads(await normalizeImages(files, false)), { ...o, format: "image/jpeg" }) },

  // ----- Video & audio
  { group: "Video & audio", id: "vcompress", title: "Compress video", desc: "Make videos smaller for email, WhatsApp or upload. Uses your computer's video encoder.", ...VIDEO, multiple: true, engine: "video",
    fields: [{ id: "quality", label: "Size", type: "select", choice: true, options: [["medium", "Balanced", "Good quality"], ["low", "Smaller"], ["very-low", "Smallest"]] },
             { id: "maxHeight", label: "Max resolution", type: "select", options: [["720", "720p"], ["1080", "1080p"], ["480", "480p"], ["0", "Keep original"]] }],
    run: async (files, o, _st, ctx) => {
      const outs = await media(files, { container: "mp4", quality: o.quality as MediaJob["quality"], maxHeight: Number(o.maxHeight) || undefined }, ctx);
      // a video that is already well compressed can come out bigger: then the original is the smaller file, keep it
      return Promise.all(outs.map(async (out, i) => {
        const f = files[i];
        if (!f || out.data.length < f.size || !/mp4$/i.test(f.name)) return out;
        return { ...out, data: new Uint8Array(await f.arrayBuffer()), note: "Already small: kept the original" };
      }));
    } },
  { group: "Video & audio", id: "vconvert", title: "Convert video", desc: "MOV, MKV, WebM, MP4 → MP4 or WebM.", ...VIDEO, multiple: true, engine: "video",
    fields: [{ id: "container", label: "Convert to", type: "select", choice: true, options: [["mp4", "MP4", "Plays everywhere"], ["webm", "WebM", "For the web"]] }],
    run: (files, o, _st, ctx) => media(files, { container: o.container as "mp4" | "webm", quality: "high" }, ctx) },
  { group: "Video & audio", id: "vtrim", title: "Trim video", desc: "Keep only the part you need.", ...VIDEO, multiple: false, engine: "video",
    fields: [{ id: "start", label: "Start (m:ss)", type: "text", placeholder: "0:00" }, { id: "end", label: "End (m:ss, empty = to the end)", type: "text", placeholder: "e.g. 1:30" }],
    run: async (files, o, _st, ctx) => {
      const start = seconds(o.start) ?? 0, end = seconds(o.end);
      if (end !== undefined && end <= start) throw new Error("End must be after start");
      const length = await mediaDuration(files[0]);
      if (start > 0 && start >= length) throw new Error(`The video is only ${Math.floor(length / 60)}:${String(Math.floor(length % 60)).padStart(2, "0")} long, so it can't start there.`);
      return media(files, { container: "mp4", start, end }, ctx);
    } },
  { group: "Video & audio", id: "vaudio", title: "Extract audio", desc: "Save the sound of a video (or convert audio) as M4A or WAV.",
    accept: "video/*,audio/*,.mov,.mkv,.m4a,.mp3,.wav", multiple: true, check: isMedia, engine: "video",
    fields: [{ id: "container", label: "Format", type: "select", choice: true, options: [["m4a", "M4A", "Small"], ["wav", "WAV", "Uncompressed"]] }],
    run: (files, o, _st, ctx) => media(files, { container: o.container as "m4a" | "wav", audioOnly: true }, ctx) },

  // ----- Archives
  { group: "Archives", id: "extract", title: "Extract archive", desc: "Open ZIP, RAR, 7z and TAR files without installing anything.",
    accept: ".zip,.rar,.7z,.tar,.gz,.tgz,.bz2,.xz", multiple: false, check: () => true,
    fields: [{ id: "password", label: "Password (if protected)", type: "password", placeholder: "optional" }],
    run: async ([f], o) => {
      const single = await singleFile(f);
      if (single) return [single];
      const Archive = await libarchive();
      const arc = await Archive.open(f);
      if (o.password) await arc.usePassword(o.password);
      let list;
      try { list = flatten(await arc.extractFiles()); }
      catch (e) {
        // libarchive says "Passphrase required for this entry" / "Incorrect passphrase"
        if (/passphrase/i.test(String((e as Error)?.message ?? e)))
          throw new Error(o.password ? `Wrong password for ${f.name}.` : `${f.name} is password-protected. Enter its password above.`);
        throw e;
      }
      await arc.close?.();
      if (!list.length) throw new Error("The archive is empty");
      return Promise.all(list.map(async ({ path, file }) => ({ name: path, type: file.type || "application/octet-stream", data: new Uint8Array(await file.arrayBuffer()) })));
    } },
  { group: "Archives", id: "zip", title: "Create ZIP", desc: "Bundle files into one ZIP.",
    accept: "", multiple: true, check: () => true,
    fields: [{ id: "name", label: "File name", type: "text", value: "archive.zip" }],
    run: async (files, o) => call("archive", "zip", await payloads(files), o) },
];

export const GROUPS = [...new Set(TOOLS.map(t => t.group))];
export const defaults = (t: Tool) => Object.fromEntries((t.fields || []).map(f => [f.id, f.value ?? (f.options ? f.options[0][0] : "")]));
