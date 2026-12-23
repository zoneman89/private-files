// Confirmed app bugs (see qa/FINDINGS.md). Each test fails until its bug is fixed; then it stays as a guard.
import { test, expect, makePdf, pdf, pdfText, asIn, fixture, unzip, imageInfo, NOISE, type Out, type App, type FileIn } from "../lib";
import { test as base, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { PDFDocument, PDFName, degrees } from "pdf-lib";
import zlib from "node:zlib";

const OWNER_AES = fixture("owner-only.pdf", "application/pdf");      // opens without a password, AES-256 owner restrictions
const OWNER_RC4 = fixture("owner-only-rc4.pdf", "application/pdf");  // the same with RC4-128, no object streams (older, very common)

// bounding box of the red pixels of an image (fractions of width/height)
const redBox = (app: App, o: Out) => app.page.evaluate(async ({ b64, type }) => {
  const bmp = await createImageBitmap(new Blob([Uint8Array.from(atob(b64), c => c.charCodeAt(0))], { type }));
  const c = new OffscreenCanvas(bmp.width, bmp.height), g = c.getContext("2d")!; g.drawImage(bmp, 0, 0);
  const { data: d, width: W, height: H } = g.getImageData(0, 0, bmp.width, bmp.height);
  let x0 = W, y0 = H, x1 = 0, y1 = 0;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const i = (y * W + x) * 4; if (d[i] > 180 && d[i + 1] < 90) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); } }
  return { w: (x1 - x0) / W, h: (y1 - y0) / H, top: y0 / H };
}, { b64: o.data.toString("base64"), type: o.type });

// font size (pt) of every text item on page 1
async function textSizes(buf: Uint8Array) {
  const pdfjs: any = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const task = pdfjs.getDocument({ data: new Uint8Array(buf), isEvalSupported: false, useSystemFonts: false, verbosity: 0 });
  const doc = await task.promise;
  const items = (await (await doc.getPage(1)).getTextContent()).items.map((i: any) => ({ str: i.str, size: Math.hypot(i.transform[0], i.transform[1]) }));
  await task.destroy();
  return items as { str: string; size: number }[];
}

test.describe("restricted PDFs (owner password only)", () => {
  for (const [tool, opts] of [["rotate", { angle: "90" }], ["watermark", { text: "COPY" }], ["numbers", {}], ["split", { mode: "each" }], ["crop", {}]] as const) {
    test(`owner-password PDF (AES-256): ${tool} works and keeps the text`, async ({ app }) => {
      const [o] = await app.ok(tool, [OWNER_AES], opts);
      expect((await pdfText(o.data))[0]).toContain("Restricted page 1 of 3");
    });
  }
  test("owner-password PDF (AES-256): merge works and keeps the text", async ({ app }) => {
    const [o] = await app.ok("merge", [OWNER_AES, await makePdf(1)]);
    const t = await pdfText(o.data);
    expect(t[0]).toContain("Restricted page 1 of 3");
    expect(t[3]).toContain("Page 1 of 1");
  });
  for (const [tool, opts] of [["rotate", { angle: "90" }], ["watermark", { text: "COPY" }], ["numbers", {}]] as const) {
    test(`owner-password PDF (RC4): ${tool} output opens without a password and keeps the text`, async ({ app }) => {
      const [o] = await app.ok(tool, [OWNER_RC4], opts);
      expect((await pdfText(o.data).catch(e => [String(e)]))[0]).toContain("Restricted page 1 of 3");
    });
  }
  test("owner-password PDF (RC4): merge does not produce blank pages", async ({ app }) => {
    const [o] = await app.ok("merge", [OWNER_RC4, await makePdf(1)]);
    expect((await pdfText(o.data))[0]).toContain("Restricted page 1 of 3");
  });
});

test.describe("images → PDF", () => {
  for (const pageSize of ["fit", "a4"]) {
    test(`EXIF-rotated portrait photo → PDF stays upright (${pageSize})`, async ({ app }) => {
      // pixels stored landscape with EXIF Orientation=6; the red bar is the TOP of the photo as a phone shows it
      const [p] = await app.ok("images", [fixture("portrait-exif.jpg", "image/jpeg")], { pageSize });
      if (pageSize === "fit") { const { width, height } = (await pdf(p.data)).sizes[0]; expect(height, `page is ${width}×${height}`).toBeGreaterThan(width); }
      const [img] = await app.ok("pdf2img", [asIn(p)], { format: "image/png", dpi: "72" });
      const bar = await redBox(app, img);
      expect(bar.w, `red bar should run across the top of the photo, got ${JSON.stringify(bar)}`).toBeGreaterThan(bar.h * 2);
    });
  }
});

test.describe("fill form", () => {
  test("fill: multi-line field with automatic font size shows every line at a readable size", async ({ app }) => {
    // radio-form.pdf "notes": multi-line, 400×120 pt, font size 0 (= auto, the Acrobat default)
    const [o] = await app.ok("fill", [fixture("radio-form.pdf", "application/pdf")], { flatten: "yes" }, [["set", "notes", "Line one\nLine two\nLine three"]]);
    const items = (await textSizes(o.data)).filter(i => /Line/.test(i.str));
    expect(items.length).toBeGreaterThan(0);
    for (const i of items) expect(i.size, `"${i.str}" drawn at ${i.size.toFixed(0)} pt in a 120 pt box with 3 lines`).toBeLessThanOrEqual(36);
  });
  test("fill: multi-line Hebrew answer keeps its line order", async ({ app }) => {
    const d = await PDFDocument.load(readFileSync(new URL("../fixtures/radio-form.pdf", import.meta.url)));
    d.getForm().getTextField("notes").setFontSize(14);
    const [o] = await app.ok("fill", [{ name: "f.pdf", type: "application/pdf", data: await d.save() }], { flatten: "yes" }, [["set", "notes", "אחת\nשתיים"]]);
    const t = (await pdfText(o.data))[0];
    expect(t.indexOf("אחת"), t).toBeGreaterThanOrEqual(0);
    expect(t.indexOf("אחת"), `first line must come first: ${t}`).toBeLessThan(t.indexOf("שתיים"));
  });
});

test.describe("small things", () => {
  test("extract: wrong or missing ZIP password says 'password', not libarchive's 'passphrase … entry'", async ({ app }) => {
    const zip = fixture("secret.zip", "application/zip");
    expect(await app.fails("extract", [zip], { password: "nope" })).toMatch(/wrong password|password is wrong|incorrect password/i);
    expect(await app.fails("extract", [zip], {})).toMatch(/password/i);
  });
  test("page numbers: an empty 'Start at' field numbers from 1, not 0", async ({ app }) => {
    const [o] = await app.ok("numbers", [await makePdf(2)], { start: "", format: "n" });
    const t = await pdfText(o.data);
    expect(t[0].trim().split(/\s+/).at(-1)).toBe("1");
  });
});

// the real interface
const ui = base.extend<{ errors: string[] }>({
  errors: async ({ page }, use) => {
    const errors: string[] = [];
    page.on("console", m => { if (m.type() === "error" && !NOISE.some(r => r.test(m.text()))) errors.push(m.text()); });
    page.on("pageerror", e => errors.push(`uncaught: ${e.message}`));
    await use(errors);
    expect(errors, "console errors / uncaught exceptions").toEqual([]);
  },
});
async function drop(page: Page, files: FileIn[]) {
  const dt = await page.evaluateHandle(fs => {
    const dt = new DataTransfer();
    for (const f of fs) dt.items.add(new File([Uint8Array.from(atob(f.b64), c => c.charCodeAt(0))], f.name, { type: f.type }));
    return dt;
  }, files.map(f => ({ name: f.name, type: f.type || "", b64: Buffer.from(f.data).toString("base64") })));
  for (const ev of ["dragenter", "dragover", "drop"]) await page.getByText("Drop files here").dispatchEvent(ev, { dataTransfer: dt });
}
ui("drop two PDFs onto a one-file tool: one is kept, no 'wrong file type' message", async ({ page, errors }) => {
  await page.goto("/");
  await page.waitForFunction(() => navigator.serviceWorker.controller, null, { timeout: 30_000 });
  await page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: "Split PDF", exact: true }).click();
  await drop(page, [{ ...(await makePdf(2)), name: "a.pdf" }, { ...(await makePdf(3)), name: "b.pdf" }]);
  const status = (await page.locator("#status").textContent()) || "";
  expect(status, "two valid PDFs are not the wrong file type").not.toMatch(/Not a file .* can use/);
  // either the first PDF is kept, or the message says this tool takes one file
  if (!/one file/i.test(status)) await expect(page.getByRole("list", { name: "Files" }).getByRole("listitem")).toHaveCount(1);
});

// ---------- found 2026-12-23
const text = (name: string, s: string, type = "text/csv"): FileIn => ({ name, type, data: new TextEncoder().encode(s) });
const CLIENTS = text("clients.csv", "\ufeffשם,עיר,סכום\r\nדנה לוי,חיפה,120\r\nיוסי כהן,אילת,75\r\n");
const turnedPdf = async (deg: number, crop = false): Promise<FileIn> => {
  const d = await PDFDocument.load((await makePdf(1)).data), p = d.getPage(0);
  if (deg) p.setRotation(degrees(deg));
  if (crop) p.setCropBox(0, 442, 595, 400);          // only the top part of the page is shown
  return { name: `turned-${deg}.pdf`, type: "application/pdf", data: await d.save() };
};
// centre and size of the blue ink on a rendered page (fractions / pixels)
const blueInk = async (app: App, o: Out) => {
  const [png] = await app.ok("pdf2img", [asIn(o)], { format: "image/png", dpi: "72" });
  return app.page.evaluate(async b64 => {
    const bmp = await createImageBitmap(new Blob([Uint8Array.from(atob(b64), c => c.charCodeAt(0))], { type: "image/png" }));
    const c = new OffscreenCanvas(bmp.width, bmp.height), g = c.getContext("2d")!; g.drawImage(bmp, 0, 0);
    const { data: d, width: W, height: H } = g.getImageData(0, 0, bmp.width, bmp.height);
    let x0 = W, y0 = H, x1 = -1, y1 = -1;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const i = (y * W + x) * 4; if (d[i + 2] - d[i] > 50) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); } }
    return x1 < 0 ? null : { x: (x0 + x1) / 2 / W, y: (y0 + y1) / 2 / H, w: x1 - x0, h: y1 - y0 };
  }, png.data.toString("base64"));
};

test.describe("CSV as input", () => {
  test("CSV → Excel keeps the rows", async ({ app }) => {
    const [x] = await app.ok("docconv", [CLIENTS], { to: "xlsx" });
    const parts = Object.entries(unzip(x.data)).filter(([k]) => /sharedStrings|sheet1\.xml$/.test(k)).map(([, v]) => Buffer.from(v).toString("utf8")).join("");
    expect(parts).toContain("דנה לוי");
    expect(parts).toContain("120");
  });
  test("CSV → PDF shows the rows", async ({ app }) => {
    const [p] = await app.ok("office", [CLIENTS]);
    expect((await pdfText(p.data)).join(" ")).toContain("120");
  });
});

for (const [tool, opts] of [["convert", { format: "image/jpeg" }], ["images", {}]] as const)
  test(`iPhone HEIC photo: ${tool} works`, async ({ app }) => {
    const [o] = await app.ok(tool, [fixture("photo.heic", "image/heic")], opts);
    expect(o.name).toBe(tool === "convert" ? "photo.jpg" : "photo.pdf");
  });

test("remove pages: the removed page's content is not left inside the file", async ({ app }) => {
  const secret = await app.image("SECRET", { w: 800, h: 1000, type: "image/jpeg" });
  const d = await PDFDocument.create();
  d.addPage().drawText("keep");
  d.addPage().drawImage(await d.embedJpg(secret.data), { x: 0, y: 0, width: 500, height: 625 });
  const [o] = await app.ok("remove", [{ name: "s.pdf", type: "application/pdf", data: await d.save() }], { pages: "2" });
  expect((await pdf(o.data)).pages).toBe(1);
  expect(o.data.includes(Buffer.from(secret.data).subarray(0, 4000)), "the removed photo is still in the file").toBe(false);
});

test.describe("pages that are turned or cropped", () => {
  for (const [deg, crop] of [[90, false], [180, false], [270, false], [0, true]] as const)
    test(`sign: signature lands where clicked, upright (turned ${deg}°${crop ? ", cropped" : ""})`, async ({ app }) => {
      const [o] = await app.ok("sign", [await turnedPdf(deg, crop)], {}, [["draw"], ["set", 0, 0.3, 0.7]]);
      const b = await blueInk(app, o);
      expect(b, "signature is visible").not.toBeNull();
      expect(Math.abs(b!.x - 0.3)).toBeLessThan(0.05);
      expect(Math.abs(b!.y - 0.7)).toBeLessThan(0.05);
      expect(b!.w).toBeGreaterThan(b!.h);
    });
  for (const [deg, crop] of [[90, false], [180, false], [0, true]] as const)
    test(`page numbers: at the bottom as shown (turned ${deg}°${crop ? ", cropped" : ""})`, async ({ app }) => {
      const [o] = await app.ok("numbers", [await turnedPdf(deg, crop)], { format: "page" });
      const pdfjs: any = await import("pdfjs-dist/legacy/build/pdf.mjs");
      const task = pdfjs.getDocument({ data: new Uint8Array(o.data), isEvalSupported: false, verbosity: 0 });
      const page = await (await task.promise).getPage(1), vp = page.getViewport({ scale: 1 });
      const it = (await page.getTextContent()).items.find((i: any) => i.str === "Page 1 of 1");
      expect(it, "number is inside the visible page").toBeTruthy();
      const [x, y] = vp.convertToViewportPoint(it.transform[4], it.transform[5]);
      await task.destroy();
      expect(Math.abs(x + 30 - vp.width / 2)).toBeLessThan(25);
      expect(y).toBeGreaterThan(vp.height - 45);
    });
  test("watermark: a horizontal watermark reads horizontally on a turned page", async ({ app }) => {
    const [o] = await app.ok("watermark", [await turnedPdf(90)], { text: "COPY", angle: "0", opacity: "0.5", color: "#2563eb" });
    const b = await blueInk(app, o);
    expect(b!.w).toBeGreaterThan(b!.h);
  });
  test("crop: 'Top' trims the top as shown", async ({ app }) => {
    const [o] = await app.ok("crop", [await turnedPdf(90)], { top: "50", bottom: "0", left: "0", right: "0" });
    const [png] = await app.ok("pdf2img", [asIn(o)], { format: "image/png", dpi: "72" });
    const { width, height } = imageInfo(png.data);
    expect([width, Math.abs(height - 453) < 3]).toEqual([842, true]);
  });
});

test.describe("text in other alphabets", () => {
  // a letter the font lacks is drawn as an empty box, and a viewer reads nothing back for it
  for (const [lang, s] of [["Russian", "Согласовано"], ["Arabic", "تمت الموافقة"]] as const) {
    test(`edit: ${lang} text is readable, not empty boxes`, async ({ app }) => {
      const r = await app.run("edit", [await makePdf(1)], {}, [["add", { type: "text", page: 0, x: 0.5, y: 0.5, text: s, size: 24, color: "#1e3a8a" }]]);
      if (r.kind === "error") { expect(r.status, "a refusal must be human").not.toMatch(/WinAnsi|undefined/); return; }
      const got = (await pdfText(r.outputs[0].data))[0].normalize("NFKC");
      expect([...s.replace(/\s/g, "")].filter(c => got.includes(c)).length).toBeGreaterThan(s.length / 2);
    });
  }
});

test("fill: a dropdown with Hebrew choices can be filled", async ({ app }) => {
  const d = await PDFDocument.create(), dd = d.getForm().createDropdown("city");
  dd.addToPage(d.addPage(), { x: 60, y: 600, width: 200, height: 24 });
  dd.setOptions(["חיפה", "תל אביב"]);
  const [o] = await app.ok("fill", [{ name: "f.pdf", type: "application/pdf", data: await d.save({ updateFieldAppearances: false }) }], {}, [["set", "city", "חיפה"]]);
  expect((await pdf(o.data)).values.city).toBe("חיפה");
});
test("fill: an answer longer than the field allows is explained in plain words", async ({ app }) => {
  const d = await PDFDocument.create(), t = d.getForm().createTextField("id");
  t.setMaxLength(9); t.addToPage(d.addPage(), { x: 60, y: 600, width: 200, height: 24 });
  const r = await app.run("fill", [{ name: "f.pdf", type: "application/pdf", data: await d.save() }], {}, [["set", "id", "0123456789"]]);
  expect(r.status).not.toMatch(/Attempted to set|maxLength=/);
});

for (const pw of ["-secret1", "@home"])
  test(`protect: a password that starts with "${pw[0]}" works`, async ({ app }) => {
    const [p] = await app.ok("protect", [await makePdf(1)], { password: pw });
    const [u] = await app.ok("unlock", [asIn(p)], { password: pw });
    expect((await pdfText(u.data))[0]).toContain("quick");
  });

test("trim: a start after the end of the video is refused", async ({ app }) => {
  const msg = await app.fails("vtrim", [await app.video(2, { audio: false })], { start: "0:05" });
  expect(msg).toBeTruthy();
});

test("a password-protected PDF gets the same clear message in every tool", async ({ app }) => {
  const [p] = await app.ok("protect", [await makePdf(1)], { password: "abc" });
  for (const [tool, opts] of [["pdf2img", {}], ["pdf2word", {}], ["repair", {}], ["compress", { mode: "lossless" }], ["protect", { password: "x" }]] as const) {
    const r = await app.run(tool, [asIn(p)], opts as Record<string, string>);
    expect.soft(r.status, tool).toMatch(/password-protected/);
  }
});

test("resize: a long thin picture or a negative size does not show a raw canvas error", async ({ app }) => {
  for (const [w, h, maxSide] of [[4000, 6, "200"], [300, 200, "-5"]] as const) {
    const r = await app.run("convert", [await app.image("x", { w, h })], { maxSide });
    expect.soft(r.status).not.toMatch(/OffscreenCanvas/);
  }
});

// ---------- found while fixing the 2026-12-23 bugs: other ways a page that was left out could stay in the file
// page 1 links to page 2, both share one list of images, and page 2 has a form field and a bookmark-free secret photo
const entangled = async (app: App) => {
  const photo = await app.image("SECRET", { w: 600, h: 400, type: "image/jpeg" });
  const d = await PDFDocument.create(), a = d.addPage(), b = d.addPage(), form = d.getForm();
  b.drawText("TOPSECRET", { x: 50, y: 700 });
  b.drawImage(await d.embedJpg(photo.data), { x: 0, y: 0, width: 300, height: 200 });
  a.node.set(PDFName.of("Resources"), b.node.Resources()!);   // the same list, so it names the photo too
  a.drawText("keep me", { x: 50, y: 700 });
  const kept = form.createTextField("kept"); kept.setText("visible answer"); kept.addToPage(a, { x: 50, y: 500, width: 200, height: 20 });
  const gone = form.createTextField("gone"); gone.setText("HIDDENANSWER"); gone.addToPage(b, { x: 50, y: 500, width: 200, height: 20 });
  const link = d.context.register(d.context.obj({ Type: "Annot", Subtype: "Link", Rect: [50, 690, 120, 715], Border: [0, 0, 0], Dest: [b.ref, "XYZ", null, null, null] }));
  a.node.addAnnot(link);
  return { file: { name: "e.pdf", type: "application/pdf", data: await d.save() } as FileIn, photo: Buffer.from(photo.data).subarray(0, 3000) };
};
// every stream and object of a PDF, unpacked, as one searchable text
const everything = async (o: Out) => {
  const d = await PDFDocument.load(o.data), parts: Buffer[] = [];
  for (const [, obj] of d.context.enumerateIndirectObjects()) {
    parts.push(Buffer.from(obj.toString(), "latin1"));
    const c = (obj as any).contents;
    if (c) { parts.push(Buffer.from(c)); try { parts.push(zlib.inflateSync(Buffer.from(c))); } catch {} }
  }
  return Buffer.concat(parts);
};
const hexOf = (s: string) => Buffer.from(s, "latin1").toString("hex").toUpperCase();
for (const [tool, opts, panel] of [
  ["remove", { pages: "2" }, undefined],
  ["split", { mode: "ranges", ranges: "1" }, undefined],
  ["edit", {}, [["add", { type: "redact", page: 1, x: 0, y: 0, w: 1, h: 1 }]]],
] as const)
  test(`${tool}: links, shared images and form fields do not keep the left-out page in the file`, async ({ app }) => {
    const { file, photo } = await entangled(app);
    const [o] = await app.ok(tool, [file], opts as any, panel as any);
    const all = await everything(o), text = all.toString("latin1");
    expect((await pdfText(o.data))[0]).toContain("keep me");
    expect(all.includes(photo), "photo").toBe(false);
    for (const s of ["TOPSECRET", "HIDDENANSWER"]) expect(text.includes(s) || text.toUpperCase().includes(hexOf(s)), s).toBe(false);
    if (tool === "remove") expect((await pdf(o.data)).values).toEqual({ kept: "visible answer" });
  });

test("edit: letters no built-in font has (Chinese) are drawn, not lost", async ({ app }) => {
  const [o] = await app.ok("edit", [await makePdf(1)], {}, [["add", { type: "text", page: 0, x: 0.3, y: 0.5, text: "批准", size: 24, color: "#1e3a8a" }]]);
  const b = await blueInk(app, o);
  expect(b).not.toBeNull();
  expect(Math.abs(b!.w - 48)).toBeLessThan(8);
  expect(Math.abs(b!.x - (0.3 + 24 / 595))).toBeLessThan(0.02);
});
test("fill: Arabic and Russian answers are written; Chinese is refused in plain words", async ({ app }) => {
  for (const s of ["محمد علي", "Иван Петров"]) {
    const d = await PDFDocument.create(); d.getForm().createTextField("name").addToPage(d.addPage(), { x: 60, y: 600, width: 200, height: 24 });
    const [o] = await app.ok("fill", [{ name: "f.pdf", type: "application/pdf", data: await d.save() }], {}, [["set", "name", s]]);
    expect((await pdf(o.data)).values.name).toBe(s);
  }
  const d = await PDFDocument.create(); d.getForm().createTextField("name").addToPage(d.addPage(), { x: 60, y: 600, width: 200, height: 24 });
  const r = await app.run("fill", [{ name: "f.pdf", type: "application/pdf", data: await d.save() }], {}, [["set", "name", "批准"]]);
  expect(r.status).toMatch(/can't be written into a form/);
});
test("CSV: semicolons, quotes, old Hebrew Windows encoding, leading zeros", async ({ app }) => {
  const heb = [0xf9, 0xed];   // "שם" in windows-1255
  const bytes = Uint8Array.from([...heb, ...Buffer.from(';phone;note\r\nA;0501234567;"a;b ""c"""\r\n', "latin1")]);
  const [x] = await app.ok("docconv", [{ name: "old.csv", type: "text/csv", data: bytes }], { to: "xlsx" });
  const xml = Buffer.from(unzip(x.data)["xl/worksheets/sheet1.xml"]).toString("utf8");
  for (const s of ["שם", "0501234567", "a;b &quot;c&quot;"]) expect(xml).toContain(s);
});
// Reading the text back is not enough: a viewer can read letters whose drawing is missing or cut. Compare the ink of
// each fifth of the line with the same text drawn by the browser.
const inkMatches = (app: App, png: Buffer, s: string) => app.page.evaluate(async ([b64, s]) => {
  const shares = (g: OffscreenCanvasRenderingContext2D, W: number, H: number) => {
    const d = g.getImageData(0, 0, W, H).data, ink = (x: number, y: number) => { const i = (y * W + x) * 4; return d[i + 2] - d[i] > 50; };
    let x0 = W, x1 = -1, y0 = H, y1 = -1;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (ink(x, y)) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
    const n = Array(5).fill(0); let all = 0;
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) if (ink(x, y)) { n[Math.min(4, Math.floor((x - x0) / (x1 - x0 + 1) * 5))]++; all++; }
    return { n: n.map(v => v / all), ratio: (x1 - x0) / (y1 - y0) };
  };
  const bmp = await createImageBitmap(new Blob([Uint8Array.from(atob(b64), c => c.charCodeAt(0))]));
  const a = new OffscreenCanvas(bmp.width, bmp.height).getContext("2d")!; a.drawImage(bmp, 0, 0);
  const b = new OffscreenCanvas(1600, 200).getContext("2d")!; b.fillStyle = "#fff"; b.fillRect(0, 0, 1600, 200);
  b.font = "80px sans-serif"; b.fillStyle = "#1e3a8a"; b.direction = /[\u0590-\u06ff]/.test(s) ? "rtl" : "ltr"; b.textAlign = "center"; b.fillText(s, 800, 120);
  const p = shares(a, bmp.width, bmp.height), q = shares(b, 1600, 200);
  return { worst: Math.max(...p.n.map((v, i) => Math.abs(v - q.n[i]))), stretch: p.ratio / q.ratio };
}, [png.toString("base64"), s] as const);
for (const s of ["Согласовано", "Ελληνικά", "تمت الموافقة على الطلب", "דנה 123 (Tel Aviv)"])
  test(`edit: every letter of "${s}" is really drawn`, async ({ app }) => {
    const rtl = /[\u0590-\u06ff]/.test(s);
    const [o] = await app.ok("edit", [await makePdf(1)], {}, [["add", { type: "text", page: 0, x: rtl ? 0.9 : 0.1, y: 0.5, text: s, size: 28, color: "#1e3a8a" }]]);
    const [png] = await app.ok("pdf2img", [asIn(o)], { format: "image/png", dpi: "150" });
    const m = await inkMatches(app, png.data, s);
    expect(m.worst).toBeLessThan(0.08);
    expect(Math.abs(m.stretch - 1)).toBeLessThan(0.3);
  });
test("a file that only pretends to be HEIC is explained", async ({ app }) => {
  const msg = await app.fails("convert", [text("fake.heic", "not a photo", "image/heic")], { format: "image/jpeg" });
  expect(msg).toMatch(/not really a HEIC/);
});
