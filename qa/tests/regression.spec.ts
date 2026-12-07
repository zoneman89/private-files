// Confirmed app bugs (see qa/FINDINGS.md). Each test fails until its bug is fixed; then it stays as a guard.
import { test, expect, makePdf, pdf, pdfText, asIn, fixture, NOISE, type Out, type App, type FileIn } from "../lib";
import { test as base, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { PDFDocument } from "pdf-lib";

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
