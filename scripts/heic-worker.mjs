// heic-to starts its decoder worker from a blob: URL, which our CSP blocks (worker-src 'self').
// Write that worker out as a file of ours and make the library load it from there.
import fs from "node:fs";
const DIR = "public/vendor/heic/", src = fs.readFileSync("node_modules/heic-to/dist/csp/heic-to.min.js", "utf8");
const start = src.indexOf("let t='"), blob = /',(\w+)=new Blob\(\[t\],\{type:"application\/javascript"\}\);(\w+)=new Worker\(URL\.createObjectURL\(\1\)\)/.exec(src);
if (start < 0 || !blob || blob.index < start) throw new Error("heic-to changed: update scripts/heic-worker.mjs");
const literal = src.slice(start + "let t=".length, blob.index + 1);
fs.writeFileSync(DIR + "heic.worker.js", new Function(`return ${literal}`)());   // build time only: the library's own string
fs.writeFileSync(DIR + "heic-to.js", src.slice(0, start) + `${blob[2]}=new Worker(new URL("heic.worker.js",import.meta.url))` + src.slice(blob.index + blob[0].length));
console.log("heic worker ready");
