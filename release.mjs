// Build a signed release manifest: the SHA-256 of every file the site serves, signed with our Ed25519 release key.
// Anyone can then check that what the server sends is exactly this release (node verify.mjs <url>).
//   node release.mjs            -> writes release.json + release.sig
//   node release.mjs --newkey   -> creates the release key (once), prints the public key to pin in verify.mjs / app.js
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import os from "node:os";

const ROOT = path.dirname(new URL(import.meta.url).pathname);
const DIST = path.join(ROOT, "dist");
const KEY = process.env.RELEASE_KEY || path.join(os.homedir(), ".config/private-files/release-key.pem"); // never inside the project
const at = p => path.join(DIST, p);

if (process.argv.includes("--newkey")) {
  if (fs.existsSync(KEY)) throw new Error(`key already exists: ${KEY}`);
  const { privateKey, publicKey } = crypto.generateKeyPairSync("ed25519");
  fs.mkdirSync(path.dirname(KEY), { recursive: true, mode: 0o700 });
  fs.writeFileSync(KEY, privateKey.export({ type: "pkcs8", format: "pem" }), { mode: 0o600 });
  fs.writeFileSync(path.join(ROOT, "release-pub.pem"), publicKey.export({ type: "spki", format: "pem" }));
  console.log(`private key: ${KEY} (back it up; never commit it)\npublic key:  release-pub.pem`);
  process.exit(0);
}

// the files the site serves = the service worker's app shell + precache.json (same list the app can ever load)
const sw = fs.readFileSync(at("sw.js"), "utf8");
const version = sw.match(/VERSION = "([^"]+)"/)[1];
const shell = JSON.parse(sw.match(/const APP = (\[[^\]]*\])/)[1]).filter(p => p !== "./" && !p.startsWith("release."));
const pre = JSON.parse(fs.readFileSync(at("precache.json"), "utf8"));
const list = [...new Set(["sw.js", "precache.json", ...shell, ...pre.eager, ...pre.lazy])].sort();
const sha = buf => crypto.createHash("sha256").update(buf).digest("hex");
const files = Object.fromEntries(list.map(p => [p, sha(fs.readFileSync(at(p)))]));

// the security headers are part of the promise, so they are pinned too
const { HEADERS, OFFICE_WORKER, OFFICE_WORKER_HEADERS } = await import("./headers.mjs");
const manifest = { name: "Private Files", version, created: new Date().toISOString(), headers: HEADERS, workerHeaders: { match: OFFICE_WORKER.source, headers: OFFICE_WORKER_HEADERS }, lazy: pre.lazy.length, files };
const body = JSON.stringify(manifest, null, 1) + "\n";
const sig = crypto.sign(null, Buffer.from(body), crypto.createPrivateKey(fs.readFileSync(KEY)));
fs.writeFileSync(at("release.json"), body);
fs.writeFileSync(at("release.sig"), sig.toString("base64") + "\n");
console.log(`release ${version}: ${list.length} files, fingerprint ${sha(body).slice(0, 16)}`);
