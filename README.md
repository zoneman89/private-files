# Private Files

Private file tools (PDF, images, archives, Office, OCR, video) that run **inside the browser tab**. The server only serves app code; files are never uploaded.

- Live: https://redaccess-files-2ff238.fly.dev/
- Source: https://github.com/zoneman89/private-files
- Build: `npm ci && npm run vendor && npm run build` (React + Vite + Tailwind, shadcn/ui and Kibo UI components) → `dist/`
- Run locally: `npm start` serves `dist/` with the production security headers → http://127.0.0.1:5173 (`npm run dev` for hot reload, without the headers)
- Update libraries: `npm i && npm run vendor`
- Code: `src/` is the UI, `src/engine/` the tool logic, `public/workers/` the processing workers, `public/vendor/` the processing libraries (copied from npm by `copy-vendor.sh`)
- Release + deploy: `npm run deploy` (builds, signs, deploys, verifies production)

## Tools
- **PDF:** merge, split, organize (visual reorder/rotate/delete), rotate, remove pages, compress (strong / extreme downsample, lossless), PDF→JPG/PNG, images→PDF, edit (text in any language, highlight, white-out, true redaction, image, line), sign (draw or type), fill forms, watermark, page numbers, crop, protect (AES-256), unlock, repair
- **Images:** convert/resize (incl. HEIC), shrink
- **Archives:** extract ZIP/RAR/7z, create ZIP
- **Office → PDF:** Word, Excel, PowerPoint, ODF, RTF, TXT/CSV (LibreOffice compiled to WASM)
- **Convert documents:** Word, Excel, PowerPoint and PDF to each other, and to CSV, text, JPG or OpenDocument. Excel → Word turns sheets into Word tables (formulas computed); Word → Excel turns the document's tables into sheets.
- **PDF → Word / PDF → Excel:** rebuilt from the PDF's text layer (`src/engine/pdftext.ts`): paragraphs, headings and tables, columns aligned by position, wrapped cells re-joined, Hebrew right to left. Written by a small built-in DOCX/XLSX writer (`src/engine/ooxml.ts`), so these two need no Office download. Layout and images are not kept; scanned PDFs need OCR first.
- **Scan & OCR:** scanned PDF or photo → searchable PDF + text, Hebrew and English (Tesseract)
- **Video & audio:** compress, convert (MP4/WebM), trim, extract audio (M4A/WAV), using the browser's own encoders (WebCodecs)

### Heavy engines
OCR (~5 MB) and Office (~57 MB compressed, ~250 MB in memory) are not part of the first load. They download from this site the moment you pick their tool, before you add any file, and are then kept in their own offline cache (`raf-engines`) across app updates. Each engine folder carries its version (`vendor/ocr-7.0.0/`, `vendor/office-2.7.2/`). The in-app release check verifies an engine file once it is on this computer; `verify.mjs` always checks all of them.

**One CSP exception:** LibreOffice's WASM glue builds functions at runtime (`new Function`), so the Office worker scripts alone are served with `'unsafe-eval'` (matched by path in `headers.mjs`, signed in `release.json` as `workerHeaders`, checked by `verify.mjs`). The page itself and every other worker keep the strict policy, and `connect-src 'self'` applies everywhere.

## QA
- `npm run build && npm run qa`: 119 browser tests (Playwright) of every tool, option and use case against the production server and headers, about a minute. Each test checks the output itself (pages, text, table cells, image size, video length), and fails on any console error or on a network request after a file was added. `npm run qa:report` opens the report.
- Runs on every push in GitHub Actions (`.github/workflows/qa.yml`); a manual run can target a deployed URL.
- **QA explorer agent** (`.claude/agents/qa-explorer.md`): in Claude Code, ask "run QA" or "find bugs". It runs the suite, explores use cases from `qa/USE-CASES.md` and new ones it invents, and turns each confirmed bug into a failing test in `qa/tests/regression.spec.ts` plus an entry in `qa/FINDINGS.md`.

## Why files can't leave
1. **CSP** (`serve.mjs`): `connect-src 'self'`, no third-party scripts, no inline code.
2. **Offline-first service worker** (`sw.js`): after the first visit every asset is served from the local cache; the app works with Wi‑Fi off.
3. **Privacy panel** (`src/engine/privacy.ts`): lists every request the page and its workers make, and whether it touched the network.

## Verify it yourself (no trust in us needed)
Every release is a signed list of the SHA-256 of every file the site serves, plus its security headers (`release.json`, signed in `release.sig`).

```bash
node verify.mjs                                  # official site
node verify.mjs https://files.your-company.com/  # your self-hosted copy
npm ci && npm run vendor && npm run build && node verify.mjs --source dist   # site == the source you just built
```

It checks: the signature (project release key, pinned in `verify.mjs`), every file's hash, that the page loads nothing outside the release, and that the headers (CSP `connect-src 'self'`) are the signed ones. Exit code 1 on any difference.

- Release public key (Ed25519): `MCowBQYDK2VwAyEAYsNQ1XzHuq+d/7SDpT1RKQWZaMk3jCS7Yuc/75/1FPI=` (also `release-pub.pem`)
- `.github/workflows/verify-production.yml` runs this check against the live site every day, in public.
- The privacy panel in the app runs the same check in the page. That one is a convenience only: a compromised server could change it, so the independent check is `verify.mjs`.

**What this does and doesn't prove.** It proves the site serves exactly the code in this repository, and alerts within a day if it ever doesn't. It doesn't stop a malicious version from being served for that day. For that, use one of the enforcement options below.

## Enforcement by the customer (does not rely on trusting us)
Points 1–3 are promises from whoever serves the code. To make "nothing leaves" enforceable even against a compromised server:
- In a managed browser (e.g. Chrome Enterprise policy or an enterprise browser extension), set a policy that **blocks all network for this origin except the initial app load** (or block it entirely once the PWA is installed).
- Or self-host this folder on your own servers at a pinned, reviewed version.

## Libraries (all served from `vendor/`)
UI: React, shadcn/ui, Kibo UI, Radix, Tailwind CSS, dnd-kit, Motion (all MIT) · Processing: pdf-lib (MIT) · pdf.js (Apache-2.0) · qpdf-wasm (ISC, qpdf Apache-2.0) · libarchive.js (MIT, libarchive BSD) · fflate (MIT) · heic-to (LGPL-3.0, loaded as a separate unmodified file) · @pdf-lib/fontkit (MIT) + Noto Sans Hebrew (OFL-1.1, for Hebrew in PDF forms) · tesseract.js + Tesseract models (Apache-2.0) · mediabunny (MPL-2.0) · LibreOffice WASM via @matbee/libreoffice-converter (MPL-2.0)

## Not yet
Linux emulator (v86) for rare formats. HEIC conversion is wired but not yet tested with a real iPhone photo. In the OCR PDF, Hebrew is stored in visual order (a Tesseract limitation), so searching Hebrew inside the PDF may not work in every viewer; the `.txt` output is correct.

## License
Mozilla Public License 2.0 (see `LICENSE`). The libraries in `vendor/` keep their own licenses (listed above).
