# Fixtures for the explore run of 2026-12-07: venv/bin/python -I qa/fixtures/make-explore.py qa/fixtures
#   portrait-exif.jpg : pixels stored 800x600 (landscape) with EXIF Orientation=6 -> shows as 600x800 portrait,
#                       a red bar along the stored left edge = the TOP of the displayed photo
#   statement-en.docx : English statement, negatives printed as "(1,200.00)"   (+ .expected.tsv)
#   three-sheets.xlsx : 3 sheets (Q1, Q2, Q3) with different numbers
import sys, os, random
from PIL import Image, ImageDraw
from docx import Document
from openpyxl import Workbook
out = sys.argv[1]
random.seed(7)

im = Image.new("RGB", (800, 600), "white"); d = ImageDraw.Draw(im)
d.rectangle([0, 0, 80, 599], fill=(220, 30, 30))
exif = Image.Exif(); exif[0x0112] = 6
im.save(os.path.join(out, "portrait-exif.jpg"), quality=90, exif=exif.tobytes())

doc = Document(); doc.add_heading("Statement - Example Bank", 1)
doc.add_paragraph("Account 0012-345678, January 2026.")
rows = [["Date", "Description", "Amount", "Balance"]]; bal = 5000.0
for i in range(1, 26):
    amt = round(random.uniform(10, 2500), 2) * (1 if random.random() < 0.35 else -1); bal += amt
    fmt = lambda v: f"({abs(v):,.2f})" if v < 0 else f"{v:,.2f}"
    rows.append([f"{i:02d}/01/2026", random.choice(["Grocery Store", "Salary", "Rent", "Electric Co", "Refund"]), fmt(amt), fmt(bal)])
t = doc.add_table(rows=len(rows), cols=4); t.style = "Table Grid"
for r, row in enumerate(rows):
    for c, v in enumerate(row): t.cell(r, c).text = v
doc.save(os.path.join(out, "statement-en.docx"))
open(os.path.join(out, "statement-en.expected.tsv"), "w").write("\n".join("\t".join(r) for r in rows) + "\n")

wb = Workbook(); wb.remove(wb.active)
for name, k in (("Q1", 1), ("Q2", 2), ("Q3", 3)):
    ws = wb.create_sheet(name); ws.append(["Item", "Amount"])
    for i in range(3): ws.append([f"{name} item {i+1}", 1000 * k + 11 * (i + 1)])
wb.save(os.path.join(out, "three-sheets.xlsx"))
print("ok")
