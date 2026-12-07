// Images and archives.
import { test, expect, imageInfo, unzip, asIn, makePdf } from "../lib";

test.describe("Images", () => {
  for (const [format, ext] of [["image/jpeg", "jpeg"], ["image/png", "png"], ["image/webp", "webp"]] as const) {
    test(`convert PNG → ${ext}`, async ({ app }) => {
      const [o] = await app.ok("convert", [await app.image("convert me", { w: 900, h: 600 })], { format });
      expect(imageInfo(o.data)).toMatchObject({ type: ext, width: 900, height: 600 });
    });
  }
  test("convert with resize keeps the aspect ratio", async ({ app }) => {
    const [o] = await app.ok("convert", [await app.image("big", { w: 4000, h: 3000, type: "image/jpeg" })], { format: "image/webp", maxSide: "1000", quality: "0.7" });
    expect(imageInfo(o.data)).toMatchObject({ width: 1000, height: 750 });
  });
  test("convert a batch of 6 images", async ({ app }) => {
    const files = await Promise.all([1, 2, 3, 4, 5, 6].map(i => app.image(`img ${i}`, { w: 400, h: 300, name: `img-${i}.png` })));
    const outs = await app.ok("convert", files, { format: "image/jpeg" });
    expect(outs).toHaveLength(6);
  });
  for (const quality of ["0.8", "0.65", "0.5"]) {
    test(`shrink (quality ${quality}) makes a big photo smaller`, async ({ app }) => {
      const src = await app.image("a big photo\nwith detail", { w: 3000, h: 2000, type: "image/png" });
      const [o] = await app.ok("shrink", [src], { quality, maxSide: "1600" });
      const info = imageInfo(o.data);
      expect(Math.max(info.width, info.height)).toBe(1600);
      expect(o.data.length).toBeLessThan(src.data.length);
    });
  }
  test("a PDF given to an image tool is skipped with a message", async ({ app, }) => {
    const r = await app.run("convert", [await makePdf(1)], { format: "image/png" });
    expect(r.kind).toBe("error");
    expect(r.status).toMatch(/skipped|not supported|Add a file/i);
  });
});

test.describe("Archives", () => {
  test("create ZIP → extract it back (Hebrew and spaces in names)", async ({ app }) => {
    const a = await app.image("one", { w: 300, h: 200, name: "תמונה ראשונה.png" });
    const b = { name: "notes (final).txt", type: "text/plain", data: Buffer.from("hello שלום\n") };
    const [z] = await app.ok("zip", [a, b], { name: "my files" });
    expect(z.name).toBe("my files.zip");
    expect(Object.keys(unzip(z.data)).sort()).toEqual(["notes (final).txt", "תמונה ראשונה.png"]);
    const outs = await app.ok("extract", [asIn(z)]);
    expect(outs.map(o => o.name).sort()).toEqual(["notes (final).txt", "תמונה ראשונה.png"]);
    expect(outs.find(o => o.name.endsWith(".txt"))!.data.toString()).toBe("hello שלום\n");
  });
  test("extract a ZIP with folders keeps the paths", async ({ app }) => {
    const { zipSync, strToU8 } = await import("fflate");
    const z = zipSync({ "docs/a.txt": strToU8("A"), "docs/deep/b.txt": strToU8("B"), "c.txt": strToU8("C") });
    const outs = await app.ok("extract", [{ name: "tree.zip", type: "application/zip", data: z }]);
    expect(outs.map(o => o.name).sort()).toEqual(["c.txt", "docs/a.txt", "docs/deep/b.txt"]);
  });
  test("extract a damaged archive fails cleanly", async ({ app }) => {
    await app.fails("extract", [{ name: "bad.zip", type: "application/zip", data: Buffer.from("PK\x03\x04 this is not really a zip") }]);
  });
});
