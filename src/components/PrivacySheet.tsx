// "What left this computer?" — live network log, signed-release check, and how to verify independently.
import { useEffect, useState } from "react";
import { ShieldCheck, ShieldAlert, Shield, WifiOff } from "lucide-react";
import { Status, StatusIndicator, StatusLabel } from "@/components/kibo-ui/status";
import { Snippet, SnippetCopyButton, SnippetHeader, SnippetTabsContent, SnippetTabsList, SnippetTabsTrigger } from "@/components/kibo-ui/snippet";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { Spinner } from "@/components/ui/spinner";
import { checkRelease, usePrivacy, type Release } from "@/engine/privacy";

const COMMANDS = [
  { id: "site", label: "This site", code: `node verify.mjs ${location.origin}/` },
  { id: "source", label: "From source", code: "npm ci && npm run build && node verify.mjs --source dist" },
];

export function PrivacySheet() {
  const p = usePrivacy();
  const [open, setOpen] = useState(false);
  const [release, setRelease] = useState<Release | null>(null);
  const [cmd, setCmd] = useState(COMMANDS[0].id);
  useEffect(() => { if (open) checkRelease().then(setRelease); }, [open]);

  const clean = p.since === 0;
  const label = !p.filesAdded ? "Nothing has left this computer" : clean ? "0 network requests since you added files" : `${p.since} app-code download${p.since > 1 ? "s" : ""} since you added files`;
  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger asChild>
        <button type="button" id="privacyBtn" className="rounded-full focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
          <Status status={clean ? "online" : "degraded"} className="cursor-pointer rounded-full px-3 py-1.5 text-xs">
            <StatusIndicator />
            <StatusLabel id="privacyText" className="text-foreground">{label}</StatusLabel>
          </Status>
        </button>
      </SheetTrigger>
      <SheetContent className="w-full gap-0 overflow-y-auto sm:max-w-lg">
        <SheetHeader>
          <SheetTitle>What left this computer?</SheetTitle>
          <SheetDescription>
            Your files are processed inside this browser tab. The page can only talk to its own server (enforced by the browser), and only to load app code.
            <b className="text-foreground"> Try it:</b> turn off Wi‑Fi and keep working.
          </SheetDescription>
        </SheetHeader>
        <div className="space-y-6 px-4 pb-6">
          <div className="grid grid-cols-3 gap-2">
            {[["Since files added", p.filesAdded ? String(p.since) : "—"], ["Network", String(p.network)], ["Local cache", String(p.local)]].map(([k, v]) => (
              <div key={k} className="rounded-xl border bg-muted/30 p-3">
                <div className="text-2xl font-semibold tabular-nums" id={k === "Since files added" ? "netSince" : undefined}>{v}</div>
                <div className="text-xs text-muted-foreground">{k}</div>
              </div>
            ))}
          </div>
          {!p.online && <p className="flex items-center gap-2 text-sm text-emerald-600"><WifiOff className="size-4" /> You are offline: everything still works.</p>}

          <div className="space-y-3">
            <h3 className="text-sm font-medium">Which code is running?</h3>
            <div id="releaseState" data-state={release?.state ?? "checking"} className="flex items-start gap-3 rounded-xl border p-3 text-sm">
              {!release ? <><Spinner className="mt-0.5" /> Checking every file against the signed release…</>
                : release.state === "good" ? <><ShieldCheck className="mt-0.5 size-5 shrink-0 text-emerald-600" /><div><div className="font-medium">✔ {release.text}</div><div className="text-muted-foreground">{release.files} files verified{release.skipped ? ` (${release.skipped} engine files not downloaded yet)` : ""} · fingerprint <code className="font-mono">{release.fingerprint}</code></div></div></>
                : release.state === "bad" ? <><ShieldAlert className="mt-0.5 size-5 shrink-0 text-destructive" /><div className="font-medium text-destructive">Warning: {release.text}</div></>
                : <><Shield className="mt-0.5 size-5 shrink-0 text-muted-foreground" /><div className="text-muted-foreground">{release.text}</div></>}
            </div>
            <p className="text-xs text-muted-foreground">This check runs in the page. To check without trusting this server at all, run the open-source verifier:</p>
            <Snippet value={cmd} onValueChange={setCmd}>
              <SnippetHeader>
                <SnippetTabsList>{COMMANDS.map(c => <SnippetTabsTrigger key={c.id} value={c.id}>{c.label}</SnippetTabsTrigger>)}</SnippetTabsList>
                <SnippetCopyButton value={COMMANDS.find(c => c.id === cmd)!.code} />
              </SnippetHeader>
              {COMMANDS.map(c => <SnippetTabsContent key={c.id} value={c.id}>{c.code}</SnippetTabsContent>)}
            </Snippet>
          </div>

          <div className="space-y-2">
            <h3 className="text-sm font-medium">Every request</h3>
            <ol id="netLog" className="max-h-64 space-y-1 overflow-auto rounded-xl border bg-muted/30 p-3 font-mono text-[11px] leading-relaxed">
              {p.log.map((r, i) => (
                <li key={p.log.length - i} className={`flex justify-between gap-3 ${r.after && r.network ? "text-amber-600" : "text-muted-foreground"}`}>
                  <span className="truncate">{r.url}</span>
                  <span className="shrink-0">{!r.own ? "OTHER ORIGIN" : r.network ? "network" : "local"}</span>
                </li>
              ))}
            </ol>
          </div>
        </div>
      </SheetContent>
    </Sheet>
  );
}
