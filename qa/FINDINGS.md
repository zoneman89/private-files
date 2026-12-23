# QA findings

Confirmed bugs found by QA (see `.claude/agents/qa-explorer.md`). Newest first.

## 2026-12-23 · critical · remove: the removed page's content stays inside the file (fixed)
- Repro: 2-page PDF with a photo on page 2 → Remove pages, "2".
- Expected / actual: the page's content is gone / the file shows 1 page, but the photo (and text) of page 2 is still in it, full size, and can be extracted.
- Test: qa/tests/regression.spec.ts › "remove pages: the removed page's content is not left inside the file"
- Suspected cause: public/workers/pdf.worker.js `remove`: pdf-lib's `removePage` only unlinks the page and `save` writes every object. Copy the kept pages into a new document, as `organize` and the redaction path do (or run the result through qpdf, which drops unreferenced objects).

## 2026-12-23 · high · docconv / office: every CSV converts to an empty document, status "Done" (fixed)
- Repro: any .csv (comma or semicolon, Hebrew or English, also the app's own CSV output) → Excel or PDF.
- Expected / actual: the rows / an empty sheet; the PDF only says "doc Page 1". CSV → text fails with "no text or tables found".
- Test: qa/tests/regression.spec.ts › "CSV as input › …" (Excel, PDF)
- Suspected cause: not proven; probably the fixed CSV import options in public/vendor/office-2.7.2/browser.worker.global.js (`FilterOptions=44,34,76,1,,1033,…`). Possible fix: parse CSV in src/engine/docconvert.ts and build an .xlsx with `ooxml.xlsx()` first.

## 2026-12-23 · high · HEIC: iPhone photos never convert, "Working…" forever (fixed)
- Repro: photo.heic → Convert & resize or Images → PDF.
- Expected / actual: a JPG / PDF, or a clear error / stuck on "Working…". A file that is not really HEIC does the same.
- Test: qa/tests/regression.spec.ts › "iPhone HEIC photo: convert works" and "… images works"
- Suspected cause: public/vendor/heic/heic-to.js starts its worker from a blob: URL, which the CSP (`worker-src 'self'`, headers.mjs:5) blocks. Serve that worker as our own file, as done for mediabunny (do not open the CSP to blob:). Also src/App.tsx `run`: `(e as Error).message` seems to throw when the rejection has no error object, so the status and the running flag are never reset.

## 2026-12-23 · high · sign: wrong place and sideways on a turned page; invisible on a cropped page (fixed)
- Repro: PDF page with /Rotate 90/180/270 (typical of scans) or a crop box (our own Crop margins output) → Sign, click a spot.
- Expected / actual: upright, where clicked / elsewhere on the page and sideways or upside down; on a cropped page it can fall outside the visible area, still "Done".
- Test: qa/tests/regression.spec.ts › "pages that are turned or cropped › sign: …"
- Suspected cause: public/workers/pdf.worker.js `sign` uses `getSize()` and ignores rotation and crop box. Use `viewOf(p)`, as `edit` does.

## 2026-12-23 · medium · numbers / watermark / crop: ignore page rotation and crop box (fixed)
- Repro: turned page → Page numbers (come out sideways at a side edge), Watermark "Horizontal" (reads vertically), Crop "Top" (trims a side); cropped page → page numbers are outside the visible area.
- Expected / actual: as the page is shown / as above.
- Test: qa/tests/regression.spec.ts › "pages that are turned or cropped › page numbers / watermark / crop …"
- Suspected cause: same as sign: `pageNumbers`, `watermark`, `crop` in public/workers/pdf.worker.js should work through `viewOf(p)`.

## 2026-12-23 · high · edit / fill: Russian and Arabic text comes out as empty boxes, status "Done" (fixed)
- Repro: Edit PDF, text "Согласовано" or "تمت الموافقة"; Fill form has the same problem (seen in the rendered page).
- Expected / actual: readable text ("text in any language") or a refusal / a row of empty boxes.
- Test: qa/tests/regression.spec.ts › "text in other alphabets › edit: …"
- Suspected cause: public/workers/pdf.worker.js `unicodeFont` embeds only Noto Sans Hebrew. Draw such text as an image with `textPng` (as the watermark does), add fonts, or refuse letters the font lacks.

## 2026-12-23 · high · fill: a dropdown with Hebrew choices crashes the whole form (fixed)
- Repro: dropdown with "חיפה" / "תל אביב", choose one → Fill form.
- Expected / actual: filled / `WinAnsi cannot encode "ח"`, no output.
- Test: qa/tests/regression.spec.ts › "fill: a dropdown with Hebrew choices can be filled"
- Suspected cause: public/workers/pdf.worker.js `fillForm`: `select` leaves the field to be drawn with Helvetica on save. Call `updateAppearances(font)` for dropdowns/lists too, and load the font for them.

## 2026-12-23 · medium · vtrim: a start after the end of the video gives "Done" and a broken file (fixed)
- Repro: 2-second video, Start 0:05.
- Expected / actual: "the video is only 0:02 long" / a file of unknown (infinite) length.
- Test: qa/tests/regression.spec.ts › "trim: a start after the end of the video is refused"
- Suspected cause: src/engine/tools.ts `vtrim` does not compare with `mediaDuration` (src/engine/engines.ts).

## 2026-12-23 · medium · protect: a password that starts with "-" or "@" fails with "Couldn't protect …" (fixed)
- Repro: Protect PDF, password "-secret1" or "@home".
- Expected / actual: works, or says which characters are not allowed / a message without a reason.
- Test: qa/tests/regression.spec.ts › "protect: a password that starts with …"
- Suspected cause: public/workers/pdf.worker.js `protect` passes it as a bare qpdf argument ("-" = option, "@" = arguments file). Use `--user-password=… --owner-password=… --bits=256`.

## 2026-12-23 · low · password-protected PDF: unclear messages in some tools (fixed)
- Repro: protected PDF → PDF → JPG / Word ("No password given"), Repair ("Expected instance of e, but got instance of undefined"), Compress lossless ("qpdf exit 2"), Protect.
- Expected / actual: "… is password-protected. Open it with Unlock PDF first", as Merge says / raw engine text.
- Test: qa/tests/regression.spec.ts › "a password-protected PDF gets the same clear message in every tool"
- Suspected cause: src/engine/pdfview.js `openPdf` and the qpdf calls pass engine errors through.

## 2026-12-23 · low · fill: an answer that is too long shows pdf-lib's raw English (fixed)
- Repro: field limited to 9 characters, 10 typed.
- Expected / actual: the input stops at 9, or a clear sentence / "Attempted to set text with length=10 for TextField with maxLength=9 and name=id".
- Test: qa/tests/regression.spec.ts › "fill: an answer longer than the field allows is explained in plain words"
- Suspected cause: `formFields` does not send the limit to src/components/panels/FillPanel.tsx.

## 2026-12-23 · low · convert: raw canvas error for a long thin picture or a negative size (fixed)
- Repro: 4000×6 px picture, longest side 200; or any picture with longest side -5.
- Expected / actual: at least 1 px high / a clear message / "Failed to execute 'convertToBlob' on 'OffscreenCanvas'…".
- Test: qa/tests/regression.spec.ts › "resize: a long thin picture or a negative size does not show a raw canvas error"
- Suspected cause: public/workers/image.worker.js:9 rounds to 0 and accepts negative numbers.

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
