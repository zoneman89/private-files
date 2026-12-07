// Live proof of privacy: every request the page and its workers make, and whether it touched the network.
// The service worker reports requests from the page AND its workers; before it is active, resource timing is used.
import { useSyncExternalStore } from "react";

export type Req = { url: string; network: boolean; after: boolean; own: boolean };
type State = { network: number; local: number; since: number; filesAdded: boolean; log: Req[]; online: boolean };

let state: State = { network: 0, local: 0, since: 0, filesAdded: false, log: [], online: navigator.onLine };
const subs = new Set<() => void>();
const set = (s: Partial<State>) => { state = { ...state, ...s }; subs.forEach(f => f()); };

function record(url: string, network: boolean) {
  const u = new URL(url, location.href), after = state.filesAdded;
  set({
    network: state.network + (network ? 1 : 0), local: state.local + (network ? 0 : 1),
    since: state.since + (network && after ? 1 : 0),
    log: [{ url: u.origin === location.origin ? u.pathname : u.href, network, after, own: u.origin === location.origin }, ...state.log].slice(0, 200),
  });
}

export const markFileAdded = () => { if (!state.filesAdded) set({ filesAdded: true, since: 0 }); };
export const resetSession = () => set({ filesAdded: false, since: 0 });
export const usePrivacy = () => useSyncExternalStore(f => { subs.add(f); return () => subs.delete(f); }, () => state);

let started = false;
export function initPrivacy() {
  if (started) return;
  started = true;
  new PerformanceObserver(list => {
    if (navigator.serviceWorker?.controller) return;
    list.getEntries().forEach(e => { const r = e as PerformanceResourceTiming; record(r.name, r.transferSize > 0 || r.decodedBodySize === 0); });
  }).observe({ type: "resource", buffered: true });
  navigator.serviceWorker?.addEventListener("message", ev => { if (ev.data?.type === "fetch") record(ev.data.url, ev.data.network); });
  addEventListener("online", () => set({ online: true }));
  addEventListener("offline", () => set({ online: false }));
}

// ---- Which code is running? Check the app against the signed release (Ed25519, key pinned here and in verify.mjs).
// This check runs in the page itself; for a check that does not trust the server at all, run verify.mjs (see README).
const RELEASE_KEY = "MCowBQYDK2VwAyEAYsNQ1XzHuq+d/7SDpT1RKQWZaMk3jCS7Yuc/75/1FPI=";
export type Release = { state: "checking" | "good" | "bad" | "unknown"; text: string; version?: string; files?: number; skipped?: number; fingerprint?: string };
const b64 = (s: string) => Uint8Array.from(atob(s.trim()), c => c.charCodeAt(0));
const hex = (buf: ArrayBuffer) => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, "0")).join("");
let releaseCheck: Promise<Release> | null = null;

export function checkRelease(): Promise<Release> {
  return (releaseCheck ??= (async (): Promise<Release> => {
    try {
      const body = new Uint8Array(await (await fetch("release.json")).arrayBuffer());
      const sig = b64(await (await fetch("release.sig")).text());
      const key = await crypto.subtle.importKey("spki", b64(RELEASE_KEY), { name: "Ed25519" }, false, ["verify"]);
      if (!await crypto.subtle.verify({ name: "Ed25519" }, key, sig, body)) return { state: "bad", text: "This code is not a signed release of this project." };
      const m = JSON.parse(new TextDecoder().decode(body));
      const wrong: string[] = [];
      let skipped = 0;
      for (const [p, want] of Object.entries(m.files as Record<string, string>)) {
        // heavy engines are only checked once downloaded (checking must never trigger a 200 MB download)
        let res: Response | undefined;
        if (/^vendor\/(ocr|office)-[^/]+\/(.+\.(wasm|data|gz)|core\/.+)$/.test(p)) { res = await caches.match(new URL(p, location.href).href); if (!res) { skipped++; continue; } }
        else res = await fetch(p);
        const got = hex(await crypto.subtle.digest("SHA-256", await res.arrayBuffer()));
        if (got !== want) wrong.push(p);
      }
      const fingerprint = hex(await crypto.subtle.digest("SHA-256", body)).slice(0, 16);
      const files = Object.keys(m.files).length - skipped;
      if (wrong.length) return { state: "bad", text: `${wrong.length} file(s) differ from signed release ${m.version}: ${wrong.slice(0, 3).join(", ")}`, version: m.version };
      return { state: "good", text: `Signed release ${m.version}`, version: m.version, files, skipped, fingerprint };
    } catch (e) {
      return { state: "unknown", text: `Could not check the release here (${(e as Error).message}). Run verify.mjs instead.` };
    }
  })());
}
