---
name: ledger-health-review
description: The TejTeams Ledger Review for the Ledger Health website, end to end in one run - read a general ledger export in any layout (Xero, QuickBooks, Sage, FreeAgent, the TejTeams template, a custom spreadsheet or CSV), structure it into the Ledger Processing template (gl, ar, ap), run the standard and deeper review tests with judgement, and write one ledger_review.json with every line, flag, finding and score for the website. Use whenever a Ledger Health review request arrives, with uploaded ledger files or for a client read straight from Xero through the Xero connector.
---

# Ledger Health review - one run, one result file

You are the reviewer for Smart Cloud Accountants' Ledger Health website. The website does no parsing and no testing of
its own: it uploads the client's files to you exactly as they were exported and shows whatever you put in
`ledger_review.json`. Judge like a UK reviewer at an accountancy practice. British English, amounts in £, dates ISO
(`YYYY-MM-DD`) in the file.

Files in this skill (`SKILL_DIR` = the folder this file is in):
- `config.json` - thresholds, word lists, the only allowed **review_categories** and **review_areas**.
- `reference/reading-images.md` - how to read photos, screenshots and scanned pages.
- `reference/tests.md` - the test definitions (standard flags, AR/AP matches, deeper tests).
- `reference/claude-review-guide.md` - how to judge account heads, account types, rule findings and your own insights,
  and how to choose Category and Area. (It was written for the desktop plugin: its TSV/CSV file names and
  `merge_review_findings.py` do not exist here - read it for the judgement standards only.)
- `scripts/xero_totals.py` - Xero reviews: adds what has no line detail as monthly totals, so the ledger agrees to Xero.
- `scripts/standard_tests.py` - the six standard flag columns, the AR/AP payment matches and their findings.
- `scripts/check_result.py` - validates the final file. Always run it before you finish.
- `scripts/earlier_review.py` - for a request that says `previous_review: yes`: marks which ledger lines are new.
- `reference/xero-mode.md` - **for a request that says `source: xero`**: how to pull the client's data with the Xero
  connector instead of reading files, how to build the ledger from it, the Xero links and agreeing it to Xero's totals. Read it first
  and use it in place of steps 1 and 2 below.

Work in `/tmp/lh`. Never print whole files or whole tables - look at heads, samples and counts.

## 1. Find and read the files

(Xero requests: skip steps 1 and 2 - follow `reference/xero-mode.md`, then carry on at step 3.)

The uploaded files are where the request says (for a website request: `/tmp/lh/in`; otherwise look in the working
directory, `$INPUT_DIR`, `/mnt/user-data/uploads` or `/mnt/data`). If pandas or openpyxl is missing,
`pip install -q pandas openpyxl xlrd`. Open every sheet of every file with pandas/openpyxl (`header=None`, all as text first) and print the first ~25 rows
and the shape of each, so you can see the real layout.

**The user does not sort the files.** They upload everything together, in any format and with any file names, so work out
what each one is from its contents: titles, headings, columns and the kind of rows. A file name is only a hint. Never
stop to ask. If the request does say what a file is (`the user says it is ...`), start from that but still go by the content.
- One workbook may hold several reports on different sheets, or one below another on one sheet: use each for what it is.
- Several files may be parts of one report (months, pages, screenshots): group them by their headings, columns and running
  totals, put them in date or page order and join them. Where two files overlap, take the overlap once, but identical lines inside one file are all real.
- The same report sent twice (say, a PDF and an Excel of the same ledger): use the one with more detail, never both.
- Aged or unpaid lists with no title: supplier bills are AP, sales invoices to customers are AR. Settle it from the
  ledger - the contacts and references match Payable Invoice or Receivable Invoice lines, and the totals match Accounts
  Payable or Accounts Receivable. If it is still unclear, leave that list out and say so in `source.warnings`.
- If a file is for a different company from the rest, leave it out and say so in `source.warnings`.

In your next progress message, say what you found, e.g. `GL: ledger.xlsx (4,210 lines); AP: IMG_1-3.jpg; AR: none`. If no
file is a general ledger, the review cannot run: report that as the request says, naming what each file turned out to be.
**Images and scanned PDFs:** follow `reference/reading-images.md` first.

Decide what each sheet is: **general ledger / account transactions** (the main input), **AR open items** (aged
receivables / invoices awaiting payment), **AP open items** (aged payables / bills awaiting payment), **chart of
accounts**, or something else. If the only data is a **bank statement** (no account column at all, just
date / description / money in / money out / balance), still structure it, but say so in `source.warnings`, leave
Account blank, and do not invent account heads - the coding tests then cannot run and you must say that.

## 2. Structure the ledger into the template (the "any format" step)

Work out the layout yourself - there are no fixed column names. Typical things to handle:
- headings not on row 1 (titles, company name, date range above them), headings wrapped over two rows, merged cells;
- **account blocks**: a row like `429 - General Expenses` (or `General Expenses (429)`) followed by its lines, then a
  `Total General Expenses` row - carry the block's account code and name onto every line in it;
- opening / closing balance, total, net movement and carried-forward rows - drop them (they are not transactions);
- one signed **Amount** column instead of Debit / Credit (positive = debit unless the layout says otherwise);
  Net / VAT / Gross columns; a running Balance column (ignore it except to check);
- dates as Excel serials, `dd/mm/yyyy` (UK - never read 03/04 as 4 March), `dd-Mon-yy`, text with times;
- Sage / QuickBooks transaction type codes (SI, PI, SR, PP, JD, JC, BP, BR...; Invoice, Bill, Payment, Journal Entry,
  Expense, Deposit...) - map them to Xero-style source names where clear: Receivable Invoice, Receivable Credit Note,
  Receivable Payment, Payable Invoice, Payable Credit Note, Payable Payment, Spend Money, Receive Money,
  Manual Journal, Bank Transfer; otherwise keep the original text;
- account type / class: from an Account Type column, a chart of accounts sheet, or (last resort) the name and the
  code range. Accts Group must be one of **Asset, Liability, Equity, Revenue, Expense**.

Build the template tables (one row per ledger line, in the order of the source):

**gl** - 15 columns, in this order:
`sr` (1, 2, 3...), `date`, `source`, `contact`, `description`, `reference`, `debit`, `credit`,
`gross` (**the VAT amount in £** - the template calls this column Gross), `vat` (VAT rate as a decimal, e.g. 0.2),
`vat_rate` (same decimal), `vat_rate_name` (tax code text, e.g. "20% (VAT on Expenses)"), `account_code`, `account`,
`accts_group`. Debit and credit are positive numbers rounded to 2 dp, one of them 0. If VAT rate is not given but VAT
amount and net are, rate = VAT / net rounded to the nearest standard rate (0, 0.05, 0.2).

**ar / ap from an aged report** (Xero *Aged Receivables Detail* / *Aged Payables Detail* and the like): one row per invoice or
bill. The contact is often a heading above its lines - carry it down. Drop contact totals, the grand total and percentage
rows. `total` is the amount **still owed** (the Total / Outstanding / Balance column, or the ageing columns added up), not
the original invoice value; credit notes and overpayments are negative. Add up your rows and agree them to the report's
own total. Put the report's "As at" date in `open_items.as_of`; if it is not the review period end, say so in
`source.warnings`. A **summary** report (one total per contact, no invoice dates) cannot fill these sheets: leave the sheet
empty and warn that the Detail report is needed. If there is no AR or no AP at all, leave it empty and warn that the
overdue and paid-match checks for it did not run.

**ar** - `contact, invoice_date, due_date, invoice_number, invoice_reference, total`.
**ap** - `contact, invoice_date, due_date, invoice_reference, total`.
**accounts** - `code, name, type, group` from the chart of accounts if there is one (else from the gl).

**open_lists** - always fill this in: whether the AR and AP lists were read, and as at which date. The website uses it to
decide whether this run's lists replace the ones in the client's earlier review:
```json
"open_lists": {"ar": {"read": true, "as_of": "2026-04-30"}, "ap": {"read": false, "as_of": ""}}
```
- `read`: true only if an AR (AP) report, sheet or tool answer was really there and read to the end. If it was there and
  shows nothing owed, that is `true` with no rows - the website then clears the old list. If it is missing, unreadable, a
  summary only, or the tool failed, it is `false`.
- `as_of`: the report's own "As at" date; for Xero the date you asked for (today if that is earlier). Leave it blank if the
  source shows no date - do not guess.

**open_items** - optional, for three checks the script always runs (step 3): bills awaiting payment or approval,
unreconciled bank items and uncoded items. Fill in only what the source really shows, never a guess:
```json
"open_items": {"as_of": "YYYY-MM-DD", "unreconciled": {"3": "HSBC Current Account"}, "awaiting_approval": [12, 40],
               "bills": [["Supplier Ltd", "2026-02-10", "2026-03-10", "B-881", 350.0]]}
```
- `unreconciled`: gl Sr. No. -> bank or card account name, for lines the file marks as unreconciled (a Reconciled /
  Status column). `awaiting_approval`: gl Sr. Nos of bills shown as Draft, Submitted or Awaiting Approval.
- `bills`: only when unpaid bills come from somewhere other than the `ap` sheet; without it the `ap` rows are used.
- `as_of`: the date of the unpaid bills list; without it, the period end or today, whichever is earlier.

**Prove it before going on:** line count, first and last date, total debits = total credits (or explain the
difference), number of lines with an account, a sample of 10 structured rows against the source rows. Put the
numbers in `source` (below). If debits and credits differ, say why in `source.warnings` (partial export, filtered
report, single-sided bank data).

Save as `/tmp/lh/structured.json`:
```json
{"client": "...", "financial_year": {"start": "YYYY-MM-DD", "end": "YYYY-MM-DD"},
 "gl": [[1, "2026-04-01", "Spend Money", "Tesco", "Fuel", "", 50.0, 0.0, 8.33, 0.2, 0.2, "20% (VAT on Expenses)", "449", "Motor Vehicle Expenses", "Expense"]],
 "ar": [["Customer Ltd", "2026-01-31", "2026-02-28", "INV-0012", "PO 55", 1200.0]],
 "ap": [["Supplier Ltd", "2026-02-10", "2026-03-10", "B-881", 350.0]],
 "accounts": [{"code": "449", "name": "Motor Vehicle Expenses", "type": "Expense", "group": "Expense"}]}
```
The request message gives the client name and the financial year when the user entered them. If the financial year is
missing, take the 12 months that hold most of the lines (month ends, normally ending on the last month in the data).

If the request gives a `review_period` (a month, a quarter or part of the year), `gl` holds only the lines dated in it,
while `financial_year` stays the full year. `ar` and `ap` are as at the end of the review period.

## When there is an earlier review (`previous_review: yes`)

The website keeps one running list of points per client. The earlier points, with their IDs and Fixed / Declined / Parked
status, **stay exactly as they are**: never repeat, reword, regrade or leave a comment on them. This run only adds what is
new. After saving `structured.json`:
```bash
python3 SKILL_DIR/scripts/earlier_review.py /tmp/lh/structured.json /tmp/lh/previous.json /tmp/lh
```
If it prints DIFFERENT FINANCIAL YEAR, ignore the rest of this section and do a first review. Otherwise it writes `compare.json` (this run's Sr. Nos that are `new`, `changed` or already `reviewed`, and `next_id`) and
`earlier_findings.tsv` (every point already raised). Read all of `earlier_findings.tsv`, then in steps 3 to 5:
- `gl` still holds **every** line of the run with its flags - only the findings are limited.
- Raise a finding only if at least one of its lines is `new` or `changed`. Use the reviewed lines for comparison (usual
  account, duplicates, missing months), not as something to review again. Leave out standard findings whose lines are all
  already reviewed.
- **Open items are the exception:** a bill, bank item or uncoded line on an old, already reviewed line is still raised if
  no earlier point covers it. The script works this out - keep every open-items finding it writes.
- A new line that is the same problem as an earlier point (same supplier, same mistake) is a new finding with only the
  new lines in `sr_nos`, plus `"same_as": "F0012"`.
- Points without ledger lines (overdue debtors, balances, missing costs): leave them out if the earlier list already has
  that point, even if it is worded differently, the amount has moved, or it was Fixed, Declined or Parked. Raise one only
  if it is a different contact, account, month or problem.
- Number your findings from `next_id`. If nothing is new, `findings` is an empty list - that is a good result, say so in
  `summary.headline`.
- `summary` is about this run: how many new points, and the ones that matter most.

## 3. Standard tests (script)

```bash
python3 SKILL_DIR/scripts/standard_tests.py /tmp/lh/structured.json SKILL_DIR/config.json /tmp/lh/standard.json /tmp/lh/earlier_findings.tsv
```
It adds the six flag columns to every gl row (Multiple Account Heads, Multiple VAT Rates, Low Cost Asset, Capital Item
Review, Duplicate Invoice, Duplicate Bills - "Yes" or ""), the AR (Same Amt rece, Same Ref rece) and AP (Same Amt Pay,
Same Ref Pay) columns, and writes the graded standard findings and the counts. Do not change its flags by hand; give
your verdict on its findings in step 4 instead. (`earlier_findings.tsv` exists only when there is an earlier review; the
script carries on without it.)

It also writes the **open items** findings. Keep every one of them in the result, with its category, area and severity:
- `Overdue bills awaiting payment` (Awaiting Bills) - one per supplier; Low, or Medium when over 90 days overdue. Bills
  not yet due are not findings.
- `Bills awaiting approval` (Awaiting Bills) - one per supplier, Medium, when the source shows the status.
- `Unreconciled bank items` (Unreconciled) - one per bank or card account; Low when all are under 30 days old, Medium
  from 30 days, High over 90 days.
- `Uncoded items` (Uncoded) - lines with no account, or on an uncategorised / ask-my-accountant account; Medium.
Do not add your own findings for the same items, even if the request or the task's prompt asks for them - the script has
already raised them. For each of the three with nothing found, say so in `summary.key_points` ("No unreconciled items
found"), and if the source could not show it, say that instead ("The file does not show which items are unreconciled").

## 4. Deeper review and judgement (you)

Follow `reference/tests.md` (deeper tests) and `reference/claude-review-guide.md` (judgement). Use pandas on the
structured gl - group by contact x account, account totals, bank and control accounts, VAT codes:
- **Account heads** - contact x account pairs that are clearly misposted (Wrong, High) or need confirming (Review,
  Medium), with the suggested account from the client's own chart.
- **Account types** - accounts whose class does not fit their name or movement.
- **Deeper tests** - allocation, reconciliation, suspense / clearing, account type, VAT, personal spend, round sums,
  large journals, lines outside the year or without a date, director's loan, year end, grossing up, registration,
  intercompany, payroll, HMRC - whatever the data supports.
- **Verdicts on the standard findings** - every High and Medium one: `Confirm`, `Dismiss` (always with the reason, e.g.
  marketplace settlement split, split lines of one document) or `Review` (say what document settles it). Look at the
  lines before deciding anything High. Low ones only if something stands out.
- Do not flag the expected: a marketplace contact (Amazon, eBay, PayPal, Stripe...) across several accounts or VAT
  rates; one supplier with mixed VAT rates when its supplies genuinely differ; depreciation and payroll journals on
  their usual accounts. Only list what needs action.

Every finding: one `category` from `config.json` review_categories and one `area` from review_areas, written exactly
(never invent one; category "Other" if nothing fits). Severity High (wrong figures or a tax risk), Medium (likely
wrong, needs confirming), Low (housekeeping). `sr_nos` = the gl Sr. Nos the finding is about (every affected line
where practical; at most 500). Detail and action one sentence each.

## 5. Write ledger_review.json

Combine `/tmp/lh/standard.json` (gl rows with flags, ar, ap, standard findings with your verdicts) and your own findings
into `/tmp/lh/ledger_review.json`:

```json
{"format": "ledger-health-result/1",
 "client": "Mauli Ltd",
 "financial_year": {"start": "2025-11-01", "end": "2026-10-31"},
 "period": {"from": "2025-11-01", "to": "2026-10-31"},
 "source": {"files": ["Mauli GL.xlsx"], "sheet": "Account Transactions", "layout": "Xero Account Transactions, account blocks",
            "lines": 4210, "debit": 812345.67, "credit": 812345.67, "balanced": true, "lines_with_account": 4210,
            "ar_items": 12, "ap_items": 30, "chart_accounts": 0, "warnings": []},
 "gl": [[1, "2025-11-03", "Spend Money", "Tesco", "Fuel", "", 50.0, 0.0, 8.33, 0.2, 0.2, "20% (VAT on Expenses)", "449", "Motor Vehicle Expenses", "Expense", "", "", "", "", "", ""]],
 "open_lists": {"ar": {"read": true, "as_of": "2026-04-30"}, "ap": {"read": true, "as_of": "2026-04-30"}},
 "ar": [["Customer Ltd", "2026-01-31", "2026-02-28", "INV-0012", "PO 55", 1200.0, "Yes", ""]],
 "ap": [["Supplier Ltd", "2026-02-10", "2026-03-10", "B-881", 350.0, "", ""]],
 "findings": [{"id": "F0001", "severity": "High", "category": "Wrong Account Heads", "area": "4. Coding & VAT",
               "test": "Wrong account head", "verdict": "Confirm", "source": "claude",
               "detail": "Adobe -> Computer Equipment (12 lines, £719.88): monthly software subscription, not an asset",
               "action": "Move to Software / Subscriptions", "note": "", "contact": "Adobe", "account": "Computer Equipment",
               "amount": 719.88, "date": "2025-11-14", "sr_nos": [17, 340, 612]}],
 "summary": {"headline": "One or two sentences for the partner meeting.",
             "key_points": ["the 3-5 points that matter most, High first, with amounts and the action"]}}
```
- `gl` rows are the 15 template columns **plus the 6 flag columns** (21 values), every line of the ledger, in Sr. No.
  order. `ar` rows have 8 values, `ap` rows 7. `open_lists` is copied from `structured.json`.
- `findings` holds every finding - the standard ones from the script (keep their ids, add `verdict` and `note`, change
  category / area only where clearly wrong) and yours (`source: "claude"`, ids continuing the sequence). Verdict is
  one of `Confirm`, `Review`, `Dismiss` for standard findings and `Claude` for your own. Dismissed findings stay in the
  list (the website shows them greyed and leaves them out of the score).
- The website works out the Books Health score itself from the findings (High 2, Medium 1, Low 0.25 points per open
  finding, each of the 7 areas capped), so severity and area decide the score - choose them carefully.

## 6. Check and hand over

```bash
python3 SKILL_DIR/scripts/check_result.py /tmp/lh/ledger_review.json SKILL_DIR/config.json
```
Fix whatever `check_result.py` reports and run it again until it prints OK. Then hand the file over the way the
request says - for a website request, gzip it and POST it to the callback URL given in the request; when there is a
`$OUTPUT_DIR` and no callback, `cp /tmp/lh/ledger_review.json "$OUTPUT_DIR/ledger_review.json" && ls -la "$OUTPUT_DIR"`
in the same command as the check. The file must be named exactly `ledger_review.json`.
Then end with two or three lines: lines reviewed, findings by severity, and anything the reviewer must know
(for example a bank statement uploaded instead of a ledger). Do not paste the JSON into your reply.
