import sys, os
from docx import Document
from docx.shared import Pt
from openpyxl import Workbook
from pptx import Presentation
out = sys.argv[1]
# Word: Hebrew contract with a table
d = Document()
d.add_heading("הסכם שירותים", 1)
d.add_paragraph("הסכם זה נחתם בין חברת אלפא בע״מ לבין הלקוח. התשלום יבוצע תוך 30 יום ממועד החשבונית.")
d.add_paragraph("The parties agree to the following price list.")
t = d.add_table(rows=4, cols=3); t.style = "Table Grid"
for r, row in enumerate([["שירות", "כמות", "מחיר"], ["ייעוץ", "10", "4,500"], ["פיתוח", "20", "18,000"], ["תמיכה", "12", "3,600"]]):
    for c, v in enumerate(row): t.cell(r, c).text = v
d.add_paragraph("סה״כ לתשלום: 26,100 ש״ח")
d.save(os.path.join(out, "contract.docx"))
# Excel: two sheets, formulas
wb = Workbook(); ws = wb.active; ws.title = "תקציב"; ws.sheet_view.rightToLeft = True
for row in [["סעיף", "רבעון 1", "רבעון 2"], ["שכר", 12000, 13000], ["שיווק", 5000, 6500], ["ענן", 2000, 2500]]: ws.append(row)
ws.append(["סה״כ", "=SUM(B2:B4)", "=SUM(C2:C4)"])
ws2 = wb.create_sheet("Vendors")
for row in [["Vendor", "Country", "Amount"], ["Acme", "US", 1200.5], ["בית תוכנה", "IL", 3400]]: ws2.append(row)
wb.save(os.path.join(out, "budget.xlsx"))
# PowerPoint
p = Presentation()
for title, body in [("סקירה רבעונית", "הכנסות עלו ב-12%"), ("Next steps", "Hire two engineers")]:
    s = p.slides.add_slide(p.slide_layouts[1]); s.shapes.title.text = title; s.placeholders[1].text = body
p.save(os.path.join(out, "deck.pptx"))
print(os.listdir(out))
