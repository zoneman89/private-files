// Video and audio: every option, and the result must actually play with the expected size/length.
import { test, expect, magic } from "../lib";
import type { FileIn } from "../lib";

let clip: FileIn;
test.beforeEach(async ({ app }) => { clip ??= await app.video(4); });

test.describe("Video & audio", () => {
  for (const [quality, maxHeight, h] of [["medium", "720", 720], ["low", "480", 480], ["very-low", "0", 720]] as const) {
    test(`compress ${quality}, max ${maxHeight || "original"}p`, async ({ app }) => {
      const [o] = await app.ok("vcompress", [clip], { quality, maxHeight });
      const m = await app.media(o);
      expect(m.height).toBe(h);
      expect(m.duration).toBeGreaterThan(3);
      // smaller settings give smaller files than "Balanced" at the same resolution (comparing with the source is not
      // fair: a CI browser records the test clip at a very low bitrate already)
      if (quality !== "medium") {
        const [m] = await app.ok("vcompress", [clip], { quality: "medium", maxHeight });
        expect(o.data.length).toBeLessThan(m.data.length);
      }
    });
  }
  for (const container of ["mp4", "webm"]) {
    test(`convert to ${container}`, async ({ app }) => {
      const [o] = await app.ok("vconvert", [clip], { container });
      expect(magic(o.data)).toBe(container);
      expect((await app.media(o)).width).toBe(1280);
    });
  }
  for (const [start, end, len] of [["0:01", "0:03", 2], ["0:00", "0:02", 2], ["0:02", "", 2]] as const) {
    test(`trim ${start}–${end || "end"}`, async ({ app }) => {
      const [o] = await app.ok("vtrim", [clip], { start, end });
      expect((await app.media(o)).duration).toBeCloseTo(len, 0);
    });
  }
  test("trim with end before start is refused", async ({ app }) => {
    await app.fails("vtrim", [clip], { start: "0:03", end: "0:01" });
  });
  test("trim with nonsense times is refused", async ({ app }) => {
    await app.fails("vtrim", [clip], { start: "abc", end: "0:02" });
  });
  for (const container of ["m4a", "wav"]) {
    test(`extract audio as ${container}`, async ({ app }) => {
      const [o] = await app.ok("vaudio", [clip], { container });
      expect(o.type).toMatch(/^audio\//);
      expect((await app.media(o)).duration).toBeGreaterThan(3);
    });
  }
  test("extract audio from a video without sound explains it", async ({ app }) => {
    const silent = await app.video(2, { audio: false });
    await app.fails("vaudio", [silent], { container: "m4a" });
  });
  test("two videos at once", async ({ app }) => {
    const outs = await app.ok("vconvert", [clip, { ...clip, name: "second.webm" }], { container: "mp4" });
    expect(outs.map(o => o.name)).toEqual(["clip.mp4", "second.mp4"]);
  });
});

test("vertical phone video stays vertical when compressed to 720p (explore 2026-12-07)", async ({ app }) => {
  const v = await app.video(2, { w: 720, h: 1280, audio: false });
  const [o] = await app.ok("vcompress", [v], { quality: "medium", maxHeight: "720" });
  const m = await app.media(o);
  expect(m.height, `${m.width}×${m.height}`).toBeGreaterThan(m.width);
});

test("compressing an MP4 that is already small keeps the original instead of a bigger file", async ({ app }) => {
  const [small] = await app.ok("vcompress", [clip], { quality: "very-low", maxHeight: "480" });
  const [o] = await app.ok("vcompress", [{ name: "small.mp4", type: "video/mp4", data: small.data }], { quality: "medium", maxHeight: "1080" });
  expect(o.data.length).toBeLessThanOrEqual(small.data.length);
});
