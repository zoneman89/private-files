// After `vite build`: list every file in dist/ for the service worker.
//   eager: cached on install, so the app works fully offline
//   lazy:  heavy engines (OCR, Office), downloaded the first time a tool needs them, then kept offline
import fs from "node:fs";
import path from "node:path";

const DIST = path.resolve(path.dirname(new URL(import.meta.url).pathname), "../dist");
export const LAZY = /^vendor\/(ocr|office)-[^/]+\/(.+\.(wasm|data|gz)|core\/.+)$/;
const SKIP = new Set(["sw.js", "precache.json", "release.json", "release.sig", "index.html"]);
const walk = d => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]);
const all = walk(DIST).map(f => path.relative(DIST, f).split(path.sep).join("/"))
  .filter(f => !SKIP.has(f) && !f.startsWith(".") && !f.endsWith(".br")).sort();
const out = { eager: all.filter(f => !LAZY.test(f)), lazy: all.filter(f => LAZY.test(f)) };
fs.writeFileSync(path.join(DIST, "precache.json"), JSON.stringify(out) + "\n");
console.log(`precache: ${out.eager.length} eager, ${out.lazy.length} lazy`);
