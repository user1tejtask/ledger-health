# Xero mode - review a client straight from Xero (no files)

Use this when the request says `source: xero`. There are no uploaded files: you pull the data with the **Xero
connector** tools (the `get_...` tools of the connected Xero app), build `/tmp/lh/structured.json` from it, and from
step 3 of SKILL.md on everything is the same. If no Xero tools are available in this run, stop and report through the
callback: `{"error": "The Xero connector is not attached to this scheduled task - add it in the task's settings on claude.ai"}`.
If the organisation id in the request is not in `get_connected_organisations`, report
`{"error": "This Xero organisation is not connected to the task's Claude account any more"}`.

Every tool takes `organisation_id` = the id in the request. Never run tools for any other organisation.

## What the connector gives - and what it does not

| Tool | Use |
|---|---|
| `get_organisation_info` | name, base currency, country (check it is GBP / UK; say so in warnings if not) |
| `get_organisation_financial_year` | only if the request has no financial year |
| `get_chart_of_accounts` | codes, names, `account_class` (ASSET, LIABILITY, EQUITY, REVENUE, EXPENSE) and type - the Accts Group comes from `account_class` |
| `get_invoices` with `include_line_items: true`, `issued_date_start` / `issued_date_end` = the period, no status filter | every sales invoice line |
| `get_bills` with `include_line_items: true`, same dates | every purchase bill line |
| `get_bank_account_transactions` with the period dates | **unreconciled** bank and card lines only |
| `get_aged_receivables` / `get_aged_payables` with `as_of_date` = period end | the ar / ap sheets |
| `get_profit_and_loss` for the period, `get_financial_position` at the period end | by month: Xero's own totals, which the ledger must agree to |
| `get_repeating_bills`, `get_contacts` | only when a finding needs them |

**The standard connector has no lines for:** manual journals, reconciled Spend / Receive Money, payments, bank transfers,
credit notes, overpayments and prepayments, or anything before the financial year three years ago. Do two things about it,
in this order - never just accept the gap:

1. **Look for fuller tools first.** Look at every Xero tool attached to this run, by what it does, not only the names in
   the table above. The firm may have connected its own Xero app or Xero's MCP server (`list-...` style names). Where a
   read-only tool gives one of these, use it for the whole period:

   | A tool that lists | gl `source` | Side and account |
   |---|---|---|
   | manual journals | `Manual Journal` | one row per journal line, its own account, debit / credit as posted |
   | bank transactions, all statuses | `Spend Money` / `Receive Money` | one row per line, its own account; use these **instead of** the unreconciled list, and take `open_items.unreconciled` from their reconciled mark |
   | payments, batch payments | `Receivable Payment` / `Payable Payment` | credit Accounts Receivable / debit Accounts Payable, invoice number as reference |
   | credit notes | `Receivable Credit Note` / `Payable Credit Note` | one row per line, the reverse side of an invoice / bill line |
   | overpayments, prepayments | `Receivable Overpayment`, `Payable Prepayment` ... | their line's account |
   | bank transfers | `Bank Transfer` | two rows, one on each bank account |
   | the full journals or an account transactions report | the source it shows | use it as the whole gl **instead of** building it from documents |
   | a trial balance | not a gl row | compare the finished gl with it and give any difference in `source.warnings` |

   Before using such a tool, check that it is connected to the organisation in the request (its organisation tool shows the
   same id, or exactly the same name). If it is another organisation, or you cannot tell, do not use it. Use only tools
   that read. Take each kind of entry from one tool only, and drop repeats by Xero id, so nothing is counted twice.
   Leave out voided, deleted and draft entries.
2. **Bring in Xero's own totals for the rest** - always, see "Make the ledger agree to Xero" below.

Also use everything the standard tools do return: if an invoice or bill comes with payments or credits (date and amount),
add them as payment / credit note rows as in the table; `get_aged_receivables` also gives unused credit notes and
overpayments - put them in `ar` as negative rows. Do not work out a payment date or amount that is not shown.

In `source.layout` say which kinds of entry you had lines for, e.g. "Xero connector: sales invoices, bills and
unreconciled bank lines, plus monthly account totals". List what had no lines in one `source.warnings` entry.

Page every list tool to the end (`page` + 1 while full pages come back; `next_cursor` until null) and keep the same
filters while paging. Large clients have thousands of lines: as each page arrives, append only the fields you need to
`/tmp/lh/xero/<tool>.jsonl` with a short heredoc or python call - do not keep re-reading whole responses, and do not
print them back.

If the request has a `review_period`, use those dates instead of the financial year for every date filter above, and its
end date for the aged reports and the financial position. For a request with `previous_review: yes`, build the ledger in
the same way, then follow "When there is an earlier review" in SKILL.md; coverage-gap findings already on the earlier list are
not raised again (the script sees to it).

## Open items - bills awaiting payment, unreconciled and uncoded (always do this)

Add `open_items` to `structured.json` (format in SKILL.md step 2); `standard_tests.py` turns it into findings:
- `as_of`: today.
- `bills`: call `get_aged_payables` again with `as_of_date` = that date, so bills paid since the period end are not
  raised. Keep every unpaid bill dated on or before the period end: contact, bill date, due date, bill number, amount due.
  Use the same bill number as in the gl `reference` so the point links to the ledger line. (If the period ends today or
  later, the `ap` rows already are this list.)
- `unreconciled`: **every** gl row that came from `get_bank_account_transactions` -> the name of its bank or card account.
- `awaiting_approval`: only bills whose status a tool shows as draft, submitted or awaiting approval. `get_bills` normally
  returns issued bills only (paid or unpaid), so this is usually empty - do not guess.
- Uncoded lines need nothing extra: leave `account` and `account_code` blank where Xero returned no account.

Always add this to `source.warnings`: "Bills awaiting approval and imported bank statement lines not yet entered in Xero
cannot be read through the connector - check them in Xero."

## Build structured.json

One **gl** row per invoice line and per bill line, plus one per unreconciled bank line, in date order:

| gl column | Sales invoice line | Bill line | Unreconciled bank line |
|---|---|---|---|
| source | `Receivable Invoice` | `Payable Invoice` | `Spend Money` / `Receive Money` (by direction) |
| contact | the invoice contact | the bill contact | contact, else the payee text |
| description | line description | line description | description preview |
| reference | invoice number (and reference after " · " if any) | bill number / reference | reference |
| debit / credit | **credit** = line net amount (debit if negative) | **debit** = line net amount (credit if negative) | spend: debit the line account; receive: credit it |
| gross | line VAT amount in £ | line VAT amount in £ | VAT amount if given, else 0 |
| vat, vat_rate | VAT ÷ net rounded to 0 / 0.05 / 0.2 | same | same |
| vat_rate_name | the line's tax type name | same | same |
| account_code, account | the line's account (look the name up in the chart) | same | line account; leave blank if none (a null account is not proof of miscoding) |
| accts_group | from the chart's `account_class`: ASSET→Asset, LIABILITY→Liability, EQUITY→Equity, REVENUE→Revenue, EXPENSE→Expense | | |

Amounts exclusive of VAT on every line (use the line amount type the tool reports; if lines are VAT-inclusive, net =
amount − VAT). Draft and voided documents are left out; say how many in warnings if the tool returns them.

**ar** rows from `get_aged_receivables` (one per outstanding invoice: contact, invoice date, due date, invoice number,
reference, amount due); **ap** rows from `get_aged_payables` the same way (contact, invoice date, due date, reference,
amount due). **accounts** from the chart. Fill in `open_lists` (SKILL.md step 2) with the date asked for; `read` is true once
the tool has answered to the last page, also when nothing is owed.

## Make the ledger agree to Xero (always do this, before the tests)

The profit and loss and the balance sheet include **everything** posted in Xero, so they show what the lines miss.

1. Call `get_profit_and_loss` for each month of the period (accrual). One call can give two months: use the
   comparison dates for the earlier month.
2. Call `get_financial_position` for the day before the period and for each month end (`comparison_date` gives a second
   date per call). For a period still running, stop at today.
3. Write every account of both reports to `/tmp/lh/totals.json` in the format at the top of `scripts/xero_totals.py`:
   amounts as the report shows them, account names as in the chart, no subtotals. Convert the responses with a script -
   do not retype figures. If the balance sheet comes back without individual accounts, leave `bs` out.
4. Run it after `structured.json` is built and **before** `earlier_review.py` and `standard_tests.py`:
   ```bash
   python3 SKILL_DIR/scripts/xero_totals.py /tmp/lh/structured.json /tmp/lh/totals.json
   ```
   `FIX totals.json` means a figure was missed or has the wrong sign: correct it from the report, never by plugging a
   number. `CHECK:` lines are usually a differently spelt account.

It adds one line per account and month for whatever has no line detail (`source` "Xero total (no line detail)", dated the
month end, no contact), sets `source.balanced`, writes the coverage warning, and prepares the "Posted outside invoices and
bills" findings, which `standard_tests.py` puts in the result. Keep those lines, that warning and those findings.
They are **totals, not transactions**: never describe them as journals or payments, never raise a coding, VAT or duplicate
point on them, and give them no `xero.lines` id. You may use them for sense checks (e.g. wages missing in one month, no
depreciation all year) - word such a point as something to check in Xero. Put the coverage percentage in
`summary.key_points`.

## Xero links (for the "Open in Xero" links in the website)

Keep the Xero ID of the document behind every gl row and add to `ledger_review.json`:
```json
"xero": {"organisation_id": "<from the request>", "organisation_name": "...", "short_code": "",
         "lines": {"1": ["invoice", "<invoice id>"], "2": ["bill", "<bill id>"], "3": ["bank", "<bank transaction id>"]},
         "contacts": {"Acme Ltd": "<contact id>"}}
```
- `lines` maps the gl Sr. No. (as a string) to `[type, id]`; type is `invoice`, `bill` or `bank`. Use the id fields
  exactly as the tools return them (e.g. `invoice_id`, `bank_transaction_id`) - UUIDs only, never invent one.
- `contacts` maps contact names used in findings to their Xero contact id, when the tools returned it.
- `short_code` is the organisation's Xero short code (like `!aB3x9`) if any tool returned it; otherwise leave it empty.
- On a finding about particular documents you may also add `"xero": [["bill", "<id>"], ...]` (at most 10).
  The website builds the links itself from these ids.

Then continue with SKILL.md step 3 (standard tests) and step 4 (deeper review) on the structured ledger as usual.
