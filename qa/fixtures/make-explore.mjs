// Fixtures for the explore run of 2026-12-07 (node qa/fixtures/make-explore.mjs):
//   owner-only.pdf / owner-only-rc4.pdf : open without a password, restricted by an owner password (AES-256 / RC4-128, made with qpdf-wasm)
//   radio-form.pdf  : radio group + multi-line text field
import { PDFDocument, StandardFonts } from "pdf-lib";
import { writeFileSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
const here = p => new URL(p, import.meta.url).pathname;

const doc = await PDFDocument.create(), font = await doc.embedFont(StandardFonts.Helvetica);
for (let i = 1; i <= 3; i++) doc.addPage([595, 842]).drawText(`Restricted page ${i} of 3`, { x: 60, y: 760, size: 24, font });
const plain = await doc.save();
const require = createRequire(import.meta.url);
const qpdf = await require("@neslinesli93/qpdf-wasm")({ locateFile: () => require.resolve("@neslinesli93/qpdf-wasm/dist/qpdf.wasm"), noInitialRun: true });
qpdf.FS.writeFile("/in.pdf", plain);
qpdf.callMain(["/in.pdf", "--encrypt", "", "owner-secret", "256", "--print=none", "--extract=n", "--modify=none", "--", "/out.pdf"]);
writeFileSync(here("owner-only.pdf"), qpdf.FS.readFile("/out.pdf"));
// the older, very common kind (RC4 128-bit, what many bank and government PDFs still use)
qpdf.callMain(["/in.pdf", "--allow-weak-crypto", "--encrypt", "", "owner-secret", "128", "--use-aes=n", "--print=none", "--modify=none", "--", "--object-streams=disable", "/out128.pdf"]);
writeFileSync(here("owner-only-rc4.pdf"), qpdf.FS.readFile("/out128.pdf"));

const f = await PDFDocument.create(), p = f.addPage([595, 842]), form = f.getForm();
p.drawText("Application", { x: 60, y: 780, size: 20, font: await f.embedFont(StandardFonts.Helvetica) });
const rg = form.createRadioGroup("plan");
rg.addOptionToPage("basic", p, { x: 60, y: 700, width: 16, height: 16 });
rg.addOptionToPage("pro", p, { x: 160, y: 700, width: 16, height: 16 });
const notes = form.createTextField("notes"); notes.enableMultiline();
notes.addToPage(p, { x: 60, y: 520, width: 400, height: 120 });
form.createTextField("name").addToPage(p, { x: 60, y: 660, width: 300, height: 24 });
writeFileSync(here("radio-form.pdf"), await f.save());
console.log("ok");
