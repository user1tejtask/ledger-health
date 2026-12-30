/* Ledger Health – turn Claude's ledger_review.json (format ledger-health-result/1, written by the
   ledger-health-review skill) into the review the dashboard shows. No parsing or testing happens here:
   every line, flag and finding comes from Claude; this only reshapes it and checks categories and areas. */
(function () {
  const LH = (window.LH = window.LH || {});
  const num = (v) => { const n = typeof v === 'number' ? v : parseFloat(String(v ?? '').replace(/[£,\s]/g, '')); return isFinite(n) ? Math.round(n * 100) / 100 : 0; };
  const rate = (v) => { const n = typeof v === 'number' ? v : parseFloat(String(v ?? '').replace('%', '')); return isFinite(n) ? (n > 1 ? n / 100 : n) : 0; };
  const str = (v) => (v == null ? '' : String(v).trim());
  const day = (v) => { const s = str(v); return /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : (LH.toDate ? LH.toDate(s) || '' : ''); };
  const GROUPS = ['Asset', 'Liability', 'Equity', 'Revenue', 'Expense'];

  LH.gunzipBase64 = async function (b64) {
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
    return new Response(stream).text();
  };

  /* Open in Xero. Built here from [type, id] pairs, never taken as a URL from the result.
     With the organisation's short code the link also switches Xero to that client; without it Xero opens the record
     in whichever client is open in Xero at the time. */
  const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const XPATH = { invoice: (id) => `/AccountsReceivable/View.aspx?InvoiceID=${id}`, bill: (id) => `/AccountsPayable/View.aspx?InvoiceID=${id}`,
    bank: (id) => `/Bank/ViewTransaction.aspx?bankTransactionID=${id}`, contact: (id) => `/Contacts/View/${id}` };
  LH.XERO_LABEL = { invoice: 'Invoice', bill: 'Bill', bank: 'Bank transaction', contact: 'Contact' };
  const xref = (v) => (Array.isArray(v) && XPATH[v[0]] && UUID.test(String(v[1])) ? [v[0], String(v[1]).toLowerCase()] : null);
  LH.xeroUrl = function (review, ref) {
    const x = review && review.xero; const r = xref(ref); if (!x || !r) return '';
    const path = XPATH[r[0]](r[1]);
    return /^![A-Za-z0-9]{3,12}$/.test(x.shortCode || '') ? `https://go.xero.com/organisationlogin/default.aspx?shortcode=${encodeURIComponent(x.shortCode)}&redirecturl=${encodeURIComponent(path)}` : 'https://go.xero.com' + path;
  };
  LH.xeroLine = (review, sr) => (review && review.xero && review.xero.lines ? review.xero.lines[sr] || null : null);
  // the Xero records behind a finding: its own list, else the documents of its GL lines (at most 8)
  LH.xeroRefs = function (review, f) {
    if (!review || !review.xero) return [];
    const out = []; const seen = new Set(); const add = (ref) => { const r = xref(ref); if (r && !seen.has(r[1])) { seen.add(r[1]); out.push(r); } };
    (f.xero || []).forEach(add); if (!out.length) (f.srNos || []).forEach((sr) => add(LH.xeroLine(review, sr)));
    if (!out.length && f.contact && review.xero.contacts && review.xero.contacts[f.contact]) add(['contact', review.xero.contacts[f.contact]]);
    return out.slice(0, 8);
  };

  // severity as written by the Agent, case and common synonyms tolerated (never silently turns a High into a Medium)
  const sevName = (v) => { const t = String(v || '').trim().toLowerCase(); return ['high', 'critical', 'severe', 'major'].includes(t) ? 'High' : ['low', 'minor', 'info', 'informational'].includes(t) ? 'Low' : 'Medium'; };
  LH.reviewFromClaude = function (r, job) {
    if (!r || !Array.isArray(r.gl)) throw new Error('Claude’s result has no ledger lines');
    const flags = {}; const seen = new Set(); let max = 0;
    const gl = r.gl.map((row, i) => {
      const x = Array.isArray(row) ? row : [];
      let sr = parseInt(x[0], 10); if (!Number.isFinite(sr) || seen.has(sr)) sr = 0; else seen.add(sr);
      const g = { sr, date: day(x[1]), source: str(x[2]), contact: str(x[3]), description: str(x[4]), reference: str(x[5]), debit: num(x[6]), credit: num(x[7]), gross: num(x[8]),
        vat: rate(x[9]), vatRate: rate(x[10] ?? x[9]), vatRateName: str(x[11]), accountCode: str(x[12]), account: str(x[13]), acctsGroup: GROUPS.includes(str(x[14])) ? str(x[14]) : 'Expense', accType: '' };
      g.net = Math.round((g.debit - g.credit) * 100) / 100; g._flags = x.slice(15, 21).map((v) => (str(v).toLowerCase() === 'yes' ? 'Yes' : ''));
      return g;
    });
    gl.forEach((g) => { max = Math.max(max, g.sr); }); gl.forEach((g) => { if (!g.sr) g.sr = ++max; flags[g.sr] = g._flags; delete g._flags; g.fp = LH.fingerprint ? LH.fingerprint(g) : ''; });
    const ar = (r.ar || []).map((x) => ({ contact: str(x[0]), invoiceDate: day(x[1]), dueDate: day(x[2]) || day(x[1]), invoiceNumber: str(x[3]), invoiceReference: str(x[4]), total: num(x[5]) }));
    const arFlags = (r.ar || []).map((x) => ({ amt: str(x[6]) === 'Yes' ? 'Yes' : '', ref: str(x[7]) === 'Yes' ? 'Yes' : '' }));
    const ap = (r.ap || []).map((x) => ({ contact: str(x[0]), invoiceDate: day(x[1]), dueDate: day(x[2]) || day(x[1]), invoiceReference: str(x[3]), total: num(x[4]) }));
    const apFlags = (r.ap || []).map((x) => ({ amt: str(x[5]) === 'Yes' ? 'Yes' : '', ref: str(x[6]) === 'Yes' ? 'Yes' : '' }));
    const srs = new Set(gl.map((g) => g.sr)); const ids = new Set();
    const findings = (r.findings || []).map((f, i) => {
      let id = str(f.id) || 'F' + String(i + 1).padStart(4, '0'); while (ids.has(id)) id += 'b'; ids.add(id);
      const sr = (Array.isArray(f.sr_nos) ? f.sr_nos : str(f.sr_nos).split(/[;,\s]+/)).map((s) => parseInt(s, 10)).filter((s) => srs.has(s));
      const test = str(f.test) || 'Claude finding', detail = str(f.detail), account = str(f.account);
      const out = { id, group: str(f.group || f.area), test, severity: sevName(f.severity), srNos: sr, lineCount: sr.length || (f.line_count | 0),
        date: day(f.date), contact: str(f.contact), account, amount: f.amount == null || f.amount === '' ? null : num(f.amount), detail, action: str(f.action),
        source: f.source === 'rule' ? 'rule' : 'claude', verdict: ['Confirm', 'Review', 'Dismiss', 'Claude', 'Unreviewed'].includes(f.verdict) ? f.verdict : (f.source === 'rule' ? 'Unreviewed' : 'Claude'),
        sameAs: str(f.same_as), note: str(f.note), status: 'Open', reviewerNote: '', xero: (Array.isArray(f.xero) ? f.xero : []).map(xref).filter(Boolean).slice(0, 10) };
      out.category = LH.pickCategory(f.category, test, detail, account, f.area);
      out.area = LH.pickArea(f.area, test, detail, account, f.area, out.category);
      return out;
    });
    const dates = gl.map((g) => g.date).filter(Boolean).sort();
    const fy = r.financial_year || {}; const per = r.period || {};
    const standardFlags = Object.fromEntries(LH.FLAG_COLS.map((c, i) => [c, gl.filter((g) => flags[g.sr][i] === 'Yes').length]));
    const src = r.source || {}; const sum = r.summary || {};
    // was the AR / AP list read at all (an empty list then means nothing is owed), and as at which date
    const list = (k, rows) => { const o = (r.open_lists || {})[k] || {}; return { read: rows.length > 0 || o.read === true, asOf: day(o.as_of) }; };
    const review = {
      id: job.id, client: str(r.client) || job.client || 'New client', fyStart: day(fy.start) || job.fyStart || dates[0] || '', fyEnd: day(fy.end) || job.fyEnd || dates[dates.length - 1] || '',
      fileName: (job.files || src.files || []).join(', '), createdAt: job.createdAt || new Date().toISOString(),
      gl, ar, ap, openLists: { ar: list('ar', ar), ap: list('ap', ap) }, chart: [], flags, arFlags, apFlags, findings, combos: [], accounts: [],
      summary: { glLines: gl.length, period: [day(per.from) || dates[0] || '', day(per.to) || dates[dates.length - 1] || ''], standardFlags, arItems: ar.length, apItems: ap.length },
      changes: { mode: 'full' },
      claude: { status: 'done', reviewedAt: new Date().toISOString(), jobId: job.id, model: job.model || '', seconds: job.seconds || 0, usage: job.usage || null,
        headline: str(sum.headline), keyPoints: (sum.key_points || []).map(str).filter(Boolean).slice(0, 8), message: str(job.message),
        source: { layout: str(src.layout), sheet: str(src.sheet), lines: src.lines, debit: src.debit, credit: src.credit, balanced: src.balanced, linesWithAccount: src.lines_with_account }, warnings: (src.warnings || []).map(str).filter(Boolean) },
    };
    if (r.xero && UUID.test(String(r.xero.organisation_id || ''))) {
      const lines = {}; Object.entries(r.xero.lines || {}).forEach(([sr, v]) => { const x = xref(v); if (x && srs.has(+sr)) lines[+sr] = x; });
      const contacts = {}; Object.entries(r.xero.contacts || {}).forEach(([n, id]) => { if (UUID.test(String(id))) contacts[str(n)] = String(id).toLowerCase(); });
      review.xero = { orgId: String(r.xero.organisation_id).toLowerCase(), orgName: str(r.xero.organisation_name) || review.client, shortCode: /^![A-Za-z0-9]{3,12}$/.test(str(r.xero.short_code)) ? str(r.xero.short_code) : '', lines, contacts };
    }
    LH.finaliseFindings(review);
    return review;
  };
})();
