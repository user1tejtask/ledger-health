# Test definitions

Thresholds and word lists live in `config.json`. Lines are the `gl` lines of the template; "Expense" means Accts Group = Expense.

## Standard tests - the gl flag columns P-U ("Yes")

| Column | Rule |
|---|---|
| P Multiple Account Heads | Expense lines with a contact. Per contact, the account used on most of its lines is its usual head; every line on another account is flagged. When two accounts tie for most-used, every line of that contact is flagged. Contacts with one account are never flagged. |
| Q Multiple VAT Rates | Same rule on the numeric VAT rate (column K). Exempt, Zero Rated and No VAT all count as 0% - only a 0% vs 20% (or 5%) mix is flagged. |
| R Low Cost Asset | Debit of £250 or less (`low_cost_asset_max`) to a fixed-asset account. Fixed-asset accounts come from `structured/accounts.csv` (source type Fixed Asset / Non-current Asset, accumulated depreciation excluded), else from asset-class account names (equipment, computer, furniture, vehicles ...). Depreciation journals excluded. |
| S Capital Item Review | Expense line with a debit over £5,000 (`capital_item_min`). |
| T Duplicate Invoice | Receivable Invoice credit lines sharing contact + reference + amount. |
| U Duplicate Bills | Payable Invoice debit lines sharing contact + reference + amount. |

`standard_scope: "supplier"` in config restricts P and Q to supplier sources (bills, bill payments, Spend Money) instead of all Expense lines with a contact (`all_expense`, the default).

In the findings each standard flag is graded: marketplace contacts (Amazon, eBay ...) and duplicate lines sharing one date (split lines of one document) are Low; others Medium; capital items High unless a manual journal.

## AR / AP columns

| Column | Rule |
|---|---|
| ar G Same Amt rece | A receipt on the receivables control account (Receivable Payment / Receive Money) for the same contact and exactly the invoice total. |
| ar H Same Ref rece | A receipt whose reference or description contains the invoice number or reference. |
| ap F Same Amt Pay / G Same Ref Pay | Same, for payments (Payable Payment / Spend Money) against open bills. |
Any hit is also a High "open item already paid?" finding - the payment is probably unallocated or allocated to another item.

## Deeper tests (findings only)

**Allocation**
- Payment matches another supplier's bill - a Payable Payment matching no bill of its own contact but exactly another contact's bill.
- Payment dated before its bill - the only same-amount bill is later than the payment.
- Spend Money matches a bill - Spend Money (gross) to a supplier equal to one of their bills within 30 days, when that supplier has more bills of that amount than payments of it (cost booked twice).
- Possible duplicate bill (different reference) - same supplier and amount within 30 days under different references; 4+ repeats = recurring price, Low.

**Reconciliation**
- Manual journal posted to a bank account.
- Same bank movement recorded twice - same bank account, date, amount and contact: different transaction types = High, same reference = Medium, otherwise grouped per account and month as Low.
- Bank transfer without its other side - transfer lines on one date and amount that do not net to zero.
- Suspense / clearing account not cleared - movement left on suspense, clearing, unallocated or rounding accounts.

**Open items** (always run; every one stays in the review)
- Overdue bills awaiting payment - one per supplier, from the unpaid bills list: Low, or Medium when over 90 days overdue. Bills not yet due are not raised.
- Bills awaiting approval - one per supplier, Medium, only when the source shows a draft / submitted / awaiting approval status.
- Unreconciled bank items - one per bank or card account: Low when all are under 30 days old, Medium from 30 days, High over 90 days.
- Uncoded items - lines with no account, or on an uncategorised / uncoded / ask-my-accountant account: Medium. Skipped when the export has no account column.

**Account type**
- Asset-like account set up as an expense; balance-sheet account in the P&L; revenue account with a debit movement; expense account with a credit movement; Directors' loan moved into debit (possible s455).

**VAT**
- VAT claimed on a usually VAT-free cost (bank fees, wages, insurance, interest, depreciation ...); VAT reclaimed on entertainment; income VAT code on a cost or expense code on income.

**Other**
- Possible personal spend (word list); round-sum expenses of £1,000+; large manual journals (£10,000+); lines outside the review period; lines without a date.

**Claude's judgement** (see `claude-review-guide.md`) adds Wrong account head, Wrong account type, and insights on invoice allocation, reconciliation and anything else, and confirms or dismisses each rule finding.
