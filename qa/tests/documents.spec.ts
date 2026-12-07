// Office, document conversion (every source × every target), PDF → Word / Excel accuracy, OCR.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { test, expect, fixture, pdf, pdfText, magic, zipText, xmlText, csvRows, asIn, imageInfo, makePdf } from "../lib";

const DOCX = fixture("contract.docx"), XLSX = fixture("budget.xlsx"), PPTX = fixture("deck.pptx"), STATEMENT = fixture("statement.docx");
const EXPECTED = readFileSync(fileURLToPath(new URL("../fixtures/statement.expected.tsv", import.meta.url)), "utf8").trim().split("\n").map(l => l.split("\t"));
const num = (s: unknown) => (s === "" || s === undefined || s === null ? "" : String(Number(String(s).replace(/,/g, ""))));

test.describe("Office → PDF", () => {
  for (const f of [DOCX, XLSX, PPTX]) {
    test(`${f.name} → PDF keeps the Hebrew text`, async ({ app }) => {
      const [o] = await app.ok("office", [f]);
      expect(magic(o.data)).toBe("pdf");
      const text = (await pdfText(o.data)).join(" ");
      expect(text).toMatch(/[֐-׿]{3,}/);
    });
  }
  test("Excel formulas are computed in the PDF", async ({ app }) => {
    const [o] = await app.ok("office", [XLSX]);
    const text = (await pdfText(o.data)).join(" ");
    expect(text).toMatch(/19,?000/);
    expect(text).toMatch(/22,?000/);
  });
  test("three files at once", async ({ app }) => {
    const outs = await app.ok("office", [DOCX, XLSX, PPTX]);
    expect(outs.map(o => o.name)).toEqual(["contract.pdf", "budget.pdf", "deck.pdf"]);
  });
});

test.describe("Convert documents: every route", () => {
  // source → target → what must be true of the result. null = must be refused with a message.
  const ROUTES: [typeof DOCX, string, ((o: any[]) => Promise<void> | void) | null][] = [
    [DOCX, "pdf", async o => expect((await pdf(o[0].data)).pages).toBeGreaterThan(0)],
    [DOCX, "xlsx", o => expect(xmlText(zipText(o[0].data, "xl/worksheets/sheet1.xml"))).toContain("ייעוץ")],
    [DOCX, "csv", o => expect(csvRows(o[0].data)[1]).toEqual(["ייעוץ", "10", "4500"])],
    [DOCX, "txt", o => expect(o[0].data.toString()).toContain("הסכם שירותים")],
    [DOCX, "jpg", o => expect(imageInfo(o[0].data).type).toBe("jpeg")],
    [DOCX, "odf", o => expect(o[0].name).toBe("contract.odt")],
    [DOCX, "docx", null], [DOCX, "pptx", null],
    [XLSX, "pdf", async o => expect((await pdf(o[0].data)).pages).toBeGreaterThan(0)],
    [XLSX, "docx", o => { const t = xmlText(zipText(o[0].data, "word/document.xml")); expect(t).toContain("שיווק"); expect(t).toMatch(/19,?000/); }],
    [XLSX, "csv", o => { expect(o).toHaveLength(2); expect(csvRows(o[0].data).at(-1)).toEqual(["סה״כ", "19000", "22000"]); }],
    [XLSX, "txt", o => expect(o[0].data.toString()).toContain("Acme")],
    [XLSX, "jpg", o => expect(o.length).toBeGreaterThan(0)],
    [XLSX, "odf", o => expect(o[0].name).toBe("budget.ods")],
    [XLSX, "xlsx", null], [XLSX, "pptx", null],
    [PPTX, "pdf", async o => expect((await pdf(o[0].data)).pages).toBe(2)],
    [PPTX, "docx", o => expect(xmlText(zipText(o[0].data, "word/document.xml"))).toContain("סקירה רבעונית")],
    [PPTX, "xlsx", o => expect(magic(o[0].data)).toBe("zip")],
    [PPTX, "txt", o => expect(o[0].data.toString()).toContain("Next steps")],
    [PPTX, "jpg", o => expect(o).toHaveLength(2)],
    [PPTX, "odf", o => expect(o[0].name).toBe("deck.odp")],
    [PPTX, "pptx", null],
  ];
  for (const [src, to, check] of ROUTES) {
    test(`${src.name} → ${to}${check ? "" : " (refused)"}`, async ({ app }) => {
      if (!check) { expect(await app.fails("docconv", [src], { to })).toMatch(/already|only|isn't/i); return; }
      await check(await app.ok("docconv", [src], { to }));
    });
  }
  test("a PDF converted back: PDF → docx/xlsx/csv/txt/jpg", async ({ app }) => {
    const [p] = await app.ok("docconv", [DOCX], { to: "pdf" });
    for (const to of ["docx", "xlsx", "csv", "txt", "jpg"]) await app.ok("docconv", [asIn(p)], { to });
    expect(await app.fails("docconv", [asIn(p)], { to: "pptx" })).toMatch(/only/i);
    expect(await app.fails("docconv", [asIn(p)], { to: "odf" })).toMatch(/isn't supported/i);
  });
  test("mixed batch: Word + Excel + PowerPoint → PDF", async ({ app }) => {
    const outs = await app.ok("docconv", [DOCX, XLSX, PPTX], { to: "pdf" });
    expect(outs).toHaveLength(3);
  });
});

test.describe("PDF → Excel / Word accuracy", () => {
  test("bank statement (Hebrew, 60 rows, 2 pages) → Excel: every value in the right column", async ({ app }) => {
    const [p] = await app.ok("docconv", [STATEMENT], { to: "pdf" });
    const [csv] = await app.ok("docconv", [asIn(p)], { to: "csv", sheets: "one" });
    const rows = csvRows(csv.data).slice(2);                    // after the title and account lines
    const bad = EXPECTED.filter((e, i) => !e.every((c, j) => (j < 2 ? c === rows[i]?.[j] : num(c) === num(rows[i]?.[j]))));
    // a row that LibreOffice splits across the page break may come out split: allow at most that one
    expect(bad.length, `wrong rows:\n${bad.slice(0, 5).map(r => r.join(" | ")).join("\n")}`).toBeLessThanOrEqual(1);
    expect(num(rows.at(-1)?.[4] ?? rows.at(-2)?.[4])).toBe(num(EXPECTED.at(-1)![4]));
  });
  test("statement → Excel: one sheet per page, right-to-left, numbers are numbers", async ({ app }) => {
    const [p] = await app.ok("docconv", [STATEMENT], { to: "pdf" });
    const [x] = await app.ok("pdf2excel", [asIn(p)], { sheets: "page" });
    const wb = zipText(x.data, "xl/workbook.xml");
    expect(wb.match(/<sheet /g)).toHaveLength(2);
    const s1 = zipText(x.data, "xl/worksheets/sheet1.xml");
    expect(s1).toContain('rightToLeft="1"');
    expect(s1).toMatch(/<c r="E\d+"[^>]*><v>-?\d+(\.\d+)?<\/v>/);   // balance column holds real numbers
  });
  test("statement → Word: one real table per page, numbers kept as printed", async ({ app }) => {
    const [p] = await app.ok("docconv", [STATEMENT], { to: "pdf" });
    const [w] = await app.ok("pdf2word", [asIn(p)]);
    const doc = zipText(w.data, "word/document.xml");
    expect(doc.match(/<w:tbl>/g)?.length).toBe(2);
    expect(doc).toContain("<w:bidi/>");
    expect(xmlText(doc)).toContain("10,723.42");
    expect(xmlText(doc)).toContain("דף חשבון - בנק לדוגמה");
  });
  test("contract → PDF → Word keeps sentence punctuation in Hebrew", async ({ app }) => {
    const [p] = await app.ok("docconv", [DOCX], { to: "pdf" });
    const [w] = await app.ok("pdf2word", [asIn(p)]);
    const t = xmlText(zipText(w.data, "word/document.xml"));
    expect(t).toContain("החשבונית.");
    expect(t).not.toContain(".החשבונית");
  });
  test("a scanned PDF (no text) → Word explains to run OCR first", async ({ app }) => {
    const [scan] = await app.ok("images", [await app.image("scanned page", { type: "image/jpeg" })]);
    expect(await app.fails("pdf2word", [asIn(scan, "scan.pdf")])).toMatch(/OCR/);
    expect(await app.fails("pdf2excel", [asIn(scan, "scan.pdf")])).toMatch(/OCR/);
  });
  test("PDF → Word for a plain English PDF", async ({ app }) => {
    const [w] = await app.ok("pdf2word", [await makePdf(3)]);
    const doc = zipText(w.data, "word/document.xml");
    expect(xmlText(doc)).toContain("quick brown fox");
    expect(doc.match(/pageBreakBefore/g)?.length).toBe(2);
  });
});

test.describe("OCR", () => {
  test("English photo → searchable PDF + text", async ({ app }) => {
    const img = await app.image("Invoice 2026\nTotal due 4,900 USD\nThank you", { w: 1240, h: 900 });
    const [p, t] = await app.ok("ocr", [img], { langs: "eng" });
    expect(t.data.toString()).toMatch(/Invoice 2026/);
    expect(t.data.toString()).toMatch(/4,900/);
    expect((await pdfText(p.data)).join(" ")).toMatch(/Invoice/);
  });
  test("Hebrew + English scan", async ({ app }) => {
    const img = await app.image("חשבונית מס 2026\nסה״כ לתשלום 4,900\nתודה רבה", { w: 1240, h: 900, rtl: true });
    const [, t] = await app.ok("ocr", [img], { langs: "heb+eng" });
    const s = t.data.toString();
    expect(s).toContain("חשבונית");
    expect(s).toContain("תודה");
  });
  test("a 3-page scanned PDF at 300 DPI", async ({ app }) => {
    const pages = await Promise.all(["Page one text", "Page two text", "Page three text"].map(s => app.image(s, { type: "image/jpeg" })));
    const [scan] = await app.ok("images", pages, { pageSize: "fit" });
    const [p, t] = await app.ok("ocr", [asIn(scan, "scan.pdf")], { langs: "eng", dpi: "300" });
    expect((await pdf(p.data)).pages).toBe(3);
    expect(t.data.toString()).toMatch(/Page two/);
  });
});
