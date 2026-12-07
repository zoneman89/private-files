// Edit a PDF on the page: add text (any language), highlight, white-out, redact (really removes what is underneath),
// add an image (logo, stamp) and lines. Click to place text and images; drag to draw boxes and lines.
// Positions are fractions of the page as it is shown (top-left origin); the worker maps them to PDF space.
import { useEffect, useRef, useState } from "react";
import { Type, Highlighter, Eraser, SquareX, ImagePlus, Minus, Trash2, Undo2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Slider } from "@/components/ui/slider";
import { Spinner } from "@/components/ui/spinner";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { PanelProps } from "./types";

type Mode = "text" | "highlight" | "whiteout" | "redact" | "image" | "line";
export type EditItem =
  | { type: "text"; page: number; x: number; y: number; text: string; size: number; color: string }
  | { type: "highlight" | "whiteout" | "redact"; page: number; x: number; y: number; w: number; h: number }
  | { type: "image"; page: number; x: number; y: number; w: number; h: number; src: string }
  | { type: "line"; page: number; x: number; y: number; x2: number; y2: number; color: string };

const MODES: [Mode, string, typeof Type, string][] = [
  ["text", "Text", Type, "Click where the text starts (for Hebrew: where it ends on the right)."],
  ["highlight", "Highlight", Highlighter, "Drag over the text to highlight."],
  ["whiteout", "White-out", Eraser, "Drag to cover something with white. To fix a word: white it out, then add new text on top. The old text is only hidden; use Redact for private information."],
  ["redact", "Redact", SquareX, "Drag over private information. It is removed from the file for good: that page becomes an image (its text can no longer be selected or searched)."],
  ["image", "Image", ImagePlus, "Choose an image (logo, stamp), then click where it goes."],
  ["line", "Line", Minus, "Drag to draw a line."],
];
const COLORS: [string, string][] = [["#111827", "Black"], ["#1e3a8a", "Blue"], ["#e5383b", "Red"], ["#15803d", "Green"]];
const PREVIEW_W = 520;
const isRtl = (s: string) => /[֐-׿؀-ۿ]/.test(s);
const clamp = (v: number) => Math.min(1, Math.max(0, v));

export function EditPanel({ files: [f], onReady }: PanelProps) {
  const holder = useRef<HTMLDivElement>(null);
  const docRef = useRef<any>(null);
  const [n, setN] = useState(0);
  const [page, setPage] = useState(0);
  const [view, setView] = useState({ w: 1, h: 1 });   // page size as shown, in PDF points
  const [mode, setMode] = useState<Mode>("text");
  const [text, setText] = useState("");
  const [size, setSize] = useState(12);
  const [color, setColor] = useState(COLORS[0][0]);
  const [img, setImg] = useState<{ src: string; ratio: number } | null>(null);
  const [imgW, setImgW] = useState(0.25);
  const [items, setItems] = useState<EditItem[]>([]);
  const [drag, setDrag] = useState<{ x: number; y: number; x2: number; y2: number } | null>(null);

  useEffect(() => {
    let alive = true;
    (async () => {
      const { openPdf } = await import("@/engine/pdfview.js");
      const doc = await openPdf(await f.arrayBuffer());
      if (!alive) return doc.close();
      docRef.current = doc; setN(doc.numPages);
    })().catch(e => onReady(null, e));
    return () => { alive = false; docRef.current?.close(); docRef.current = null; };
  }, [f]);

  useEffect(() => {
    if (!n || !docRef.current) return;
    let alive = true;
    (async () => {
      const { renderPage } = await import("@/engine/pdfview.js");
      const p = await docRef.current.getPage(page + 1);
      const vp = p.getViewport({ scale: 1 });
      const c: HTMLCanvasElement = await renderPage(docRef.current, page + 1, { width: PREVIEW_W * 2 });
      if (!alive) return;
      setView({ w: vp.width, h: vp.height });
      c.className = "block h-auto w-full";
      holder.current?.querySelector("canvas")?.remove();
      holder.current?.prepend(c);
    })();
    return () => { alive = false; };
  }, [n, page]);

  // hand the edits to the tool: redacted pages are rasterized here (pdf.js), with the boxes burnt in
  useEffect(() => {
    if (!n) return;
    onReady({
      async opts() {
        if (!items.length) throw new Error("Add something to the page first: text, a highlight, a box, an image or a line.");
        const { renderPage, canvasBlob } = await import("@/engine/pdfview.js");
        const flat: Record<number, { jpg: Uint8Array; w: number; h: number }> = {};
        const SCALE = 200 / 72;
        for (const pg of new Set(items.filter(i => i.type === "redact").map(i => i.page))) {
          const c: HTMLCanvasElement = await renderPage(docRef.current, pg + 1, { scale: SCALE });
          const g = c.getContext("2d")!;
          g.fillStyle = "#000";
          for (const it of items) if (it.type === "redact" && it.page === pg) g.fillRect(it.x * c.width, it.y * c.height, it.w * c.width, it.h * c.height);
          flat[pg] = { jpg: new Uint8Array(await (await canvasBlob(c, "image/jpeg", 0.92)).arrayBuffer()), w: c.width / SCALE, h: c.height / SCALE };
          c.width = c.height = 0;
        }
        const out = await Promise.all(items.filter(i => i.type !== "redact").map(async i =>
          i.type === "image" ? { ...i, src: undefined, png: await pngBytes(i.src) } : i.type === "text" ? { ...i, rtl: isRtl(i.text) } : i));
        return { items: out, flat };
      },
      test: {
        add: (it: EditItem) => setItems(v => [...v, it]),
        page: (p: number) => setPage(p),
      },
    });
  }, [n, items]);

  if (!n) return <p className="flex items-center gap-2 text-sm text-muted-foreground"><Spinner /> Opening PDF…</p>;

  const at = (e: React.PointerEvent) => {
    const r = holder.current!.getBoundingClientRect();
    return { x: clamp((e.clientX - r.left) / r.width), y: clamp((e.clientY - r.top) / r.height) };
  };
  const add = (it: EditItem) => setItems(v => [...v, it]);
  const down = (e: React.PointerEvent) => {
    const p = at(e);
    if (mode === "text") {
      if (!text.trim()) return;
      add({ type: "text", page, x: p.x, y: p.y, text, size, color });
    } else if (mode === "image") {
      if (!img) return;
      const h = imgW * view.w / img.ratio / view.h;
      add({ type: "image", page, x: clamp(p.x - imgW / 2), y: clamp(p.y - h / 2), w: imgW, h, src: img.src });
    } else {
      (e.target as HTMLElement).setPointerCapture(e.pointerId);
      setDrag({ x: p.x, y: p.y, x2: p.x, y2: p.y });
    }
  };
  const move = (e: React.PointerEvent) => { if (drag) { const p = at(e); setDrag({ ...drag, x2: p.x, y2: p.y }); } };
  const up = () => {
    if (!drag) return;
    const { x, y, x2, y2 } = drag; setDrag(null);
    if (Math.hypot((x2 - x) * view.w, (y2 - y) * view.h) < 4) return;   // a click, not a drag
    if (mode === "line") add({ type: "line", page, x, y, x2, y2, color });
    else add({ type: mode as "highlight", page, x: Math.min(x, x2), y: Math.min(y, y2), w: Math.abs(x2 - x), h: Math.abs(y2 - y) });
  };
  const pickImage = async (file?: File) => {
    if (!file) return;
    const src = await new Promise<string>((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.onerror = rej; r.readAsDataURL(file); });
    const im = new Image(); im.src = src; await im.decode();
    setImg({ src, ratio: im.naturalWidth / im.naturalHeight });
  };

  const k = 100, px = (pt: number) => `${(pt / view.w) * 100}cqw`;   // PDF points → share of the preview width
  const hint = MODES.find(m => m[0] === mode)![3];
  const here = items.map((it, i) => ({ it, i })).filter(({ it }) => it.page === page);

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,18rem)_1fr]">
      <div className="space-y-4">
        <div className="grid grid-cols-3 gap-1.5" role="radiogroup" aria-label="What to add">
          {MODES.map(([m, label, Icon]) => (
            <Button key={m} size="sm" variant={mode === m ? "default" : "outline"} role="radio" aria-checked={mode === m} onClick={() => setMode(m)}>
              <Icon /> {label}
            </Button>
          ))}
        </div>
        {mode === "text" && <div className="space-y-3">
          <Input value={text} onChange={e => setText(e.target.value)} placeholder="Text to add" aria-label="Text to add" dir="auto" />
          <div className="flex items-end gap-4">
            <div className="grid flex-1 gap-2"><Label>Size {size}</Label><Slider min={6} max={48} value={[size]} onValueChange={([v]) => setSize(v)} aria-label="Text size" /></div>
          </div>
        </div>}
        {(mode === "text" || mode === "line") && <div className="flex gap-2" role="radiogroup" aria-label="Color">
          {COLORS.map(([c, name]) => <button key={c} role="radio" aria-checked={color === c} aria-label={name} onClick={() => setColor(c)}
            className={`size-7 rounded-full border-2 ${color === c ? "ring-2 ring-ring ring-offset-2" : ""}`} style={{ background: c }} />)}
        </div>}
        {mode === "image" && <div className="space-y-3">
          <Input type="file" accept="image/png,image/jpeg,image/webp" aria-label="Choose an image" onChange={e => pickImage(e.target.files?.[0])} />
          <div className="grid gap-2"><Label>Width</Label><Slider min={5} max={80} value={[Math.round(imgW * 100)]} onValueChange={([v]) => setImgW(v / 100)} aria-label="Image width" /></div>
        </div>}
        <p className="text-sm text-muted-foreground">{hint}</p>
        <div className="flex flex-wrap items-center gap-2">
          {n > 1 && <Select value={String(page)} onValueChange={v => setPage(Number(v))}>
            <SelectTrigger className="w-32" aria-label="Page"><SelectValue /></SelectTrigger>
            <SelectContent>{[...Array(n)].map((_, i) => <SelectItem key={i} value={String(i)}>Page {i + 1}</SelectItem>)}</SelectContent>
          </Select>}
          <Button size="sm" variant="ghost" disabled={!items.length} onClick={() => setItems(v => v.slice(0, -1))}><Undo2 /> Undo</Button>
        </div>
        {!!items.length && <ul className="space-y-1 text-sm" aria-label="Changes">
          {items.map((it, i) => (
            <li key={i} className="flex items-center justify-between gap-2 rounded-md border px-2 py-1">
              <span className="truncate">{MODES.find(m => m[0] === it.type)![1]}{it.type === "text" ? `: ${it.text}` : ""} <span className="text-muted-foreground">· p. {it.page + 1}</span></span>
              <Button size="icon-xs" variant="ghost" aria-label={`Remove change ${i + 1}`} onClick={() => setItems(v => v.filter((_, j) => j !== i))}><Trash2 /></Button>
            </li>))}
        </ul>}
      </div>
      <div ref={holder} onPointerDown={down} onPointerMove={move} onPointerUp={up}
        className="relative w-full max-w-[520px] cursor-crosshair touch-none select-none self-start overflow-hidden rounded-lg border shadow-sm [container-type:inline-size]">
        {here.map(({ it, i }) => {
          const box = "x" in it && "w" in it ? { left: `${it.x * k}%`, top: `${it.y * k}%`, width: `${it.w * k}%`, height: `${it.h * k}%` } : {};
          if (it.type === "text") return <div key={i} dir="auto" className="pointer-events-none absolute whitespace-pre font-[Helvetica,Arial,sans-serif]"
            style={{ left: `${it.x * k}%`, top: `${it.y * k}%`, fontSize: px(it.size), lineHeight: 1.25, color: it.color, transform: isRtl(it.text) ? "translateX(-100%)" : undefined }}>{it.text}</div>;
          if (it.type === "highlight") return <div key={i} className="pointer-events-none absolute bg-yellow-300/45 mix-blend-multiply" style={box} />;
          if (it.type === "whiteout") return <div key={i} className="pointer-events-none absolute bg-white outline outline-1 outline-dashed outline-gray-300" style={box} />;
          if (it.type === "redact") return <div key={i} className="pointer-events-none absolute bg-black" style={box} />;
          if (it.type === "image") return <img key={i} src={it.src} alt="" className="pointer-events-none absolute" style={box} />;
          if (it.type !== "line") return null;
          return <svg key={i} className="pointer-events-none absolute inset-0 size-full" viewBox="0 0 100 100" preserveAspectRatio="none">
            <line x1={it.x * 100} y1={it.y * 100} x2={it.x2 * 100} y2={it.y2 * 100} stroke={it.color} strokeWidth={1.5} vectorEffect="non-scaling-stroke" /></svg>;
        })}
        {drag && (mode === "line"
          ? <svg className="pointer-events-none absolute inset-0 size-full" viewBox="0 0 100 100" preserveAspectRatio="none">
              <line x1={drag.x * 100} y1={drag.y * 100} x2={drag.x2 * 100} y2={drag.y2 * 100} stroke={color} strokeWidth={1.5} vectorEffect="non-scaling-stroke" /></svg>
          : <div className={`pointer-events-none absolute border border-dashed border-blue-600 ${mode === "redact" ? "bg-black/70" : mode === "highlight" ? "bg-yellow-300/45" : "bg-white/80"}`}
              style={{ left: `${Math.min(drag.x, drag.x2) * k}%`, top: `${Math.min(drag.y, drag.y2) * k}%`, width: `${Math.abs(drag.x2 - drag.x) * k}%`, height: `${Math.abs(drag.y2 - drag.y) * k}%` }} />)}
      </div>
    </div>
  );
}

// any image the browser can show → PNG bytes (pdf-lib embeds PNG and JPEG only)
async function pngBytes(src: string) {
  const im = new Image(); im.src = src; await im.decode();
  const c = document.createElement("canvas"); c.width = im.naturalWidth; c.height = im.naturalHeight;
  c.getContext("2d")!.drawImage(im, 0, 0);
  const { canvasBlob } = await import("@/engine/pdfview.js");
  return new Uint8Array(await (await canvasBlob(c, "image/png")).arrayBuffer());
}
