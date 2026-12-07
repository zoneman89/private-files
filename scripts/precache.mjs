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

// Browsers update a service worker only when sw.js itself changes. Stamp the build into its version, so every
// deploy that changes any file reaches people who already have the app (and its old caches are dropped).
import crypto from "node:crypto";
const sw = path.join(DIST, "sw.js");
const h = crypto.createHash("sha256");
for (const f of ["index.html", ...all]) h.update(f).update(fs.readFileSync(path.join(DIST, f)));
const stamp = h.digest("hex").slice(0, 8);
fs.writeFileSync(sw, fs.readFileSync(sw, "utf8").replace(/const VERSION = "(raf-v\d+)[^"]*"/, `const VERSION = "$1-${stamp}"`));
console.log(`service worker version: ${fs.readFileSync(sw, "utf8").match(/VERSION = "([^"]+)"/)[1]}`);
