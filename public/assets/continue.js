/* Ledger Health – one running list of review points per client and financial year.
   A new run (whole year, quarter or month) is laid over the client's latest review:
   - every earlier finding stays exactly as it is: ID, wording, status, notes and linked ledger lines;
   - ledger lines are matched, so a line keeps its Sr. No.; lines outside the new run stay;
   - a finding from the new run is added only if it is about a new or changed line, or is a ledger-wide point not raised
     before, and it gets the next free ID.
   The skill's scripts/earlier_review.py uses the same line matching, so Claude and the website agree on what is new. */
(function () {
  const LH = (window.LH = window.LH || {});
  const norm = (s) => String(s == null ? '' : s).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const n2 = (v) => (Math.round((+v || 0) * 100) / 100).toFixed(2);
  const clone = (x) => JSON.parse(JSON.stringify(x));
  LH.clientKey = (s) => norm(s).replace(/\b(ltd|limited|llp|plc)\b/g, '').replace(/\s+/g, ' ').trim();

  const span = (a, b) => (Date.parse(b) - Date.parse(a)) / 864e5 + 1;
  // The review a new run continues: the client's latest one for the same financial year (together at most 12 months)
  LH.earlierReview = function (list, client, start, end, exceptId) {
    const k = LH.clientKey(client); if (!k) return null;
    return [...list].filter((e) => e.id !== exceptId && LH.clientKey(e.client) === k && (e.lines == null || e.lines > 0))
      .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')))
      .find((e) => { if (!start || !end || !e.fyStart || !e.fyEnd) return true;
        return (e.fyStart <= start && e.fyEnd >= end) || span(start < e.fyStart ? start : e.fyStart, end > e.fyEnd ? end : e.fyEnd) <= 367; }) || null;
  };

  /* ---- match the new run's ledger lines to the earlier ones, best key first ---- */
  const base = (g) => `${g.date}|${n2(g.debit)}|${n2(g.credit)}`;
  const acc = (g) => norm(g.account) || norm(g.accountCode);
  const KEYS = [
    (g) => [base(g), norm(g.contact), norm(g.description), norm(g.reference), acc(g)].join('|'),
    (g) => (norm(g.reference) ? [base(g), norm(g.reference), acc(g)].join('|') : ''),
    (g) => (norm(g.contact) ? [base(g), norm(g.contact), acc(g)].join('|') : ''),
    (g) => [base(g), acc(g)].join('|'),
    (g) => (norm(g.contact) || norm(g.reference) ? [base(g), norm(g.contact), norm(g.reference)].join('|') : ''),       // moved to another account
    (g) => (norm(g.reference) ? [g.date, norm(g.contact), norm(g.reference), acc(g)].join('|') : ''),                   // amount corrected
  ];
  LH.matchLines = function (oldGl, newGl) {
    const hit = new Map(); let left = newGl.slice(); const used = new Set();
    for (const key of KEYS) {
      const pool = new Map(); oldGl.forEach((o) => { if (used.has(o)) return; const k = key(o); if (k) (pool.get(k) || pool.set(k, []).get(k)).push(o); });
      left = left.filter((g) => { const k = key(g); const l = k && pool.get(k); if (!l || !l.length) return true; const o = l.shift(); used.add(o); hit.set(g, o); return false; });
    }
    return { hit, used };
  };
  const rateOf = (g) => +(g.vatRate || g.vat || 0);
  LH.lineChanged = (o, g) => !!o.ed || n2(o.debit) !== n2(g.debit) || n2(o.credit) !== n2(g.credit) || acc(o) !== acc(g) || Math.abs(rateOf(o) - rateOf(g)) > 0.001;

  /* ---- is a finding without ledger lines one that was already raised? ---- */
  const MONTH = /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\b/g;
  const months = (f) => new Set(((f.test + ' ' + f.detail).toLowerCase().match(MONTH) || []).map((m) => m.slice(0, 3)));
  const words = (f) => new Set(norm(f.test + ' ' + f.detail).split(' ').filter((w) => w.length > 2 && !/\d/.test(w)));
  function samePoint(o, f) {
    if (o.area !== f.area || norm(o.contact) !== norm(f.contact) || norm(o.account) !== norm(f.account)) return false;
    // a monthly point ("no rent in June") is new for each month; an open balance on a contact or account is not
    if (!norm(f.contact) || /^6/.test(f.area)) { const a = months(o); if ([...months(f)].some((m) => !a.has(m))) return false; }
    if (norm(o.test) === norm(f.test)) return true;
    const a = words(o), b = words(f); const both = [...b].filter((w) => a.has(w)).length;
    return both / (a.size + b.size - both || 1) >= 0.7;
  }

  /* Open items (bills awaiting payment / approval, unreconciled, uncoded) are about a line's state, not its coding: they are
     new when no earlier point of the same kind covers the line, even if the line itself was reviewed before. */
  const openKind = (t) => { t = String(t || '').toLowerCase(); return /unreconcil/.test(t) ? 'unreconciled' : /uncoded|no account shown/.test(t) ? 'uncoded' : /bill/.test(t) && /approval|draft/.test(t) ? 'approval' : /bill/.test(t) && /awaiting|overdue|unpaid/.test(t) ? 'bills' : ''; };
  const billRefs = (f) => { const m = /Bills: (.+?)\.?$/.exec(f.detail || ''); return m ? m[1].split(', ').map(norm) : []; };
  // false = already covered, otherwise the lines to list
  function openNews(f, old) {
    const k = openKind(f.test), before = old.filter((o) => openKind(o.test) === k);
    if (f.srNos.length) { const news = f.srNos.filter((s) => !before.some((o) => o.srNos.includes(s))); return news.length ? news : false; }
    const same = before.filter((o) => norm(o.contact) === norm(f.contact) && norm(o.account) === norm(f.account)); if (!same.length) return [];
    const known = new Set(same.flatMap(billRefs)); return billRefs(f).some((r) => !known.has(r)) ? [] : false;
  }

  const idNo = (id) => { const m = /^F(\d+)/.exec(String(id || '')); return m ? +m[1] : 0; };
  LH.lastFindingNo = (r) => (r.findings || []).reduce((m, f) => Math.max(m, idNo(f.id)), r.lastFindingNo || 0);

  /* earlier + run -> the run's review, continued. `earlier` is not changed. */
  /* AR and AP are lists as at one date: the later list wins. An empty list replaces the old one only when it was really read
     (nothing owed). Reviews without a recorded date count as at the end of their period, never after the day they were made. */
  const listAt = (r, k) => { const o = (r.openLists || {})[k] || {}, made = String(r.createdAt || '9999').slice(0, 10), end = o.asOf || ((r.summary || {}).period || [])[1] || r.fyEnd || made; return { read: o.read === true || (r[k] || []).length > 0, exact: !!o.asOf && !o.about, date: end < made ? end : made }; };
  function useNewList(old, run, k) {
    const a = listAt(old, k), b = listAt(run, k); if (!b.read) return false; if (!a.read) return true;
    return a.exact && b.exact ? b.date >= a.date : b.date.slice(0, 7) >= a.date.slice(0, 7);   // an estimated date is only good to the month
  }

  LH.continueReview = function (earlier, run) {
    const old = clone(earlier); const when = run.createdAt;
    /* monthly totals of a Xero review stand in for lines Xero did not give: never on top of an uploaded ledger, which has those
       lines, and an old total goes as soon as the new run covers its month */
    const isTotal = (g) => /^xero total/i.test(g.source || ''); if (run.xero && !old.xero) run = { ...run, gl: run.gl.filter((g) => !isTotal(g)), findings: run.findings.filter((f) => norm(f.test) !== 'posted outside invoices and bills') };
    const runMonths = new Set(run.gl.map((g) => String(g.date || '').slice(0, 7)));
    const { hit, used } = LH.matchLines(old.gl, run.gl);
    let sr = old.gl.reduce((m, g) => Math.max(m, g.sr), 0);
    const map = new Map(), fresh = new Set(), changed = new Set(); const flags = {}, lines = {};
    const oldLines = (old.xero && old.xero.lines) || {}, runLines = (run.xero && run.xero.lines) || {};
    const gl = run.gl.map((g) => {
      const o = hit.get(g); const n = o ? o.sr : ++sr; map.set(g.sr, n);
      if (!o) fresh.add(n); else if (LH.lineChanged(o, g)) changed.add(n);
      const a = (run.flags || {})[g.sr] || [], b = o ? (old.flags || {})[o.sr] || [] : [];  // a highlighted test stays highlighted
      const fl = LH.FLAG_COLS.map((_, i) => (a[i] === 'Yes' || b[i] === 'Yes' ? 'Yes' : '')); if (fl.some(Boolean)) flags[n] = fl;
      const x = runLines[g.sr] || (o && oldLines[o.sr]); if (x) lines[n] = x;
      return { ...g, sr: n };
    });
    /* earlier lines the run did not bring: normally just outside its period, so they stay. They count as removed from the
       books only when the run covers that month properly (half or more of its earlier lines came back) and is as complete
       a source as before - a Xero run has no journals or reconciled bank lines, so it never removes uploaded lines. */
    const complete = !run.xero || !!old.xero; const mon = (g) => String(g.date || '').slice(0, 7); const seen = {}, all = {};
    old.gl.forEach((o) => { all[mon(o)] = (all[mon(o)] || 0) + 1; if (used.has(o)) seen[mon(o)] = (seen[mon(o)] || 0) + 1; });
    const linked = new Set(old.findings.flatMap((f) => f.srNos)); const goneSrs = { ...(old.goneSrs || {}) }; let kept = 0, removed = 0;
    gl.forEach((g) => { delete goneSrs[g.sr]; });
    old.gl.forEach((o) => {
      if (used.has(o)) return;
      if ((isTotal(o) && runMonths.has(mon(o))) || (complete && o.date && (seen[mon(o)] || 0) * 2 >= all[mon(o)])) { removed++; if (!linked.has(o.sr)) return; goneSrs[o.sr] = goneSrs[o.sr] || when; } else kept++;
      delete o.ed; gl.push(o); if ((old.flags || {})[o.sr]) flags[o.sr] = old.flags[o.sr]; if (oldLines[o.sr]) lines[o.sr] = oldLines[o.sr];
    });
    gl.sort((a, b) => a.sr - b.sr); gl.forEach((g) => { if (LH.fingerprint) g.fp = LH.fingerprint(g); });

    /* findings: the earlier ones untouched, then what is really new */
    const byId = new Map(old.findings.map((f) => [f.id, f])); const bySr = new Map(gl.map((g) => [g.sr, g]));
    let no = LH.lastFindingNo(old), repeats = 0; const added = [];
    old.findings.forEach((f) => { f.addedOn = f.addedOn || old.createdAt; });
    [...run.findings].sort((a, b) => idNo(a.id) - idNo(b.id)).forEach((f0) => {
      const f = clone(f0); f.srNos = f.srNos.map((s) => map.get(s)).filter(Boolean); const same = byId.get(f.sameAs);
      if (openKind(f.test)) {
        const news = openNews(f, old.findings); if (!news) { repeats++; return; }
        if (news.length < f.srNos.length) { f.srNos = news; f.lineCount = news.length; f.note = ['Only the items not raised before are linked here', f.note].filter(Boolean).join(' · '); }
      } else if (f.srNos.length) {
        const news = f.srNos.filter((s) => fresh.has(s) || changed.has(s)); if (!news.length) { repeats++; return; }
        const before = old.findings.filter((o) => (o === same || norm(o.test) === norm(f.test)) && (o === same || o.srNos.some((s) => f.srNos.includes(s))));
        const live = before.find((o) => LH.findingStatus(o) !== 'Fixed');
        if (live && !news.some((s) => fresh.has(s))) { repeats++; return; }            // only changed lines, and that point is still listed
        if (before.length) {                                                          // the same point again, now with more lines: list only those
          f.srNos = news; f.lineCount = news.length; f.amount = Math.round(news.reduce((t, s) => { const g = bySr.get(s); return t + (+g.debit || 0) - (+g.credit || 0); }, 0) * 100) / 100;
          f.note = [`Follows ${before[0].id}: only the new or changed lines are listed here`, f.note].filter(Boolean).join(' · ');
          f.date = '';
        }
      } else if (same || old.findings.some((o) => samePoint(o, f))) { repeats++; return; }
      delete f.sameAs; f.id = 'F' + String(++no).padStart(4, '0'); f.addedOn = when; added.push(f);
    });

    const notes = {}; Object.entries(old.glUserNotes || {}).forEach(([s, t]) => { if (bySr.has(+s)) notes[s] = t; });
    const dates = gl.map((g) => g.date).filter(Boolean).sort(); const sum = (k) => Math.round(gl.reduce((t, g) => t + (+g[k] || 0), 0) * 100) / 100;
    const min = (a, b) => (!a ? b : !b ? a : a < b ? a : b), max = (a, b) => (!a ? b : !b ? a : a > b ? a : b);
    const review = { ...run, client: old.client, fyStart: min(old.fyStart, run.fyStart), fyEnd: max(old.fyEnd, run.fyEnd), gl, flags, goneSrs, glUserNotes: notes,
      findings: [...old.findings, ...added], lastFindingNo: no };
    const keptLists = []; review.openLists = {};
    ['ar', 'ap'].forEach((k) => {
      const from = useNewList(old, run, k) ? run : old; review[k] = from[k]; review[k + 'Flags'] = from[k + 'Flags'];
      const at = listAt(from, k); review.openLists[k] = { read: at.read, asOf: at.read ? at.date : '', ...(at.read && !at.exact ? { about: true } : {}) }; if (from === old && listAt(run, k).read) keptLists.push(k);
    });
    if (run.xero || old.xero) review.xero = { ...(old.xero || {}), ...(run.xero || {}), lines, contacts: { ...((old.xero || {}).contacts || {}), ...((run.xero || {}).contacts || {}) } };
    review.summary = { ...run.summary, glLines: gl.length, period: [dates[0] || '', dates[dates.length - 1] || ''], arItems: review.ar.length, apItems: review.ap.length,
      standardFlags: Object.fromEntries(LH.FLAG_COLS.map((c, i) => [c, gl.filter((g) => (flags[g.sr] || [])[i] === 'Yes').length])) };
    const debit = sum('debit'), credit = sum('credit');
    review.claude = { ...run.claude, source: { ...run.claude.source, lines: gl.length, debit, credit, balanced: Math.abs(debit - credit) < 0.01 } };
    review.continued = { from: earlier.id, date: earlier.createdAt, kept: old.findings.length, added: added.map((f) => f.id), repeats, keptLists, lines: { fresh: fresh.size, changed: changed.size, kept, removed } };
    return LH.finaliseFindings(review);
  };
})();
