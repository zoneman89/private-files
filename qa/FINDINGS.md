# QA findings

Confirmed bugs found by QA (see `.claude/agents/qa-explorer.md`). Newest first.

## 2026-12-07 · high · PDF tools: a restricted PDF (owner password only, AES-256) fails with "Expected instance of e, but got instance of undefined" (fixed)
- Repro: owner-only.pdf (opens without a password; printing/copying restricted; AES-256 with object streams, as qpdf/Acrobat make them) → Rotate / Merge / Split / Watermark / Page numbers / Crop / Remove / Sign / Organize / Compress (strong).
- Expected / actual: the tool works (the file opens without a password) / a cryptic pdf-lib error. Unlock with an empty password and PDF → JPG do work.
- Test: qa/tests/regression.spec.ts › "owner-password PDF (AES-256): rotate works and keeps the text" (+ watermark, numbers, split, crop, merge)
- Suspected cause: public/workers/pdf.worker.js:30 `load()` uses pdf-lib with `ignoreEncryption: true`; pdf-lib cannot decrypt, so encrypted object streams are unreadable. Decrypt with qpdf (`--password= --decrypt`, as `unlock` does at :237) before loading when the file has /Encrypt.

## 2026-12-07 · high · PDF tools: a restricted PDF (owner password, RC4-128) gives "Done" but the output asks for a password / has blank pages (fixed)
- Repro: owner-only-rc4.pdf → Rotate, Watermark or Page numbers → output; or Merge it with any PDF.
- Expected / actual: the output opens with the text / rotate, watermark, numbers: output still says encrypted and no viewer can open it ("No password given"); merge: pages copied still encrypted into an unencrypted file → blank pages. Status says "Done".
- Test: qa/tests/regression.spec.ts › "owner-password PDF (RC4): rotate output opens without a password and keeps the text" (+ watermark, numbers) and "owner-password PDF (RC4): merge does not produce blank pages"
- Suspected cause: same as above (pdf.worker.js:30); saving re-writes the trailer /ID so the old key no longer matches.

## 2026-12-07 · high · Images → PDF: a portrait phone photo (EXIF orientation) comes out sideways (fixed)
- Repro: portrait-exif.jpg (stored landscape, EXIF Orientation=6) → Images → PDF, "Same as image" or "A4".
- Expected / actual: portrait page, photo upright / landscape 800×600 page, photo turned 90°. (Convert & resize and Compress images are correct.)
- Test: qa/tests/regression.spec.ts › "EXIF-rotated portrait photo → PDF stays upright (fit)" and "(a4)"
- Suspected cause: src/engine/rpc.ts:62 passes JPEGs through untouched and public/workers/pdf.worker.js:134 `embedJpg` ignores EXIF orientation. Re-encode JPEGs with an EXIF orientation tag (createImageBitmap applies it) or rotate the page.

## 2026-12-07 · high · fill: a multi-line field with automatic font size is drawn as one giant clipped word (fixed)
- Repro: radio-form.pdf, field "notes" (multi-line, font size auto = the Acrobat default) = "Line one\nLine two\nLine three" → Fill form, Lock answers.
- Expected / actual: three readable lines / "Line" at ~105 pt, cut off by the box; the rest is invisible. Keep-editable shows the same appearance in viewers.
- Test: qa/tests/regression.spec.ts › "fill: multi-line field with automatic font size shows every line at a readable size"
- Suspected cause: public/workers/pdf.worker.js:321 (and :316) `fl.setText` + pdf-lib's auto size for multi-line fields (sizes by height only). Set a font size (e.g. fit width, cap ~12 pt) when the field's DA size is 0.

## 2026-12-07 · medium · fill: multi-line Hebrew answer has its lines in reverse order (fixed)
- Repro: multi-line field, value "אחת\nשתיים" → Fill form, Lock answers.
- Expected / actual: "אחת" on the first line / "שתיים" first, "אחת" second.
- Test: qa/tests/regression.spec.ts › "fill: multi-line Hebrew answer keeps its line order"
- Suspected cause: public/workers/pdf.worker.js:66 `visualOrder` treats "\n" as a neutral run and reverses all runs across lines; apply it per line (split on \n, join back).

## 2026-12-07 · medium · drop zone: dropping two PDFs on a one-file tool says "Not a file … can use" and adds nothing (fixed)
- Repro: Split PDF (or any one-file tool) → drag a.pdf + b.pdf onto the drop zone.
- Expected / actual: keep the first (as switching tools does) or say "this tool takes one file" / "Not a file "Split PDF" can use. It takes: .pdf." and no file added.
- Test: qa/tests/regression.spec.ts › "drop two PDFs onto a one-file tool: one is kept, no 'wrong file type' message"
- Suspected cause: src/App.tsx:231 `maxFiles={tool.multiple ? 0 : 1}` makes react-dropzone reject every file (too-many-files) and `onError` always shows the wrong-type message.

## 2026-12-07 · low · extract: wrong ZIP password says "Incorrect passphrase", missing one "Passphrase required for this entry" (fixed)
- Repro: secret.zip (password s3cret) → Extract archive with password "nope", or empty.
- Expected / actual: "Wrong password for secret.zip" / "This archive needs a password" / libarchive's raw English.
- Test: qa/tests/regression.spec.ts › "extract: wrong or missing ZIP password says 'password', not libarchive's 'passphrase … entry'"
- Suspected cause: src/engine/tools.ts:247-248 passes the libarchive error through.

## 2026-12-07 · low · page numbers: clearing "Start at" numbers pages from 0 (fixed)
- Repro: Page numbers, empty "Start at" field, format "1".
- Expected / actual: 1, 2 / 0, 1.
- Test: qa/tests/regression.spec.ts › "page numbers: an empty 'Start at' field numbers from 1, not 0"
- Suspected cause: public/workers/pdf.worker.js:196 `Number("")` is 0 (the default `start = 1` only applies when undefined).

## 2026-12-07 · high · fill: Hebrew text in a form crashed (fixed)
- Repro: Fill form, any field = "דנה לוי"
- Actual: `WinAnsi cannot encode "ד"`. Fixed: embedded Noto Sans Hebrew + right-to-left display order.
- Test: qa/tests/pdf.spec.ts › "fill form with Hebrew + numbers"

## 2026-12-07 · medium · PDF → Excel/Word: a table row cut by a page break split in two and shifted every later row (fixed)
- Test: qa/tests/documents.spec.ts › "bank statement … every value in the right column"

## 2026-12-07 · medium · fill: a PDF without form fields reported "Done" (fixed)
## 2026-12-07 · low · wrong file type showed "File type must be one of application/pdf, .pdf" (fixed)
## 2026-12-07 · low · the privacy badge was rendered twice (duplicate element ids) (fixed)
## 2026-12-07 · low · Run with no files reported "Done · 0 files" (fixed)
