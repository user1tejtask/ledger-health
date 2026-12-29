"""Builds public/demo/Demo-Trading-Ltd-GL.xlsx - a synthetic, balanced Xero-style ledger for 'Demo Trading Ltd'
(FY 1 May 2025 - 30 Apr 2026) with known review issues planted in it. Demo data only - not a real company."""
import datetime as dt, random, openpyxl
random.seed(7)
ACC = {  # code: (name, Xero type)
 "090": ("Business Bank Account", "Bank"), "091": ("Business Savings Account", "Bank"), "610": ("Accounts Receivable", "Current Asset"),
 "710": ("Office Equipment", "Fixed Asset"), "711": ("Less Accumulated Depreciation on Office Equipment", "Fixed Asset"), "720": ("Computer Equipment", "Fixed Asset"),
 "800": ("Accounts Payable", "Current Liability"), "820": ("VAT", "Current Liability"), "825": ("PAYE Payable", "Current Liability"),
 "835": ("Directors' Loan Account", "Current Liability"), "840": ("Suspense", "Current Liability"),
 "200": ("Sales", "Revenue"), "310": ("Cost of Goods Sold", "Direct Costs"), "400": ("Advertising", "Overhead"), "404": ("Bank Fees", "Overhead"),
 "408": ("Cleaning", "Overhead"), "412": ("Consulting & Accounting", "Overhead"), "416": ("Depreciation", "Overhead"), "420": ("Entertainment", "Overhead"),
 "429": ("General Expenses", "Overhead"), "433": ("Insurance", "Overhead"), "445": ("Light, Power, Heating", "Overhead"), "461": ("Printing & Stationery", "Overhead"),
 "469": ("Rent", "Overhead"), "473": ("Repairs and Maintenance", "Overhead"), "477": ("Wages and Salaries", "Overhead"), "485": ("Subscriptions", "Overhead"),
 "489": ("Telephone & Internet", "Overhead"), "493": ("Travel - National", "Overhead")}
RATE_NAME = {0.2: "20% (VAT on Expenses)", 0.0: "No VAT", "zero": "Zero Rated Expenses", "exempt": "Exempt Expenses"}
rows = []; ar_open = []; ap_open = []
def line(d, src, contact, desc, ref, acc, debit=0.0, credit=0.0, vat=0.0, rate=0.0, rname=""):
    rows.append([d, src, contact, desc, ref, round(debit, 2), round(credit, 2), round(debit + credit + abs(vat), 2), round(vat, 2), rate, rname, acc, ACC[acc][0], ACC[acc][1]])
def bill(d, contact, ref, items, pay_days=None, src="Payable Invoice"):  # items: (acc, desc, net, rate)
    total = 0
    for acc, desc, net, rate in items:
        vat = round(net * rate, 2); rn = RATE_NAME.get(rate, "No VAT") if rate else ("No VAT" if rate == 0 else "")
        line(d, src, contact, desc, ref, acc, debit=net, vat=vat, rate=rate, rname=rn)
        if vat: line(d, src, contact, desc, ref, "820", debit=vat)
        total += net + vat
    line(d, src, contact, "", ref, "800", credit=total)
    if pay_days is not None:
        pd_ = d + dt.timedelta(days=pay_days)
        line(pd_, "Payable Payment", contact, "Payment: " + contact, ref, "800", debit=total)
        line(pd_, "Payable Payment", contact, "Payment: " + contact, ref, "090", credit=total)
    else:
        ap_open.append([contact, d, d + dt.timedelta(days=30), ref, round(total, 2)])
    return round(total, 2)
def spend(d, contact, desc, ref, acc, net, rate):
    vat = round(net * rate, 2)
    line(d, "Spend Money", contact, desc, ref, acc, debit=net, vat=vat, rate=rate, rname=RATE_NAME.get(rate, "No VAT"))
    if vat: line(d, "Spend Money", contact, desc, ref, "820", debit=vat)
    line(d, "Spend Money", contact, desc, ref, "090", credit=net + vat)
def invoice(d, contact, ref, net, paid_days=None):
    vat = round(net * 0.2, 2)
    line(d, "Receivable Invoice", contact, "Goods supplied", ref, "200", credit=net, vat=vat, rate=0.2, rname="20% (VAT on Income)")
    line(d, "Receivable Invoice", contact, "Goods supplied", ref, "820", credit=vat)
    line(d, "Receivable Invoice", contact, "", ref, "610", debit=net + vat)
    if paid_days is not None:
        pdd = d + dt.timedelta(days=paid_days)
        line(pdd, "Receivable Payment", contact, "Payment received", ref, "090", debit=net + vat)
        line(pdd, "Receivable Payment", contact, "Payment received", ref, "610", credit=net + vat)
    else:
        ar_open.append([contact, d, d + dt.timedelta(days=30), ref, "", round(net + vat, 2)])
    return round(net + vat, 2)

start = dt.date(2025, 5, 1); inv_no = 1001; customers = ["Bright Homes Ltd", "Kelso Retail Ltd", "North Star Cafe", "Harbour Interiors"]
for m in range(12):
    base = dt.date(2025 + (4 + m) // 12, (4 + m) % 12 + 1, 1)
    # sales
    for k in range(3):
        d = base + dt.timedelta(days=3 + k * 9); last = m == 11
        invoice(d, customers[(m + k) % 4], f"INV-{inv_no}", round(random.uniform(1800, 5200), 2), None if (last and k > 0) else 21); inv_no += 1
    # recurring costs
    bill(base + dt.timedelta(days=1), "Landmark Properties", f"RENT-{m+1:02d}", [("469", "Office rent", 1500.00, 0.0)], 2)
    bill(base + dt.timedelta(days=4), "Octopus Energy", f"OE-{5000+m}", [("445", "Electricity", round(random.uniform(180, 260), 2), 0.2)], 14)
    bill(base + dt.timedelta(days=6), "BT Business", f"BT-{7100+m}", [("489", "Broadband and phone", 64.50, 0.2)], 10)
    clean_rate = 0.0 if m == 6 else 0.2   # planted: one Office Cleaners bill at 0% (usually 20%)
    bill(base + dt.timedelta(days=8), "Office Cleaners Ltd", f"OC-{300+m}", [("408", "Monthly office cleaning", 220.00, clean_rate)], 15)
    bill(base + dt.timedelta(days=10), "Wholesale Goods Co", f"WG-{8800+m}", [("310", "Stock purchases", round(random.uniform(2500, 4200), 2), 0.2)], 25)
    spend(base + dt.timedelta(days=12), "Barclays", "Monthly account fee", "", "404", 8.50, 0.0)
    spend(base + dt.timedelta(days=15), "Netflix", "Netflix subscription", "", "485", 15.99, 0.2)          # planted: personal spend
    spend(base + dt.timedelta(days=16), "Xero", "Xero subscription", "", "485", 33.00, 0.2)
    spend(base + dt.timedelta(days=18), "Screwfix", "Repairs - fittings", "", "473", round(random.uniform(30, 90), 2), 0.2)
    # payroll and depreciation
    d = base + dt.timedelta(days=27)
    line(d, "Manual Journal", "", "Payroll journal", f"PAY-{m+1:02d}", "477", debit=3200.00)
    line(d, "Manual Journal", "", "Payroll journal", f"PAY-{m+1:02d}", "825", credit=620.00)
    line(d, "Manual Journal", "", "Payroll journal", f"PAY-{m+1:02d}", "090", credit=2580.00)
    line(base + dt.timedelta(days=28), "Spend Money", "HMRC", "PAYE payment", f"HMRC-{m+1:02d}", "825", debit=620.00)
    line(base + dt.timedelta(days=28), "Spend Money", "HMRC", "PAYE payment", f"HMRC-{m+1:02d}", "090", credit=620.00)
    line(base + dt.timedelta(days=29), "", "", "Depreciation - Office Equipment", "", "416", debit=75.00)
    line(base + dt.timedelta(days=29), "", "", "Depreciation - Office Equipment", "", "711", credit=75.00)

# planted issues
spend(dt.date(2025, 7, 9), "Screwfix", "Ladder and tools", "", "429", 142.00, 0.2)                     # MAH: Screwfix usually Repairs
for d, desc, acc, net, rate in [(dt.date(2025, 6, 3), "Printer paper", "461", 24.99, 0.2), (dt.date(2025, 8, 21), "Wireless mouse", "720", 89.99, 0.2),
                                (dt.date(2025, 10, 2), "Office kettle", "429", 34.50, 0.2), (dt.date(2026, 1, 14), "Business book", "461", 18.99, 0.0)]:
    spend(d, "Amazon", desc, "", acc, net, rate)                                                       # marketplace mix + low cost asset (mouse)
bill(dt.date(2025, 11, 5), "Tech Supplies Ltd", "INV-2231", [("429", "Laptops x4 for staff", 6200.00, 0.2)], 20)   # capital item on expense
bill(dt.date(2025, 12, 1), "Tech Supplies Ltd", "INV-2240", [("429", "Cables and adaptors", 400.00, 0.2)], 15)
bill(dt.date(2025, 12, 12), "Tech Supplies Ltd", "INV-2240", [("429", "Cables and adaptors", 400.00, 0.2)], None)  # duplicate bill (same ref, later date)
bill(dt.date(2026, 2, 3), "Smart Printers", "SP-118", [("461", "Brochure printing", 300.00, 0.2)], None)
spend(dt.date(2026, 2, 17), "Smart Printers", "Brochure printing", "SP-118", "461", 300.00, 0.2)           # spend money matching an unpaid bill
bill(dt.date(2025, 9, 10), "Aviva", "AV-55102", [("433", "Business insurance premium", 840.00, 0.2)], 10)   # VAT on insurance
spend(dt.date(2025, 12, 18), "The Ivy", "Client Christmas dinner", "", "420", 380.00, 0.2)                  # VAT on entertainment
spend(dt.date(2026, 3, 6), "Tesco", "Groceries", "", "429", 64.20, 0.0)                                     # personal spend
spend(dt.date(2026, 1, 20), "Bright Consulting", "Consultancy", "", "412", 2000.00, 0.0)                    # round sum
line(dt.date(2025, 10, 30), "Spend Money", "", "Unknown card payment", "", "840", debit=750.00)               # suspense
line(dt.date(2025, 10, 30), "Spend Money", "", "Unknown card payment", "", "090", credit=750.00)
line(dt.date(2026, 3, 31), "Bank Transfer", "", "Transfer to savings", "", "090", credit=5000.00)            # transfer, one side only
line(dt.date(2026, 3, 31), "Manual Journal", "", "Transfer to savings - correction", "TRF-1", "091", debit=5000.00)
for d, amt in [(dt.date(2025, 8, 2), 1200.00), (dt.date(2026, 2, 9), 2500.00)]:                            # director drawings -> DLA debit
    line(d, "Spend Money", "J Smith", "Director drawings", "", "835", debit=amt); line(d, "Spend Money", "J Smith", "Director drawings", "", "090", credit=amt)
dup = invoice(dt.date(2026, 1, 8), "Kelso Retail Ltd", "INV-1050X", 1250.00, 14)                           # duplicate invoice
invoice(dt.date(2026, 1, 22), "Kelso Retail Ltd", "INV-1050X", 1250.00, None)
paid_open = invoice(dt.date(2026, 3, 2), "North Star Cafe", "INV-1099", 980.00, None)                     # open in AR but receipt in GL
line(dt.date(2026, 3, 25), "Receive Money", "North Star Cafe", "Payment received INV-1099", "INV-1099", "090", debit=paid_open)
line(dt.date(2026, 3, 25), "Receive Money", "North Star Cafe", "Payment received INV-1099", "INV-1099", "200", credit=paid_open)

rows.sort(key=lambda r: (r[0], r[12]))
wb = openpyxl.Workbook(); ws = wb.active; ws.title = "Account Transactions"
ws.append(["Date", "Source", "Contact", "Description", "Reference", "Debit", "Credit", "Gross", "VAT", "VAT Rate", "VAT Rate Name", "Account Code", "Account", "Account Type"])
for r in rows: ws.append(r)
for c in ws["A"][1:]: c.number_format = "dd/mm/yyyy"
a = wb.create_sheet("Aged Receivables"); a.append(["Contact", "Invoice Date", "Due Date", "Invoice Number", "Invoice Reference", "Total"])
for r in ar_open: a.append(r)
p = wb.create_sheet("Aged Payables"); p.append(["Contact", "Invoice Date", "Due Date", "Invoice Reference", "Total"])
for r in ap_open: p.append(r)
c = wb.create_sheet("Chart of Accounts"); c.append(["Code", "Name", "Type"])
for k, (n, t) in sorted(ACC.items()): c.append([k, n, t])
wb.save("public/demo/Demo-Trading-Ltd-GL.xlsx")
dr = sum(r[5] for r in rows); cr = sum(r[6] for r in rows)
print(len(rows), "lines; debit", round(dr, 2), "credit", round(cr, 2), "AR open", len(ar_open), "AP open", len(ap_open))
