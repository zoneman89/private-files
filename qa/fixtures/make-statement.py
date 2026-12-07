import sys, os, random
from docx import Document
from docx.oxml.ns import qn
from docx.oxml import OxmlElement
from docx.enum.text import WD_ALIGN_PARAGRAPH
random.seed(4)
d = Document()
def rtl_par(p):
    pPr = p._p.get_or_add_pPr(); b = OxmlElement("w:bidi"); pPr.append(b)
h = d.add_heading("דף חשבון - בנק לדוגמה", 1); rtl_par(h)
p = d.add_paragraph("חשבון מספר 123-456789, תקופה: ינואר 2026."); rtl_par(p)
rows = [["תאריך", "תיאור", "חובה", "זכות", "יתרה"]]
bal = 10000.0
for i in range(1, 61):
    amt = round(random.uniform(20, 3000), 2); credit = random.random() < 0.3
    bal = bal + amt if credit else bal - amt
    desc = random.choice(["סופר שופ", "חברת חשמל", "משכורת", "העברה בנקאית", "Amazon", "תשלום כרטיס אשראי", "ארנונה עירייה"])
    rows.append([f"{(i%28)+1:02d}/01/2026", desc, "" if credit else f"{amt:,.2f}", f"{amt:,.2f}" if credit else "", f"{bal:,.2f}"])
t = d.add_table(rows=len(rows), cols=5); t.style = "Table Grid"
tblPr = t._tbl.tblPr; bv = OxmlElement("w:bidiVisual"); tblPr.append(bv)
for r, row in enumerate(rows):
    for c, v in enumerate(row):
        cell = t.cell(r, c); cell.text = v; par = cell.paragraphs[0]; rtl_par(par)
        if c >= 2: par.alignment = WD_ALIGN_PARAGRAPH.LEFT  # numbers aligned left in an RTL table (visually "end")
d.save(sys.argv[1])
open(sys.argv[1] + ".expected.csv", "w").write("\n".join("\t".join(r) for r in rows))
print(len(rows), "rows; last balance", rows[-1][4])
