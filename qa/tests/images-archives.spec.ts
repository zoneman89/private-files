// Images and archives.
import { test, expect, imageInfo, unzip, asIn, makePdf, fixture, type Out, type App } from "../lib";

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

// colour of one pixel (fractions of width/height), decoded in the browser
const rgbAt = (app: App, o: Out, fx: number, fy: number) => app.page.evaluate(async ({ b64, type, fx, fy }) => {
  const bmp = await createImageBitmap(new Blob([Uint8Array.from(atob(b64), c => c.charCodeAt(0))], { type }));
  const c = new OffscreenCanvas(bmp.width, bmp.height), g = c.getContext("2d")!; g.drawImage(bmp, 0, 0);
  return [...g.getImageData(Math.floor(fx * (bmp.width - 1)), Math.floor(fy * (bmp.height - 1)), 1, 1).data].slice(0, 3);
}, { b64: o.data.toString("base64"), type: o.type, fx, fy });

test.describe("More use cases (explore 2026-12-07)", () => {
  test("PNG with transparency → JPG / compressed / PDF: background is white, not black", async ({ app }) => {
    const b64 = await app.page.evaluate(async () => {
      const c = new OffscreenCanvas(400, 300), g = c.getContext("2d")!;
      g.fillStyle = "#1d4ed8"; g.fillRect(150, 100, 100, 100);
      const u8 = new Uint8Array(await (await c.convertToBlob({ type: "image/png" })).arrayBuffer());
      let s = ""; for (const b of u8) s += String.fromCharCode(b); return btoa(s);
    });
    const png = { name: "logo.png", type: "image/png", data: Buffer.from(b64, "base64") };
    for (const tool of ["convert", "shrink"] as const) {
      const [o] = await app.ok(tool, [png], tool === "convert" ? { format: "image/jpeg" } : {});
      expect(Math.min(...await rgbAt(app, o, 0.05, 0.05)), tool).toBeGreaterThan(240);
    }
    const [p] = await app.ok("images", [png], { pageSize: "fit" });
    const [img] = await app.ok("pdf2img", [asIn(p)], { format: "image/png", dpi: "72" });
    expect(Math.min(...await rgbAt(app, img, 0.05, 0.05))).toBeGreaterThan(240);
  });
  test("EXIF-rotated portrait photo stays portrait and upright (convert, shrink)", async ({ app }) => {
    const photo = fixture("portrait-exif.jpg", "image/jpeg");
    for (const tool of ["convert", "shrink"] as const) {
      const [o] = await app.ok(tool, [photo], tool === "convert" ? { format: "image/png" } : {});
      const i = imageInfo(o.data);
      expect([i.width, i.height], tool).toEqual([600, 800]);
      expect((await rgbAt(app, o, 0.5, 0.02))[0], `${tool}: red bar on top`).toBeGreaterThan(180);
    }
  });
  test("password-protected ZIP extracts with the right password; wrong / missing password fails", async ({ app }) => {
    const zip = fixture("secret.zip", "application/zip");
    const outs = await app.ok("extract", [zip], { password: "s3cret" });
    expect(outs.map(o => o.name)).toEqual(["payroll.txt"]);
    expect(outs[0].data.toString()).toBe("top secret payroll\n");
    expect(await app.fails("extract", [zip], { password: "nope" })).toMatch(/pass/i);
    expect(await app.fails("extract", [zip], {})).toMatch(/pass/i);
  });
});
