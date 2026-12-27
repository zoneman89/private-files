// Read the text layer of a PDF (pdf.js) and rebuild its structure: lines, cells, paragraphs, tables.
// Works on PDFs that contain text (made by Word, Excel, a bank, an invoice system). Scans need OCR first.
import { isRtlText, toNumber, type Block, type Cell, type Sheet } from "./ooxml";

type Item = { s: string; x0: number; x1: number; y: number; h: number };
export type CellBox = { text: string; x0: number; x1: number };
export type Line = { y: number; h: number; rtl: boolean; cells: CellBox[]; text: string };

export async function readPdf(data: ArrayBuffer, progress: (m: string) => void = () => {}) {
  const { openPdf } = await import("./pdfview.js");
  const doc = await openPdf(data);
  const pages: Line[][] = [];
  let chars = 0;
  try {
    for (let n = 1; n <= doc.numPages; n++) {
      progress(`Reading page ${n} of ${doc.numPages}…`);
      const page = await doc.getPage(n);
      const vp = page.getViewport({ scale: 1 });
      const tc = await page.getTextContent();
      const items: Item[] = [];
      for (const it of tc.items as any[]) {
        if (!it.str || !it.str.trim()) continue;
        // viewport transform turns PDF coordinates (bottom-up, maybe rotated) into top-down page coordinates
        const [, , , , e, f] = it.transform;
        const [x, y] = vp.convertToViewportPoint(e, f);
        const h = Math.abs(it.height) || Math.hypot(it.transform[2], it.transform[3]) || 10;
        items.push({ s: it.str, x0: x, x1: x + Math.abs(it.width), y, h });
        chars += it.str.replace(/\s/g, "").length;
      }
      pages.push(toLines(items));
      page.cleanup();
    }
  } finally { await doc.close(); }
  return { pages, chars };
}

// items -> lines (same baseline) -> cells (separated by a wide gap)
function toLines(items: Item[]): Line[] {
  items.sort((a, b) => a.y - b.y || a.x0 - b.x0);
  const groups: Item[][] = [];
  for (const it of items) {
    const g = groups[groups.length - 1];
    if (g && Math.abs(g[0].y - it.y) < Math.min(g[0].h, it.h) * 0.5) g.push(it); else groups.push([it]);
  }
  return groups.map(g => {
    g.sort((a, b) => a.x0 - b.x0);
    const h = Math.max(...g.map(i => i.h));
    const rtl = isRtlText(g.map(i => i.s).join(""));
    const cells: CellBox[] = [];
    let cur: Item[] = [];
    const flush = () => {
      if (!cur.length) return;
      // pdf.js gives each piece in reading order; a right-to-left line reads its pieces from right to left
      const parts = rtl ? [...cur].reverse() : cur;
      let text = "";
      for (const [i, p] of parts.entries()) {
        const prev = parts[i - 1];
        const gap = prev ? (rtl ? prev.x0 - p.x1 : p.x0 - prev.x1) : 0;
        text += (prev && gap > h * 0.12 && !/\s$/.test(text) && !/^\s/.test(p.s) ? " " : "") + p.s;
      }
      text = text.replace(/\s+/g, " ").trim();
      // in right-to-left text, sentence punctuation that ends up first really ends the text (".החשבונית" -> "החשבונית.")
      if (rtl) text = text.replace(/^([.,:;!?]+)\s*(?=[\u0590-\u05FF])(.*)$/, "$2$1");
      cells.push({ text, x0: cur[0].x0, x1: Math.max(...cur.map(c => c.x1)) });
      cur = [];
    };
    for (const it of g) {
      const last = cur[cur.length - 1];
      if (last && it.x0 - last.x1 > Math.max(h * 0.9, 6)) flush();
      cur.push(it);
    }
    flush();
    if (rtl) cells.reverse();             // first cell = rightmost, as a Hebrew reader sees it
    return { y: g[0].y, h, rtl, cells, text: cells.map(c => c.text).join("  ") };
  });
}

// usual distance between table rows, from lines that are surely rows (at least as many cells as the row above)
function rowPitch(lines: Line[]): number | undefined {
  const gaps = lines.slice(1).flatMap((l, i) => {
    const a = lines[i];
    return a.cells.length >= 2 && l.cells.length >= a.cells.length && l.y > a.y ? [l.y - a.y] : [];
  }).sort((a, b) => a - b);
  return gaps[Math.floor(gaps.length / 2)];
}
// a short text line right under a table row is the rest of a wrapped cell ("תשלום כרטיס" / "אשראי"), unless it is a
// row of its own with empty cells: such a row keeps the usual row distance, or has text in the first column
function continues(row: Line, l: Line, pitch: number | undefined) {
  const gap = l.y - row.y;
  if (l.cells.length >= row.cells.length || gap >= Math.max(l.h, row.h) * 1.6 || !l.cells.every(c => typeof toNumber(c.text) === "string")) return false;
  const first = l.cells[0].x0 < row.cells[0].x1 && l.cells[0].x1 > row.cells[0].x0;
  if (l.cells.length === 1 && !first) return true;
  return pitch === undefined ? !(first && l.cells.length >= 2) : gap < pitch * 0.9;
}

type Band = [x0: number, x1: number];
const overlaps = (a: number, b: number, band: Band) => a < band[1] - 1 && b > band[0] + 1;
// A column is a horizontal band that the cells of table rows (lines with 2+ cells) cover: overlapping cells share a
// column, so left-, right- and center-aligned values line up. First band = first column as read.
function bandsOf(lines: Line[]): Band[] {
  const rtl = lines.filter(l => l.rtl).length > lines.length / 2;
  const tableLines = lines.filter(l => l.cells.length >= 2);
  // narrowest cells first; a cell that would join two existing bands spans columns (a title, merged cells) and is skipped
  let bands: Band[] = [];
  for (const [a, b] of tableLines.flatMap(l => l.cells.map(c => [c.x0, c.x1] as [number, number])).sort((p, q) => (p[1] - p[0]) - (q[1] - q[0]))) {
    const hit = bands.filter(band => overlaps(a, b, band));
    if (!hit.length) bands.push([a, b]);
    else if (hit.length === 1) { hit[0][0] = Math.min(hit[0][0], a); hit[0][1] = Math.max(hit[0][1], b); }
  }
  bands.sort((p, q) => p[0] - q[0]);
  bands = bands.reduce<[number, number][]>((acc, band) => {     // widened bands that now touch become one
    const last = acc[acc.length - 1];
    if (last && overlaps(band[0], band[1], last)) last[1] = Math.max(last[1], band[1]); else acc.push([...band]);
    return acc;
  }, []);
  if (rtl) bands.reverse();                       // column A = rightmost band
  return bands;
}
// align the cells of many lines into columns
export function columns(lines: Line[], typed = true, bands = bandsOf(lines)): Cell[][] {
  const val = (t: string): Cell => (typed ? toNumber(t) : t);   // Excel gets numbers; Word keeps the text as printed
  if (!lines.length) return [];
  const pitch = rowPitch(lines);
  const width = Math.max(1, bands.length);
  const band = (c: CellBox) => {   // the band this cell overlaps most
    let best = 0, most = -Infinity;
    bands.forEach(([a, b], k) => { const o = Math.min(b, c.x1) - Math.max(a, c.x0); if (o > most) { most = o; best = k; } });
    return best;
  };
  const rows: Cell[][] = [];
  let prev: { line: Line; row: Cell[] } | null = null;    // the table row just above
  for (const l of lines) {
    if (prev && continues(prev.line, l, pitch)) {
      for (const c of l.cells) { const k = band(c); prev.row[k] = prev.row[k] === null ? c.text : `${prev.row[k]} ${c.text}`; }
      prev.line = { ...prev.line, y: l.y };
      continue;
    }
    const row: Cell[] = Array(width).fill(null);
    if (l.cells.length < 2) { row[0] = val(l.text); prev = null; }   // a line of text, not a table row
    else {
      for (const c of l.cells) { const k = band(c); row[k] = row[k] === null ? val(c.text) : `${row[k]} ${c.text}`; }
      prev = { line: l, row };
    }
    rows.push(row);
  }
  return rows;
}
const trimCols = (rows: Cell[][]) => {
  const used = rows[0]?.map((_, i) => rows.some(r => r[i] !== null && r[i] !== "")) ?? [];
  return rows.map(r => r.filter((_, i) => used[i]));
};

// a table row cut by a page break: its last words open the next page ("תשלום כרטיס" | page break | "אשראי").
// Move such a line back to the end of the previous page, so it joins its row there.
export function joinPageBreaks(pages: Line[][]): Line[][] {
  const out = pages.map(p => [...p]);
  for (let i = 1; i < out.length; i++) {
    const prev = out[i - 1], [first, second] = out[i], last = prev[prev.length - 1];
    if (!first || !second || !last || last.cells.length < 2 || second.cells.length < 2 || first.cells.length >= 2) continue;
    const t = first.cells[0].text;
    if (typeof toNumber(t) !== "string" || /page|עמוד|דף\s*\d/i.test(t)) continue;           // numbers and page headers are not row text
    out[i - 1] = [...prev, { ...first, y: last.y + last.h }];
    out[i] = out[i].slice(1);
  }
  return out;
}

export function pdfSheets(pages: Line[][], perPage: boolean, base: string): Sheet[] {
  pages = joinPageBreaks(pages);
  const rtl = pages.flat().filter(l => l.rtl).length > pages.flat().length / 2;
  if (perPage) return pages.map((p, i) => ({ name: `${pages.length > 1 ? "Page " + (i + 1) : base}`, rows: trimCols(columns(p)), rtl }));
  // one sheet: pages with the same layout share their columns, so a column that is empty on one page stays in place;
  // a page with another layout starts a new group of columns
  // the same column on two pages starts, ends or is centered at the same place
  const aligned = (a: Band, b: Band) => [a[0] - b[0], a[1] - b[1], (a[0] + a[1] - b[0] - b[1]) / 2].some(d => Math.abs(d) < 4);
  const groups: { pages: Line[][]; bands: Band[] }[] = [];
  for (const p of pages) {
    const own = bandsOf(p), g = groups[groups.length - 1];
    if (g) {
      const all = bandsOf([...g.pages.flat(), ...p]);
      const shared = own.filter(b => g.bands.some(c => aligned(b, c))).length;
      if (!own.length || !g.bands.length || (shared >= own.length / 2 && all.length >= Math.max(own.length, g.bands.length))) { g.pages.push(p); g.bands = all; continue; }
    }
    groups.push({ pages: [p], bands: own });
  }
  const rows = groups.flatMap(g => trimCols(g.pages.flatMap(p => columns(p, true, g.bands))));
  return [{ name: base, rows, rtl }];
}

// Newspaper columns look like a table (lines side by side), but nearly every "cell" is a piece of a sentence.
// Returns their lines one column after the other, and where they end; null when it is a real table.
function newspaper(lines: Line[], from: number, to: number): { lines: Line[]; end: number } | null {
  const run = lines.slice(from, to), cells = run.flatMap(l => l.cells);
  if (run.length < 5 || cells.filter(c => c.text.split(" ").length >= 3).length < cells.length * 0.8) return null;
  if (cells.some(c => typeof toNumber(c.text) === "number")) return null;
  if ((rowPitch(run) ?? Infinity) > run[0].h * 1.6) return null;      // table rows usually have more air
  const bands = bandsOf(run);
  if (bands.length < 2 || bands.length > 4) return null;
  // a longer column goes on alone below the others
  let end = to;
  while (end < lines.length && lines[end].y - lines[end - 1].y < lines[end].h * 1.6 && Math.abs(lines[end].h - run[0].h) < 1
    && lines[end].cells.every(c => bands.filter(b => overlaps(c.x0, c.x1, b)).length === 1)) end++;
  const all = lines.slice(from, end);
  return { end, lines: bands.flatMap(b => all.flatMap(l => {
    const mine = l.cells.filter(c => overlaps(c.x0, c.x1, b) && bands.find(x => overlaps(c.x0, c.x1, x)) === b);
    return mine.length ? [{ ...l, cells: mine, text: mine.map(c => c.text).join(" ") }] : [];
  })).map(l => ({ ...l, cells: [{ ...l.cells[0], text: l.text }] })) };
}

// lines -> Word blocks: paragraphs (joined lines), headings (bigger text), tables (3+ lines in a row with 2+ cells)
export function pdfBlocks(pages: Line[][]): Block[] {
  pages = joinPageBreaks(pages);
  const blocks: Block[] = [];
  const sizes = pages.flat().map(l => l.h).sort((a, b) => a - b);
  const body = sizes[Math.floor(sizes.length / 2)] || 10;
  pages.forEach((lines, pi) => {
    let pageBreak = pi > 0;
    const pitch = rowPitch(lines);
    for (let i = 0; i < lines.length; ) {
      // table run
      let j = i, last = -1;
      while (j < lines.length && (lines[j].cells.length >= 2 || (last >= 0 && continues(lines[last], lines[j], pitch)))) { if (lines[j].cells.length >= 2) last = j; j++; }
      const news = newspaper(lines, i, j);
      if (news) { lines = [...lines.slice(0, i), ...news.lines, ...lines.slice(news.end)]; continue; }
      if (j - i >= 3) {
        const rows = trimCols(columns(lines.slice(i, j), false)).map(r => r.map(v => (v === null ? "" : String(v))));
        blocks.push({ kind: "table", rows, rtl: lines[i].rtl, pageBreak });
        pageBreak = false; i = j; continue;
      }
      // paragraph: following lines join while the gap is a normal line gap and the size and direction stay the same
      const first = lines[i];
      let text = first.cells.map(c => c.text).join(" ");
      let k = i + 1;
      while (k < lines.length && lines[k].cells.length < 2) {
        const prev = lines[k - 1], l = lines[k];
        if (l.rtl !== first.rtl || Math.abs(l.h - first.h) > first.h * 0.2 || l.y - prev.y > Math.max(prev.h, l.h) * 1.75) break;
        if (l.y < prev.y && /[.!?:]$/.test(text)) break;             // next newspaper column, after a finished sentence
        const next = l.cells.map(c => c.text).join(" ");
        text = !first.rtl && /[a-z]-$/i.test(text) ? text.slice(0, -1) + next : text + " " + next;   // re-join hyphenated words
        k++;
      }
      const heading = first.h > body * 1.6 ? 1 : first.h > body * 1.25 ? 2 : undefined;
      blocks.push({ kind: "p", text: text.replace(/\s+/g, " ").trim(), rtl: first.rtl, heading, pageBreak });
      pageBreak = false; i = k;
    }
  });
  return blocks;
}

export const pdfPlainText = (pages: Line[][]) =>
  pages.map(p => p.map(l => l.cells.map(c => c.text).join("\t")).join("\n")).join("\n\n");
