#!/usr/bin/env python3
"""Validate ledger_review.json for the Ledger Health website.  usage: check_result.py ledger_review.json config.json
Prints OK and the counts, or every problem found (exit code 1)."""
import json
import re
import sys
from collections import Counter

DATE = re.compile(r"^\d{4}-\d{2}-\d{2}$")


def main(path, cfg_path):
    cfg = json.load(open(cfg_path, encoding="utf-8"))
    cats, areas = set(cfg["review_categories"]), set(cfg["review_areas"])
    errs, warns = [], []
    try:
        r = json.load(open(path, encoding="utf-8"))
    except Exception as e:  # noqa: BLE001
        print(f"NOT VALID JSON: {e}")
        return 1
    if r.get("format") != "ledger-health-result/1":
        errs.append('format must be "ledger-health-result/1"')
    for k in ("client", "financial_year", "period", "source", "gl", "ar", "ap", "findings", "summary"):
        if k not in r:
            errs.append(f"missing key: {k}")
    xero = r.get("xero")
    if xero is not None:  # Xero-connector reviews: links from gl Sr. Nos to Xero documents
        uuid = re.compile(r"^[0-9a-fA-F-]{36}$")
        if not isinstance(xero, dict):
            errs.append("xero must be an object")
        else:
            if not uuid.match(str(xero.get("organisation_id", ""))):
                errs.append("xero.organisation_id must be the organisation's UUID")
            lines = xero.get("lines") or {}
            gl_srs = {str(row[0]) for row in (r.get("gl") or []) if isinstance(row, list) and row}
            bad = [k for k, v in lines.items() if k not in gl_srs or not isinstance(v, list) or len(v) != 2 or v[0] not in ("invoice", "bill", "bank") or not uuid.match(str(v[1]))]
            if bad:
                errs.append(f"xero.lines: {len(bad)} entries are not [invoice|bill|bank, UUID] for an existing gl Sr. No. (e.g. {bad[:5]})")
            totals = {str(row[0]) for row in (r.get("gl") or []) if isinstance(row, list) and len(row) > 2 and str(row[2]).startswith("Xero total")}
            gl_srs -= totals
            if not totals and not any("Line detail covers" in str(w) for w in (r.get("source") or {}).get("warnings") or []):
                warns.append("Xero review without Xero's own totals - run xero_totals.py (reference/xero-mode.md) so the ledger agrees to the Profit and Loss")
            if gl_srs and len(lines) < 0.5 * len(gl_srs):
                warns.append(f"xero.lines covers only {len(lines)} of {len(gl_srs)} gl lines - keep the Xero id of every line")
    fy = r.get("financial_year") or {}
    for k in ("start", "end"):
        if not DATE.match(str(fy.get(k, ""))):
            errs.append(f"financial_year.{k} must be YYYY-MM-DD")
    gl = r.get("gl") or []
    if not gl:
        errs.append("gl is empty")
    srs = set()
    deb = cred = 0.0
    for i, row in enumerate(gl):
        if not isinstance(row, list) or len(row) != 21:
            errs.append(f"gl row {i + 1}: needs 21 values (15 template columns + 6 flags), has {len(row) if isinstance(row, list) else type(row).__name__}")
            if len(errs) > 30:
                break
            continue
        sr = row[0]
        if not isinstance(sr, int) or sr in srs:
            errs.append(f"gl row {i + 1}: Sr. No. {sr!r} must be a unique whole number")
        srs.add(sr)
        if row[1] and not DATE.match(str(row[1])):
            errs.append(f"gl Sr {sr}: date {row[1]!r} is not YYYY-MM-DD")
        for j, name in ((6, "debit"), (7, "credit"), (8, "gross")):
            if not isinstance(row[j], (int, float)):
                errs.append(f"gl Sr {sr}: {name} must be a number, not {row[j]!r}")
        if isinstance(row[6], (int, float)) and isinstance(row[7], (int, float)):
            deb += row[6]
            cred += row[7]
            if row[6] < 0 or row[7] < 0:
                errs.append(f"gl Sr {sr}: debit and credit must not be negative")
        if row[14] not in ("Asset", "Liability", "Equity", "Revenue", "Expense", ""):
            errs.append(f"gl Sr {sr}: Accts Group {row[14]!r} must be Asset, Liability, Equity, Revenue or Expense")
        if any(v not in ("Yes", "") for v in row[15:21]):
            errs.append(f"gl Sr {sr}: flag columns must be \"Yes\" or \"\"")
        if len(errs) > 40:
            errs.append("... stopping after 40 problems")
            break
    lists = r.get("open_lists") or {}
    for name in ("ar", "ap"):
        o = lists.get(name)
        if not isinstance(o, dict) or not isinstance(o.get("read"), bool):
            warns.append(f"open_lists.{name} is missing - say whether the {name.upper()} list was read (true / false) and its as_of date (SKILL.md step 2)")
        elif o.get("as_of") and not re.match(r"^\d{4}-\d{2}-\d{2}$", str(o["as_of"])):
            errs.append(f"open_lists.{name}.as_of must be YYYY-MM-DD")
        elif r.get(name) and not o["read"]:
            errs.append(f"open_lists.{name}.read is false but there are {name} rows")
    for name, n in (("ar", 8), ("ap", 7)):
        for i, row in enumerate(r.get(name) or []):
            if not isinstance(row, list) or len(row) != n:
                errs.append(f"{name} row {i + 1}: needs {n} values")
                break
    ids = set()
    for f in r.get("findings") or []:
        fid = f.get("id")
        if not fid or fid in ids:
            errs.append(f"finding id {fid!r} missing or repeated")
        ids.add(fid)
        if f.get("severity") not in ("High", "Medium", "Low"):
            errs.append(f"{fid}: severity must be High, Medium or Low")
        if f.get("category") not in cats:
            errs.append(f"{fid}: category {f.get('category')!r} is not in config review_categories")
        if f.get("area") not in areas:
            errs.append(f"{fid}: area {f.get('area')!r} is not in config review_areas")
        if f.get("verdict") not in ("Confirm", "Review", "Dismiss", "Claude", "Unreviewed"):
            errs.append(f"{fid}: verdict must be Confirm, Review, Dismiss or Claude")
        bad = [s for s in f.get("sr_nos") or [] if s not in srs]
        if bad:
            errs.append(f"{fid}: sr_nos not in gl: {bad[:5]}")
        if not f.get("detail"):
            errs.append(f"{fid}: detail is empty")
    if gl and abs(deb - cred) > 0.01 and not (r.get("source") or {}).get("warnings"):
        warns.append(f"debits {deb:,.2f} and credits {cred:,.2f} differ by {deb - cred:,.2f} - explain it in source.warnings")
    banks = sum(1 for v in ((r.get("xero") or {}).get("lines") or {}).values() if isinstance(v, list) and v and v[0] == "bank")
    if banks and not any("unreconcil" in str(f.get("test", "")).lower() for f in r.get("findings") or []):
        warns.append(f"{banks} unreconciled bank lines but no 'Unreconciled bank items' finding - fill open_items.unreconciled in structured.json (skip this if an earlier review already raised them)")
    unreviewed = [f["id"] for f in r.get("findings") or [] if f.get("verdict") == "Unreviewed" and f.get("severity") in ("High", "Medium")]
    if unreviewed:
        errs.append(f"{len(unreviewed)} High/Medium findings still have no verdict: {unreviewed[:8]}")
    if errs:
        print("PROBLEMS:\n- " + "\n- ".join(errs[:60]))
        return 1
    sev = Counter(f["severity"] for f in r["findings"] if f.get("verdict") != "Dismiss")
    print(f"OK - {len(gl)} gl lines, {len(r.get('ar') or [])} AR, {len(r.get('ap') or [])} AP, {len(r['findings'])} findings "
          f"(open: {sev.get('High', 0)} High, {sev.get('Medium', 0)} Medium, {sev.get('Low', 0)} Low)")
    for w in warns:
        print("WARNING: " + w)
    return 0


if __name__ == "__main__":
    if len(sys.argv) != 3:
        sys.exit(__doc__)
    sys.exit(main(*sys.argv[1:]))
