// Edit PDF: text (English, Hebrew, mixed) lands where it was placed, also on turned pages; redaction really removes
// the text from the file; highlight, white-out, image and line produce a valid PDF.
import { PDFDocument, degrees } from "pdf-lib";
import { test, expect, makePdf, pdf, pdfText, fixture } from "../lib";
import type { FileIn } from "../lib";

// where pdf.js (a viewer) shows each text run: points from the top-left of the page as displayed
async function shown(buf: Uint8Array, n = 1) {
  const pdfjs: any = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const task = pdfjs.getDocument({ data: new Uint8Array(buf), isEvalSupported: false, verbosity: 0 });
  const page = await (await task.promise).getPage(n);
  const vp = page.getViewport({ scale: 1 });
  const items = (await page.getTextContent()).items.map((i: any) => {
    const [x, y] = vp.convertToViewportPoint(i.transform[4], i.transform[5]);
    return { str: i.str as string, x, y };
  });
  await task.destroy();
  return { w: vp.width, h: vp.height, items };
}
const rotated = async (deg: number): Promise<FileIn> => {
  const d = await PDFDocument.load((await makePdf(1)).data);
  d.getPage(0).setRotation(degrees(deg));
  return { name: `turned-${deg}.pdf`, type: "application/pdf", data: await d.save() };
};
const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAEklEQVR4nGP4z8CAFWEXHbQSACj/P8Fu7N9hAAAAAElFTkSuQmCC";

test.describe("Edit PDF", () => {
  test("English text on page 2, at the clicked spot; page 1 untouched", async ({ app }) => {
    const [o] = await app.ok("edit", [await makePdf(2)], {},
      [["add", { type: "text", page: 1, x: 0.5, y: 0.5, text: "Approved by Dana", size: 14, color: "#1e3a8a" }]]);
    const t = await pdfText(o.data);
    expect(t[1]).toContain("Approved by Dana");
    expect(t[0]).not.toContain("Approved");
    const s = await shown(o.data, 2), it = s.items.find(i => i.str.includes("Approved"))!;
    expect(it.x).toBeCloseTo(s.w * 0.5, 0);
    expect(Math.abs(it.y - (s.h * 0.5 + 14 * 0.95))).toBeLessThan(3);   // baseline just under the click
    expect(o.name).toBe("doc-2p-edited.pdf");
  });

  test("Hebrew with English and numbers, ends where clicked (right-to-left)", async ({ app }) => {
    const [o] = await app.ok("edit", [await makePdf(1)], {},
      [["add", { type: "text", page: 0, x: 0.8, y: 0.3, text: "אושר ע״י דנה - Tel Aviv 2026", size: 16, color: "#111827" }]]);
    const s = await shown(o.data), line = s.items.filter(i => /[֐-׿]|Tel|2026/.test(i.str));
    const all = line.map(i => i.str).join("");
    expect(all).toContain("Tel Aviv");
    expect(all).toContain("2026");
    expect(all).toContain("אושר ע״י דנה");   // a viewer reads it back in the right order
    const rightEnd = Math.max(...line.map(i => i.x));
    expect(rightEnd).toBeLessThan(s.w * 0.8);        // the text sits to the left of the click
  });

  for (const deg of [90, 180, 270]) {
    test(`text on a page turned ${deg}° lands where clicked and reads upright`, async ({ app }) => {
      const [o] = await app.ok("edit", [await rotated(deg)], {}, [["add", { type: "text", page: 0, x: 0.25, y: 0.25, text: "TURNED", size: 12, color: "#111827" }]]);
      const s = await shown(o.data), it = s.items.find(i => i.str === "TURNED")!;
      expect(it, "text found").toBeTruthy();
      expect(Math.abs(it.x - s.w * 0.25)).toBeLessThan(3);
      expect(Math.abs(it.y - (s.h * 0.25 + 12 * 0.95))).toBeLessThan(3);
      // upright: the next character is to the right of the first, on the same line
      const pdfjs: any = await import("pdfjs-dist/legacy/build/pdf.mjs");
      const task = pdfjs.getDocument({ data: new Uint8Array(o.data), verbosity: 0 });
      const page = await (await task.promise).getPage(1);
      const run = (await page.getTextContent()).items.find((i: any) => i.str === "TURNED");
      const [a, b] = [run.transform[0], run.transform[1]];   // text direction in PDF space
      const r = ((deg % 360) + 360) % 360, dir = Math.atan2(b, a) * 180 / Math.PI;
      expect(((Math.round(dir) - r) % 360 + 360) % 360).toBe(0);
      await task.destroy();
    });
  }

  test("redact removes the text from the file, not just covers it; other pages keep their text", async ({ app }) => {
    // makePdf: "The quick brown fox…" at y=700 (14pt) on a 842pt page → about 0.152–0.17 from the top
    const [o] = await app.ok("edit", [await makePdf(2)], {}, [["add", { type: "redact", page: 0, x: 0.05, y: 0.14, w: 0.9, h: 0.04 }]]);
    const t = await pdfText(o.data);
    expect(t[0]).not.toContain("quick");
    expect(t[1]).toContain("quick");
    const info = await pdf(o.data);
    expect(info.pages).toBe(2);
    expect([info.sizes[0].width, info.sizes[0].height].map(Math.round)).toEqual([595, 842]);
    // nothing of the redacted page's text is anywhere in the file (pdf-lib writes every object it holds)
    const d = await PDFDocument.load(o.data);
    const zlib = await import("node:zlib");
    let found = 0;
    for (const [, obj] of d.context.enumerateIndirectObjects()) {
      const c = (obj as any).contents;
      if (!c) continue;
      let raw = Buffer.from(c);
      try { raw = zlib.inflateSync(raw); } catch {}
      if (raw.toString("latin1").includes("Page 1 of 2")) found++;
    }
    expect(found).toBe(0);
  });

  test("highlight, white-out, image and line together", async ({ app }) => {
    const src = await makePdf(1);
    const [o] = await app.ok("edit", [src], {}, [
      ["add", { type: "highlight", page: 0, x: 0.08, y: 0.14, w: 0.5, h: 0.03 }],
      ["add", { type: "whiteout", page: 0, x: 0.08, y: 0.08, w: 0.3, h: 0.04 }],
      ["add", { type: "image", page: 0, x: 0.6, y: 0.7, w: 0.2, h: 0.14, src: PNG }],
      ["add", { type: "line", page: 0, x: 0.1, y: 0.9, x2: 0.9, y2: 0.9, color: "#e5383b" }],
    ]);
    expect((await pdf(o.data)).pages).toBe(1);
    expect((await pdfText(o.data))[0]).toContain("quick");   // white-out and highlight do not remove text
    expect(o.data.length).toBeGreaterThan(src.data.length);
  });

  test("restricted PDF (owner password only) can be edited", async ({ app }) => {
    const [o] = await app.ok("edit", [fixture("owner-only.pdf")], {}, [["add", { type: "text", page: 0, x: 0.1, y: 0.1, text: "Checked", size: 12, color: "#111827" }]]);
    expect((await pdfText(o.data)).join(" ")).toContain("Checked");
  });

  test("no changes is refused with a clear message", async ({ app }) => {
    const msg = await app.fails("edit", [await makePdf(1)]);
    expect(msg).toMatch(/Add something to the page/);
  });
});
