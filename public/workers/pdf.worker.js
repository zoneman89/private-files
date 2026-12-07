// PDF tools. Runs entirely inside this worker: input bytes in, output bytes out. No network.
importScripts("../vendor/pdf-lib.min.js");
const { PDFDocument, degrees, rgb, StandardFonts, PDFName, PDFNumber, PDFRawStream, PDFHexString, TextAlignment,
  PDFTextField, PDFCheckBox, PDFDropdown, PDFOptionList, PDFRadioGroup } = self.PDFLib;
// the minified build mangles class names, so detect field types with instanceof
const fieldType = fl => fl instanceof PDFTextField ? "text" : fl instanceof PDFCheckBox ? "checkbox" : fl instanceof PDFDropdown ? "dropdown"
  : fl instanceof PDFOptionList ? "list" : fl instanceof PDFRadioGroup ? "radio" : "other";

let qpdfFactory = null;
function qpdfModule(logs = []) {
  if (!qpdfFactory) { importScripts("../vendor/qpdf/qpdf.js"); qpdfFactory = self.Module; }
  return qpdfFactory({ locateFile: () => "../vendor/qpdf/qpdf.wasm", noInitialRun: true, print: l => logs.push(l), printErr: l => logs.push(l) });
}

const base = name => name.replace(/\.[^.]+$/, "");
// run qpdf on one file; returns { rc, data }
async function runQpdf(input, args) {
  const logs = [];
  const q = await qpdfModule(logs);
  q.FS.writeFile("/in.pdf", new Uint8Array(input));
  let rc;
  try { rc = q.callMain(args.map(a => a === "IN" ? "/in.pdf" : a === "OUT" ? "/out.pdf" : a)); }
  catch (e) { rc = e?.status ?? 2; if (e?.status === undefined) logs.push(`exception: ${e?.message || e}`); }
  let data = null;
  try { data = q.FS.readFile("/out.pdf"); } catch {}
  return { rc, data, logs };
}
const MM = 72 / 25.4;

// Restricted PDFs (no password to open, but "no printing/copying" with an owner password) are encrypted all the
// same, and pdf-lib cannot read encrypted content: decrypt with qpdf first (an empty user password opens them).
async function load(f) {
  const doc = await PDFDocument.load(f.data, { ignoreEncryption: true });
  if (!doc.isEncrypted) return doc;
  const { rc, data } = await runQpdf(f.data, ["--password=", "--decrypt", "IN", "OUT"]);
  if ((rc !== 0 && rc !== 3) || !data) throw new Error(`${f.name} is password-protected. Open it with “Unlock PDF” first.`);
  return PDFDocument.load(data);
}

// "1-3, 5, 8-" -> zero-based page indexes (empty = all pages)
function parsePages(spec, count) {
  spec = String(spec || "").trim();
  if (!spec || spec.toLowerCase() === "all") return [...Array(count).keys()];
  const out = new Set();
  for (const part of spec.split(",").map(s => s.trim()).filter(Boolean)) {
    const m = /^(\d*)\s*-\s*(\d*)$/.exec(part);
    let a, b;
    if (m) { a = m[1] ? +m[1] : 1; b = m[2] ? +m[2] : count; }
    else if (/^\d+$/.test(part)) a = b = +part;
    else throw new Error(`Can't read page range "${part}"`);
    if (a < 1 || b > count || a > b) throw new Error(`Pages ${part} are outside 1–${count}`);
    for (let i = a; i <= b; i++) out.add(i - 1);
  }
  return [...out].sort((x, y) => x - y);
}
function parseGroups(spec, count) {
  return String(spec).split(",").map(s => s.trim()).filter(Boolean).map(g => ({ label: g.replace(/\s+/g, ""), pages: parsePages(g, count) }));
}
// Noto Sans Hebrew (OFL): Hebrew, Latin and digits, 48 KB, loaded only when a form gets non-Western text
async function unicodeFont(doc) {
  if (!self.fontkit) importScripts("../vendor/fontkit.umd.min.js");
  doc.registerFontkit(self.fontkit);
  const bytes = await (await fetch("../vendor/fonts/NotoSansHebrew-Regular.ttf")).arrayBuffer();
  const font = await doc.embedFont(bytes, { subset: true });
  // fontkit flips a whole string to right-to-left when its first letter is Hebrew, which mangles mixed text;
  // we hand it the finished visual order (visualOrder below), so it must lay glyphs out left to right as given
  const fk = font.embedder?.font;
  if (fk?.layout) { const layout = fk.layout.bind(fk); fk.layout = (str, features) => layout(str, features, undefined, undefined, "ltr"); }
  return font;
}
// Right-to-left text as it looks on screen, written left to right (the order a PDF draws glyphs in).
// Runs of Hebrew are reversed letter by letter; Latin words and numbers ("Tel Aviv", "12.5") stay as they are;
// the runs themselves go in reverse order, and brackets are mirrored. Enough for names, addresses and short answers.
function visualOrder(s) {
  if (s.includes("\n")) return s.split("\n").map(visualOrder).join("\n");   // line by line: lines keep their order
  if (!/[\u0590-\u05FF]/.test(s)) return s;
  const mirror = { "(": ")", ")": "(", "[": "]", "]": "[", "{": "}", "}": "{", "<": ">", ">": "<" };
  const runs = [];
  for (const t of s.match(/[\u0590-\u05FF]+|[A-Za-z0-9]+|[^\u0590-\u05FFA-Za-z0-9]+/g) || []) {
    const kind = /[\u0590-\u05FF]/.test(t) ? "rtl" : /[A-Za-z0-9]/.test(t) ? "ltr" : "neutral";
    const a = runs[runs.length - 1], b = runs[runs.length - 2];
    // "Tel" + " " + "Aviv", "12" + "." + "5": a neutral between two Latin pieces belongs to them
    if (kind === "ltr" && a?.kind === "neutral" && b?.kind === "ltr") { b.text += a.text + t; runs.pop(); continue; }
    runs.push({ kind, text: t });
  }
  return runs.reverse().map(r => r.kind === "ltr" ? r.text : [...r.text].reverse().map(c => mirror[c] ?? c).join("")).join("");
}
// the page as a viewer shows it (crop box, turned by /Rotate): size in points, and a map from
// shown coordinates (points from the top-left) to PDF user space
function viewOf(p) {
  const b = p.getCropBox(), W = b.width, H = b.height;
  const r = ((p.getRotation().angle % 360) + 360) % 360;
  const vw = r % 180 ? H : W, vh = r % 180 ? W : H;
  const at = (u, v) => {
    const fu = u / vw, fv = v / vh;
    const [x, y] = r === 90 ? [fv * W, fu * H] : r === 180 ? [W - fu * W, fv * H] : r === 270 ? [W - fv * W, H - fu * H] : [fu * W, H - fv * H];
    return { x: b.x + x, y: b.y + y };
  };
  return { vw, vh, at, rot: degrees(r) };
}
const pdfOut = async (name, doc) => ({ name, type: "application/pdf", data: await doc.save({ useObjectStreams: true }) });

const ops = {
  async merge(files) {
    if (files.length < 2) throw new Error("Add at least two PDFs to merge");
    const out = await PDFDocument.create();
    for (const f of files) {
      const src = await load(f);
      (await out.copyPages(src, src.getPageIndices())).forEach(p => out.addPage(p));
    }
    return [await pdfOut("merged.pdf", out)];
  },

  async split([f], { mode = "each", ranges = "" }) {
    const src = await load(f);
    const n = src.getPageCount();
    const groups = mode === "each" ? [...Array(n).keys()].map(i => ({ label: String(i + 1), pages: [i] })) : parseGroups(ranges, n);
    if (!groups.length) throw new Error("Enter page ranges, e.g. 1-3, 4-6");
    const outs = [];
    for (const g of groups) {
      const doc = await PDFDocument.create();
      (await doc.copyPages(src, g.pages)).forEach(p => doc.addPage(p));
      outs.push(await pdfOut(`${base(f.name)}-p${g.label}.pdf`, doc));
    }
    return outs;
  },

  async rotate(files, { angle = 90, pages = "" }) {
    const outs = [];
    for (const f of files) {
      const doc = await load(f);
      for (const i of parsePages(pages, doc.getPageCount())) {
        const p = doc.getPage(i);
        p.setRotation(degrees((p.getRotation().angle + Number(angle)) % 360));
      }
      outs.push(await pdfOut(`${base(f.name)}-rotated.pdf`, doc));
    }
    return outs;
  },

  async remove([f], { pages = "" }) {
    const doc = await load(f);
    const n = doc.getPageCount();
    if (!String(pages).trim()) throw new Error("Enter the pages to remove, e.g. 2, 5-7");
    const del = parsePages(pages, n);
    if (del.length >= n) throw new Error("That would remove every page");
    del.reverse().forEach(i => doc.removePage(i));
    return [await pdfOut(`${base(f.name)}-edited.pdf`, doc)];
  },

  // images arrive as PNG/JPEG (the page converts anything else first)
  async images(files, { pageSize = "fit" }) {
    const doc = await PDFDocument.create();
    const A4 = [595.28, 841.89], margin = 24;
    for (const f of files) {
      const img = f.type === "image/png" ? await doc.embedPng(f.data) : await doc.embedJpg(f.data);
      if (pageSize === "a4") {
        const [W, H] = img.width > img.height ? [A4[1], A4[0]] : A4;
        const s = Math.min((W - 2 * margin) / img.width, (H - 2 * margin) / img.height, 1);
        const page = doc.addPage([W, H]);
        page.drawImage(img, { x: (W - img.width * s) / 2, y: (H - img.height * s) / 2, width: img.width * s, height: img.height * s });
      } else {
        doc.addPage([img.width, img.height]).drawImage(img, { x: 0, y: 0, width: img.width, height: img.height });
      }
    }
    return [await pdfOut(files.length === 1 ? `${base(files[0].name)}.pdf` : "images.pdf", doc)];
  },

  // lossless: rebuild object streams and recompress (does not downsample images)
  async compress(files) {
    const outs = [];
    for (const f of files) {
      const q = await qpdfModule(); // fresh instance per file: emscripten programs are single-run
      q.FS.writeFile("/in.pdf", new Uint8Array(f.data));
      let rc;
      try { rc = q.callMain(["/in.pdf", "--object-streams=generate", "--compress-streams=y", "--recompress-flate", "--compression-level=9", "/out.pdf"]); }
      catch (e) { rc = e?.status ?? 2; }
      if (rc !== 0 && rc !== 3) throw new Error(`Couldn't compress ${f.name} (qpdf exit ${rc})`);
      const data = q.FS.readFile("/out.pdf");
      const smaller = data.byteLength < f.data.byteLength * 0.99; // ignore gains under 1%
      outs.push({ name: `${base(f.name)}-compressed.pdf`, type: "application/pdf", data: smaller ? data : new Uint8Array(f.data),
        note: smaller ? `${Math.round(100 - (100 * data.byteLength) / f.data.byteLength)}% smaller` : "already optimal (kept original)" });
    }
    return outs;
  },


  // text watermark rendered as PNG on the page (works for any language), centered and rotated on every page
  async watermark(files, { png, opacity = 0.18, size = "0.6", angle = 45, pages = "" }) {
    const outs = [];
    for (const f of files) {
      const doc = await load(f);
      const img = await doc.embedPng(png);
      const th = (Number(angle) * Math.PI) / 180;
      for (const i of parsePages(pages, doc.getPageCount())) {
        const p = doc.getPage(i);
        const { width: W, height: H } = p.getSize();
        const w = Math.hypot(W, H) * Number(size) * (Math.abs(Math.sin(th)) > 0.5 ? 0.8 : 1);
        const h = (w * img.height) / img.width;
        const cx = W / 2, cy = H / 2;
        const x = cx - ((w / 2) * Math.cos(th) - (h / 2) * Math.sin(th));
        const y = cy - ((w / 2) * Math.sin(th) + (h / 2) * Math.cos(th));
        p.drawImage(img, { x, y, width: w, height: h, rotate: degrees(Number(angle)), opacity: Number(opacity) });
      }
      outs.push(await pdfOut(`${base(f.name)}-watermarked.pdf`, doc));
    }
    return outs;
  },

  async pageNumbers(files, { position = "bottom-center", format = "n", start = 1, size = 11, skipFirst = "no" }) {
    const outs = [];
    for (const f of files) {
      const doc = await load(f);
      const font = await doc.embedFont(StandardFonts.Helvetica);
      const n = doc.getPageCount(), first = skipFirst === "yes" ? 1 : 0;
      for (let i = first; i < n; i++) {
        const p = doc.getPage(i);
        const from = Number.isFinite(parseInt(start)) ? parseInt(start) : 1;   // an empty "Start at" means 1
        const num = from + i - first, total = from + n - 1 - first;
        const label = format === "n" ? `${num}` : format === "nofN" ? `${num} / ${total}` : `Page ${num} of ${total}`;
        const fs = Number(size), tw = font.widthOfTextAtSize(label, fs);
        const { width: W, height: H } = p.getSize();
        const [v, h] = position.split("-"), m = 28;
        const x = h === "left" ? m : h === "right" ? W - m - tw : (W - tw) / 2;
        const y = v === "top" ? H - m - fs : m;
        p.drawText(label, { x, y, size: fs, font, color: rgb(0.2, 0.2, 0.2) });
      }
      outs.push(await pdfOut(`${base(f.name)}-numbered.pdf`, doc));
    }
    return outs;
  },

  async crop(files, { top = 10, bottom = 10, left = 10, right = 10, pages = "" }) {
    const outs = [];
    for (const f of files) {
      const doc = await load(f);
      for (const i of parsePages(pages, doc.getPageCount())) {
        const p = doc.getPage(i), b = p.getCropBox();
        const [t, bo, l, r] = [top, bottom, left, right].map(v => Number(v) * MM);
        if (l + r >= b.width || t + bo >= b.height) throw new Error(`Margins are larger than page ${i + 1}`);
        p.setCropBox(b.x + l, b.y + bo, b.width - l - r, b.height - t - bo);
      }
      outs.push(await pdfOut(`${base(f.name)}-cropped.pdf`, doc));
    }
    return outs;
  },

  async protect(files, { password = "", ownerPassword = "", allowPrint = "full", allowCopy = "y" }) {
    if (!password) throw new Error("Choose a password");
    const outs = [];
    for (const f of files) {
      const { rc, data } = await runQpdf(f.data, ["IN", "--encrypt", password, ownerPassword || password + "-owner", "256",
        `--print=${allowPrint}`, `--extract=${allowCopy}`, "--", "OUT"]);
      if ((rc !== 0 && rc !== 3) || !data) throw new Error(`Couldn't protect ${f.name}`);
      outs.push({ name: `${base(f.name)}-protected.pdf`, type: "application/pdf", data, note: "AES-256" });
    }
    return outs;
  },

  async unlock(files, { password = "" }) {
    const outs = [];
    for (const f of files) {
      const { rc, data } = await runQpdf(f.data, ["--password=" + password, "--decrypt", "IN", "OUT"]);
      if ((rc !== 0 && rc !== 3) || !data) throw new Error(password ? `Wrong password for ${f.name}` : `${f.name} needs its password`);
      outs.push({ name: `${base(f.name)}-unlocked.pdf`, type: "application/pdf", data });
    }
    return outs;
  },

  // qpdf first; if it gives up, rebuild with pdf-lib, which parses objects one by one and ignores a broken xref table
  async repair(files) {
    const outs = [];
    for (const f of files) {
      const { rc, data } = await runQpdf(f.data, ["IN", "OUT"]);
      if (data && (rc === 0 || rc === 3)) {
        outs.push({ name: `${base(f.name)}-repaired.pdf`, type: "application/pdf", data, note: rc === 3 ? "problems found and fixed" : "no problems found" });
        continue;
      }
      let doc;
      try { doc = await PDFDocument.load(f.data, { ignoreEncryption: true, throwOnInvalidObject: false, updateMetadata: false }); }
      catch { throw new Error(`Couldn't recover ${f.name}: the file is too damaged`); }
      if (!doc.getPageCount()) throw new Error(`Couldn't recover any pages from ${f.name}`);
      outs.push({ name: `${base(f.name)}-repaired.pdf`, type: "application/pdf", data: await doc.save(),
        note: `rebuilt · ${doc.getPageCount()} page${doc.getPageCount() > 1 ? "s" : ""} recovered` });
    }
    return outs;
  },

  // order: [{ page: 0-based index, rotate: degrees }]
  async organize([f], { order }) {
    if (!order?.length) throw new Error("No pages left");
    const src = await load(f), out = await PDFDocument.create();
    const copied = await out.copyPages(src, order.map(o => o.page));
    copied.forEach((p, i) => {
      if (order[i].rotate) p.setRotation(degrees((p.getRotation().angle + order[i].rotate) % 360));
      out.addPage(p);
    });
    return [await pdfOut(`${base(f.name)}-organized.pdf`, out)];
  },

  // signature PNG placed at x,y (fractions from the top-left) with width w (fraction of page width)
  async sign([f], { png, page = 0, x = 0.6, y = 0.85, w = 0.3 }) {
    const doc = await load(f);
    const img = await doc.embedPng(png);
    const p = doc.getPage(Number(page));
    const { width: W, height: H } = p.getSize();
    const iw = W * Number(w), ih = (iw * img.height) / img.width;
    p.drawImage(img, { x: W * Number(x) - iw / 2, y: H - H * Number(y) - ih / 2, width: iw, height: ih });
    return [await pdfOut(`${base(f.name)}-signed.pdf`, doc)];
  },

  // Edit: items placed on the page as shown (fractions, top-left origin). flat = pages to replace by an image
  // (rendered by the page with the redaction boxes burnt in), so redacted text is gone from the file, not hidden.
  async edit([f], { items = [], flat = {} }) {
    if (!items.length && !Object.keys(flat).length) throw new Error("Add something to the page first: text, a highlight, a box, an image or a line.");
    const src = await load(f);
    let doc = src;
    const flatPages = new Set(Object.keys(flat).map(Number));
    if (flatPages.size) {
      // a fresh document: copyPages brings only what the kept pages use, so the redacted page's text and fonts are not written
      doc = await PDFDocument.create();
      const keep = src.getPageIndices().filter(i => !flatPages.has(i));
      const copied = await doc.copyPages(src, keep);
      for (const i of src.getPageIndices()) {
        if (flatPages.has(i)) {
          const { jpg, w, h } = flat[i];
          const p = doc.addPage([w, h]);
          p.drawImage(await doc.embedJpg(jpg), { x: 0, y: 0, width: w, height: h });
        } else doc.addPage(copied[keep.indexOf(i)]);
      }
    }
    const hex = c => rgb(parseInt(c.slice(1, 3), 16) / 255, parseInt(c.slice(3, 5), 16) / 255, parseInt(c.slice(5, 7), 16) / 255);
    let helv = null, uni = null;
    const fontFor = async t => /[^\x20-\x7E\xA0-\xFF\n]/.test(t) ? (uni ??= await unicodeFont(doc)) : (helv ??= await doc.embedFont(StandardFonts.Helvetica));
    for (const it of items) {
      const p = doc.getPage(Number(it.page));
      if (!p) throw new Error(`There is no page ${Number(it.page) + 1}`);
      const v = viewOf(p);
      if (it.type === "text") {
        const font = await fontFor(it.text), size = Number(it.size) || 12;
        it.text.split("\n").forEach((line, k) => {
          const shown = it.rtl ? visualOrder(line) : line;
          const w = font.widthOfTextAtSize(shown, size);
          const left = it.x * v.vw - (it.rtl ? w : 0), base = it.y * v.vh + size * (0.125 + 0.82) + k * size * 1.25;
          p.drawText(shown, { ...v.at(left, base), size, font, color: hex(it.color || "#111827"), rotate: v.rot });
        });
      } else if (it.type === "line") {
        p.drawLine({ start: v.at(it.x * v.vw, it.y * v.vh), end: v.at(it.x2 * v.vw, it.y2 * v.vh), thickness: 1.5, color: hex(it.color || "#111827") });
      } else {
        // boxes and images: drawn from their bottom-left corner as shown, turned with the page
        const box = { ...v.at(it.x * v.vw, (it.y + it.h) * v.vh), width: it.w * v.vw, height: it.h * v.vh, rotate: v.rot };
        if (it.type === "highlight") p.drawRectangle({ ...box, color: rgb(1, 0.87, 0.2), opacity: 0.4, blendMode: "Multiply" });
        else if (it.type === "whiteout") p.drawRectangle({ ...box, color: rgb(1, 1, 1) });
        else if (it.type === "image") p.drawImage(await doc.embedPng(it.png), box);
      }
    }
    return [await pdfOut(`${base(f.name)}-edited.pdf`, doc)];
  },

  async formFields([f]) {
    const doc = await load(f);
    const fields = doc.getForm().getFields().map(fl => {
      const type = fieldType(fl);
      const o = { name: fl.getName(), type };
      try {
        if (type === "text") o.value = fl.getText() || "";
        else if (type === "checkbox") o.value = fl.isChecked();
        else if (type === "dropdown" || type === "list") { o.options = fl.getOptions(); o.value = fl.getSelected()[0] || ""; }
        else if (type === "radio") { o.options = fl.getOptions(); o.value = fl.getSelected() || ""; }
      } catch {}
      return o;
    });
    return [{ name: "fields.json", type: "application/json", data: new TextEncoder().encode(JSON.stringify(fields)) }];
  },

  async fillForm([f], { values = {}, flatten = "no" }) {
    const doc = await load(f), form = doc.getForm();
    if (!form.getFields().length) throw new Error("This PDF has no form fields to fill.");
    // the standard PDF fonts only cover Western letters: Hebrew (and other scripts) need an embedded font
    const font = Object.values(values).some(v => typeof v === "string" && /[^\x00-\xFF]/.test(v)) ? await unicodeFont(doc) : null;
    for (const [name, v] of Object.entries(values)) {
      const fl = form.getFieldMaybe(name);
      if (!fl) continue;
      const type = fieldType(fl);
      // a multi-line box with "auto" font size (Acrobat's default, size 0) or a size too big for the answer makes
      // pdf-lib draw one giant line: use a size at which every line of the answer fits in the box
      if (type === "text" && fl.isMultiline()) {
        const box = fl.acroField.getWidgets()[0]?.getRectangle();
        const lines = Math.max(1, String(v).split("\n").length);
        const size = Number(/([\d.]+)\s+Tf/.exec(fl.acroField.getDefaultAppearance() || "")?.[1] || 0);
        if (box && (!size || size * lines * 1.3 > box.height)) fl.setFontSize(Math.max(6, Math.min(12, Math.floor(box.height / (lines * 1.3)))));
      }
      if (type === "text" && font && /[^\x00-\xFF]/.test(String(v))) {
        // the appearance is drawn left to right, so it gets the visual order; the field keeps the real text
        fl.setText(visualOrder(String(v)));
        if (/[\u0590-\u05FF]/.test(String(v))) fl.setAlignment(TextAlignment.Right);
        fl.updateAppearances(font);
        fl.acroField.setValue(PDFHexString.fromText(String(v)));
      }
      else if (type === "text") fl.setText(String(v));
      else if (type === "checkbox") v ? fl.check() : fl.uncheck();
      else if (["dropdown", "list", "radio"].includes(type) && v) fl.select(String(v));
    }
    if (flatten === "yes") form.flatten();
    return [await pdfOut(`${base(f.name)}-filled.pdf`, doc)];
  },

  // lossy: re-encode embedded JPEG photos smaller (text and vectors untouched)
  async shrinkImages(files, { maxSide = 1600, quality = 0.7 }) {
    const outs = [];
    for (const f of files) {
      const doc = await load(f);
      let changed = 0, seen = 0;
      for (const [ref, obj] of doc.context.enumerateIndirectObjects()) {
        if (!(obj instanceof PDFRawStream)) continue;
        const d = obj.dict;
        if (d.get(PDFName.of("Subtype"))?.toString() !== "/Image") continue;
        const filter = d.get(PDFName.of("Filter"))?.toString() || "";
        const cs = d.get(PDFName.of("ColorSpace"))?.toString() || "";
        if (!filter.includes("DCTDecode") || /CMYK|Separation|DeviceN/.test(cs)) continue;
        seen++;
        try {
          const bmp = await createImageBitmap(new Blob([obj.contents], { type: "image/jpeg" }));
          const s = Math.min(1, Number(maxSide) / Math.max(bmp.width, bmp.height));
          const w = Math.max(1, Math.round(bmp.width * s)), h = Math.max(1, Math.round(bmp.height * s));
          const c = new OffscreenCanvas(w, h); c.getContext("2d").drawImage(bmp, 0, 0, w, h); bmp.close();
          const jpg = new Uint8Array(await (await c.convertToBlob({ type: "image/jpeg", quality: Number(quality) })).arrayBuffer());
          if (jpg.byteLength >= obj.contents.byteLength) continue;
          const nd = d.clone(doc.context);
          nd.set(PDFName.of("Width"), PDFNumber.of(w)); nd.set(PDFName.of("Height"), PDFNumber.of(h));
          nd.set(PDFName.of("ColorSpace"), PDFName.of("DeviceRGB")); nd.set(PDFName.of("BitsPerComponent"), PDFNumber.of(8));
          nd.set(PDFName.of("Filter"), PDFName.of("DCTDecode")); nd.delete(PDFName.of("DecodeParms")); nd.delete(PDFName.of("Decode"));
          nd.set(PDFName.of("Length"), PDFNumber.of(jpg.byteLength));
          doc.context.assign(ref, PDFRawStream.of(nd, jpg));
          changed++;
        } catch {}
      }
      const data = await doc.save({ useObjectStreams: true });
      const pct = Math.round(100 - (100 * data.byteLength) / f.data.byteLength);
      outs.push({ name: `${base(f.name)}-smaller.pdf`, type: "application/pdf", data: pct > 0 ? data : new Uint8Array(f.data),
        note: pct > 0 ? `${pct}% smaller · ${changed}/${seen} photos resized` : seen ? "photos already small (kept original)" : "no photos to shrink (kept original)" });
    }
    return outs;
  },

  async info([f]) { const d = await load(f); return [{ name: "info", type: "application/json", data: new TextEncoder().encode(JSON.stringify({ pages: d.getPageCount() })) }]; },

  // load the WASM up front so nothing is fetched once the user adds files
  async warm() { await qpdfModule(); return []; },
};

onmessage = async ({ data: { id, op, files = [], opts = {} } }) => {
  try {
    const out = await ops[op](files, opts);
    postMessage({ id, ok: true, out }, out.map(o => o.data.buffer));
  } catch (e) { postMessage({ id, ok: false, error: e?.message || String(e) }); }
};
