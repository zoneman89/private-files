// Private Files — UI. All processing happens in this tab (workers + WASM). Nothing is uploaded.
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { ArrowDown, ArrowUp, CloudOff, Download, FileArchive, Lock, Play, Search, ShieldCheck, Sparkles, Trash2, Upload, X } from "lucide-react";
import { Banner, BannerAction, BannerClose, BannerIcon, BannerTitle } from "@/components/kibo-ui/banner";
import { Comparison, ComparisonHandle, ComparisonItem } from "@/components/kibo-ui/comparison";
import { Dropzone } from "@/components/kibo-ui/dropzone";
import { Pill, PillDelta } from "@/components/kibo-ui/pill";
import { ThemeSwitcher } from "@/components/kibo-ui/theme-switcher";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Kbd } from "@/components/ui/kbd";
import { Separator } from "@/components/ui/separator";
import { Spinner } from "@/components/ui/spinner";
import { Progress } from "@/components/ui/progress";
import { CommandMenu } from "@/components/CommandMenu";
import { PrivacySheet } from "@/components/PrivacySheet";
import { ToolOptions } from "@/components/ToolOptions";
import { ToolIcon } from "@/components/icons";
import { FillPanel } from "@/components/panels/FillPanel";
import { OrganizePanel } from "@/components/panels/OrganizePanel";
import { SignPanel } from "@/components/panels/SignPanel";
import { EditPanel } from "@/components/panels/EditPanel";
import { initPrivacy, markFileAdded, resetSession } from "@/engine/privacy";
import { call, resetWorkers, warmUp, type Output } from "@/engine/rpc";
import { ENGINE_INFO, loadOcr, loadOffice } from "@/engine/engines";
import { defaults, GROUPS, TOOLS, type Tool } from "@/engine/tools";
import { useTheme } from "@/hooks/useTheme";
import { cn } from "@/lib/utils";

const fmt = (n: number) => n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1048576).toFixed(1)} MB`;
const PANELS = { organize: OrganizePanel, sign: SignPanel, fill: FillPanel, edit: EditPanel };
const DROP_ACCEPT: Record<string, Record<string, string[]> | undefined> = {
  ".pdf,application/pdf": { "application/pdf": [".pdf"] },
  "image/*,.heic,.heif": { "image/*": [".heic", ".heif", ".jpg", ".jpeg", ".png", ".webp", ".gif", ".bmp", ".avif"] },
};
type Status = { msg: string; kind: "info" | "error" | "done"; pct?: number };
type EngineState = { state: "loading" | "ready" | "error"; msg: string; pct?: number };

// ".pdf,application/pdf,image/*" -> ".pdf, images"
const acceptLabel = (accept: string) => [...new Set(accept.split(",").map(a => a.trim()).filter(a => a.startsWith(".") || a.endsWith("/*"))
  .map(a => (a === "image/*" ? "images" : a === "video/*" ? "videos" : a)))].join(", ");

export default function App() {
  const [theme, setTheme] = useTheme();
  const [tool, setToolState] = useState<Tool>(TOOLS[0]);
  const [files, setFiles] = useState<File[]>([]);
  const [opts, setOpts] = useState<Record<string, string>>(defaults(TOOLS[0]));
  const [outputs, setOutputs] = useState<Output[]>([]);
  const [status, setStatus] = useState<Status>({ msg: "", kind: "info" });
  const [running, setRunning] = useState(false);
  const [panel, setPanel] = useState<any>(null);
  const [panelError, setPanelError] = useState<string>("");
  const [cmdOpen, setCmdOpen] = useState(false);
  const [update, setUpdate] = useState(false);
  const [online, setOnline] = useState(navigator.onLine);
  const [engine, setEngine] = useState<EngineState | null>(null);
  // one privacy badge, placed for the screen size (two copies would duplicate its element ids)
  const wide = useSyncExternalStore(f => { const m = matchMedia("(min-width: 768px)"); m.addEventListener("change", f); return () => m.removeEventListener("change", f); }, () => matchMedia("(min-width: 768px)").matches);

  // heavy engines start downloading as soon as their tool is chosen (before any file is added), once
  useEffect(() => {
    if (tool.engine !== "office" && tool.engine !== "ocr") { setEngine(null); return; }
    let alive = true;
    const progress = (msg: string, pct?: number) => { if (alive) setEngine({ state: "loading", msg, pct }); };
    setEngine({ state: "loading", msg: "Starting…" });
    (tool.engine === "office" ? loadOffice(progress) : loadOcr(opts.langs || "heb+eng", progress))
      .then(() => alive && setEngine({ state: "ready", msg: "Ready · works offline from now on" }))
      .catch(e => alive && setEngine({ state: "error", msg: e.message || String(e) }));
    return () => { alive = false; };
  }, [tool, tool.engine === "ocr" ? opts.langs : ""]);

  // refs mirror state for async code and the test hook
  const S = useRef({ tool, files, opts, outputs, panel });
  S.current = { tool, files, opts, outputs, panel };

  const selectTool = useCallback((t: Tool) => {
    setToolState(t);
    setOpts(defaults(t));
    setFiles(fs => { const ok = fs.filter(f => t.check(f)); return t.multiple ? ok : ok.slice(0, 1); });
    setOutputs([]); setStatus({ msg: "", kind: "info" }); setPanel(null); setPanelError("");
  }, []);

  const addFiles = useCallback((list: FileList | File[]) => {
    const t = S.current.tool, incoming = [...list].filter(Boolean), ok = incoming.filter(f => t.check(f));
    setStatus(ok.length < incoming.length ? { msg: `${incoming.length - ok.length} file(s) skipped: not supported by "${t.title}"`, kind: "error" }
      : !t.multiple && ok.length > 1 ? { msg: `"${t.title}" works on one file at a time: using ${ok[0].name}.`, kind: "info" } : { msg: "", kind: "info" });
    if (!ok.length) return;
    markFileAdded();
    setFiles(fs => t.multiple ? fs.concat(ok) : [ok[0]]);
    setOutputs([]); setPanel(null); setPanelError("");
  }, []);

  const run = useCallback(async () => {
    const { tool: t, files: fs, opts: o, panel: st } = S.current;
    if (!fs.length) { setStatus({ msg: "Add a file first.", kind: "error" }); return; }
    setRunning(true);
    const t0 = performance.now();
    setStatus({ msg: "Working… (on this computer)", kind: "info" });
    try {
      if (t.panel && !st) throw new Error("Wait for the preview to load");
      const outs = await t.run(fs, o, st, { progress: (msg, pct) => setStatus({ msg, kind: "info", pct }) });
      setOutputs(outs); S.current.outputs = outs;
      setStatus({ msg: `Done in ${((performance.now() - t0) / 1000).toFixed(1)}s · ${outs.length} file${outs.length > 1 ? "s" : ""}`, kind: "done" });
    } catch (e) {
      setStatus({ msg: (e as Error | undefined)?.message || String(e || "Something went wrong. Try again."), kind: "error" });
    }
    setRunning(false);
  }, []);

  const clearAll = () => {
    setFiles([]); setOutputs([]); setPanel(null); resetWorkers(); resetSession();
    setStatus({ msg: "Cleared. Nothing was kept.", kind: "info" });
  };

  // startup: privacy log, engines, offline cache, auto-update
  useEffect(() => {
    initPrivacy(); warmUp();
    const on = () => setOnline(navigator.onLine);
    addEventListener("online", on); addEventListener("offline", on);
    if ("serviceWorker" in navigator) {
      const hadController = !!navigator.serviceWorker.controller;
      navigator.serviceWorker.register("sw.js").catch(() => {});
      navigator.serviceWorker.addEventListener("controllerchange", () => {
        if (!hadController) return;
        if (!S.current.files.length && !S.current.outputs.length) location.reload(); else setUpdate(true);
      });
    }
    return () => { removeEventListener("online", on); removeEventListener("offline", on); };
  }, []);

  // test hook for automated checks (no effect on users)
  useEffect(() => {
    (window as any).__raf = {
      TOOLS, call, outputs: () => S.current.outputs, panel: () => S.current.panel, panelReady: () => !!S.current.panel,
      setTool: (id: string) => selectTool(TOOLS.find(t => t.id === id)!), addFiles, run, setOpt: (k: string, v: string) => setOpts(o => ({ ...o, [k]: v })),
      results: () => S.current.outputs.map(o => o.name), files: () => S.current.files, tool: () => S.current.tool.id,
    };
  }, []);

  const urls = useMemo(() => outputs.map(o => URL.createObjectURL(new Blob([o.data as BlobPart], { type: o.type }))), [outputs]);
  useEffect(() => () => urls.forEach(u => URL.revokeObjectURL(u)), [urls]);
  const inSize = files.reduce((a, f) => a + f.size, 0), outSize = outputs.reduce((a, o) => a + o.data.byteLength, 0);
  const sizeDelta = outputs.length && files.length && ["compress", "shrink", "convert"].includes(tool.id) ? Math.round((outSize / inSize - 1) * 100) : null;
  const imgCompare = (tool.id === "shrink" || tool.id === "convert") && files.length === 1 && outputs.length === 1 && !/hei[cf]$/i.test(files[0].name);
  const beforeUrl = useMemo(() => imgCompare ? URL.createObjectURL(files[0]) : "", [imgCompare, files]);
  useEffect(() => () => { if (beforeUrl) URL.revokeObjectURL(beforeUrl); }, [beforeUrl]);
  const Panel = tool.panel ? PANELS[tool.panel] : null;

  const zipAll = async () => {
    const [z] = await call("archive", "zip", outputs.map(o => ({ name: o.name, type: o.type, data: o.data.slice().buffer })), { name: `${tool.id}-results.zip`, level: 0 });
    const url = URL.createObjectURL(new Blob([z.data as BlobPart], { type: "application/zip" }));
    Object.assign(document.createElement("a"), { href: url, download: z.name }).click();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  };

  return (
    <div className="min-h-screen bg-gradient-to-b from-muted/40 to-background">
      {update && (
        <Banner className="justify-center" onClose={() => setUpdate(false)}>
          <BannerIcon icon={Sparkles} />
          <BannerTitle>A new version is ready.</BannerTitle>
          <BannerAction onClick={() => location.reload()}>Reload</BannerAction>
          <BannerClose />
        </Banner>
      )}
      {!online && (
        <Banner className="justify-center bg-emerald-600" defaultVisible>
          <BannerIcon icon={CloudOff} /><BannerTitle>You're offline — every tool still works.</BannerTitle><BannerClose />
        </Banner>
      )}

      <header className="sticky top-0 z-30 border-b bg-background/80 backdrop-blur supports-[backdrop-filter]:bg-background/60">
        <div className="mx-auto flex h-14 max-w-7xl items-center gap-3 px-4 sm:px-6">
          <div className="flex items-center gap-2.5">
            <img src="./icon.svg" alt="" className="size-7" />
            <div className="leading-tight">
              <div className="font-semibold tracking-tight whitespace-nowrap">Private Files</div>
              <div className="hidden text-[11px] text-muted-foreground sm:block">File tools that run on your computer</div>
            </div>
          </div>
          <Button variant="outline" aria-label="Find a tool" className="ml-auto h-8 w-9 justify-center gap-2 text-muted-foreground sm:w-64 sm:justify-start" onClick={() => setCmdOpen(true)}>
            <Search className="size-3.5" /><span className="hidden text-xs sm:inline">Find a tool…</span><Kbd className="ml-auto hidden sm:inline-flex">⌘K</Kbd>
          </Button>
          {wide && <PrivacySheet />}
          <ThemeSwitcher value={theme} onChange={setTheme} />
        </div>
        {!wide && <div className="border-t px-4 py-2"><PrivacySheet /></div>}
      </header>

      <div className="mx-auto grid max-w-7xl grid-cols-[minmax(0,1fr)] gap-6 px-4 py-6 sm:px-6 lg:grid-cols-[15rem_minmax(0,1fr)]">
        {/* tool list */}
        <nav aria-label="Tools" className="min-w-0 lg:sticky lg:top-20 lg:self-start">
          <div className="flex gap-4 overflow-x-auto pb-2 lg:flex-col lg:gap-5 lg:overflow-visible">
            {GROUPS.map(g => (
              <div key={g} className="shrink-0">
                <div className="mb-1.5 px-2 text-[11px] font-medium uppercase tracking-wider text-muted-foreground">{g}</div>
                <div className="flex gap-1 lg:flex-col">
                  {TOOLS.filter(t => t.group === g).map(t => (
                    <button key={t.id} type="button" aria-pressed={t === tool} onClick={() => selectTool(t)}
                      className={cn("flex items-center gap-2.5 rounded-lg px-2 py-1.5 text-left text-sm whitespace-nowrap transition-colors",
                        t === tool ? "bg-background font-medium text-foreground shadow-sm ring-1 ring-border" : "text-muted-foreground hover:bg-background/60 hover:text-foreground")}>
                      <ToolIcon id={t.id} className="size-4 shrink-0" />{t.title}
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </nav>

        <main className="min-w-0 space-y-4">
          <Card className="overflow-hidden py-0">
            <CardContent className="space-y-6 p-5 sm:p-7">
              <div className="flex items-start gap-4">
                <div className="grid size-11 shrink-0 place-items-center rounded-xl bg-primary text-primary-foreground shadow-sm"><ToolIcon id={tool.id} className="size-5" /></div>
                <div className="min-w-0">
                  <h1 className="text-xl font-semibold tracking-tight">{tool.title}</h1>
                  <p className="text-sm text-muted-foreground">{tool.desc}</p>
                </div>
              </div>

              {tool.engine && tool.engine !== "video" && engine && (
                <div id="engine" data-state={engine.state} className="flex items-center gap-3 rounded-xl border bg-muted/30 px-4 py-3 text-sm">
                  {engine.state === "loading" ? <Spinner /> : engine.state === "ready" ? <ShieldCheck className="size-4 text-emerald-600" /> : <X className="size-4 text-destructive" />}
                  <div className="min-w-0 flex-1">
                    <div className="font-medium">{ENGINE_INFO[tool.engine].name} <span className="font-normal text-muted-foreground">· {ENGINE_INFO[tool.engine].size}, downloaded once from this site</span></div>
                    <div className={cn("truncate text-xs", engine.state === "error" ? "text-destructive" : "text-muted-foreground")}>{engine.msg}</div>
                    {engine.state === "loading" && engine.pct !== undefined && <Progress value={engine.pct} className="mt-2 h-1.5" />}
                  </div>
                </div>
              )}

              <Dropzone key={tool.id} accept={DROP_ACCEPT[tool.accept]} maxFiles={0} multiple /* a one-file tool keeps the first file (addFiles) instead of rejecting a multi-file drop */
                onDrop={fs => addFiles(fs)} onError={() => setStatus({ msg: `Not a file "${tool.title}" can use. It takes: ${acceptLabel(tool.accept)}.`, kind: "error" })}
                className="group min-h-40 rounded-2xl border-2 border-dashed bg-muted/20 transition-colors hover:border-primary/40 hover:bg-muted/40">
                <div className="flex flex-col items-center gap-3">
                  <div className="grid size-12 place-items-center rounded-full bg-background shadow-sm ring-1 ring-border transition-transform group-hover:-translate-y-0.5"><Upload className="size-5" /></div>
                  <div>
                    <p className="font-medium">Drop files here <span className="font-normal text-muted-foreground">or click to choose</span></p>
                    <p className="mt-1 flex items-center justify-center gap-1.5 text-xs text-muted-foreground"><Lock className="size-3" /> Stays on this computer · {tool.multiple ? "multiple files" : "one file"}</p>
                  </div>
                </div>
              </Dropzone>

              {files.length > 0 && (
                <ul className="space-y-2" aria-label="Files">
                  {files.map((f, i) => (
                    <li key={`${f.name}-${i}`} className="flex items-center gap-3 rounded-xl border bg-background px-3 py-2">
                      <ToolIcon id={tool.id} className="size-4 text-muted-foreground" />
                      <span className="min-w-0 flex-1 truncate text-sm">{f.name}</span>
                      <span className="text-xs text-muted-foreground tabular-nums">{fmt(f.size)}</span>
                      {tool.multiple && files.length > 1 && <>
                        <Button size="icon-xs" variant="ghost" disabled={i === 0} aria-label={`Move up ${f.name}`} onClick={() => setFiles(fs => { const c = [...fs]; [c[i - 1], c[i]] = [c[i], c[i - 1]]; return c; })}><ArrowUp /></Button>
                        <Button size="icon-xs" variant="ghost" disabled={i === files.length - 1} aria-label={`Move down ${f.name}`} onClick={() => setFiles(fs => { const c = [...fs]; [c[i + 1], c[i]] = [c[i], c[i + 1]]; return c; })}><ArrowDown /></Button>
                      </>}
                      <Button size="icon-xs" variant="ghost" aria-label={`Remove ${f.name}`} onClick={() => { setFiles(fs => fs.filter((_, j) => j !== i)); setPanel(null); }}><X /></Button>
                    </li>
                  ))}
                </ul>
              )}

              <ToolOptions tool={tool} values={opts} onChange={(k, v) => setOpts(o => ({ ...o, [k]: v }))} />

              {Panel && files.length > 0 && (
                <div id="panel" className="rounded-2xl border bg-muted/20 p-4 sm:p-5">
                  {panelError ? <p className="text-sm text-destructive">{panelError}</p>
                    : <Panel key={files.map(f => f.name + f.size).join("|")} files={files} onReady={(st, err) => { if (err) setPanelError(err.message); else setPanel(st); }} />}
                </div>
              )}

              <Separator />
              <div className="flex flex-wrap items-center gap-3">
                <Button id="runBtn" size="lg" disabled={!files.length || running} onClick={run} className="min-w-32">
                  {running ? <Spinner /> : <Play />} {running ? "Working…" : "Run"}
                </Button>
                <Button variant="ghost" onClick={clearAll}><Trash2 /> Clear everything</Button>
                {running && status.pct !== undefined && <Progress value={status.pct} className="h-1.5 w-40" />}
                <span id="status" role="status" data-kind={status.kind} className={cn("text-sm", status.kind === "error" ? "text-destructive" : status.kind === "done" ? "text-emerald-600" : "text-muted-foreground")}>{status.msg}</span>
              </div>
            </CardContent>
          </Card>

          {outputs.length > 0 && (
            <Card className="py-0">
              <CardContent className="space-y-4 p-5 sm:p-7">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="mr-auto font-semibold">Results</h2>
                  {sizeDelta !== null && <Pill><PillDelta delta={-sizeDelta} />{fmt(inSize)} → {fmt(outSize)} ({sizeDelta > 0 ? "+" : ""}{sizeDelta}%)</Pill>}
                  {outputs.length > 1 && <Button size="sm" variant="outline" onClick={zipAll}><FileArchive /> Download all ({outputs.length}) as ZIP</Button>}
                </div>
                {imgCompare && (
                  <Comparison className="aspect-video max-h-96 rounded-xl border bg-muted" mode="drag">
                    <ComparisonItem position="left"><img src={beforeUrl} alt="Before" className="size-full object-contain" /></ComparisonItem>
                    <ComparisonItem position="right"><img src={urls[0]} alt="After" className="size-full object-contain" /></ComparisonItem>
                    <ComparisonHandle />
                  </Comparison>
                )}
                {outputs.length === 1 && /^video\//.test(outputs[0].type) && <video id="mediaPreview" src={urls[0]} controls className="max-h-96 w-full rounded-xl border bg-black" />}
                {outputs.length === 1 && /^audio\//.test(outputs[0].type) && <audio id="mediaPreview" src={urls[0]} controls className="w-full" />}
                <ul id="results" className="space-y-2">
                  {outputs.map((o, i) => (
                    <li key={o.name + i} className="flex items-center gap-3 rounded-xl bg-emerald-500/10 px-3 py-2 ring-1 ring-emerald-500/20">
                      <ShieldCheck className="size-4 shrink-0 text-emerald-600" />
                      <span className="min-w-0 flex-1 truncate text-sm">{o.name}</span>
                      <span className="text-xs text-muted-foreground tabular-nums">{fmt(o.data.byteLength)}{o.note ? ` · ${o.note}` : ""}</span>
                      <Button asChild size="sm" variant="secondary"><a href={urls[i]} download={o.name.split("/").pop()}><Download /> Download</a></Button>
                    </li>
                  ))}
                </ul>
              </CardContent>
            </Card>
          )}

          <p className="pt-2 text-center text-xs text-muted-foreground">Files stay in this tab's memory and are wiped when you clear or close it. Nothing is stored, nothing is uploaded.</p>
        </main>
      </div>
      <CommandMenu open={cmdOpen} setOpen={setCmdOpen} onSelect={selectTool} />
    </div>
  );
}
