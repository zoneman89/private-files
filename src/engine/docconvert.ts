// Any document -> any document. Picks the best route for each pair:
//  - same family (Word<->ODT/RTF/TXT, Excel<->ODS/CSV/XLS, PowerPoint<->ODP) and anything -> PDF: LibreOffice directly
//  - Excel -> Word: LibreOffice via HTML (the sheets become Word tables)
//  - Word -> Excel: the document's tables become sheets (read from the .docx itself; other Word formats go to .docx first)
//  - PDF (and PowerPoint, via PDF) -> Word / Excel / CSV / text: the PDF's text layer, rebuilt into paragraphs and tables
import { unzipSync } from "fflate";
import { officeConvert, type EngineProgress } from "./engines";
import { isPdf, type Output } from "./rpc";
import { csv, docx, isRtlText, parseCsv, toNumber, xlsx, type Cell, type Sheet } from "./ooxml";
import { pdfBlocks, pdfPlainText, pdfSheets, readPdf, type Line } from "./pdftext";

export type Target = "docx" | "xlsx" | "pdf" | "pptx" | "csv" | "txt" | "jpg" | "odf";
type Kind = "pdf" | "text" | "sheet" | "slides";
export const DOC_EXT = /\.(pdf|docx?|odt|rtf|txt|html?|xlsx?|ods|csv|pptx?|odp)$/i;
export const kindOf = (f: File): Kind | null =>
  isPdf(f) ? "pdf" : /\.(docx?|odt|rtf|txt|html?)$/i.test(f.name) ? "text" : /\.(xlsx?|ods|csv)$/i.test(f.name) ? "sheet" : /\.(pptx?|odp)$/i.test(f.name) ? "slides" : null;

const MIME: Record<string, string> = {
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  csv: "text/csv;charset=utf-8", txt: "text/plain;charset=utf-8", jpg: "image/jpeg", pdf: "application/pdf",
};
const LABEL: Record<Target, string> = { docx: "Word", xlsx: "Excel", pdf: "PDF", pptx: "PowerPoint", csv: "CSV", txt: "text", jpg: "JPG", odf: "OpenDocument" };
const baseName = (f: File) => f.name.replace(/\.[^.]+$/, "");
const ext = (f: File) => f.name.split(".").pop()!.toLowerCase();
const out = (name: string, data: Uint8Array, note?: string): Output => ({ name, type: MIME[name.split(".").pop()!] || "application/octet-stream", data, note });
const asFile = (o: Output, name = o.name) => new File([o.data as BlobPart], name, { type: o.type });

// LibreOffice opens CSV files as an empty sheet here, so they are read by us and handed on as Excel
export async function csvAsXlsx(f: File): Promise<File> {
  if (!/\.csv$/i.test(f.name)) return f;
  const rows = parseCsv(new Uint8Array(await f.arrayBuffer()));
  if (!rows.some(r => r.some(c => c !== null && c !== ""))) throw new Error(`${f.name} is empty.`);
  return asFile(out(`${baseName(f)}.xlsx`, xlsx([{ name: baseName(f), rows, rtl: isRtlText(rows.slice(0, 200).flat().join(" ")) }])));
}

// documents that are not PDF yet get there through LibreOffice
const toPdf = async (f: File, kind: Kind, p: EngineProgress) => (kind === "pdf" ? f : asFile(await officeConvert(f, "pdf", p)));

async function pdfPages(f: File, p: EngineProgress): Promise<Line[][]> {
  const { pages, chars } = await readPdf(await f.arrayBuffer(), p);
  if (chars < 10 * pages.length && chars < 50)
    throw new Error(`${f.name} has no text layer (it is probably a scan). Run “Make searchable (OCR)” on it first, then convert the result.`);
  return pages;
}

const clean = (s: string | null | undefined) => (s || "").replace(/\s+/g, " ").trim();
const noTables = (f: File, paras: string[]): Sheet[] => {
  if (!paras.length) throw new Error(`${f.name}: no text or tables found.`);
  return [{ name: baseName(f), rows: paras.map(s => [s]), rtl: isRtlText(paras.join("")) }];
};

// Excel -> HTML (LibreOffice computes every formula) -> one sheet per table
async function htmlSheets(f: File, p: EngineProgress): Promise<Sheet[]> {
  const html = await officeConvert(f, "html", p);
  // DOMParser builds an inert document: no scripts run and nothing is fetched
  const doc = new DOMParser().parseFromString(new TextDecoder().decode(html.data), "text/html");
  const sheets: Sheet[] = [];
  let heading = "";
  for (const e of doc.querySelectorAll("h1,h2,h3,table")) {
    if (e.tagName !== "TABLE") { heading = clean(e.textContent).replace(/^(Sheet|גיליון)\s*\d+\s*:\s*/i, ""); continue; }
    if (e.parentElement?.closest("table")) continue;
    const t = e as HTMLTableElement;
    const rows: Cell[][] = [...t.rows].map(tr => [...tr.cells].flatMap(td => {
      const v = td.getAttribute("sdval");   // LibreOffice keeps the exact number of a spreadsheet cell here
      const cell: Cell = v !== null && v !== "" && Number.isFinite(Number(v)) ? Number(v) : toNumber(clean(td.textContent));
      return [cell, ...Array(Math.max(0, td.colSpan - 1)).fill(null)];
    })).filter(r => r.some(c => c !== null && c !== ""));
    if (rows.length) sheets.push({ name: heading || `Sheet${sheets.length + 1}`, rows, rtl: isRtlText(clean(t.textContent)) });
    heading = "";
  }
  return sheets.length ? sheets : noTables(f, [...doc.body.querySelectorAll("h1,h2,h3,h4,p,li")].map(e => clean(e.textContent)).filter(Boolean));
}

// Word -> its tables, read straight from word/document.xml (.doc/.odt/.rtf/.txt become .docx first)
const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const kids = (e: Element, name: string) => [...e.children].filter(c => c.localName === name);
async function wordSheets(f: File, p: EngineProgress): Promise<Sheet[]> {
  const file = /\.docx$/i.test(f.name) ? f : asFile(await officeConvert(f, "docx", p), baseName(f) + ".docx");
  const xml = unzipSync(new Uint8Array(await file.arrayBuffer()), { filter: e => e.name === "word/document.xml" })["word/document.xml"];
  if (!xml) throw new Error(`${f.name}: not a valid Word document.`);
  const doc = new DOMParser().parseFromString(new TextDecoder().decode(xml), "application/xml");
  const ptext = (e: Element) => clean([...e.getElementsByTagNameNS(W, "t")].map(t => t.textContent).join(""));
  const body = doc.getElementsByTagNameNS(W, "body")[0];
  if (!body) throw new Error(`${f.name}: not a valid Word document.`);
  const sheets: Sheet[] = [];
  let heading = "";
  for (const e of [...body.children]) {
    if (e.localName === "p") { const t = ptext(e); if (t) heading = t; continue; }
    if (e.localName !== "tbl") continue;
    const rows: Cell[][] = kids(e, "tr").map(tr => kids(tr, "tc").flatMap(tc => {
      const span = Number(tc.getElementsByTagNameNS(W, "gridSpan")[0]?.getAttributeNS(W, "val") || 1);
      return [toNumber(kids(tc, "p").map(ptext).filter(Boolean).join(" ")), ...Array(Math.max(0, span - 1)).fill(null)];
    })).filter(r => r.some(c => c !== null && c !== ""));
    if (rows.length) sheets.push({ name: heading.length <= 31 && heading ? heading : `Table ${sheets.length + 1}`, rows, rtl: isRtlText(rows.flat().join(" ")) });
    heading = "";
  }
  return sheets.length ? sheets : noTables(f, kids(body, "p").map(ptext).filter(Boolean));
}

async function sheetsOf(f: File, kind: Kind, perPage: boolean, p: EngineProgress) {
  if (kind === "text") return wordSheets(f, p);
  if (kind === "sheet") return htmlSheets(f, p);
  return pdfSheets(await pdfPages(await toPdf(f, kind, p), p), perPage, baseName(f));
}

export async function convertDoc(f: File, to: Target, opts: { perPage?: boolean }, p: EngineProgress): Promise<Output[]> {
  const kind = kindOf(f);
  if (!kind) throw new Error(`${f.name}: this tool reads PDF, Word, Excel, PowerPoint, OpenDocument, RTF, CSV and text files.`);
  if (ext(f) === to) throw new Error(`${f.name} is already ${LABEL[to]}.`);
  const b = baseName(f);
  if (ext(f) === "csv") {
    f = await csvAsXlsx(f);
    if (to === "xlsx") return [out(f.name, new Uint8Array(await f.arrayBuffer()))];
  }
  switch (to) {
    case "pdf":
      return [await officeConvert(f, "pdf", p)];
    case "odf":
      if (kind === "pdf") throw new Error("PDF → OpenDocument isn't supported. Convert to Word first.");
      return [await officeConvert(f, { text: "odt", sheet: "ods", slides: "odp" }[kind], p)];
    case "pptx":
      if (kind !== "slides") throw new Error(`${f.name}: PowerPoint can only be made from a presentation (.ppt, .odp).`);
      return [await officeConvert(f, "pptx", p)];
    case "docx": {
      if (kind === "text") return [await officeConvert(f, "docx", p)];
      if (kind === "sheet") {
        const html = await officeConvert(f, "html", p);
        return [{ ...(await officeConvert(asFile(html, `${b}.html`), "docx", p)), name: `${b}.docx`, type: MIME.docx }];
      }
      const pages = await pdfPages(await toPdf(f, kind, p), p);
      p("Building the Word document…");
      return [out(`${b}.docx`, docx(pdfBlocks(pages)), `${pages.length} page${pages.length > 1 ? "s" : ""}`)];
    }
    case "xlsx": {
      if (kind === "sheet") return [await officeConvert(f, "xlsx", p)];
      const sheets = await sheetsOf(f, kind, !!opts.perPage, p);
      return [out(`${b}.xlsx`, xlsx(sheets), `${sheets.length} sheet${sheets.length > 1 ? "s" : ""}, ${sheets.reduce((n, s) => n + s.rows.length, 0)} rows`)];
    }
    case "csv": {
      const sheets = await sheetsOf(f, kind, !!opts.perPage, p);
      return sheets.map(s => out(sheets.length > 1 ? `${b}-${s.name.replace(/[\\/:*?"<>|]/g, " ")}.csv` : `${b}.csv`, csv(s.rows), `${s.rows.length} rows`));
    }
    case "txt": {
      if (kind === "text") return [{ ...(await officeConvert(f, "txt", p)), type: MIME.txt }];
      if (kind === "sheet") {
        const sheets = await htmlSheets(f, p);
        return [out(`${b}.txt`, new TextEncoder().encode(sheets.map(s => s.rows.map(r => r.map(c => c ?? "").join("\t")).join("\n")).join("\n\n") + "\n"))];
      }
      return [out(`${b}.txt`, new TextEncoder().encode(pdfPlainText(await pdfPages(await toPdf(f, kind, p), p)) + "\n"))];
    }
    case "jpg": {
      const pdf = await toPdf(f, kind, p);
      const { openPdf, renderPage, canvasBlob } = await import("./pdfview.js");
      const doc = await openPdf(await pdf.arrayBuffer());
      const outs: Output[] = [];
      try {
        for (let n = 1; n <= doc.numPages; n++) {
          p(`Rendering page ${n} of ${doc.numPages}…`);
          const c = await renderPage(doc, n, { scale: 150 / 72 });
          outs.push(out(`${b}-p${n}.jpg`, new Uint8Array(await (await canvasBlob(c, "image/jpeg", 0.9)).arrayBuffer()), `${c.width}×${c.height}`));
        }
      } finally { await doc.close(); }
      return outs;
    }
  }
}
