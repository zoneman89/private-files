#!/usr/bin/env node
// Check that a Private Files site serves exactly a signed release of this project. No dependencies (Node 18+).
//   node verify.mjs                       -> checks the official site
//   node verify.mjs https://files.example.com/   -> checks a self-hosted copy
//   node verify.mjs <url> --source dist   -> also checks it matches source you built yourself (npm ci && npm run vendor && npm run build)
// Exit code 0 = everything matches; 1 = something differs (details printed).
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

// Project release public key (Ed25519). Also published in release-pub.pem and the README.
const PINNED_KEY = "MCowBQYDK2VwAyEAYsNQ1XzHuq+d/7SDpT1RKQWZaMk3jCS7Yuc/75/1FPI=";

const args = process.argv.slice(2);
const base = new URL(args.find(a => /^https?:/.test(a)) || "https://redaccess-files-2ff238.fly.dev/");
const srcIdx = args.indexOf("--source"), source = srcIdx >= 0 ? path.resolve(args[srcIdx + 1] || ".") : null;
const sha = buf => crypto.createHash("sha256").update(buf).digest("hex");
const problems = [];
const bad = msg => { problems.push(msg); console.log(`  ✘ ${msg}`); };
const get = async p => {
  const r = await fetch(new URL(p, base), { cache: "no-store", headers: { "Cache-Control": "no-cache" } });
  if (!r.ok) throw new Error(`${p}: HTTP ${r.status}`);
  return { buf: Buffer.from(await r.arrayBuffer()), headers: r.headers };
};

console.log(`Checking ${base.href}`);

// 1. the manifest is signed by the project release key
const { buf: manifestBuf } = await get("release.json");
const sig = Buffer.from((await get("release.sig")).buf.toString().trim(), "base64");
const key = crypto.createPublicKey({ key: Buffer.from(PINNED_KEY, "base64"), format: "der", type: "spki" });
if (!crypto.verify(null, manifestBuf, key, sig)) {
  bad("release.json is NOT signed by the project release key");
  process.exit(1);
}
const m = JSON.parse(manifestBuf);
console.log(`  ✔ signed release ${m.version} (${m.created}), fingerprint ${sha(manifestBuf).slice(0, 16)}`);

// 2. every file the site serves matches the signed hash
const entries = Object.entries(m.files);
let ok = 0, i = 0;
await Promise.all(Array.from({ length: 8 }, async () => {
  while (i < entries.length) {
    const [p, want] = entries[i++];
    try { const { buf } = await get(p); sha(buf) === want ? ok++ : bad(`${p} differs from the signed release`); }
    catch (e) { bad(e.message); }
  }
}));
if (ok === entries.length) console.log(`  ✔ all ${ok} files match`);

// 3. the page loads nothing that is not in the release, and the security headers are the signed ones
const { buf: page, headers } = await get("index.html");
if (sha(page) !== m.files["index.html"]) bad("index.html differs");
const refs = [...page.toString().matchAll(/(?:src|href)="([^"]+)"/g)].map(x => x[1]);
const outside = refs.filter(r => /^[a-z]+:|^\/\//i.test(r) || !m.files[r.replace(/^\.\//, "")]);
outside.length ? bad(`index.html loads things outside the release: ${outside.join(", ")}`) : console.log(`  ✔ page loads only release files`);
const wrongHeaders = Object.entries(m.headers).filter(([k, v]) => headers.get(k) !== v).map(([k]) => k);
wrongHeaders.length ? bad(`security headers differ: ${wrongHeaders.join(", ")}`) : console.log(`  ✔ security headers match (CSP: connect-src 'self')`);
// the Office worker is the only file with a different policy; check it is exactly the signed one
if (m.workerHeaders) {
  const re = new RegExp(m.workerHeaders.match), w = Object.keys(m.files).find(p => re.test(p));
  if (w) {
    const { headers: wh } = await get(w);
    const diff = Object.entries(m.workerHeaders.headers).filter(([k, v]) => wh.get(k) !== v).map(([k]) => k);
    diff.length ? bad(`Office worker headers differ: ${diff.join(", ")}`) : console.log(`  ✔ Office worker policy matches (eval only inside that worker, still connect-src 'self')`);
  }
}

// 4. optional: the release is exactly what this source tree builds
if (source) {
  const diff = entries.filter(([p, want]) => !fs.existsSync(path.join(source, p)) || sha(fs.readFileSync(path.join(source, p))) !== want).map(([p]) => p);
  diff.length ? bad(`${diff.length} files differ from the source in ${source}: ${diff.slice(0, 5).join(", ")}${diff.length > 5 ? "…" : ""}`)
    : console.log(`  ✔ identical to the source in ${source}`);
}

console.log(problems.length ? `\nFAILED: ${problems.length} problem(s)` : `\nOK: this site serves exactly signed release ${m.version}`);
process.exit(problems.length ? 1 : 0);
