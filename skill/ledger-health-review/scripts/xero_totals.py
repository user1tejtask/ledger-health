#!/usr/bin/env python3
"""Bring a Xero ledger up to Xero's own totals: whatever the tools gave no lines for goes in as one labelled line per
account and month, so the gl agrees to the Profit and Loss and the Balance Sheet. Run it before earlier_review.py and
standard_tests.py. Running it again replaces its own lines.

usage: xero_totals.py structured.json totals.json      (updates structured.json)

totals.json - amounts exactly as the reports show them (income, costs, assets, liabilities and equity all positive when
they are on their normal side):
{"pl": [{"from": "2025-05-01", "to": "2025-05-31", "net_profit": 900.0, "accounts": [["Sales", "Revenue", 1000.0], ["Rent", "Expense", 100.0]]}, ...],
 "bs": [{"date": "2025-04-30", "accounts": [["HSBC Current", "Asset", 5000.0], ["VAT", "Liability", 200.0], ["Retained Earnings", "Equity", 4800.0]]}, ...]}
"pl": one entry per month. "bs": the day before the first month, then every month end; leave "bs" out if not available.
"""
import json
import re
import sys
from collections import defaultdict
from datetime import date

SUMMARY = "Xero total (no line detail)"
TEST = "Posted outside invoices and bills"
GROUPS = {"Asset": 1, "Expense": 1, "Liability": -1, "Equity": -1, "Revenue": -1}  # +1 = a debit is positive
EARNINGS = re.compile(r"current year earnings|retained earnings", re.I)
CONTROL = re.compile(r"accounts receivable|accounts payable|trade debtors|trade creditors|debtors control|creditors control|\bvat\b|bank|current account|credit card|savings|retained earnings", re.I)


def norm(s):
    return re.sub(r"[^a-z0-9]+", " ", str(s or "").lower()).strip()


def money(x):
    return f"{'-' if x < 0 else ''}£{abs(x):,.2f}"


def net(accounts, where, errs):
    """{account key: net debit} and {key: (name, group)} of one report column."""
    out, info = defaultdict(float), {}
    for name, group, amount in accounts:
        if group not in GROUPS:
            errs.append(f"{where}: {name} has group {group!r} - use {', '.join(GROUPS)}")
            continue
        out[norm(name)] += GROUPS[group] * float(amount or 0)
        info[norm(name)] = (str(name).strip(), group)
    return out, info


def main(path, totals_path):
    data, tot = (json.load(open(p, encoding="utf-8")) for p in (path, totals_path))
    errs, info, months = [], {}, []
    bs = {}
    for b in tot.get("bs") or []:
        bs[b["date"]], i = net(b["accounts"], "Balance sheet " + b["date"], errs)
        info.update(i)
        off = sum(bs[b["date"]].values())
        if abs(off) > 1:
            errs.append(f"Balance sheet {b['date']}: assets less liabilities less equity is {money(off)}, not nil - an account is missing or has the wrong sign or group")
    for p in sorted(tot.get("pl") or [], key=lambda x: x["from"]):
        d, i = net(p["accounts"], "P&L " + p["from"], errs)
        info.update(i)
        if p.get("net_profit") is None:
            errs.append(f"P&L {p['from']}: give net_profit from the report")
        elif abs(-sum(d.values()) - float(p["net_profit"])) > 1:
            errs.append(f"P&L {p['from']}: the accounts give a profit of {money(-sum(d.values()))}, the report says {money(float(p['net_profit']))} - an account is missing or has the wrong sign or group")
        if months and p["from"] <= months[-1]["to"]:
            errs.append(f"P&L {p['from']}: overlaps the month before")
        months.append({"from": p["from"], "to": p["to"], "total": d})
    if not months:
        errs.append("totals.json has no pl months")
    if bs:
        for m in months:
            before = date.fromordinal(date.fromisoformat(m["from"]).toordinal() - 1).isoformat()
            if before not in bs or m["to"] not in bs:
                errs.append(f"Balance sheet needed at {before} and {m['to']}")
                continue
            move = {k: bs[m["to"]].get(k, 0) - bs[before].get(k, 0) for k in {**bs[m["to"]], **bs[before]}}
            # earnings: the reports roll the profit into these lines, only the rest was really posted to them
            earned = sum(v for k, v in move.items() if EARNINGS.search(info[k][0])) - sum(m["total"].values())
            move = {k: v for k, v in move.items() if not EARNINGS.search(info[k][0])}
            move["retained earnings"] = earned
            info["retained earnings"] = ("Retained Earnings", "Equity")
            m["total"] = {**m["total"], **move}
    if errs:
        print("FIX totals.json:\n- " + "\n- ".join(errs))
        return 1

    gl = [r for r in data["gl"] if r[2] != SUMMARY]
    codes = {norm(a.get("name")): str(a.get("code") or "") for a in data.get("accounts") or []}
    types = {norm(a.get("name")): str(a.get("type") or "").upper() for a in data.get("accounts") or []}
    names = {str(a.get("code")): a.get("name") for a in data.get("accounts") or [] if a.get("code")}
    held, blank, unknown = defaultdict(float), 0.0, defaultdict(float)
    for r in gl:
        m = next((i for i, x in enumerate(months) if x["from"] <= str(r[1])[:10] <= x["to"]), None)
        if m is None:
            continue
        n = float(r[6] or 0) - float(r[7] or 0)
        k = norm(r[13] or names.get(str(r[12]), ""))
        if not k:
            blank += abs(n)
            continue
        if k not in info:
            unknown[r[13] or r[12]] += n
            if not bs and r[14] in ("Asset", "Liability", "Equity"):
                continue
            info[k] = (r[13], r[14] or "Expense")
        held[m, k] += n

    sr = max([int(r[0]) for r in gl] or [0])
    rows, by_acc = [], defaultdict(lambda: {"total": 0.0, "held": 0.0, "srs": []})
    for i, m in enumerate(months):
        label = date.fromisoformat(m["to"]).strftime("%B %Y")
        for k in sorted({*m["total"], *(a for j, a in held if j == i)}):
            name, group = info[k]
            if not bs and group not in ("Revenue", "Expense"):
                continue
            total, have = m["total"].get(k, 0.0), held[i, k]
            a, rest = by_acc[k], round(total - have, 2)
            a["total"] += total
            a["held"] += have
            if abs(rest) < 0.01:
                continue
            sr += 1
            a["srs"].append(sr)
            rows.append([sr, m["to"], SUMMARY, "", f"{name}: everything else posted in {label} (total only, no lines from the Xero tools)", f"XT-{m['to'][:7]}-{codes.get(k) or k.replace(' ', '-')}",
                         max(rest, 0.0), max(-rest, 0.0), 0, 0, 0, "", codes.get(k, ""), name, group])

    finds, other = [], []
    pl_total = pl_gap = 0.0
    for k, a in by_acc.items():
        name, group = info[k]
        gap, size = round(a["total"] - a["held"], 2), abs(a["total"])
        if group in ("Revenue", "Expense"):
            pl_total += size
            pl_gap += min(abs(gap), size)
            if abs(gap) > 250 and abs(gap) > 0.1 * size:
                sign = GROUPS[group]
                finds.append({"severity": "Medium" if abs(gap) > 5000 or abs(gap) > 0.25 * size else "Low", "srs": a["srs"], "account": name, "amount": abs(gap), "area": "6. P&L sense check",
                              "detail": f"Xero shows {money(sign * a['total'])} on {name} for the period; the lines read from Xero explain {money(sign * a['held'])}. The other {money(sign * gap)} is in the ledger as monthly totals only, so it could not be reviewed line by line."})
        elif abs(gap) > 5000 and not CONTROL.search(name) and types.get(k) != "BANK":
            other.append((abs(gap), name, gap, a["srs"]))
    finds.sort(key=lambda f: -f["amount"])
    if other:
        other.sort(reverse=True)
        finds.append({"severity": "Low", "srs": [s for o in other for s in o[3]], "account": "", "amount": round(sum(o[0] for o in other), 2), "area": "5. Balance sheet integrity",
                      "detail": "Balance sheet accounts that moved by more than £5,000 in the period without line detail: " + "; ".join(f"{n} {money(abs(g))} {'debit' if g > 0 else 'credit'}" for _, n, g, _ in other[:12]) + ("; and others" if len(other) > 12 else "") + "."})
    pct = round(100 * (1 - pl_gap / pl_total)) if pl_total else 100
    if pct == 100 and pl_gap > 1:
        pct = 99
    say = [f"Line detail covers {pct}% of the income and costs in Xero's Profit and Loss. " + (f"The rest is in the ledger as {len(rows)} monthly account totals (Source: \"{SUMMARY}\"): they make the ledger agree to Xero's reports, but what is behind them was not reviewed line by line." if rows else "The ledger agrees to Xero's reports.")]
    if not bs:
        say.append("Xero's balance sheet could not be read by account, so balance sheet movements are not in the ledger.")
    if blank > 0.01:
        say.append(f"{money(blank)} of lines show no account in Xero, so they are also inside the monthly totals.")
    data["gl"] = gl + rows
    data["coverage"] = {"pl_percent": pct, "summary_lines": len(rows), "balance_sheet": bool(bs), "findings": finds}
    src = data.setdefault("source", {})
    src["warnings"] = [w for w in src.get("warnings") or [] if not str(w).startswith(("Line detail covers", "Xero's balance sheet could not")) and "also inside the monthly totals" not in str(w)] + say
    src["balanced"] = abs(sum(float(r[6] or 0) - float(r[7] or 0) for r in data["gl"])) < 1
    json.dump(data, open(path, "w", encoding="utf-8"), ensure_ascii=False)
    print(f"OK - {len(gl)} lines from Xero + {len(rows)} monthly totals; {pct}% of the P&L has line detail; {'balanced' if src['balanced'] else 'not balanced'}")
    for w in say:
        print("- " + w)
    for n, v in unknown.items():
        print(f"CHECK: {money(v)} is on '{n}', which is not in the reports. If the report spells it differently, use the report's name in the gl and run this again.")
    return 0


if __name__ == "__main__":
    if len(sys.argv) != 3:
        sys.exit(__doc__)
    sys.exit(main(*sys.argv[1:]))
