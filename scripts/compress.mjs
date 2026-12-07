// Pre-compress big files (brotli) so the server can send them small. The .br copies are derived from the originals;
// the signed release lists the originals, and browsers/verify.mjs decode before hashing.
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

const DIST = path.resolve(path.dirname(new URL(import.meta.url).pathname), "../dist");
const walk = d => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]);
let n = 0, before = 0, after = 0;
for (const f of walk(DIST)) {
  if (!/\.(wasm|data|js|mjs|css|json|bcmap|pfb|ttf|icc)$/.test(f)) continue;
  const size = fs.statSync(f).size;
  if (size < 20_000) continue;
  const br = zlib.brotliCompressSync(fs.readFileSync(f), { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: size > 20e6 ? 9 : 11, [zlib.constants.BROTLI_PARAM_SIZE_HINT]: size } });
  if (br.length > size * 0.9) continue;
  fs.writeFileSync(f + ".br", br);
  n++; before += size; after += br.length;
}
console.log(`compressed ${n} files: ${(before / 1e6).toFixed(0)} MB -> ${(after / 1e6).toFixed(0)} MB`);
