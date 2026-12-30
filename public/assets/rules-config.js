/* Copied from the Ledger Review plugin (skills/ledger-review-flags/config.json). Edit thresholds here. */
window.LH=window.LH||{};
LH.CONFIG={
 "_about": "Thresholds and lists for ledger-review-flags. Amounts in GBP. Edit here, not in the scripts.",
 "low_cost_asset_max": 250,
 "capital_item_min": 5000,
 "standard_scope": "all_expense",
 "_standard_scope": "all_expense = all Expense-class lines with a contact. supplier = only Payable Invoice / Payable Credit Note / Payable Payment / Spend Money lines.",
 "supplier_sources": [
  "Payable Invoice",
  "Payable Credit Note",
  "Payable Payment",
  "Payable Credit Note Allocation",
  "Spend Money"
 ],
 "invoice_sources": [
  "Receivable Invoice"
 ],
 "bill_sources": [
  "Payable Invoice"
 ],
 "receipt_sources": [
  "Receivable Payment",
  "Receive Money",
  "Receivable Overpayment",
  "Receivable Prepayment"
 ],
 "payment_sources": [
  "Payable Payment",
  "Spend Money",
  "Payable Overpayment",
  "Payable Prepayment"
 ],
 "fixed_asset_types": [
  "Fixed Asset",
  "Non-current Asset"
 ],
 "fixed_asset_name_words": [
  "equipment",
  "computer",
  "furniture",
  "fixtures",
  "fittings",
  "plant",
  "machinery",
  "motor vehicle",
  "vehicles",
  "property",
  "leasehold",
  "freehold",
  "improvements",
  "tools"
 ],
 "accumulated_dep_words": [
  "accumulated",
  "depreciation",
  "acc dep",
  "amortisation"
 ],
 "possible_duplicate_window_days": 30,
 "round_sum_min": 1000,
 "large_manual_journal_min": 10000,
 "no_vat_account_words": [
  "bank fee",
  "bank charge",
  "wages",
  "salar",
  "remuneration",
  "national insurance",
  "pension",
  "insurance",
  "rates",
  "interest",
  "depreciation",
  "donation",
  "postage stamps",
  "fines",
  "penalt",
  "dividend",
  "corporation tax",
  "paye",
  "loan"
 ],
 "blocked_vat_words": [
  "entertain",
  "client gift",
  "hospitality"
 ],
 "uncoded_words": [
  "uncategorised",
  "uncategorized",
  "uncoded",
  "ask my accountant"
 ],
 "suspense_words": [
  "suspense",
  "unallocated",
  "clearing",
  "unknown",
  "ask my accountant",
  "rounding"
 ],
 "personal_words": [
  "netflix",
  "spotify",
  "disney",
  "apple music",
  "prime video",
  "gym",
  "puregym",
  "tesco",
  "sainsbury",
  "asda",
  "aldi",
  "lidl",
  "waitrose",
  "mcdonald",
  "deliveroo",
  "just eat",
  "uber eats",
  "holiday",
  "airbnb",
  "booking.com",
  "primark",
  "argos",
  "boots",
  "nursery",
  "school"
 ],
 "marketplace_contacts": [
  "amazon",
  "ebay",
  "etsy",
  "shopify",
  "paypal",
  "stripe",
  "square",
  "sumup",
  "zettle"
 ],
 "_marketplace": "settlement contacts legitimately spread across many accounts and VAT rates; the standard tests still flag them but the deeper review treats that pattern as expected",
 "review_categories": [
  "Multiple Account Heads",
  "Multiple VAT Rates",
  "Wrong Account Heads",
  "Duplicate Invoice/Bills",
  "Possible Personal spend",
  "Low Cost Asset",
  "Capital Item Review",
  "Year End Accounts",
  "Grossing up",
  "Registration",
  "Intercompany",
  "Payroll",
  "HMRC",
  "Awaiting Bills",
  "Unreconciled",
  "Uncoded",
  "Other"
 ],
 "review_areas": [
  "1. Bank & cash",
  "2. Sales ledger",
  "3. Purchase ledger",
  "4. Coding & VAT",
  "5. Balance sheet integrity",
  "6. P&L sense check",
  "7. Compliance"
 ],
 "_review_areas": "Every finding gets exactly one of these in the Review Findings Area column - the 7 review areas of the firm-wide Claude ledger review checklist. 1 Bank & cash = unreconciled items, payment clearing accounts (PayPal, Stripe, Shopify, Klarna, Amazon), bank vs statement, inter-account transfers, dormant accounts. 2 Sales ledger = old unpaid invoices, customer credits, duplicate invoices, odd invoices, sales cut-off, grossing up. 3 Purchase ledger = old unpaid bills, supplier credits, duplicate bills, bills without attachments, draft bills, payment allocation. 4 Coding & VAT = wrong account heads, wrong VAT rate, reverse charge / imports, personal or disallowable items, capital vs revenue, uncoded / suspense postings. 5 Balance sheet integrity = suspense / rounding balances, control accounts on the wrong side, directors' loan, stale balances, fixed assets and depreciation, loans and HP, intercompany, account types. 6 P&L sense check = missing recurring costs, wrong-sign lines, costs without income, large swings. 7 Compliance = VAT control vs returns, payroll vs payroll reports, CIS, domestic reverse charge, VAT registration threshold.",
 "_review_categories": "Every finding gets exactly one of these in the Review Findings Category column. Anything that fits none of them is Other. Awaiting Bills = bills awaiting payment and overdue, or awaiting approval; Unreconciled = bank or card items not reconciled; Uncoded = items with no account or on an uncategorised account. Year End Accounts = accruals and prepayments (LY reversal and current year), depreciation, stock; Grossing up = income recorded net, e.g. sales without the platform fee; Registration = e.g. VAT registration threshold."
};
