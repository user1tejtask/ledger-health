#!/usr/bin/env python3
"""Standard tests of the TejTeams Ledger Review (reference/tests.md), on the structured template data.

usage: standard_tests.py structured.json config.json out.json [earlier_findings.tsv]
       (earlier_findings.tsv comes from earlier_review.py: open items already raised are left out)

structured.json: {"gl": [[sr, date, source, contact, description, reference, debit, credit, gross(VAT £), vat(rate),
                         vat_rate, vat_rate_name, account_code, account, accts_group], ...],
                  "ar": [[contact, invoice_date, due_date, invoice_number, invoice_reference, total], ...],
                  "ap": [[contact, invoice_date, due_date, invoice_reference, total], ...],
                  "accounts": [{"code", "name", "type", "group"}],
                  "open_items": {"as_of", "bills", "unreconciled", "awaiting_approval"}, ...}   see SKILL.md step 2
out.json: the same plus 6 flag columns on gl rows, 2 match columns on ar / ap rows, "findings" and "standard_flags".
"""
import csv
import json
import os
import sys
from collections import Counter, defaultdict
from datetime import date

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import open_items  # noqa: E402
import xero_totals  # noqa: E402

FLAG_COLS = ["Multiple Account Heads", "Multiple VAT Rates", "Low Cost Asset", "Capital Item Review", "Duplicate Invoice", "Duplicate Bills"]


def r2(x):
    try:
        return round(float(x or 0) + 0.0, 2)
    except (TypeError, ValueError):
        return 0.0


def low(s):
    return str(s or "").lower()


def has_word(text, words):
    t = low(text)
    return any(w in t for w in words)


def money(x):
    return f"£{abs(x):,.2f}" if x >= 0 else f"-£{abs(x):,.2f}"


def main(src, cfg_path, out_path, earlier_path=None):
    data = json.load(open(src, encoding="utf-8"))
    cfg = json.load(open(cfg_path, encoding="utf-8"))
    keys = ["sr", "date", "source", "contact", "description", "reference", "debit", "credit", "gross", "vat", "vat_rate", "vat_rate_name", "account_code", "account", "accts_group"]
    gl = []
    for row in data.get("gl", []):
        g = dict(zip(keys, (list(row) + [""] * 15)[:15]))
        g["sr"] = int(g["sr"])
        for k in ("debit", "credit", "gross"):
            g[k] = r2(g[k])
        g["rate"] = round(float(g["vat"] or 0), 4) if str(g["vat"]).strip() not in ("", "None") else 0.0
        g["net"] = r2(g["debit"] - g["credit"])
        for k in ("date", "source", "contact", "description", "reference", "vat_rate_name", "account_code", "account", "accts_group"):
            g[k] = "" if g[k] is None else str(g[k]).strip()
        gl.append(g)
    by_sr = {g["sr"]: g for g in gl}
    every = gl
    gl = [g for g in every if g["source"] != xero_totals.SUMMARY]  # monthly totals are not transactions: no test looks at them

    expense = lambda g: g["accts_group"] == "Expense"
    scope = lambda g: expense(g) and g["contact"]
    if cfg.get("standard_scope") == "supplier":
        base = scope
        scope = lambda g: base(g) and g["source"] in cfg["supplier_sources"]

    def minority(val):
        out = set()
        groups = defaultdict(list)
        for g in gl:
            if scope(g):
                groups[g["contact"]].append(g)
        for lines in groups.values():
            cnt = Counter(val(g) for g in lines)
            if len(cnt) < 2:
                continue
            top = cnt.most_common()
            main_v = top[0][0] if top[0][1] > top[1][1] else object()
            out.update(g["sr"] for g in lines if val(g) != main_v)
        return out

    t = {}
    t["Multiple Account Heads"] = minority(lambda g: g["account"])
    t["Multiple VAT Rates"] = minority(lambda g: g["rate"])

    fa = set()
    accounts = data.get("accounts") or []
    if accounts:
        for a in accounts:
            if has_word(a.get("name"), cfg["accumulated_dep_words"]):
                continue
            if a.get("type") in cfg["fixed_asset_types"] or (not a.get("type") and a.get("group") == "Asset" and has_word(a.get("name"), cfg["fixed_asset_name_words"])):
                fa.add(a.get("name"))
    if not fa:
        for g in gl:
            if g["accts_group"] == "Asset" and has_word(g["account"], cfg["fixed_asset_name_words"]) and not has_word(g["account"], cfg["accumulated_dep_words"]):
                fa.add(g["account"])
    t["Low Cost Asset"] = {g["sr"] for g in gl if g["account"] in fa and not low(g["description"]).startswith("depreciation") and 0 < g["debit"] <= cfg["low_cost_asset_max"]}
    t["Capital Item Review"] = {g["sr"] for g in gl if expense(g) and g["debit"] > cfg["capital_item_min"]}

    def dups(lines, side):
        groups = defaultdict(list)
        for g in lines:
            groups[(g["contact"], g["reference"], g[side])].append(g)
        return {g["sr"] for grp in groups.values() if len(grp) > 1 for g in grp}, groups

    inv_set, inv_groups = dups([g for g in gl if g["source"] in cfg["invoice_sources"] and g["credit"] > 0], "credit")
    bill_set, bill_groups = dups([g for g in gl if g["source"] in cfg["bill_sources"] and g["debit"] > 0], "debit")
    t["Duplicate Invoice"], t["Duplicate Bills"] = inv_set, bill_set

    findings = []

    def add(test, sev, srs, detail, action, contact="", account="", amount=None, date="", category=""):
        srs = sorted(set(srs))
        dates = sorted(by_sr[s]["date"] for s in srs if by_sr.get(s) and by_sr[s]["date"])
        findings.append({"id": f"F{len(findings) + 1:04d}", "severity": sev, "category": category or test, "area": "", "test": test,
                         "verdict": "Unreviewed", "source": "rule", "detail": detail, "action": action, "note": "",
                         "contact": contact, "account": account, "amount": None if amount is None else r2(amount),
                         "date": date or (dates[0] if dates else ""), "sr_nos": srs[:500]})

    CODING, SALES, PURCH = "4. Coding & VAT", "2. Sales ledger", "3. Purchase ledger"
    for test in ("Multiple Account Heads", "Multiple VAT Rates"):
        is_acc = test.startswith("Multiple Account")
        val = (lambda g: g["account"]) if is_acc else (lambda g: f"{round(g['rate'] * 100, 2):g}%")
        per = defaultdict(list)
        for g in gl:
            if g["sr"] in t[test]:
                per[g["contact"]].append(g)
        for contact, grp in per.items():
            usual = [v for v, _ in Counter(val(g) for g in gl if scope(g) and g["contact"] == contact).most_common(2)]
            vals = ", ".join(f"{v} ({n})" for v, n in Counter(val(g) for g in grp).most_common())
            mkt = has_word(contact, cfg.get("marketplace_contacts", []))
            add(test, "Low" if mkt else "Medium", [g["sr"] for g in grp],
                f"Usual: {', '.join(usual)}; flagged lines on: {vals}" + (" (marketplace settlement contact - usually expected)" if mkt else ""),
                "Confirm each flagged line belongs on that " + ("account" if is_acc else "VAT rate"), contact, "", sum(g["net"] for g in grp))
    for s in sorted(t["Low Cost Asset"]):
        g = by_sr[s]
        add("Low Cost Asset", "Medium", [s], f"{money(g['debit'])} capitalised to {g['account']} - at or under £{cfg['low_cost_asset_max']}",
            "Expense it unless it is part of a larger asset", g["contact"], g["account"], g["debit"], g["date"])
    for s in sorted(t["Capital Item Review"]):
        g = by_sr[s]
        add("Capital Item Review", "High" if g["source"] != "Manual Journal" else "Medium", [s],
            f"{money(g['debit'])} to expense account {g['account']} ({g['source']}): {g['description'][:80]}",
            "Check whether it is a fixed asset to capitalise", g["contact"], g["account"], g["debit"], g["date"])
    for test, groups, side in (("Duplicate Invoice", inv_groups, "credit"), ("Duplicate Bills", bill_groups, "debit")):
        for (contact, ref, amt), grp in groups.items():
            if len(grp) < 2:
                continue
            same_day = len({g["date"] for g in grp}) == 1
            add(test, "Low" if same_day else "High", [g["sr"] for g in grp],
                f"{len(grp)} lines of {money(amt)}, ref {ref}: " + ("same date and reference - most likely split lines of one document, not a duplicate" if same_day else "same reference and amount on different dates - possible double entry"),
                "Open the document; void the duplicate if entered twice", contact, ", ".join(sorted({g["account"] for g in grp})[:3]), amt * len(grp), category="Duplicate Invoice/Bills")

    # AR / AP: open items that already have a same-amount or same-reference payment in the ledger
    ctrl = lambda words: (lambda g: has_word(g["account"], words))
    ar_ctrl, ap_ctrl = ctrl(["accounts receivable", "debtors control", "trade debtors"]), ctrl(["accounts payable", "creditors control", "trade creditors"])
    any_ar, any_ap = any(ar_ctrl(g) for g in gl), any(ap_ctrl(g) for g in gl)
    receipts = [g for g in gl if g["source"] in cfg["receipt_sources"] and (not any_ar or ar_ctrl(g))]
    payments = [g for g in gl if g["source"] in cfg["payment_sources"] and (not any_ap or ap_ctrl(g))]

    def match(items, lines, ref_idx, total_idx, label, area):
        out = []
        for it in items:
            it = list(it)
            total = r2(it[total_idx])
            refs = [str(it[i]).strip() for i in ref_idx if i < len(it) and str(it[i] or "").strip()]
            same_c = [l for l in lines if low(l["contact"]) == low(it[0])]
            hit_amt = [l for l in same_c if abs(r2(l["debit"] + l["credit"]) - abs(total)) <= 0.005]
            hit_ref = [l for l in lines if refs and any(low(r) in low(l["reference"] + " " + l["description"]) for r in refs)]
            flags = ["Yes" if hit_amt else "", "Yes" if hit_ref else ""]
            if hit_amt or hit_ref:
                hits = {l["sr"]: l for l in hit_amt + hit_ref}
                add(f"{label} open item already paid?", "High", list(hits),
                    f"Open {label} item {', '.join(refs) or '(no ref)'} for {money(total)} dated {it[1]} has a matching payment in the GL ({', '.join(sorted({h['source'] for h in hits.values()}))})",
                    "Allocate the payment to this item, or explain why both stay open", str(it[0]), "", total, str(it[1]), category="Other")
                findings[-1]["area"] = area
            out.append(it[: total_idx + 1] + flags)
        return out

    ar = match(data.get("ar") or [], receipts, [3, 4], 5, "AR", SALES)
    ap = match(data.get("ap") or [], payments, [3], 4, "AP", PURCH)

    # open items: bills awaiting payment or approval, unreconciled bank items, uncoded items
    extra = data.get("open_items") or {}
    ends = [str(e)[:10] for e in ((data.get("period") or {}).get("to"), (data.get("financial_year") or {}).get("end")) if e]
    as_of = extra.get("as_of") or min(ends + [date.today().isoformat()])
    earlier = []
    if earlier_path and os.path.exists(earlier_path):
        for r in csv.DictReader(open(earlier_path, encoding="utf-8"), delimiter="\t", quoting=csv.QUOTE_NONE):
            earlier.append({**r, "srs": {int(s) for s in (r.get("sr_nos_now") or "").split(";") if s}})
    bills = extra["bills"] if extra.get("bills") is not None else data.get("ap") or []
    for o in open_items.findings(gl, bills, extra, cfg, as_of, earlier):
        add(o["test"], o["severity"], o["srs"], o["detail"], o["action"], o["contact"], o["account"], o["amount"], o["date"], o["category"])
        findings[-1].update({"area": o["area"], "verdict": o["verdict"]})

    raised = {(xero_totals.norm(e.get("test")), xero_totals.norm(e.get("account"))) for e in earlier}
    for o in (data.get("coverage") or {}).get("findings") or []:
        if (xero_totals.norm(xero_totals.TEST), xero_totals.norm(o["account"])) in raised:
            continue
        add(xero_totals.TEST, o["severity"], o["srs"], o["detail"], "Review the account transactions in Xero, or upload the Account Transactions export for a complete review.", "", o["account"], o["amount"], "", "Other")
        findings[-1].update({"area": o["area"], "verdict": "Confirm"})

    for f in findings:
        if not f["area"]:
            f["area"] = SALES if f["test"] == "Duplicate Invoice" else PURCH if f["test"] == "Duplicate Bills" else CODING

    flags_rows = []
    for row, g in zip(data.get("gl", []), every):
        flags_rows.append((list(row) + [""] * 15)[:15] + ["Yes" if g["sr"] in t[c] else "" for c in FLAG_COLS])
    out = dict(data)
    out.update({"gl": flags_rows, "ar": ar, "ap": ap, "findings": findings,
                "standard_flags": {c: len(t[c]) for c in FLAG_COLS}, "fixed_asset_accounts": sorted(fa)})
    json.dump(out, open(out_path, "w", encoding="utf-8"), ensure_ascii=False)
    print(json.dumps({"gl_lines": len(gl), "monthly_totals": len(every) - len(gl), "open_items": dict(Counter(f["test"] for f in findings if open_items.kind(f["test"]))), "open_items_as_of": as_of, "standard_flags": out["standard_flags"], "findings": len(findings),
                      "by_severity": dict(Counter(f["severity"] for f in findings)), "ar_matched": sum(1 for r in ar if "Yes" in r[-2:]),
                      "ap_matched": sum(1 for r in ap if "Yes" in r[-2:]), "fixed_asset_accounts": sorted(fa)}, indent=1))


if __name__ == "__main__":
    if len(sys.argv) not in (4, 5):
        sys.exit(__doc__)
    main(*sys.argv[1:])
