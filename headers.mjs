// Security headers sent with every response. Pinned in the signed release (release.json), checked by verify.mjs.
export const HEADERS = {
  // nothing but our own origin; <style> elements are allowed (the UI library injects them for dialogs) but CSS still
  // cannot load anything from another origin (img/font/connect are self-only), so it cannot carry data out; WASM allowed to compile; no inline scripts, no third parties, no network to anywhere else
  "Content-Security-Policy": ["default-src 'self'", "script-src 'self' 'wasm-unsafe-eval'", "worker-src 'self'",
    "connect-src 'self'", "img-src 'self' blob: data:", "media-src 'self' blob:", "style-src 'self'", "style-src-elem 'self' 'unsafe-inline'", "font-src 'self'", "object-src 'none'",
    "base-uri 'none'", "form-action 'none'", "frame-ancestors 'none'"].join("; "),
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Embedder-Policy": "require-corp",
  "Cross-Origin-Resource-Policy": "same-origin",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=(), interest-cohort=()",
};

// The Office engine (LibreOffice compiled with Emscripten/embind) generates small JS functions at runtime (new Function),
// so ONLY its worker scripts get 'unsafe-eval'. A worker's policy comes from its own script's response; the page itself
// stays strict. The worker still can't reach any other origin (connect-src 'self'), so eval can't carry data out.
export const OFFICE_WORKER = /^vendor\/office-[^/]+\/(browser\.worker\.global|soffice\.worker|soffice)\.js$/;  // soffice.js also runs as the thread (pthread) worker
export const OFFICE_WORKER_HEADERS = {
  ...HEADERS,
  "Content-Security-Policy": HEADERS["Content-Security-Policy"].replace("script-src 'self' 'wasm-unsafe-eval'", "script-src 'self' 'wasm-unsafe-eval' 'unsafe-eval'"),
};
