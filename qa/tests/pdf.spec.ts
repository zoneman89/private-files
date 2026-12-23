// PDF tools: organize, edit, security. Each test checks the output itself (pages, rotation, encryption, text), not just "a file came out".
import { test, expect, makePdf, pdf, pdfText, imageInfo, asIn, magic, fixture } from "../lib";

test.describe("Organize", () => {
  test("merge keeps order and every page", async ({ app }) => {
    const a = await makePdf(2), b = await makePdf(3);
    const [m] = await app.ok("merge", [a, b]);
    expect((await pdf(m.data)).pages).toBe(5);
    const text = await pdfText(m.data);
    expect(text[0]).toContain("Page 1 of 2");
    expect(text[2]).toContain("Page 1 of 3");
  });
  test("merge a single file is refused or passes through", async ({ app }) => {
    const r = await app.run("merge", [await makePdf(1)]);
    if (r.kind === "done") expect((await pdf(r.outputs[0].data)).pages).toBe(1);
    else expect(r.status).toMatch(/two|2|more/i);
  });
  test("split: one file per page", async ({ app }) => {
    const outs = await app.ok("split", [await makePdf(4)], { mode: "each" });
    expect(outs).toHaveLength(4);
    for (const o of outs) expect((await pdf(o.data)).pages).toBe(1);
  });
  for (const [ranges, want] of [["1-2, 3-4", [2, 2]], ["1, 3-", [1, 2]], ["2", [1]]] as const) {
    test(`split: custom ranges "${ranges}"`, async ({ app }) => {
      const outs = await app.ok("split", [await makePdf(4)], { mode: "ranges", ranges });
      expect(await Promise.all(outs.map(async o => (await pdf(o.data)).pages))).toEqual(want);
    });
  }
  test("split: ranges outside the document are reported", async ({ app }) => {
    await app.fails("split", [await makePdf(3)], { mode: "ranges", ranges: "5-9" });
  });
  test("organize: reorder, rotate and drop pages", async ({ app }) => {
    const [o] = await app.ok("organize", [await makePdf(3)], {}, [["=items", [{ page: 2, rotate: 90 }, { page: 0, rotate: 0 }]]]   /* 0-based page indexes */);
    const info = await pdf(o.data);
    expect(info.pages).toBe(2);
    expect(info.rotations[0] % 360).toBe(90);
    const text = await pdfText(o.data);
    expect(text[0]).toContain("Page 3");
    expect(text[1]).toContain("Page 1");
  });
  for (const angle of ["90", "180", "270"]) {
    test(`rotate ${angle}°`, async ({ app }) => {
      const [o] = await app.ok("rotate", [await makePdf(2)], { angle });
      expect((await pdf(o.data)).rotations).toEqual([Number(angle), Number(angle)]);
    });
  }
  test("rotate several files at once", async ({ app }) => {
    const outs = await app.ok("rotate", [await makePdf(1), await makePdf(2)], { angle: "90" });
    expect(outs).toHaveLength(2);
  });
  test("remove pages", async ({ app }) => {
    const [o] = await app.ok("remove", [await makePdf(5)], { pages: "2, 4-5" });
    const text = await pdfText(o.data);
    expect(text).toHaveLength(2);
    expect(text[0]).toContain("Page 1");
    expect(text[1]).toContain("Page 3");
  });
  test("remove every page is refused", async ({ app }) => {
    await app.fails("remove", [await makePdf(2)], { pages: "1-2" });
  });
  for (const mode of ["strong", "extreme", "lossless"]) {
    test(`compress (${mode}) keeps pages and text`, async ({ app }) => {
      const big = await app.image("Photo page\nwith a picture", { type: "image/png", w: 2400, h: 3200 });
      const [src] = await app.ok("images", [big, big]);
      const [o] = await app.ok("compress", [asIn(src)], { mode });
      expect(magic(o.data)).toBe("pdf");
      expect((await pdf(o.data)).pages).toBe(2);
      expect(o.data.length).toBeLessThanOrEqual(src.data.length * 1.02);
    });
  }
});

test.describe("Convert (PDF ↔ images)", () => {
  for (const [format, dpi, ext] of [["image/jpeg", "150", "jpeg"], ["image/png", "72", "png"], ["image/jpeg", "300", "jpeg"]] as const) {
    test(`PDF → ${ext} at ${dpi} DPI`, async ({ app }) => {
      const outs = await app.ok("pdf2img", [await makePdf(2)], { format, dpi });
      expect(outs).toHaveLength(2);
      const img = imageInfo(outs[0].data);
      expect(img.type).toBe(ext);
      expect(img.width).toBe(Math.ceil(595 * Number(dpi) / 72));
    });
  }
  test("PDF → JPG, chosen pages only", async ({ app }) => {
    const outs = await app.ok("pdf2img", [await makePdf(5)], { format: "image/jpeg", dpi: "72", pages: "2-3" });
    expect(outs.map(o => o.name)).toEqual(["doc-5p-p2.jpg", "doc-5p-p3.jpg"]);
  });
  for (const pageSize of ["fit", "a4"]) {
    test(`images → PDF (${pageSize}), JPG + PNG + WebP mixed`, async ({ app }) => {
      const files = [await app.image("one", { type: "image/jpeg", w: 800, h: 600 }), await app.image("two", { type: "image/png", w: 600, h: 800 }), await app.image("three", { type: "image/webp", w: 640, h: 640 })];
      const [o] = await app.ok("images", files, { pageSize });
      const info = await pdf(o.data);
      expect(info.pages).toBe(3);
      if (pageSize === "a4") for (const s of info.sizes) expect([Math.round(Math.min(s.width, s.height)), Math.round(Math.max(s.width, s.height))]).toEqual([595, 842]);
      else expect(Math.round(info.sizes[0].width / info.sizes[0].height * 100)).toBe(Math.round(800 / 600 * 100));
    });
  }
});

test.describe("Edit", () => {
  test("sign: drawn signature on page 2", async ({ app }) => {
    const [o] = await app.ok("sign", [await makePdf(2)], {}, [["draw"], ["set", 1, 0.5, 0.8]]   /* page index 1 = page 2 */);
    const info = await pdf(o.data);
    expect(info.pages).toBe(2);
    expect(o.data.length).toBeGreaterThan((await makePdf(2)).data.length + 500);   // an image was added
  });
  test("sign without drawing is refused with a clear message", async ({ app }) => {
    const msg = await app.fails("sign", [await makePdf(1)]);
    expect(msg).toMatch(/signature/i);
  });
  for (const flatten of ["no", "yes"]) {
    test(`fill form (flatten=${flatten})`, async ({ app }) => {
      const [o] = await app.ok("fill", [await makePdf(1, { form: true })], { flatten },
        [["set", "fullName", "Dana Levi"], ["set", "city", "Haifa"], ["set", "agree", true], ["set", "plan", "Pro"]]);
      const info = await pdf(o.data);
      if (flatten === "yes") {
        expect(info.form).toEqual([]);
        expect((await pdfText(o.data)).join(" ")).toContain("Dana Levi");
      } else expect(info.values).toEqual({ fullName: "Dana Levi", city: "Haifa", agree: true, plan: "Pro" });
    });
  }
  for (const flatten of ["no", "yes"]) {
    test(`fill form with Hebrew + numbers (flatten=${flatten})`, async ({ app }) => {
      const [o] = await app.ok("fill", [await makePdf(1, { form: true })], { flatten }, [["set", "fullName", "דנה לוי"], ["set", "city", "חיפה 3"]]);
      if (flatten === "no") expect((await pdf(o.data)).values).toMatchObject({ fullName: "דנה לוי", city: "חיפה 3" });
      else expect((await pdf(o.data)).form).toEqual([]);
    });
  }
  test("fill a PDF without fields explains why", async ({ app }) => {
    expect(await app.fails("fill", [await makePdf(1)])).toMatch(/no form fields/i);
  });
  for (const [text, angle, size] of [["CONFIDENTIAL", "45", "0.6"], ["טיוטה - לא להפצה", "0", "0.25"]]) {
    test(`watermark "${text}" (${angle}°)`, async ({ app }) => {
      const src = await makePdf(2);
      const [o] = await app.ok("watermark", [src], { text, angle, size, color: "#2563eb", opacity: "0.3" });
      expect((await pdf(o.data)).pages).toBe(2);
      expect(o.data.length).toBeGreaterThan(src.data.length);
    });
  }
  for (const [position, format, want] of [["bottom-center", "n", "1"], ["top-right", "nofN", "1 / 3"], ["bottom-left", "page", "Page 1 of 3"]] as const) {
    test(`page numbers ${position} "${format}"`, async ({ app }) => {
      const [o] = await app.ok("numbers", [await makePdf(3)], { position, format });
      expect((await pdfText(o.data))[0]).toContain(want);
    });
  }
  test("page numbers: start at 5, skip the cover", async ({ app }) => {
    const [o] = await app.ok("numbers", [await makePdf(3)], { format: "n", start: "5", skipFirst: "yes" });
    const t = await pdfText(o.data);
    expect(t[1]).toMatch(/\b5\b/);
    expect(t[0]).not.toMatch(/(^|\s)[45](\s|$)/);
  });
  test("crop margins on chosen pages", async ({ app }) => {
    const [o] = await app.ok("crop", [await makePdf(3)], { top: "20", bottom: "20", left: "10", right: "10", pages: "2" });
    expect((await pdf(o.data)).pages).toBe(3);
  });
});

test.describe("Security", () => {
  for (const [allowPrint, allowCopy] of [["full", "y"], ["none", "n"]]) {
    test(`protect (print=${allowPrint}, copy=${allowCopy}) → unlock round trip`, async ({ app }) => {
      const [locked] = await app.ok("protect", [await makePdf(2)], { password: "Pa$$ word-1", allowPrint, allowCopy });
      expect((await pdf(locked.data)).encrypted).toBe(true);
      expect(locked.data.toString("latin1")).not.toContain("quick brown fox");
      const [open] = await app.ok("unlock", [asIn(locked)], { password: "Pa$$ word-1" });
      expect((await pdf(open.data)).encrypted).toBe(false);
      expect((await pdfText(open.data))[0]).toContain("quick brown fox");
    });
  }
  test("protect with a Hebrew password", async ({ app }) => {
    const [locked] = await app.ok("protect", [await makePdf(1)], { password: "סיסמה123" });
    const [open] = await app.ok("unlock", [asIn(locked)], { password: "סיסמה123" });
    expect((await pdf(open.data)).encrypted).toBe(false);
  });
  test("protect without a password is refused", async ({ app }) => {
    await app.fails("protect", [await makePdf(1)], { password: "" });
  });
  test("unlock with the wrong password says so", async ({ app }) => {
    const [locked] = await app.ok("protect", [await makePdf(1)], { password: "right" });
    expect(await app.fails("unlock", [asIn(locked)], { password: "wrong" })).toMatch(/password/i);
  });
  test("repair a damaged PDF (cut-off end)", async ({ app }) => {
    const src = await makePdf(3);
    const broken = { ...src, name: "broken.pdf", data: src.data.slice(0, src.data.length - 300) };
    const r = await app.run("repair", [broken]);
    expect(r.kind === "done" || /could not|damaged|repair/i.test(r.status), r.status).toBe(true);
    if (r.kind === "done") expect((await pdf(r.outputs[0].data)).pages).toBeGreaterThan(0);
  });
});

test.describe("More use cases (explore 2026-12-07)", () => {
  test("rotate only pages 2 and 4", async ({ app }) => {
    const [o] = await app.ok("rotate", [await makePdf(5)], { angle: "90", pages: "2, 4" });
    expect((await pdf(o.data)).rotations).toEqual([0, 90, 0, 90, 0]);
  });
  test("rotate: a page listed twice ('2, 2-3') turns once; a page outside is explained", async ({ app }) => {
    const [o] = await app.ok("rotate", [await makePdf(3)], { angle: "180", pages: "2, 2-3" });
    expect((await pdf(o.data)).rotations).toEqual([0, 180, 180]);
    expect(await app.fails("rotate", [await makePdf(2)], { angle: "90", pages: "3" })).toMatch(/outside 1–2/);
  });
  test("merge 30 files at once", async ({ app }) => {
    const files = await Promise.all([...Array(30)].map((_, i) => makePdf(1 + (i % 3)).then(f => ({ ...f, name: `part-${i + 1}.pdf` }))));
    const [m] = await app.ok("merge", files);
    expect((await pdf(m.data)).pages).toBe(60);
  });
  test("owner-password-only PDF: unlock without a password, and PDF → JPG", async ({ app }) => {
    const f = fixture("owner-only.pdf", "application/pdf");
    const [o] = await app.ok("unlock", [f], { password: "" });
    expect((await pdf(o.data)).encrypted).toBe(false);
    expect((await pdfText(o.data))[2]).toContain("Restricted page 3 of 3");
    expect(await app.ok("pdf2img", [f], { format: "image/png", dpi: "72" })).toHaveLength(3);
  });
  test("fill a form with a radio button and a multi-line field", async ({ app }) => {
    const [o] = await app.ok("fill", [fixture("radio-form.pdf", "application/pdf")], { flatten: "no" },
      [["set", "plan", "pro"], ["set", "notes", "Line one\nLine two\nLine three"], ["set", "name", "Dana"]]);
    const v = (await pdf(o.data)).values;
    expect(v).toMatchObject({ plan: "pro", notes: "Line one\nLine two\nLine three", name: "Dana" });
  });
  test("crop margins bigger than the page are refused", async ({ app }) => {
    await app.fails("crop", [await makePdf(1)], { top: "200", bottom: "200", left: "10", right: "10" });
  });
});

test("merge a 200-page PDF with another (explore 2026-12-23)", async ({ app }) => {
  const [o] = await app.ok("merge", [await makePdf(200), await makePdf(1)]);
  expect((await pdf(o.data)).pages).toBe(201);
});
for (const pw of ["סיסמה1", "a b\"c"])
  test(`protect and unlock with the password ${pw} (explore 2026-12-23)`, async ({ app }) => {
    const [p] = await app.ok("protect", [await makePdf(1)], { password: pw });
    const [u] = await app.ok("unlock", [asIn(p)], { password: pw });
    expect((await pdfText(u.data))[0]).toContain("quick");
  });
