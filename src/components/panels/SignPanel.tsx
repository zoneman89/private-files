// Draw or type a signature, then click on the page where it goes.
import { useEffect, useRef, useState } from "react";
import { Eraser } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Slider } from "@/components/ui/slider";
import { Spinner } from "@/components/ui/spinner";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { PanelProps } from "./types";

const INK = "#1e3a8a";
const SCRIPT_FONT = "'Snell Roundhand', 'Segoe Script', 'Brush Script MT', cursive";

// crop transparent edges of the signature pad
function trim(c: HTMLCanvasElement) {
  const g = c.getContext("2d")!, { data, width: W, height: H } = g.getImageData(0, 0, c.width, c.height);
  let x0 = W, y0 = H, x1 = 0, y1 = 0;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (data[(y * W + x) * 4 + 3]) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  if (x1 < x0) return c;
  const out = document.createElement("canvas");
  out.width = x1 - x0 + 12; out.height = y1 - y0 + 12;
  out.getContext("2d")!.drawImage(c, x0 - 6, y0 - 6, out.width, out.height, 0, 0, out.width, out.height);
  return out;
}

export function SignPanel({ files: [f], onReady }: PanelProps) {
  const pad = useRef<HTMLCanvasElement>(null);
  const preview = useRef<HTMLDivElement>(null);
  const docRef = useRef<any>(null);
  const [n, setN] = useState(0);
  const [mode, setMode] = useState("draw");
  const [typed, setTyped] = useState("");
  const [drawn, setDrawn] = useState(false);
  const [page, setPage] = useState(0);
  const [pos, setPos] = useState({ x: 0.7, y: 0.85 });
  const [w, setW] = useState(0.3);
  const drawing = useRef(false);

  // open the PDF once
  useEffect(() => {
    let alive = true;
    (async () => {
      const { openPdf } = await import("@/engine/pdfview.js");
      const doc = await openPdf(await f.arrayBuffer());
      if (!alive) return doc.close();
      docRef.current = doc; setN(doc.numPages); setPage(doc.numPages - 1);
    })().catch(e => onReady(null, e));
    return () => { alive = false; docRef.current?.close(); docRef.current = null; };
  }, [f]);

  // render the chosen page
  useEffect(() => {
    if (!n || !docRef.current) return;
    (async () => {
      const { renderPage } = await import("@/engine/pdfview.js");
      const c: HTMLCanvasElement = await renderPage(docRef.current, page + 1, { width: 420 });
      c.className = "block h-auto max-w-full cursor-crosshair";
      c.onclick = e => { const r = c.getBoundingClientRect(); setPos({ x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height }); };
      preview.current?.querySelector("canvas")?.remove();
      preview.current?.prepend(c);
    })();
  }, [n, page]);

  // pad pen setup
  useEffect(() => {
    const g = pad.current?.getContext("2d");
    if (g) { g.lineWidth = 3.2; g.lineCap = "round"; g.lineJoin = "round"; g.strokeStyle = INK; }
  }, [n]);

  useEffect(() => {
    if (!n) return;
    onReady({
      async opts() {
        const { textPng, canvasBlob } = await import("@/engine/pdfview.js");
        let png: Uint8Array;
        if (mode === "type") {
          if (!typed.trim()) throw new Error("Type your name");
          png = await textPng(typed.trim(), { font: `italic 120px ${SCRIPT_FONT}`, color: INK });
        } else {
          if (!drawn) throw new Error("Draw your signature first");
          png = new Uint8Array(await (await canvasBlob(trim(pad.current!), "image/png")).arrayBuffer());
        }
        return { png, page, x: pos.x, y: pos.y, w };
      },
      test: {
        draw: () => { const g = pad.current!.getContext("2d")!; g.beginPath(); g.moveTo(40, 150); g.bezierCurveTo(150, 20, 250, 190, 380, 60); g.lineTo(560, 120); g.stroke(); setDrawn(true); },
        set: (p: number, x: number, y: number) => { setPage(p); setPos({ x, y }); },
      },
    });
  }, [n, mode, typed, drawn, page, pos, w]);

  if (!n) return <p className="flex items-center gap-2 text-sm text-muted-foreground"><Spinner /> Opening PDF…</p>;
  const pt = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const c = pad.current!, r = c.getBoundingClientRect();
    return [(e.clientX - r.left) * c.width / r.width, (e.clientY - r.top) * c.height / r.height] as const;
  };
  const g = () => pad.current!.getContext("2d")!;

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_auto]">
      <div className="space-y-4">
        <Tabs value={mode} onValueChange={setMode}>
          <TabsList><TabsTrigger value="draw">Draw</TabsTrigger><TabsTrigger value="type">Type</TabsTrigger></TabsList>
          <TabsContent value="draw" forceMount hidden={mode !== "draw"} className="space-y-2">
            <canvas ref={pad} width={600} height={200} aria-label="Signature pad"
              className="block aspect-[3/1] w-full max-w-xl cursor-crosshair touch-none rounded-xl border border-dashed bg-white"
              onPointerDown={e => { drawing.current = true; setDrawn(true); pad.current!.setPointerCapture(e.pointerId); g().beginPath(); g().moveTo(...pt(e)); }}
              onPointerMove={e => { if (drawing.current) { g().lineTo(...pt(e)); g().stroke(); } }}
              onPointerUp={() => { drawing.current = false; }} />
            <Button variant="ghost" size="sm" onClick={() => { g().clearRect(0, 0, 600, 200); setDrawn(false); }}><Eraser /> Clear</Button>
          </TabsContent>
          <TabsContent value="type">
            <Input value={typed} onChange={e => setTyped(e.target.value)} placeholder="Type your name" aria-label="Typed signature"
              className="h-14 max-w-xl text-3xl italic text-blue-900" style={{ fontFamily: SCRIPT_FONT }} />
          </TabsContent>
        </Tabs>
        <div className="flex flex-wrap items-end gap-6">
          <div className="grid gap-2">
            <Label>Page</Label>
            <Select value={String(page)} onValueChange={v => setPage(Number(v))}>
              <SelectTrigger className="w-32" aria-label="Page"><SelectValue /></SelectTrigger>
              <SelectContent>{[...Array(n)].map((_, i) => <SelectItem key={i} value={String(i)}>Page {i + 1}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          <div className="grid w-48 gap-3">
            <Label>Size</Label>
            <Slider min={10} max={60} value={[Math.round(w * 100)]} onValueChange={([v]) => setW(v / 100)} aria-label="Signature size" />
          </div>
        </div>
        <p className="text-sm text-muted-foreground">Click on the page where the signature should go.</p>
      </div>
      <div ref={preview} className="relative inline-block self-start overflow-hidden rounded-lg border shadow-sm">
        <div className="pointer-events-none absolute grid aspect-[3/1] -translate-x-1/2 -translate-y-1/2 place-items-center rounded border-2 border-dashed border-blue-600 bg-blue-600/10 text-[11px] text-blue-700"
          style={{ left: `${pos.x * 100}%`, top: `${pos.y * 100}%`, width: `${w * 100}%` }}>signature</div>
      </div>
    </div>
  );
}
