// Static server with the strict security headers. Same file runs locally and in production.
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { HEADERS, OFFICE_WORKER, OFFICE_WORKER_HEADERS } from "./headers.mjs";

const ROOT = path.join(path.dirname(new URL(import.meta.url).pathname), "dist");
const PORT = Number(process.env.PORT || 5173);
const HOST = process.env.HOST || "127.0.0.1";
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css",
  ".wasm": "application/wasm", ".svg": "image/svg+xml", ".webmanifest": "application/manifest+json", ".json": "application/json", ".data": "application/octet-stream", ".gz": "application/octet-stream" };


http.createServer((req, res) => {
  const url = new URL(req.url, "http://x");
  let rel = decodeURIComponent(url.pathname).replace(/^\/+/, "") || "index.html";
  if (url.pathname === "/healthz") { res.writeHead(200); return res.end("ok"); }
  const file = path.join(ROOT, rel);
  if (!file.startsWith(ROOT + path.sep) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    res.writeHead(404, HEADERS); return res.end("not found");
  }
  // every request is logged without any file content (there is none: the app never uploads)
  console.log(`${new Date().toISOString()} ${req.method} /${rel}`);
  const br = /\bbr\b/.test(req.headers["accept-encoding"] || "") && fs.existsSync(file + ".br");
  res.writeHead(200, { ...(OFFICE_WORKER.test(rel) ? OFFICE_WORKER_HEADERS : HEADERS), "Content-Type": TYPES[path.extname(file)] || "application/octet-stream", Vary: "Accept-Encoding",
    ...(br ? { "Content-Encoding": "br", "Content-Length": fs.statSync(file + ".br").size } : { "Content-Length": fs.statSync(file).size }),
    "Cache-Control": rel.startsWith("assets/") ? "public, max-age=31536000, immutable" : rel === "sw.js" || rel === "index.html" || rel === "precache.json" || rel.startsWith("release") ? "no-cache" : "public, max-age=3600" });
  fs.createReadStream(br ? file + ".br" : file).pipe(res);
}).listen(PORT, HOST, () => console.log(`Private Files on http://${HOST}:${PORT}`));
