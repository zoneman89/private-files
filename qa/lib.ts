// QA harness. One browser page per test file (engines stay loaded between tests), driven through the app's
// test hook (window.__raf) for speed, plus real clicks in ui.spec.ts. Every test also fails on:
//  - a console error or uncaught exception (CSP violations included)
//  - any network request made after a file was added (the privacy promise)
import { test as base, expect, type Page, type BrowserContext } from "@playwright/test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { PDFDocument } from "pdf-lib";
import { unzipSync, strFromU8 } from "fflate";

export { expect };
export type FileIn = { name: string; type?: string; data: Uint8Array };
export type Out = { name: string; type: string; data: Buffer; note?: string };
export type Panel = [string, ...unknown[]][];
export type Result = { kind: "done" | "error" | "info"; status: string; outputs: Out[]; ms: number; privacy: string };

const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));
export const fixture = (name: string, type = ""): FileIn => ({ name, type, data: readFileSync(here(`fixtures/${name}`)) });

// console noise that is not a defect: LibreOffice logs its normal work as errors, Chrome warns about GC'd frames
// (LibreOffice's "warn:" lines, qpdf's "this.program:" stderr), Chrome warns about GC'd video frames
export const NOISE = [/\[LOK C\+\+\]/, /^\s*$/, /^(warn|info):/, /^this\.program:/, /VideoFrame was garbage collected/, /Failed to load resource.*favicon/];

export class App {
  errors: string[] = [];
  constructor(public page: Page, public context: BrowserContext) {
    page.on("console", m => { if (m.type() === "error" && !NOISE.some(r => r.test(m.text()))) this.errors.push(m.text()); });
    page.on("pageerror", e => this.errors.push(`uncaught: ${e.message}`));
  }
  async open() {
    await this.page.goto("/");
    await this.page.waitForFunction(() => (window as any).__raf && navigator.serviceWorker.controller, null, { timeout: 30_000 });
  }
  takeErrors() { const e = this.errors; this.errors = []; return e; }

  /** Run a tool the way a user would (through the app state), and return what it produced. */
  /** panel: steps for the tool's panel test hook, e.g. [["draw"], ["set", 2, 0.5, 0.8]] or [["=items", [...]]] */
  async run(tool: string, files: FileIn[], opts: Record<string, string> = {}, panel?: Panel): Promise<Result> {
    const payload = files.map(f => ({ name: f.name, type: f.type || "", b64: Buffer.from(f.data).toString("base64") }));
    return this.page.evaluate(async ({ tool, payload, opts, panel }) => {
      const tick = (ms: number) => new Promise(r => setTimeout(r, ms));
      const r = (window as any).__raf;
      const until = async (ok: () => boolean, what: string) => { for (let i = 0; i < 100; i++) { if (ok()) return; await tick(50); } throw new Error("harness: timed out waiting for " + what); };
      [...document.querySelectorAll("button")].find(b => /Clear everything/.test(b.textContent || ""))?.click();
      await until(() => !r.files().length && !r.outputs().length, "Clear");
      r.setTool(tool);
      await until(() => r.tool() === tool, "tool switch");
      for (const [k, v] of Object.entries(opts)) r.setOpt(k, v);
      for (let i = 0; i < 240 && document.querySelector("#engine")?.getAttribute("data-state") === "loading"; i++) await tick(500);
      const eng = document.querySelector("#engine");
      if (eng?.getAttribute("data-state") === "error") return { kind: "error", status: "engine: " + eng.textContent, outputs: [], ms: 0, privacy: "" };
      const bytes = (b64: string) => Uint8Array.from(atob(b64), c => c.charCodeAt(0));
      const before = r.files().length;
      r.addFiles(payload.map(f => new File([bytes(f.b64)], f.name, { type: f.type })));
      await until(() => r.files().length !== before || !payload.length, "files added").catch(() => {});   // rejected files never arrive
      await tick(100);
      if (panel || r.TOOLS.find((t: any) => t.id === tool)?.panel) {
        for (let i = 0; i < 60 && !r.panelReady(); i++) await tick(250);
        if (!panel) panel = [];
        const hook = r.panel().test;
        for (const [m, ...args] of panel) { if (m.startsWith("=")) hook[m.slice(1)] = args[0]; else await hook[m](...args); }
        await tick(250);
      }
      const t0 = performance.now();
      try { await r.run(); } catch { /* the app reports errors in #status */ }
      await tick(200);
      const st = document.querySelector("#status")!;
      const b64 = (u8: Uint8Array) => { let s = ""; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode(...u8.subarray(i, i + 0x8000)); return btoa(s); };
      return {
        kind: st.getAttribute("data-kind") as any, status: st.textContent || "", ms: Math.round(performance.now() - t0),
        outputs: r.outputs().map((o: any) => ({ name: o.name, type: o.type, note: o.note, b64: b64(o.data) })),
        privacy: document.querySelector("#privacyText")?.textContent || "",
      };
    }, { tool, payload, opts, panel }).then((res: any) => ({ ...res, outputs: res.outputs.map((o: any) => ({ ...o, data: Buffer.from(o.b64, "base64") })) }));
  }

  /** Run and require success + the privacy promise. */
  async ok(tool: string, files: FileIn[], opts: Record<string, string> = {}, panel?: Panel) {
    const r = await this.run(tool, files, opts, panel);
    expect(r.kind, `${tool}: ${r.status}`).toBe("done");
    expect(r.outputs.length, `${tool} produced nothing`).toBeGreaterThan(0);
    expect(r.privacy, "a network request was made after files were added").toMatch(/^0 network requests/);
    return r.outputs;
  }
  /** Run and require a clear, human error (not a crash). */
  async fails(tool: string, files: FileIn[], opts: Record<string, string> = {}, panel?: Panel) {
    const r = await this.run(tool, files, opts, panel);
    expect(r.kind, `${tool} should have failed but: ${r.status}`).toBe("error");
    expect(r.status).not.toMatch(/undefined|null|\[object|is not a function|Cannot read prop/);
    return r.status;
  }

  // ---- inputs made in the browser (canvas, MediaRecorder): realistic files without binary fixtures
  async image(text: string, o: { w?: number; h?: number; type?: string; rtl?: boolean; name?: string } = {}): Promise<FileIn> {
    const { w = 1240, h = 1754, type = "image/png" } = o;
    const b64 = await this.page.evaluate(async ({ text, w, h, type, rtl }) => {
      const c = document.createElement("canvas"); c.width = w; c.height = h;
      const g = c.getContext("2d")!; g.fillStyle = "#fff"; g.fillRect(0, 0, w, h); g.fillStyle = "#111";
      g.font = `${Math.round(w / 22)}px Arial, sans-serif`; g.direction = rtl ? "rtl" : "ltr"; g.textAlign = rtl ? "right" : "left";
      text.split("\n").forEach((line, i) => g.fillText(line, rtl ? w - 80 : 80, 160 + i * w / 14));
      g.strokeStyle = "#2563eb"; g.lineWidth = 6; g.strokeRect(40, 40, w - 80, h - 80);
      const blob: Blob = await new Promise(r => c.toBlob(b => r(b!), type, 0.92));
      const u8 = new Uint8Array(await blob.arrayBuffer()); let s = ""; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode(...u8.subarray(i, i + 0x8000));
      return btoa(s);
    }, { text, w, h, type, rtl: !!o.rtl });
    const ext = type.split("/")[1].replace("jpeg", "jpg");
    return { name: o.name || `${text.split("\n")[0].replace(/[^\p{L}\d]+/gu, "-").slice(0, 20) || "image"}.${ext}`, type, data: Buffer.from(b64, "base64") };
  }
  async video(seconds = 4, o: { w?: number; h?: number; audio?: boolean } = {}): Promise<FileIn> {
    const { w = 1280, h = 720, audio = true } = o;
    const b64 = await this.page.evaluate(async ({ seconds, w, h, audio }) => {
      const c = document.createElement("canvas"); c.width = w; c.height = h; const g = c.getContext("2d")!;
      const tracks = [...c.captureStream(30).getVideoTracks()];
      let ac: AudioContext | null = null;
      if (audio) { ac = new AudioContext(); const osc = ac.createOscillator(), d = ac.createMediaStreamDestination(); osc.connect(d); osc.start(); tracks.push(...d.stream.getAudioTracks()); }
      const rec = new MediaRecorder(new MediaStream(tracks), { mimeType: audio ? "video/webm;codecs=vp9,opus" : "video/webm;codecs=vp9" });
      const parts: Blob[] = []; rec.ondataavailable = e => parts.push(e.data);
      let n = 0; const iv = setInterval(() => { g.fillStyle = `hsl(${n * 7},70%,50%)`; g.fillRect(0, 0, w, h); g.fillStyle = "#fff"; g.font = `${h / 6}px sans-serif`; g.fillText("frame " + n++, w / 10, h / 2); }, 33);
      // the audio clock may start late (no user gesture): wait until it runs, or the clip's sound is shorter than its picture
      if (ac) { await ac.resume(); for (let i = 0; i < 40 && ac.currentTime < 0.05; i++) await new Promise(r => setTimeout(r, 25)); }
      rec.start(); await new Promise(r => setTimeout(r, seconds * 1000)); rec.stop(); await new Promise(r => (rec.onstop = r)); clearInterval(iv); ac?.close();
      const u8 = new Uint8Array(await new Blob(parts).arrayBuffer()); let s = ""; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode(...u8.subarray(i, i + 0x8000));
      return btoa(s);
    }, { seconds, w, h, audio });
    return { name: "clip.webm", type: "video/webm", data: Buffer.from(b64, "base64") };
  }
  /** Inspect a media file in the browser (duration, size, playable). */
  async media(f: Out) {
    return this.page.evaluate(async ({ b64, type }) => {
      const el = document.createElement(type.startsWith("audio") ? "audio" : "video");
      el.src = URL.createObjectURL(new Blob([Uint8Array.from(atob(b64), c => c.charCodeAt(0))], { type }));
      await new Promise((res, rej) => { el.onloadedmetadata = res; el.onerror = () => rej(new Error("not playable: " + el.error?.message)); });
      return { duration: el.duration, width: (el as HTMLVideoElement).videoWidth || 0, height: (el as HTMLVideoElement).videoHeight || 0 };
    }, { b64: f.data.toString("base64"), type: f.type });
  }
}

// one page per test file, shared by its tests; every test starts with no errors and checks it ends with none
export const test = base.extend<{ app: App }, { shared: App }>({
  shared: [async ({ browser }, use) => {
    const context = await browser.newContext({ baseURL: process.env.QA_URL || "http://127.0.0.1:5174", acceptDownloads: true });
    const page = await context.newPage();
    const app = new App(page, context);
    await app.open();
    await use(app);
    await context.close();
  }, { scope: "worker" }],
  app: async ({ shared }, use) => {
    shared.takeErrors();
    await use(shared);
    expect(shared.takeErrors(), "console errors / uncaught exceptions").toEqual([]);
  },
});

// ---------- output checks (Node side)
export async function pdf(buf: Uint8Array) {
  if (/\/Encrypt\s*\d+\s+\d+\s+R/.test(Buffer.from(buf).toString("latin1")))
    return { pages: -1, encrypted: true, sizes: [], rotations: [], form: [] as string[], values: {} as Record<string, unknown> };
  const doc = await PDFDocument.load(buf, { ignoreEncryption: true, updateMetadata: false });
  return {
    pages: doc.getPageCount(), encrypted: doc.isEncrypted,
    sizes: doc.getPages().map(p => p.getSize()), rotations: doc.getPages().map(p => p.getRotation().angle),
    form: doc.isEncrypted ? [] : doc.getForm().getFields().map(f => f.getName()),
    values: Object.fromEntries((doc.isEncrypted ? [] : doc.getForm().getFields()).map(f => [f.getName(),
      "getText" in f ? (f as any).getText() : "isChecked" in f ? (f as any).isChecked() : "getSelected" in f ? [(f as any).getSelected()].flat()[0] : undefined])),
  };
}
export async function pdfText(buf: Uint8Array) {
  const pdfjs: any = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const task = pdfjs.getDocument({ data: new Uint8Array(buf), isEvalSupported: false, useSystemFonts: false, verbosity: 0 });
  const doc = await task.promise;
  const pages: string[] = [];
  for (let n = 1; n <= doc.numPages; n++) pages.push((await (await doc.getPage(n)).getTextContent()).items.map((i: any) => i.str).join(" "));
  await task.destroy();
  return pages;
}
export const unzip = (buf: Uint8Array) => Object.fromEntries(Object.entries(unzipSync(new Uint8Array(buf))).map(([k, v]) => [k, v]));
export const zipText = (buf: Uint8Array, path: string) => { const f = unzipSync(new Uint8Array(buf))[path]; if (!f) throw new Error(`${path} missing`); return strFromU8(f); };
export const xmlText = (xml: string) => [...xml.matchAll(/<(?:w:t|t)(?:\s[^>]*)?>([^<]*)<\//g)].map(m => m[1]).join(" ");

export function imageInfo(buf: Uint8Array): { type: string; width: number; height: number } {
  const b = Buffer.from(buf);
  if (b.readUInt32BE(0) === 0x89504e47) return { type: "png", width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
  if (b.toString("ascii", 0, 4) === "RIFF" && b.toString("ascii", 8, 12) === "WEBP") {
    const chunk = b.toString("ascii", 12, 16);
    if (chunk === "VP8X") return { type: "webp", width: 1 + b.readUIntLE(24, 3), height: 1 + b.readUIntLE(27, 3) };
    if (chunk === "VP8L") { const bits = b.readUInt32LE(21); return { type: "webp", width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 }; }
    return { type: "webp", width: b.readUInt16LE(26) & 0x3fff, height: b.readUInt16LE(28) & 0x3fff };
  }
  if (b[0] === 0xff && b[1] === 0xd8) {
    for (let i = 2; i < b.length;) {
      if (b[i] !== 0xff) { i++; continue; }
      const m = b[i + 1], len = b.readUInt16BE(i + 2);
      if (m >= 0xc0 && m <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(m)) return { type: "jpeg", width: b.readUInt16BE(i + 7), height: b.readUInt16BE(i + 5) };
      i += 2 + len;
    }
  }
  throw new Error("not a PNG/JPEG/WebP image");
}
export const magic = (buf: Uint8Array) => {
  const b = Buffer.from(buf);
  if (b.toString("ascii", 0, 5) === "%PDF-") return "pdf";
  if (b.readUInt32BE(0) === 0x504b0304) return "zip";
  if (b.toString("ascii", 4, 8) === "ftyp") return "mp4";
  if (b.readUInt32BE(0) === 0x1a45dfa3) return "webm";
  if (b.toString("ascii", 0, 4) === "RIFF" && b.toString("ascii", 8, 12) === "WAVE") return "wav";
  try { return imageInfo(buf).type; } catch { return "unknown"; }
};
export const csvRows = (buf: Uint8Array) => Buffer.from(buf).toString("utf8").replace(/^﻿/, "").trim().split(/\r?\n/)
  .map(l => l.split(/,(?=(?:[^"]*"[^"]*")*[^"]*$)/).map(c => c.replace(/^"|"$/g, "").replace(/""/g, '"')));

/** A PDF made in Node with pdf-lib: n pages, numbered, optionally with form fields. */
export async function makePdf(pages = 3, o: { form?: boolean; size?: [number, number] } = {}): Promise<FileIn> {
  const { StandardFonts } = await import("pdf-lib");
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (let i = 1; i <= pages; i++) {
    const p = doc.addPage(o.size || [595, 842]);
    p.drawText(`Page ${i} of ${pages} - Private Files QA`, { x: 60, y: 760, size: 24, font });
    p.drawText("The quick brown fox jumps over the lazy dog.", { x: 60, y: 700, size: 14, font });
  }
  if (o.form) {
    const form = doc.getForm(), p = doc.getPage(0);
    form.createTextField("fullName").addToPage(p, { x: 60, y: 600, width: 300, height: 24 });
    form.createTextField("city").addToPage(p, { x: 60, y: 560, width: 300, height: 24 });
    form.createCheckBox("agree").addToPage(p, { x: 60, y: 520, width: 18, height: 18 });
    const dd = form.createDropdown("plan"); dd.addOptions(["Basic", "Pro"]); dd.addToPage(p, { x: 60, y: 480, width: 200, height: 24 });
  }
  return { name: o.form ? "form.pdf" : `doc-${pages}p.pdf`, type: "application/pdf", data: await doc.save() };
}
export const asIn = (o: Out, name = o.name): FileIn => ({ name, type: o.type, data: o.data });
