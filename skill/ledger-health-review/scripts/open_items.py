"""Open items: bills awaiting payment or approval, unreconciled bank items and uncoded items.

Used by standard_tests.py (website skill) and run_review.py (ledger-review plugin) - keep both copies the same.
findings(gl, bills, extra, cfg, as_of, earlier) returns a list of findings (dicts).
  gl       [{sr, date, source, contact, description, reference, debit, credit, account, account_code}]
  bills    [[contact, bill date, due date, reference, amount due], ...]   unpaid bills (the ap sheet)
  extra    {"unreconciled": {"<sr>": "<bank account>"}, "awaiting_approval": [sr, ...]}   only what the source really shows
  earlier  points already raised: [{test, contact, detail, srs}] - their items are not raised again
"""
import re
from collections import defaultdict
from datetime import date

BILLS, APPROVAL, UNREC, UNCODED = ("Overdue bills awaiting payment", "Bills awaiting approval", "Unreconciled bank items", "Uncoded items")


def kind(test):
    """The open-item test a finding belongs to, also when it was worded differently ('' = another test)."""
    t = str(test or "").lower()
    if "unreconcil" in t:
        return UNREC
    if "uncoded" in t or "no account shown" in t:
        return UNCODED
    if "bill" in t and ("approval" in t or "draft" in t):
        return APPROVAL
    if "bill" in t and ("awaiting" in t or "overdue" in t or "unpaid" in t):
        return BILLS
    return ""


def low(s):
    return re.sub(r"\s+", " ", str("" if s is None else s)).strip().lower()


def day(s):
    try:
        return date.fromisoformat(str(s)[:10])
    except ValueError:
        return None


def uk(d):
    return d.strftime("%d/%m/%Y") if d else "no date"


def gbp(x):
    return f"£{x:,.2f}"


def plural(n, one, many=None):
    return f"{n} {one if n == 1 else many or one + 's'}"


def ref_list(refs):
    refs = [r for r in dict.fromkeys(refs) if r]
    return (" Bills: " + ", ".join(refs[:60]) + (f" and {len(refs) - 60} more" if len(refs) > 60 else "") + ".") if refs else ""


def findings(gl, bills, extra, cfg, as_of, earlier=()):
    extra = extra or {}
    today = day(as_of) or date.today()
    out = []
    by_sr = {g["sr"]: g for g in gl}
    seen_srs, seen_text = defaultdict(set), defaultdict(str)
    for e in earlier or ():
        k = kind(e.get("test"))
        if k:
            seen_srs[k] |= set(e.get("srs") or ())
            seen_text[(k, low(e.get("contact")))] += " " + low(e.get("detail")) + " "

    def raised(k, srs, contact="", ref=""):
        if any(s in seen_srs[k] for s in srs):
            return True
        text = seen_text.get((k, low(contact)), "")
        return bool(text) and not srs and (not ref or re.search(r"(?<![\w-])" + re.escape(low(ref)) + r"(?![\w-])", text) is not None)

    def add(test, category, area, sev, srs, detail, action, contact="", account="", amount=0.0, when=None, verdict="Confirm"):
        out.append({"test": test, "category": category, "area": area, "severity": sev, "srs": sorted(set(srs)), "detail": detail,
                    "action": action, "contact": contact, "account": account, "amount": round(amount, 2),
                    "date": when.isoformat() if when else "", "verdict": verdict})

    # ---- bills awaiting payment and overdue: one point per supplier (bills not yet due are not a point)
    bill_lines = defaultdict(list)
    for g in gl:
        if g["source"] in cfg.get("bill_sources", ["Payable Invoice"]):
            bill_lines[low(g["contact"])].append(g)
    per = defaultdict(list)
    for b in bills or []:
        b = (list(b) + [""] * 5)[:5]
        try:
            due_amount = round(float(str(b[4] or 0).replace(",", "").replace("£", "")), 2)
        except ValueError:
            continue
        due = day(b[2]) or day(b[1])
        if due_amount <= 0 or not due or due >= today:
            continue
        ref = str(b[3] or "").strip()
        ref = "" if ref.lower() == "nan" else ref
        srs = [g["sr"] for g in bill_lines[low(b[0])] if (low(ref) in re.split(r"\s+·\s+|\s*[|;]\s*", low(g["reference"])) or low(ref) == low(g["reference"])) and ref
               or not ref and g["date"] == str(b[1])[:10]]
        if not raised(BILLS, srs, b[0], ref):
            per[low(b[0])].append({"contact": str(b[0]), "ref": ref, "due": due, "amount": due_amount, "srs": srs})
    for items in per.values():
        oldest = min(i["due"] for i in items)
        days = (today - oldest).days
        total = sum(i["amount"] for i in items)
        add(BILLS, "Awaiting Bills", "3. Purchase ledger", "Medium" if days > 90 else "Low", [s for i in items for s in i["srs"]],
            f"{plural(len(items), 'bill')} from {items[0]['contact']} awaiting payment and overdue: {gbp(total)} in total, oldest due {uk(oldest)} ({plural(days, 'day')} overdue)."
            + ref_list([i["ref"] for i in items]),
            "Pay the bill, match a payment already made, or credit it if it is no longer owed", items[0]["contact"], "", total, oldest)

    # ---- bills awaiting approval or in draft: only when the source shows the status
    per = defaultdict(list)
    for s in extra.get("awaiting_approval") or []:
        g = by_sr.get(int(s))
        if g and not raised(APPROVAL, [g["sr"]]):
            per[low(g["contact"])].append(g)
    for items in per.values():
        total = sum(abs(g["debit"] - g["credit"]) for g in items)
        when = min((day(g["date"]) for g in items if day(g["date"])), default=None)
        add(APPROVAL, "Awaiting Bills", "3. Purchase ledger", "Medium", [g["sr"] for g in items],
            f"{plural(len(items), 'bill line')} from {items[0]['contact'] or 'an unnamed supplier'} not approved yet: {gbp(total)} net, oldest dated {uk(when)}."
            + ref_list([str(g["reference"] or "").strip() for g in items]),
            "Approve or delete the bill so the purchase ledger and VAT are right", items[0]["contact"], "", total, when)

    # ---- unreconciled bank items: one point per bank or card account
    bank_of = {int(s): str(n or "").strip() or "Bank account" for s, n in (extra.get("unreconciled") or {}).items() if int(s) in by_sr}
    per = defaultdict(list)
    for s, bank in bank_of.items():
        if not raised(UNREC, [s]):
            per[bank].append(by_sr[s])
    for bank, items in sorted(per.items()):
        dated = [day(g["date"]) for g in items if day(g["date"])]
        oldest = min(dated, default=None)
        days = max(0, (today - oldest).days) if oldest else 0
        spent, got = sum(g["debit"] for g in items), sum(g["credit"] for g in items)
        add(UNREC, "Unreconciled", "1. Bank & cash", "High" if days > 90 else "Medium" if days >= 30 else "Low", [g["sr"] for g in items],
            f"{plural(len(items), 'unreconciled item')} on {bank}: {gbp(spent)} spent and {gbp(got)} received, oldest {uk(oldest)} ({plural(days, 'day')} old).",
            "Match each item to the bank statement; delete any that are duplicates or never cleared", "", bank, spent + got, oldest)

    # ---- uncoded: no account at all, or parked on an 'uncategorised' type of account
    words = cfg.get("uncoded_words") or ["uncategorised", "uncategorized", "uncoded", "ask my accountant"]
    blank = [g for g in gl if not str(g["account"] or "").strip() and not str(g.get("account_code") or "").strip()]
    if len(blank) * 2 > len(gl) and len(gl) > len(bank_of):  # the export has no account column: nothing can be said about coding
        blank = [g for g in blank if g["sr"] in bank_of]
    per = defaultdict(list)
    for g in blank:
        if not raised(UNCODED, [g["sr"]]):
            per[("", bank_of.get(g["sr"], ""))].append(g)
    for g in gl:
        if any(w in low(g["account"]) for w in words) and not raised(UNCODED, [g["sr"]]):
            per[(str(g["account"]).strip(), "")].append(g)
    for (account, bank), items in sorted(per.items()):
        total = sum(abs(g["debit"] - g["credit"]) for g in items)
        when = min((day(g["date"]) for g in items if day(g["date"])), default=None)
        what = f"coded to {account}" if account else f"on {bank} with no account shown" if bank else "with no account"
        note = " A split entry, payment or transfer can also show no account, so check each one in Xero." if bank else ""
        add(UNCODED, "Uncoded", "4. Coding & VAT", "Medium", [g["sr"] for g in items],
            f"{plural(len(items), 'item')} {what}: {gbp(total)} in total, oldest {uk(when)}.{note}",
            "Code each item to the right account and VAT rate", "", account or bank, total, when, "Review" if bank else "Confirm")
    return out
