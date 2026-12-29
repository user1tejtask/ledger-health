#!/usr/bin/env python3
"""Compare the structured ledger with the client's earlier review, so only new or changed lines are reviewed.

usage: earlier_review.py structured.json previous.json out_dir

previous.json comes from the website (part=previous). Writes in out_dir:
  compare.json           {"new": [sr...], "changed": [sr...], "reviewed": [sr...], "next_id": "F0191"}  (sr = this run's Sr. Nos)
  earlier_findings.tsv   every point already raised: id, status, severity, area, test, contact, account, amount, detail,
                         sr_nos_now (this run's Sr. Nos of its lines; blank if they are outside this run)
Line matching is the same as the website's (public/assets/continue.js).
"""
import json
import os
import re
import sys
from collections import defaultdict
from datetime import date


def norm(s):
    return re.sub(r"[^a-z0-9]+", " ", str(s or "").lower()).strip()


def n2(v):
    return f"{round(float(v or 0) + 0.0, 2):.2f}"


def rec(sr, date, contact, desc, ref, debit, credit, rate, code, account):
    return {"sr": sr, "base": f"{date}|{n2(debit)}|{n2(credit)}", "date": str(date or ""), "contact": norm(contact), "desc": norm(desc),
            "ref": norm(ref), "acc": norm(account) or norm(code), "amt": (n2(debit), n2(credit)), "rate": float(rate or 0)}


KEYS = [
    lambda g: (g["base"], g["contact"], g["desc"], g["ref"], g["acc"]),
    lambda g: g["ref"] and (g["base"], g["ref"], g["acc"]),
    lambda g: g["contact"] and (g["base"], g["contact"], g["acc"]),
    lambda g: (g["base"], g["acc"]),
    lambda g: (g["contact"] or g["ref"]) and (g["base"], g["contact"], g["ref"]),
    lambda g: g["ref"] and (g["date"], g["contact"], g["ref"], g["acc"]),
]


def match(old, new):
    hit, used, left = {}, set(), list(new)
    for key in KEYS:
        pool = defaultdict(list)
        for o in old:
            if o["sr"] not in used and key(o):
                pool[key(o)].append(o)
        rest = []
        for g in left:
            k = key(g)
            if k and pool.get(k):
                o = pool[k].pop(0)
                used.add(o["sr"])
                hit[g["sr"]] = o
            else:
                rest.append(g)
        left = rest
    return hit


def other_year(a, b):
    """True when the two financial years do not belong together (more than 12 months in all) - as on the website."""
    try:
        s, e, ps, pe = (date.fromisoformat(str(x)[:10]) for x in (a["start"], a["end"], b["start"], b["end"]))
    except (KeyError, TypeError, ValueError):
        return False
    return not (ps <= s and pe >= e) and (max(e, pe) - min(s, ps)).days + 1 > 367


def main():
    data = json.load(open(sys.argv[1], encoding="utf-8"))
    prev = json.load(open(sys.argv[2], encoding="utf-8"))
    out = sys.argv[3]
    if other_year(data.get("financial_year") or {}, prev.get("financial_year") or {}):
        print("DIFFERENT FINANCIAL YEAR: the earlier review is for another year. Do this as a first review: raise every point, IDs from F0001.")
        return
    new = [rec(r[0], r[1], r[3], r[4], r[5], r[6], r[7], r[10] or r[9], r[12], r[13]) for r in data["gl"]]
    # previous gl rows: sr, date, contact, description, reference, debit, credit, vat_rate, account_code, account, edited
    old = [rec(*r[:10]) for r in prev["gl"]]
    edited = {r[0] for r in prev["gl"] if len(r) > 10 and r[10]}
    hit = match(old, new)
    res = {"new": [], "changed": [], "reviewed": [], "next_id": prev["next_id"]}
    now = {}
    for g in new:
        o = hit.get(g["sr"])
        if o is None:
            res["new"].append(g["sr"])
            continue
        now[o["sr"]] = g["sr"]
        same = o["amt"] == g["amt"] and o["acc"] == g["acc"] and abs(o["rate"] - g["rate"]) <= 0.001 and o["sr"] not in edited
        res["reviewed" if same else "changed"].append(g["sr"])
    json.dump(res, open(os.path.join(out, "compare.json"), "w", encoding="utf-8"))
    cols = ["id", "status", "severity", "area", "test", "contact", "account", "amount", "detail"]
    with open(os.path.join(out, "earlier_findings.tsv"), "w", encoding="utf-8") as f:
        f.write("\t".join(cols + ["sr_nos_now"]) + "\n")
        for x in prev["findings"]:
            row = [re.sub(r"\s+", " ", str("" if x.get(c) is None else x.get(c))) for c in cols]
            f.write("\t".join(row + [";".join(str(now[s]) for s in x.get("sr_nos", []) if s in now)]) + "\n")
    print(f"{len(new)} lines in this run: {len(res['new'])} new, {len(res['changed'])} changed, {len(res['reviewed'])} already reviewed. "
          f"{len(prev['findings'])} earlier points; new points start at {res['next_id']}.")


if __name__ == "__main__":
    main()
