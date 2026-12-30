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
| `get_profit_and_loss` for the period, `get_financial_position` at the period end | the totals the ledger lines are checked against |
| `get_repeating_bills`, `get_contacts` | only when a finding needs them |

**Not available through the connector:** manual journals, reconciled Spend / Receive Money, payments, bank
transfers, credit notes, and anything before the financial year three years ago. So the gl you build is the
**invoice, bill and unreconciled-bank ledger**, not the complete general ledger. Say exactly that in
`source.layout` ("Xero connector: sales invoices, bills and unreconciled bank lines") and in `source.warnings`.

Page every list tool to the end (`page` + 1 while full pages come back; `next_cursor` until null) and keep the same
filters while paging. Large clients have thousands of lines: as each page arrives, append only the fields you need to
`/tmp/lh/xero/<tool>.jsonl` with a short heredoc or python call - do not keep re-reading whole responses, and do not
print them back.

If the request has a `review_period`, use those dates instead of the financial year for every date filter above, and its
end date for the aged reports and the financial position. For a request with `previous_review: yes`, build the ledger in
the same way, then follow "When there is an earlier review" in SKILL.md; coverage-gap findings (accounts to check in
Xero) already on the earlier list are not raised again.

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
amount due). **accounts** from the chart.

Debits will not equal credits (only one side of each document is in the ledger) - that is expected: set
`source.balanced` to false and explain it in one warning instead of trying to balance it.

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

## Gap check against Xero's own totals (do this - it is what makes a connector review safe)

Sum the structured gl by account for the period and compare with `get_profit_and_loss` (and, for balance sheet
accounts you have lines for, `get_financial_position`). For every P&L account where Xero's total differs from the lines
you have by more than £250 and 10%, add one finding:
- `test`: "Posted outside invoices and bills", `severity`: Low (Medium if over £5,000 or over 25% of the account),
  `category`: Other, `area`: "6. P&L sense check" (balance-sheet accounts: "5. Balance sheet integrity"),
  `source`: "claude", `verdict`: "Claude", `account`: the account, `amount`: the difference,
  `detail`: "Xero shows £X on <account> for the period; invoices, bills and unreconciled bank lines explain £Y.
  The £Z difference was posted by manual journal, reconciled bank transactions or payroll and could not be reviewed
  line by line through the connector.", `action`: "Review the account transactions in Xero, or upload the full
  General Ledger export for a complete review."

Wages, depreciation, director's loan and year-end adjustment accounts almost always show up here - that is expected,
but the reviewer needs to see them. Then continue with SKILL.md step 3 (standard tests) and step 4 (deeper review) on
the structured ledger as usual.
