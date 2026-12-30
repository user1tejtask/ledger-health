# How Claude judges the ledger (step 3 review)

The rules find patterns; Claude decides what they mean. Judge like a UK reviewer at an accountancy practice: what would the client's accountant need to change before the year end or VAT return? List only what needs action - everything unlisted counts as OK.

## 1. Account heads - `combos_for_claude.tsv`

One row per contact (or journal pattern) x account, with line count, net amount, sources, sample descriptions and the contact's other accounts. Read it in chunks of about 120 rows (`Read` with offset / limit). For each row ask: would a reviewer expect this supplier's spend, described like this, on this account?

- **Wrong** - clearly misposted and the right account is evident. Give `suggested_account` (an account from the client's chart where possible - see `accounts_for_claude.tsv`) and a one-sentence reason.
- **Review** - plausible problem to confirm with the client (capitalised phone, personal-looking item, round sum to sundries).
- Typical wrong heads: stock bought for resale on overheads (or overheads on cost of sales); software subscriptions on Computer Equipment; repairs capitalised; equipment over the capital threshold on repairs or general expenses; courier on purchases; bank or card fees on general expenses; insurance on rent; director's personal spend on business accounts; transfers to the company's own savings / exchange accounts posted to an expense (e.g. a transfer to a crypto or savings account on General Expenses, even when it nets to nil - it should be a transfer or an asset); loan receipts or repayments on income or expense; HMRC payments (VAT, PAYE, CT) on expenses instead of the liability.
- Not wrong: marketplace settlements (Amazon, eBay, Etsy, PayPal) spread across sales, fees, refunds and reserves - that is how the settlement tools post; a supplier with two genuinely different kinds of supply; depreciation and payroll journals on their usual accounts; year-end and VAT adjustment journals unless the account is clearly odd.
- Fixed assets: an item worth keeping (laptop, phone, machine) over the low-cost limit on a fixed asset account is fine; a phone or laptop may need a business-use check - Review, not Wrong.

## 2. Account types - `accounts_for_claude.tsv`

One row per account with class (Accts Group), source type, code, net movement and line count. Flag an account whose class or type does not fit its name or its movement:
- balance-sheet items in the P&L (loans, tax liabilities, control accounts, prepayments) or P&L items on the balance sheet;
- fixed-asset-sounding accounts typed as expense, or consumables typed as fixed asset;
- accumulated depreciation not typed with the fixed assets;
- an account whose movement is the wrong way round for its class all year (revenue debit, liability debit) - unless refunds explain it.
Give `suggested_type` (e.g. "Fixed Asset (class Asset)", "Current Liability") and a reason. Directors' Remuneration, Realised Currency Gains/Losses (an expense-class account in Xero by default) and Opening / Closing Stock on cost of sales are normal.

## 3. Rule findings - `findings.csv`

Give a verdict on every **High** and **Medium** finding; Low ones only when something stands out.
- **Confirm** - a real issue; add a note when the detail line is not enough to act on.
- **Dismiss** - explained by the data (marketplace settlement split, a recurring catalogue price, a stock purchase whose description tripped a personal-spend word, a charity shop supplying second-hand stock). Always give the reason.
- **Review** - cannot tell from the ledger alone; say what document would settle it.
Look at the lines themselves (`JOB/structured/gl.csv`, filter by Sr. No.) before deciding anything High.

## 4. Deeper insights - your own findings (`insights`)

After the rows above, scan for what rules cannot see and add each as an insight with `sr_nos`, a one-sentence `detail` and an `action`:
- **Wrong invoice allocation** - payments allocated to the wrong supplier or invoice; credit notes left unallocated beside open bills; one payment clearing several bills of different amounts; receipts on a customer's account that match another customer's invoice; open AR/AP items (the `ar` / `ap` tables) older than a year that are probably paid or should be written off.
- **Incorrect reconciliation** - bank lines that look reconciled against the wrong transaction (same amount, different contact or wrong date gap); money in and out of the same contact the same day; transfers between own accounts posted as income or expense; card repayments booked as expenses; movements on a bank account that cannot be right (a savings account paying suppliers).
- **Wrong account type / structure** - anything from section 2 that is about the chart as a whole.
- **Other** - anything a reviewer would raise: director's loan overdrawn (s455), dividends with no reserves, missing year-end accruals for recurring costs (a monthly supplier with a missing month), VAT codes inconsistent with the supplier's VAT status, reverse charge on UK suppliers.
- **Year end** - last year's accruals / prepayments reversed with no current-year ones; depreciation missing or not matching the asset register; opening / closing stock journals on the wrong accounts.
- **Grossing up** - income recorded net, e.g. marketplace or card-processor receipts (Stripe, PayPal, Amazon, Etsy, TikTok, YouLend) posted straight to Sales, so the platform fees and refunds deducted at source are missing.
- **Registration** - turnover close to or over a registration limit, e.g. rolling 12-month taxable sales against the VAT registration threshold (gross, before platform fees).
- **Intercompany / Payroll / HMRC** - balances with connected companies that do not net off or sit in the wrong class; wages, PAYE, NIC and pension postings that do not agree to each other or go through expenses; VAT, PAYE, CT payments or refunds not cleared to the liability, s455 exposure.
Use severity High (wrong figures or a tax risk), Medium (likely wrong, needs confirming), Low (housekeeping).

## 5. Category - one per finding

Every finding in the Review Findings sheet carries one **Category**, from this list only (`review_categories` in `config.json`):

| Category | Use for |
|---|---|
| Multiple Account Heads | the standard test |
| Multiple VAT Rates | the standard test |
| Wrong Account Heads | a line or contact posted to the wrong account (Claude's account-head calls) |
| Duplicate Invoice/Bills | duplicate invoices or bills, same bill under different references, cost booked twice |
| Possible Personal spend | personal-looking spend on business accounts |
| Low Cost Asset | the standard test |
| Capital Item Review | the standard test |
| Year End Accounts | accruals and prepayments (LY reversal and current year), depreciation, stock |
| Grossing up | income recorded net, e.g. sales recorded without the platform fee |
| Registration | e.g. VAT registration threshold |
| Intercompany | balances and transactions with connected companies |
| Payroll | wages, PAYE, NIC, pension, employment status |
| HMRC | VAT, PAYE / CT payments and refunds, s455 and other tax liabilities |
| Awaiting Bills | overdue bills awaiting payment, bills awaiting approval (open-items test) |
| Unreconciled | bank or card items not reconciled (open-items test) |
| Uncoded | items with no account, or on an uncategorised account (open-items test) |
| Other | anything that fits none of the above (reconciliation, account types, journals, allocation ...) |

`merge_review_findings.py` works the category out from the test and detail when you do not give one; give `"category"` yourself on any insight, account head, account type or finding where that default would be wrong (e.g. an HMRC refund posted to income is "HMRC", a pub bill on stationery that is really personal spend is "Possible Personal spend"). Never invent a new category - use Other.

## 6. Area - one per finding

Every finding in the Review Findings sheet also carries one **Area**, from the 7 review areas of the firm-wide Claude ledger review checklist only (`review_areas` in `config.json`). Area says *where in the books* the problem sits; Category says *what kind* of problem it is.

| Area | Put a finding here when it is about |
|---|---|
| 1. Bank & cash | unreconciled bank, card, PayPal or wallet items; payment clearing accounts (PayPal, Stripe, Shopify, Klarna, Amazon) not clearing to nil or on the wrong side; bank balance not agreeing to the statement; inter-account transfers on one side only or coded as income / expense; manual journals on a bank account; the same bank movement twice; dormant bank accounts with a balance |
| 2. Sales ledger | invoices over 90 days past due; customer credit notes or overpayments never allocated or refunded; duplicate invoices; odd invoices (negative, future-dated, no income account); sales cut-off; receipts allocated to the wrong customer; income recorded net (grossing up) |
| 3. Purchase ledger | bills over 90 days past due (paid outside the books, or duplicated); supplier credits never allocated; duplicate bills (also under a different reference); bills without attachments; draft / awaiting-approval bills; payments allocated to the wrong supplier or bill, paid before the bill, or Spend Money matching a bill |
| 4. Coding & VAT | supplier coded to an unexpected account (wrong account heads, multiple account heads); wrong or mixed VAT rate (multiple VAT rates, VAT on exempt / zero-rated costs, VAT reclaimed on entertainment); reverse charge and import VAT; personal or disallowable items; capital vs revenue (low cost asset, capital item review); round-sum or uncoded postings to suspense, ask-my-accountant or general expenses |
| 5. Balance sheet integrity | balances left on suspense, rounding or historical adjustment; VAT, PAYE, NIC, pension or CT control accounts on the wrong side or not cleared; overdrawn directors' loan (s455) or personal items not posted to it; accruals, prepayments, deposits or loans unchanged for months; fixed assets and depreciation; loans and HP; intercompany balances that do not agree; account types and chart structure (balance-sheet item in the P&L and the reverse); large manual journals |
| 6. P&L sense check | missing recurring costs (rent, payroll, insurance, software, depreciation) for a month; negative expense or negative income lines; cost of sales with no matching sales (or the reverse); large swings against last month; lines outside the review period or without a date |
| 7. Compliance | VAT control not agreeing to the VAT returns; payroll postings not agreeing to the payroll reports; CIS deductions or liability; domestic reverse charge on construction; VAT registration threshold |

`merge_review_findings.py` works the area out from the test, category, detail and account when you do not give one, so every rule finding already lands in one of the 7. Give `"area"` yourself on any insight, account head, account type or finding where that default would be wrong (e.g. a Stripe clearing balance on the wrong side is "1. Bank & cash", an HMRC payment posted to an expense that leaves the VAT control on the wrong side is "5. Balance sheet integrity"). Use the area name exactly as in the table; never invent a new area - pick the closest of the 7.

## Write `JOB/review/claude_review.json`

```json
{"reviewed": {"combos": 167, "accounts": 60, "findings": 24},
 "account_heads": [{"combo_id": "C0305", "verdict": "Wrong", "category": "Other", "area": "1. Bank & cash", "suggested_account": "Transfer to own account / Investments (asset)",
                    "reason": "£87,000 sent to the company's Kraken account and returned - not an expense"},
                   {"combo_id": "C0155", "verdict": "Wrong", "suggested_account": "Customs Duty", "sr_nos": "5254",
                    "reason": "'UPS - Duty' is import duty, not postage"}],
 "account_types": [],
 "findings": [{"finding_id": "F0088", "verdict": "Dismiss", "area": "4. Coding & VAT", "note": "'Boots to sell' - second-hand stock bought at a charity shop"}],
 "insights": [{"area": "1. Bank & cash", "category": "Other", "test": "Transfer posted to an expense", "severity": "High", "sr_nos": "8376;8377",
               "contact": "Kraken", "account": "General Expenses", "amount": 87000,
               "detail": "£87,000 out and back via General Expenses on 27 Oct 2025", "action": "Recode both lines as a transfer to the Kraken account"}]}
```
`area` and `category` are optional on every item - give them when the automatic one would be wrong. Keep reasons to one sentence, factual, in British English, amounts in £.
