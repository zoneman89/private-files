# Use cases

Real things people do with Private Files. `[x]` = covered by a test (file in brackets); `[ ]` = not yet.
The QA explorer agent (`.claude/agents/qa-explorer.md`) picks uncovered ones each run and adds new ones.

## Office and paperwork
- [x] Merge a signed contract with its appendices, in a chosen order (pdf, ui)
- [x] Split a scanned bundle into one file per page; take pages 1-2 and 3- (pdf)
- [x] Drop a page, reorder and rotate pages visually (pdf: organize)
- [x] Sign a contract on its last page (pdf: sign)
- [x] Fill a PDF form in English, keep it editable or lock it (pdf: fill)
- [x] Fill a PDF form in Hebrew with numbers and English in the same field (pdf: fill)
- [x] Stamp "טיוטה - לא להפצה" on every page (pdf: watermark)
- [x] Number pages "Page 1 of 10", skip the cover (pdf: numbers)
- [x] Password-protect a payslip, open it again; wrong password is explained (pdf: security)
- [x] Fill a form that has radio buttons and multi-line text fields (pdf; regression: auto-size multi-line, Hebrew line order)
- [x] Sign with a typed (not drawn) signature in Hebrew (ui)
- [x] Merge 30 files at once (pdf)
- [x] Merge a 200-page PDF (pdf)
- [x] A PDF with an owner password only (opens without a password, but is restricted) (pdf: unlock, PDF → JPG; regression: every other tool)
- [x] Rotate only pages 2 and 4 of a document (pdf)
- [x] Crop margins bigger than the page are refused (pdf)
- [x] Page numbers with an empty "Start at" (regression)
- [x] Add a note in Hebrew + English to an invoice, where clicked, also on turned pages (edit)
- [x] Redact an account number: it is gone from the file, not only covered (edit)
- [x] Highlight, white-out, add a logo and a line (edit)
- [x] Sign, number, watermark or crop a scan whose pages are turned or cropped (regression)
- [x] Remove a page with private content before sending: it is gone from the file (regression)
- [x] Type Russian or Arabic on a PDF (regression)
- [x] A form with a Hebrew dropdown; an answer longer than the field allows (regression)
- [x] Passwords in Hebrew, with spaces and quotes (pdf); starting with - or @ (regression)
- [x] Open a password-protected PDF in the wrong tool: same clear message (regression)
- [ ] Fix a typo: white-out a word and type the right one on top, matching the font size

## Converting
- [x] Word / Excel / PowerPoint → PDF, Hebrew text kept, formulas computed (documents)
- [x] Every document route: docx/xlsx/pptx/pdf → word/excel/pdf/csv/txt/jpg/odf, refusals explained (documents)
- [x] Bank statement PDF (Hebrew, 2 pages, 60 rows) → Excel: every value in the right column (documents)
- [x] Statement PDF → Word: real tables, right-to-left, numbers as printed (documents)
- [x] Scanned PDF → Word/Excel says "run OCR first" (documents)
- [x] PDF → JPG/PNG at 72/150/300 DPI, chosen pages (pdf)
- [x] Phone photos (JPG/PNG/WebP mixed) → one PDF, A4 or image size (pdf)
- [ ] An invoice PDF with a table that has merged header cells → Excel
- [ ] A 3-column newsletter PDF → Word (columns must not become a table)
- [x] An English bank statement with negative numbers in brackets "(1,200.00)" → Excel numbers (documents)
- [ ] A .doc (old Word) → PDF
- [x] An .rtf → Word, a Hebrew .txt → PDF (documents)
- [x] A CSV of clients (Hebrew) → Excel and PDF (regression)
- [x] An Excel file with 3 sheets → Word: every sheet's data (documents; sheet names not checked)
- [x] A HEIC photo → PDF and → JPG (regression; fixture made with macOS `sips`, not by a phone)
- [x] A PDF where text is rotated (landscape page) → Excel (documents: as CSV)
- [ ] An owner-restricted PDF → PDF → Word / Excel (returned "Done"; content not checked)

## Scans and OCR
- [x] English photo of an invoice → searchable PDF + text (documents)
- [x] Hebrew + English scan (documents)
- [x] 3-page scanned PDF at 300 DPI (documents)
- [ ] A crooked (rotated 5°) photo of a page
- [ ] A low-contrast scan (gray text on gray)

## Images
- [x] A transparent PNG → PDF: background white (images-archives)
- [x] Convert to JPG/PNG/WebP, resize keeping the ratio, a batch of 6 (images-archives)
- [x] Shrink a big photo for email at every quality (images-archives)
- [x] A PNG with transparency → JPG (background must be white, not black) (images-archives)
- [x] A 50-megapixel photo (tried 2026-12-23, compress: fine; no test kept)
- [x] Resize a very long thin picture; a negative size (regression)
- [x] A photo with EXIF rotation (taken in portrait) keeps its orientation (images-archives; regression: Images → PDF)

## Archives
- [x] Create a ZIP with Hebrew file names and extract it back (images-archives)
- [x] Extract a ZIP with folders; a damaged ZIP fails cleanly (images-archives)
- [x] Extract a password-protected ZIP; wrong password explained (images-archives; regression: wording)
- [ ] Extract a RAR and a 7z
- [ ] A ZIP bomb (tiny file, huge content) does not freeze the tab (60 KB → 60 MB is fine; bigger not tried)

## Video and audio
- [x] Compress at every quality and size, convert MP4/WebM, trim, extract audio M4A/WAV (media)
- [x] Trim with wrong times is refused; audio from a silent video is explained (media)
- [x] A vertical phone video (720×1280) → compress keeps it vertical (media)
- [x] Trim from a point after the end of the video (regression)
- [ ] A 10-minute video (time and memory)
- [ ] An MOV from an iPhone

## The site itself
- [x] Every tool opens from the menu; the file picker; download; ZIP all (ui)
- [x] Wrong file type explained; Clear wipes everything (ui)
- [x] Search tools (⌘K) by plain words (ui)
- [x] Signed release verified in the privacy panel (ui)
- [x] Dark mode remembered; works offline; phone size without sideways scrolling (ui)
- [x] Office engine card stays "ready" after a conversion (ui)
- [x] Drag and drop files onto the drop zone (not the picker) (ui; regression: two files on a one-file tool)
- [x] Keyboard only: reach a tool, add a file, run, download (ui)
- [x] Switch tools with files loaded: files that fit the new tool stay, others drop (ui)
- [ ] Update banner appears when a new version is deployed while files are open
- [ ] A 300 MB file (does the tab survive, is the message clear)
