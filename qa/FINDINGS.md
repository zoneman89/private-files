# QA findings

Confirmed bugs found by QA (see `.claude/agents/qa-explorer.md`). Newest first.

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
