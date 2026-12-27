// Minimal Word (.docx) and Excel (.xlsx) writers. Small, dependency-free (fflate for the ZIP), right-to-left aware.
import { zipSync, strToU8 } from "fflate";

export type Cell = string | number | null;
export type Sheet = { name: string; rows: Cell[][]; rtl?: boolean };
export type Block =
  | { kind: "p"; text: string; rtl: boolean; heading?: 1 | 2; pageBreak?: boolean }
  | { kind: "table"; rows: string[][]; rtl: boolean; pageBreak?: boolean };

const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
// XML 1.0 forbids most control characters; PDFs and spreadsheets do contain them
const esc = (s: string) => s.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g, "")
  .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const zip = (files: Record<string, string>) => zipSync(Object.fromEntries(Object.entries(files).map(([k, v]) => [k, strToU8(v)])), { level: 6 });
const RELS_NS = "http://schemas.openxmlformats.org/package/2006/relationships";
const OFFDOC = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument";
export const isRtlText = (s: string) => (s.match(/[֐-ࣿיִ-﷿ﹰ-﻿]/g)?.length ?? 0) > (s.match(/[A-Za-z]/g)?.length ?? 0);

// ---------- Excel
const colName = (i: number) => { let s = ""; for (i++; i > 0; i = Math.floor((i - 1) / 26)) s = String.fromCharCode(65 + (i - 1) % 26) + s; return s; };
function sheetNames(sheets: Sheet[]) {
  const used = new Set<string>();
  return sheets.map((s, i) => {
    let n = (s.name || `Sheet${i + 1}`).replace(/[\[\]:*?/\\]/g, " ").trim().slice(0, 31) || `Sheet${i + 1}`;
    for (let k = 2; used.has(n.toLowerCase()); k++) n = n.slice(0, 27) + ` (${k})`;
    used.add(n.toLowerCase());
    return n;
  });
}
export function xlsx(sheets: Sheet[]): Uint8Array {
  if (!sheets.length) sheets = [{ name: "Sheet1", rows: [] }];
  const names = sheetNames(sheets);
  const files: Record<string, string> = {
    "[Content_Types].xml": XML + `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join("")}</Types>`,
    "_rels/.rels": XML + `<Relationships xmlns="${RELS_NS}"><Relationship Id="rId1" Type="${OFFDOC}" Target="xl/workbook.xml"/></Relationships>`,
    "xl/workbook.xml": XML + `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${names.map((n, i) => `<sheet name="${esc(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")}</sheets></workbook>`,
    "xl/_rels/workbook.xml.rels": XML + `<Relationships xmlns="${RELS_NS}">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join("")}<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`,
    // style 1 = bold (first row)
    "xl/styles.xml": XML + `<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Arial"/></font><font><b/><sz val="11"/><name val="Arial"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="2"><xf fontId="0"/><xf fontId="1" applyFont="1"/></cellXfs></styleSheet>`,
  };
  sheets.forEach((s, i) => {
    const width = s.rows.reduce((m, r) => Math.max(m, r.length), 0);
    const cols = Array.from({ length: width }, (_, c) => {
      const len = s.rows.reduce((m, r) => Math.max(m, String(r[c] ?? "").length), 4);
      return `<col min="${c + 1}" max="${c + 1}" width="${Math.min(60, len + 2)}" customWidth="1"/>`;
    }).join("");
    const rows = s.rows.map((r, ri) => `<row r="${ri + 1}">${r.map((v, ci) => {
      if (v === null || v === "") return "";
      const ref = colName(ci) + (ri + 1), st = ri === 0 && s.rows.length > 1 ? ' s="1"' : "";
      return typeof v === "number" ? `<c r="${ref}"${st}><v>${v}</v></c>` : `<c r="${ref}"${st} t="inlineStr"><is><t xml:space="preserve">${esc(v)}</t></is></c>`;
    }).join("")}</row>`).join("");
    files[`xl/worksheets/sheet${i + 1}.xml`] = XML + `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"${s.rtl ? ' rightToLeft="1"' : ""}/></sheetViews>${cols ? `<cols>${cols}</cols>` : ""}<sheetData>${rows}</sheetData></worksheet>`;
  });
  return zip(files);
}

// "4,900" / "-12.50" / "(1,200)" -> number; anything else stays text (dates, IDs with leading zeros, area codes "(03)", currency signs)
export function toNumber(s: string): Cell {
  const t = s.trim();
  if (!/^\(?-?(\d{1,3}(,\d{3})+|\d+)(\.\d+)?\)?$/.test(t) || /^\(?-?0\d/.test(t) || t.replace(/\D/g, "").length > 15) return t;
  const neg = t.startsWith("(") && t.endsWith(")");
  const n = Number(t.replace(/[(),]/g, ""));
  return Number.isFinite(n) ? (neg ? -n : n) : t;
}

// ---------- CSV (UTF-8 with BOM so Excel shows Hebrew correctly)
export const csv = (rows: Cell[][]) => new TextEncoder().encode("﻿" + rows.map(r => r.map(v => {
  const s = String(v ?? "");
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}).join(",")).join("\r\n") + "\r\n");

// Text files as people have them: UTF-8, UTF-16, or an old Windows encoding. Hebrew words are runs of the bytes E0-FA;
// in Western text those are accented letters, which mostly stand alone between plain ones.
export function decodeText(data: Uint8Array): string {
  const utf16 = data[0] === 0xff && data[1] === 0xfe ? "utf-16le" : data[0] === 0xfe && data[1] === 0xff ? "utf-16be" : "";
  try { return new TextDecoder(utf16 || "utf-8", { fatal: true }).decode(data); } catch {}
  let inRuns = 0, alone = 0;
  for (let i = 0; i < data.length;) {
    let j = i;
    while (j < data.length && data[j] >= 0xe0 && data[j] <= 0xfa) j++;
    if (j - i > 1) inRuns += j - i; else if (j > i) alone++;
    i = Math.max(j, i + 1);
  }
  return new TextDecoder(inRuns > alone ? "windows-1255" : "windows-1252").decode(data);
}

// CSV as people have it: comma, semicolon or tab; UTF-8, UTF-16 or the old Hebrew Windows encoding; quoted cells
export function parseCsv(data: Uint8Array): Cell[][] {
  let s = decodeText(data);
  const hint = /^sep=(.)\r?\n/i.exec(s);
  if (hint) s = s.slice(hint[0].length);
  const first = s.slice(0, 20_000).replace(/"[^"]*"/g, "").split(/\r?\n/).find(l => l.trim()) || "";
  const sep = hint?.[1] ?? [",", ";", "\t"].map(c => [c, first.split(c).length] as const).reduce((a, b) => (b[1] > a[1] ? b : a))[0];
  const rows: Cell[][] = [];
  let row: Cell[] = [], cell = "", quoted = false;
  const endCell = () => { row.push(toNumber(cell)); cell = ""; };
  const endRow = () => { endCell(); rows.push(row); row = []; };
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quoted) { if (c !== '"') cell += c; else if (s[i + 1] === '"') { cell += c; i++; } else quoted = false; }
    else if (c === '"' && cell === "") quoted = true;
    else if (c === sep) endCell();
    else if (c === "\n" || c === "\r") { if (c === "\r" && s[i + 1] === "\n") i++; endRow(); }
    else cell += c;
  }
  if (cell || row.length) endRow();
  return rows;
}

// ---------- Word
function run(text: string, rtl: boolean, heading?: 1 | 2) {
  const size = heading === 1 ? 36 : heading === 2 ? 28 : 22;
  const rpr = `<w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:cs="Arial"/>${heading ? "<w:b/><w:bCs/>" : ""}<w:sz w:val="${size}"/><w:szCs w:val="${size}"/>${rtl ? "<w:rtl/>" : ""}</w:rPr>`;
  return `<w:r>${rpr}<w:t xml:space="preserve">${esc(text)}</w:t></w:r>`;
}
const para = (text: string, rtl: boolean, opts: { heading?: 1 | 2; pageBreak?: boolean } = {}) =>
  `<w:p><w:pPr>${opts.pageBreak ? "<w:pageBreakBefore/>" : ""}${rtl ? "<w:bidi/>" : ""}<w:spacing w:after="120"/></w:pPr>${run(text, rtl, opts.heading)}</w:p>`;
export function docx(blocks: Block[]): Uint8Array {
  const body = blocks.map(b => {
    if (b.kind === "p") return para(b.text, b.rtl, b);
    const width = Math.max(1, ...b.rows.map(r => r.length));
    const border = ["top", "left", "bottom", "right", "insideH", "insideV"].map(k => `<w:${k} w:val="single" w:sz="4" w:color="999999"/>`).join("");
    const rows = b.rows.map(r => `<w:tr>${Array.from({ length: width }, (_, i) => `<w:tc><w:tcPr><w:tcW w:w="0" w:type="auto"/></w:tcPr>${para(r[i] ?? "", isRtlText(r[i] ?? "") || b.rtl)}</w:tc>`).join("")}</w:tr>`).join("");
    return (b.pageBreak ? para("", b.rtl, { pageBreak: true }) : "") +
      `<w:tbl><w:tblPr>${b.rtl ? "<w:bidiVisual/>" : ""}<w:tblW w:w="5000" w:type="pct"/><w:tblBorders>${border}</w:tblBorders></w:tblPr><w:tblGrid>${"<w:gridCol/>".repeat(width)}</w:tblGrid>${rows}</w:tbl>` + para("", b.rtl);
  }).join("");
  const rtlDoc = blocks.filter(b => b.rtl).length > blocks.length / 2;
  return zip({
    "[Content_Types].xml": XML + `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`,
    "_rels/.rels": XML + `<Relationships xmlns="${RELS_NS}"><Relationship Id="rId1" Type="${OFFDOC}" Target="word/document.xml"/></Relationships>`,
    "word/document.xml": XML + `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body || para("", rtlDoc)}<w:sectPr>${rtlDoc ? "<w:bidi/>" : ""}<w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134" w:header="709" w:footer="709" w:gutter="0"/></w:sectPr></w:body></w:document>`,
  });
}
