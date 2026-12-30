/* Ledger Health – dashboard controller */
(function () {
  const LH = window.LH; const $ = (s) => document.querySelector(s);
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const gbp = (n) => (n == null || n === '' ? '' : (n < 0 ? '-£' : '£') + Math.abs(+n).toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
  const ukd = (s) => (s ? String(s).slice(0, 10).split('-').reverse().join('/') : '');
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const AREAS = LH.CONFIG.review_areas;
  const S = { list: [], R: null, tab: 'gl', area: '', linked: null, sel: null, period: { start: '', end: '' }, cfg: { claudeEnabled: false }, upload: null, jobs: [], watching: null, hl: null, shown: {} };

  const toast = (msg, ms = 3500) => { const t = $('#toast'); t.textContent = msg; t.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => (t.hidden = true), ms); };
  const band = (v) => (v >= 90 ? ['good', 'Good', 'var(--good)'] : v >= 75 ? ['warn', 'Needs attention', 'var(--warn)'] : ['bad', 'At risk', 'var(--bad)']);
  const barColour = (v) => (v >= 90 ? 'var(--good)' : v >= 75 ? 'var(--blue)' : v >= 60 ? 'var(--warn)' : 'var(--bad)');

  /* ---------------- menus ---------------- */
  function menu(btn, list) {
    btn.addEventListener('click', (e) => { e.stopPropagation(); const open = list.hidden; document.querySelectorAll('.dropdown').forEach((d) => (d.hidden = true)); list.hidden = !open; btn.setAttribute('aria-expanded', String(open)); });
  }
  document.addEventListener('click', (e) => { if (!e.target.closest('.dropdown')) document.querySelectorAll('.dropdown').forEach((d) => (d.hidden = true)); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') { document.querySelectorAll('.dropdown').forEach((d) => (d.hidden = true)); document.querySelectorAll('.modal').forEach((m) => (m.hidden = true)); } });
  menu($('#reviewsBtn'), $('#reviewsList')); menu($('#userBtn'), $('#userList')); menu($('#filterBtn'), $('#filterList')); menu($('#exportBtn'), $('#exportList'));
  document.querySelectorAll('.modal').forEach((m) => m.addEventListener('click', (e) => { if (e.target === m || e.target.closest('[data-close]')) m.hidden = true; }));

  /* ---------------- period ---------------- */
  function periodOptions(R) {
    const sel = $('#period'); if (!R) { sel.innerHTML = '<option value="">Full year</option>'; return; }
    const st = new Date(R.fyStart + 'T00:00:00'), opts = [[`${R.fyStart}|${R.fyEnd}`, `Full year ${ukd(R.fyStart)} – ${ukd(R.fyEnd)}`]];
    for (let q = 0; q < 4; q++) { const a = new Date(st.getFullYear(), st.getMonth() + q * 3, 1), b = new Date(st.getFullYear(), st.getMonth() + q * 3 + 3, 0); opts.push([`${iso(a)}|${iso(b)}`, `Q${q + 1}: ${MON[a.getMonth()]}–${MON[b.getMonth()]} ${b.getFullYear()}`]); }
    for (let m = 0; m < 12; m++) { const a = new Date(st.getFullYear(), st.getMonth() + m, 1), b = new Date(st.getFullYear(), st.getMonth() + m + 1, 0); opts.push([`${iso(a)}|${iso(b)}`, `${MON[a.getMonth()]} ${a.getFullYear()}`]); }
    const cur = `${S.period.start}|${S.period.end}`;
    sel.innerHTML = opts.map(([v, t]) => `<option value="${v}"${v === cur ? ' selected' : ''}>${esc(t)}</option>`).join('');
    if (!opts.some(([v]) => v === cur)) { sel.selectedIndex = 0; [S.period.start, S.period.end] = opts[0][0].split('|'); }
  }
  const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  $('#period').addEventListener('change', (e) => { [S.period.start, S.period.end] = e.target.value.split('|'); renderAll(); });
  // "Full year" shows everything in the review – including findings and lines dated before the year (e.g. old unpaid
  // invoices in aged AR/AP), so the company view counts the same findings as the overview. A quarter or month filters.
  const fullYear = () => !S.R || (S.period.start === S.R.fyStart && S.period.end === S.R.fyEnd);
  const inPeriod = (d) => !d || fullYear() || ((!S.period.start || d >= S.period.start) && (!S.period.end || d <= S.period.end));

  /* ---------------- filters ---------------- */
  $('#fArea').innerHTML = '<option value="">All areas</option>' + AREAS.map((a) => `<option>${esc(a)}</option>`).join('');
  ['#fFlagged', '#fArea', '#fSev', '#fStatus'].forEach((id) => $(id).addEventListener('change', () => { if (id === '#fArea') S.area = $('#fArea').value; renderSheet(); renderTiles(); updateFilterCount(); }));
  $('#fClear').addEventListener('click', () => { $('#fFlagged').checked = false; $('#fArea').value = ''; $('#fSev').value = ''; $('#fStatus').value = ''; S.area = ''; S.linked = null; S.hl = null; $('#q').value = ''; renderSheet(); renderTiles(); updateFilterCount(); });
  let qT; $('#q').addEventListener('input', () => { clearTimeout(qT); qT = setTimeout(renderSheet, 250); });
  function updateFilterCount() { const n = [$('#fFlagged').checked, S.area, $('#fSev').value, $('#fStatus').value, S.linked].filter(Boolean).length; $('#filterCount').hidden = !n; $('#filterCount').textContent = n; }
  const findingStatus = (f) => LH.findingStatus(f);
  // the Review Findings sheet holds every finding; the filter on its Status heading starts on Open (see sheet.js), so one
  // marked Fixed, Declined or Parked leaves the view straight away. Filters → Status, when used, takes over from it.
  const statusWanted = (f, st) => !st || findingStatus(f) === st;
  async function setStatus(f, st) { LH.applyStatus(f, st); await save(); }
  function visibleFindings() {
    if (!S.R) return [];
    const q = $('#q').value.trim().toLowerCase(), sev = $('#fSev').value, st = $('#fStatus').value;
    return S.R.findings.filter((f) => inPeriod(f.date) && (!S.area || f.area === S.area) && (!sev || f.severity === sev) && statusWanted(f, st) &&
      (!q || [f.id, f.test, f.contact, f.account, f.detail, f.category].join(' ').toLowerCase().includes(q)));
  }
  const periodFindings = () => (S.R ? S.R.findings.filter((f) => inPeriod(f.date)) : []);

  /* ---------------- render ---------------- */
  function renderAll() { renderTop(); periodOptions(S.R); renderHealth(); renderTiles(); renderSheet(); renderPanel(); }
  function renderTop() {
    const clients = [...new Set(S.list.map((m) => m.client))].sort();
    const onCo = S.view === 'company' && S.R;
    $('#client').innerHTML = `<option value=""${onCo ? '' : ' selected'}>All companies</option>` + clients.map((c) => `<option${onCo && S.R.client === c ? ' selected' : ''}>${esc(c)}</option>`).join('');
    if (S.view === 'overview') renderOverview();
    $('#reviewsLabel').textContent = S.R ? `Review ${ukd(S.R.createdAt)}` : 'Ledger reviews';
    const byClient = {}; S.list.forEach((m) => (byClient[m.client] = byClient[m.client] || []).push(m));
    const running = S.jobs.length ? '<h4>Claude is reviewing</h4>' + S.jobs.map((j) => `<button class="rv" data-job="${esc(j.id)}"><b>${esc(j.client || j.files.join(', '))}</b><span class="sc"><span class="spin"></span></span><small>${j.failed ? 'Failed – click for details' : 'Sent ' + esc(new Date(j.startedAt).toLocaleString('en-GB'))} · ${esc(j.files.join(', '))}</small></button>`).join('') : '';
    $('#reviewsList').innerHTML = running + (Object.keys(byClient).length ? Object.entries(byClient).map(([c, ms]) => `<h4 class="co"><span>${esc(c)}</span>${ms.some((m) => !m.shared) ? `<button class="codel" data-delco="${esc(c)}" aria-label="Delete all reviews of ${esc(c)}">Delete</button>` : ''}</h4>` + ms.map((m) =>
      `<button class="rv${S.R && S.R.id === m.id ? ' on' : ''}" data-id="${esc(m.id)}"><b>FY ${esc(ukd(m.fyStart))} – ${esc(ukd(m.fyEnd))}</b><span class="sc">${esc(m.score)}<small> /100</small></span><small>Reviewed ${esc(ukd(m.createdAt))} · ${esc(m.lines)} lines · ${m.mode === 'changes' ? 'changes only' : 'full year'} · ${m.claude === 'done' ? 'reviewed by Claude' : 'not reviewed'}${m.shared ? ' · shared' : ''}</small></button>`).join('')).join('')
      : (running ? '' : '<h4>No reviews yet</h4>')) + `<p class="store-note${LH.store.online() ? '' : ' bad'}">${LH.store.online() ? `Saved on the server in <b>${esc(S.cfg.user || '')}/${S.R ? esc(S.R.client) + '/' : '&lt;company&gt;/'}</b> – the same on every computer you sign in on` : 'Server storage unavailable – changes are kept in this browser and sent when it is back'}</p><div class="acts"><button class="btn small" id="impBtn">Import reviews (.json)</button><button class="btn small" id="expAllBtn">Export all (.json)</button>${S.R ? '<button class="btn small no" id="delBtn">Delete data…</button>' : ''}</div>`;
  }
  // fetch the list again when the menu opens, so reviews saved on other computers appear
  $('#reviewsBtn').addEventListener('click', async () => { if ($('#reviewsList').hidden) return; S.list = await LH.store.list(true); renderTop(); });
  let storeWarned = 0;
  window.addEventListener('lh-store', async (e) => {
    const d = e.detail || {};
    if (d.type === 'deleted') { S.list = await LH.store.list(); if (S.R && S.R.id === d.id) { S.R = null; goOverview(); toast('This review was deleted on another computer'); } else renderTop(); return; }
    if ((d.type === 'save-failed' || d.type === 'offline') && Date.now() - storeWarned > 60000) { storeWarned = Date.now(); toast('Could not reach server storage – your changes are kept in this browser and will be sent again (' + (d.error || '') + ')', 7000); }
  });
  $('#reviewsList').addEventListener('click', async (e) => {
    const dc = e.target.closest('[data-delco]'); if (dc) { $('#reviewsList').hidden = true; askDeleteCompany(dc.dataset.delco); return; }
    const b = e.target.closest('.rv'); if (b && b.dataset.job) { $('#reviewsList').hidden = true; watchJob(b.dataset.job); return; }
    if (b) { await openReview(b.dataset.id); $('#reviewsList').hidden = true; return; }
    if (e.target.id === 'impBtn') pickFile('.json', async (f) => { const n = await LH.store.importJson(await f.text()); S.list = await LH.store.list(); renderTop(); toast(`${n} review(s) imported`); });
    if (e.target.id === 'expAllBtn') LH.download(await LH.store.exportAll(), `ledger-health-reviews-${iso(new Date())}.json`);
    if (e.target.id === 'delBtn' && S.R) { $('#reviewsList').hidden = true; openDelete(); }
  });
  $('#client').addEventListener('change', async (e) => { if (!e.target.value) { goOverview(); return; } const m = latestFor(e.target.value); if (m) await openReview(m.id); });

  const addedText = (r) => { const c = r.continued, n = c.added.length; return `${n ? `${n} new point${n === 1 ? '' : 's'} (${c.added[0]}${n > 1 ? '–' + c.added[n - 1] : ''})` : 'no new points'}, ${c.kept} earlier point${c.kept === 1 ? '' : 's'} kept`; };
  function renderHealth() {
    const has = !!S.R; $('#emptyState').hidden = has; document.querySelector('.sheetwrap').classList.toggle('blank', !has);
    const sc = has ? LH.score(periodFindings()) : { overall: 0, open: 0, sev: { High: 0, Medium: 0, Low: 0 } };
    $('#scoreN').textContent = has ? sc.overall : '–';
    const [cls, txt, col] = band(sc.overall); const b = $('#badge'); b.className = 'badge ' + (has ? cls : ''); b.textContent = has ? txt : 'No review yet';
    const arc = $('#arc'); arc.style.stroke = col; arc.style.strokeDasharray = has ? `${(2 * Math.PI * 50 * Math.max(0, sc.overall)) / 100} 400` : '0 400';
    $('#openN').textContent = sc.open; $('#sevHigh').textContent = sc.sev.High; $('#sevMed').textContent = sc.sev.Medium; $('#sevLow').textContent = sc.sev.Low;
    $('#linesN').textContent = has ? S.R.gl.filter((g) => inPeriod(g.date)).length.toLocaleString('en-GB') : '0';
    const c = has ? S.R.claude || {} : {};
    $('#claudeText').textContent = !has ? 'Claude review: upload a ledger to start' : c.status === 'done' ? `Reviewed by Claude ${ukd(c.reviewedAt)}${c.seconds ? ` in ${Math.max(1, Math.round(c.seconds / 60))} min` : ''}${S.R.continued ? ' · ' + addedText(S.R) : ''}${(c.warnings || []).length ? ' · ⚠ ' + c.warnings[0] : ''}` : 'Not reviewed by Claude';
    $('#claudeText').title = [c.headline, ...(c.keyPoints || [])].filter(Boolean).join('\n');
    $('#claudeBtn').disabled = !has || !S.cfg.claudeEnabled; $('#claudeBtn').textContent = S.R && S.R.edited ? 'Send edited ledger to Claude' : 'Send to Claude again';
  }
  function renderTiles() {
    const sc = S.R ? LH.score(periodFindings()) : null;
    $('#tiles').innerHTML = AREAS.map((a) => { const x = sc ? sc.areas.find((y) => y.area === a) : { score: 0, findings: 0 }; const short = a.replace(/^\d+\.\s*/, '');
      return `<button class="tile" data-a="${esc(a)}" aria-pressed="${S.area === a}"><h3>${esc(short)}</h3><div class="n">${sc ? x.score : '–'} <small>/100</small></div><div class="bar"><i style="width:${sc ? x.score : 0}%;background:${barColour(x.score)}"></i></div><div class="f" style="color:${x.findings ? barColour(x.score) : 'var(--mute)'}">${x.findings} finding${x.findings === 1 ? '' : 's'}</div></button>`; }).join('');
  }
  $('#tiles').addEventListener('click', (e) => { const t = e.target.closest('.tile'); if (!t || !S.R) return; S.area = S.area === t.dataset.a ? '' : t.dataset.a; $('#fArea').value = S.area; setTab('findings'); renderTiles(); updateFilterCount(); });

  /* ---------------- spreadsheet ---------------- */
  function sheetData() {
    const R = S.R; const q = $('#q').value.trim().toLowerCase(); const vf = visibleFindings(); const vfIds = new Set(vf.map((f) => f.id));
    const stF = !!$('#fStatus').value;
    const flaggedOnly = $('#fFlagged').checked || S.area || $('#fSev').value || stF;
    const linked = S.linked ? new Set(S.linked) : null; const srInFindings = new Set(vf.flatMap((f) => f.srNos));
    const gl = R.gl.filter((g) => inPeriod(g.date) && (!linked || linked.has(g.sr)) && (!flaggedOnly || linked || srInFindings.has(g.sr) || ($('#fFlagged').checked && !S.area && !$('#fSev').value && !stF && (R.flags[g.sr] || []).some(Boolean))) &&
      (!q || [g.contact, g.description, g.reference, g.account, g.source, g.sr].join(' ').toLowerCase().includes(q)));
    const ap = R.ap.map((a, i) => ({ a, i })).filter(({ a }) => !q || [a.contact, a.invoiceReference].join(' ').toLowerCase().includes(q));
    const ar = R.ar.map((a, i) => ({ a, i })).filter(({ a }) => !q || [a.contact, a.invoiceNumber, a.invoiceReference].join(' ').toLowerCase().includes(q));
    return {
      gl: { headers: R.xero ? [...LH.TEMPLATE.GL_HEAD, 'Xero'] : LH.TEMPLATE.GL_HEAD, rows: gl.slice(0, 20000).map((g) => (R.xero ? [...LH.glRow(R, g), LH.xeroLine(R, g.sr) ? 'Open in Xero ↗' : ''] : LH.glRow(R, g))), items: gl.slice(0, 20000).map((g) => ({ type: 'gl', g })) },
      ap: { headers: LH.TEMPLATE.AP_HEAD, rows: ap.map(({ a, i }) => LH.apRow(R, a, i)), items: ap.map(({ a }) => ({ type: 'ap', a })), idx: ap.map(({ i }) => i) },
      ar: { headers: LH.TEMPLATE.AR_HEAD, rows: ar.map(({ a, i }) => LH.arRow(R, a, i)), items: ar.map(({ a }) => ({ type: 'ar', a })), idx: ar.map(({ i }) => i) },
      findings: { headers: R.xero ? [...LH.TEMPLATE.RF_HEAD, 'Xero'] : LH.TEMPLATE.RF_HEAD, rows: vf.map((f) => (R.xero ? [...LH.rfRow(f), LH.xeroRefs(R, f).length ? 'Open in Xero ↗' : ''] : LH.rfRow(f))), items: vf.map((f) => ({ type: 'finding', f })) },
      summary: (() => { const lay = LH.summaryLayout(R); return { layout: lay, headers: lay.rows[0], rows: lay.rows.slice(1), items: [] }; })(),
    };
  }
  function renderSheet(focusSr) {
    if (!S.R) { renderEditBar(); return; }
    const d = sheetData();
    S.shown = { gl: d.gl.items.map((x) => x.g.sr), ar: d.ar.idx, ap: d.ap.idx, arAll: !$('#q').value.trim(), apAll: !$('#q').value.trim() };
    LH.sheetRender(d, S.tab, { reviewKey: S.R && S.R.id, statusFilter: !$('#fStatus').value, highlight: S.hl ? S.hl.srs : null, focusSr });
    renderHlChip(); renderEditBar();
  }
  function setTab(t) { S.tab = t; document.querySelectorAll('#tabs button').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.t === t))); renderSheet(); }
  $('#tabs').addEventListener('click', (e) => { const b = e.target.closest('button[data-t]'); if (b) setTab(b.dataset.t); });
  const openXeroUrl = (url) => { if (url) window.open(url, '_blank', 'noopener'); };
  function onPick(key, item, col) {
    if (S.R && S.R.xero && item.type === 'gl' && col === 23) { openXeroUrl(LH.xeroUrl(S.R, LH.xeroLine(S.R, item.g.sr))); return; }
    if (S.R && S.R.xero && item.type === 'finding' && col === 15) { const x = LH.xeroRefs(S.R, item.f)[0]; if (x) openXeroUrl(LH.xeroUrl(S.R, x)); S.sel = item.f.id; renderPanel(); return; }
    if (item.type === 'finding' && col === 14 && item.f.srNos.length) { setTimeout(() => highlightLines(item.f), 0); return; }
    if (item.type === 'finding') { S.sel = item.f.id; renderPanel(); }
    else if (item.type === 'gl') { const n = (S.R.glNotes || {})[item.g.sr]; if (n) { S.sel = n.ids.split('; ')[0]; renderPanel(); } }
  }


  /* ---------------- Sr. No. links: highlight a finding's GL lines ---------------- */
  function highlightLines(f, only = false) {
    const srs = new Set(f.srNos); const lines = S.R.gl.filter((g) => srs.has(g.sr));
    if (!lines.length) { toast(`${f.id}: its GL lines are no longer in this review`); return; }
    if (lines.some((g) => !inPeriod(g.date))) { S.period = { start: S.R.fyStart, end: S.R.fyEnd }; periodOptions(S.R); }
    $('#q').value = ''; S.linked = only ? f.srNos.slice() : null; $('#fFlagged').checked = false; S.area = ''; $('#fArea').value = ''; $('#fSev').value = ''; $('#fStatus').value = ''; updateFilterCount();
    S.hl = { id: f.id, srs, count: lines.length };
    S.tab = 'gl'; document.querySelectorAll('#tabs button').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.t === 'gl')));
    renderSheet(lines[0].sr); S.sel = f.id; renderPanel();
    toast(`${f.id}: ${lines.length} GL line${lines.length === 1 ? '' : 's'} highlighted`);
  }
  function renderHlChip() {
    const c = $('#hlChip'); if (!S.hl || !S.R) { c.hidden = true; return; }
    c.hidden = false; c.innerHTML = `${esc(S.hl.id)} · ${S.hl.count} line${S.hl.count === 1 ? '' : 's'} highlighted <button class="lk" id="hlNext" title="Go to the next highlighted line">next</button><button id="hlClear" title="Clear highlight" aria-label="Clear highlight">×</button>`;
  }
  $('#hlChip').addEventListener('click', (e) => {
    if (e.target.id === 'hlClear') { S.hl = null; S.linked = null; updateFilterCount(); renderSheet(); }
    if (e.target.id === 'hlNext' && S.hl) { const list = S.shown.gl.filter((sr) => S.hl.srs.has(sr)); if (!list.length) return; S.hl.pos = ((S.hl.pos ?? 0) + 1) % list.length; if (S.tab !== 'gl') setTab('gl'); LH.sheetScrollTo('gl', S.shown.gl.indexOf(list[S.hl.pos]) + 1); }
  });

  /* ---------------- edits in the spreadsheet are saved into the review JSON ---------------- */
  const cellStr = (v) => (v == null ? '' : String(v).trim());
  const cellNum = (v) => { if (v == null || v === '') return 0; if (typeof v === 'number') return Math.round(v * 100) / 100; const n = parseFloat(String(v).replace(/[£,\s]/g, '').replace(/^\((.*)\)$/, '-$1')); return isNaN(n) ? 0 : Math.round(n * 100) / 100; };
  const cellRate = (v) => { if (v == null || v === '') return 0; if (typeof v === 'number') return v > 1 ? v / 100 : v; const n = parseFloat(String(v).replace('%', '')); return isNaN(n) ? 0 : n > 1 ? n / 100 : n; };
  const cellDate = (v) => LH.toDate(v);
  const blankRow = (r, from, to) => r.slice(from, to).every((v) => v == null || String(v).trim() === '');
  const YESNO = (v) => (/^y(es)?$/i.test(cellStr(v)) ? 'Yes' : '');
  async function onEdit(key, values) {
    const R = S.R; if (!R) return;
    let changed = 0, data = 0, statusMoved = 0; // data = ledger figures changed (Claude's findings may be out of date)
    if (key === 'gl') {
      R.flags = R.flags || {}; R.glUserNotes = R.glUserNotes || {}; R.glNotes = R.glNotes || {};
      const bySr = new Map(R.gl.map((g) => [g.sr, g])); const seen = new Set(); let max = R.gl.reduce((m, g) => Math.max(m, g.sr), 0);
      for (let i = 1; i < values.length; i++) {
        const r = values[i] || []; if (blankRow(r, 0, 23)) continue;
        const sr = parseInt(r[0], 10); let g = Number.isFinite(sr) && !seen.has(sr) ? bySr.get(sr) : null;
        const nv = { date: cellDate(r[1]), source: cellStr(r[2]), contact: cellStr(r[3]), description: cellStr(r[4]), reference: cellStr(r[5]), debit: cellNum(r[6]), credit: cellNum(r[7]), gross: cellNum(r[8]), vat: cellRate(r[9]), vatRate: cellRate(r[10]), vatRateName: cellStr(r[11]), accountCode: cellStr(r[12]), account: cellStr(r[13]), acctsGroup: cellStr(r[14]) || (g ? g.acctsGroup : 'Expense') };
        if (!g) { if (!nv.date && !nv.debit && !nv.credit) continue; g = { sr: ++max, accType: '', ed: 1, ...nv }; R.gl.push(g); bySr.set(g.sr, g); changed++; data++; seen.add(g.sr); }
        else {
          seen.add(g.sr);
          for (const k of Object.keys(nv)) { const a = g[k] ?? '', b = nv[k]; if (typeof b === 'number' ? Math.abs((+a || 0) - b) > 0.0001 : String(a) !== String(b)) { g[k] = b; g.ed = 1; changed++; data++; } }
        }
        // the six test flags (Yes / blank)
        const fl = LH.FLAG_COLS.map((_, c) => YESNO(r[15 + c])); const old = LH.FLAG_COLS.map((_, c) => (R.flags[g.sr] || [])[c] || '');
        if (fl.join('|') !== old.join('|')) { if (fl.some(Boolean)) R.flags[g.sr] = fl; else delete R.flags[g.sr]; changed++; }
        // Review Note: the reviewer's own text replaces the automatic one for that line
        const note = cellStr(r[22]); const auto = cellStr((R.glNotes[g.sr] || {}).note); const cur = R.glUserNotes[g.sr] != null ? R.glUserNotes[g.sr] : auto;
        if (note !== cur) { if (note === auto) delete R.glUserNotes[g.sr]; else R.glUserNotes[g.sr] = note; changed++; }
      }
      const gone = S.shown.gl.filter((sr) => !seen.has(sr)); // rows deleted in the sheet
      if (gone.length) { const gs = new Set(gone); R.gl = R.gl.filter((g) => !gs.has(g.sr)); gone.forEach((sr) => { delete R.flags[sr]; delete R.glUserNotes[sr]; }); changed += gone.length; data += gone.length; S.shown.gl = S.shown.gl.filter((sr) => !gs.has(sr)); }
    } else if (key === 'ar' || key === 'ap') {
      const isAr = key === 'ar'; const fk = key + 'Flags'; const items = [], flags = [];
      for (let i = 2; i < values.length; i++) { const r = values[i] || []; if (blankRow(r, 0, isAr ? 8 : 7)) continue;
        items.push(isAr ? { contact: cellStr(r[0]), invoiceDate: cellDate(r[1]), dueDate: cellDate(r[2]) || cellDate(r[1]), invoiceNumber: cellStr(r[3]), invoiceReference: cellStr(r[4]), total: cellNum(r[5]) }
          : { contact: cellStr(r[0]), invoiceDate: cellDate(r[1]), dueDate: cellDate(r[2]) || cellDate(r[1]), invoiceReference: cellStr(r[3]), total: cellNum(r[4]) });
        flags.push({ amt: YESNO(r[isAr ? 6 : 5]), ref: YESNO(r[isAr ? 7 : 6]) }); }
      const before = JSON.stringify([R[key], R[fk]]); const beforeData = JSON.stringify(R[key]);
      if (S.shown[key + 'All']) { R[key] = items; R[fk] = flags; }
      else { const idx = S.shown[key] || []; const keepI = R[key].map((_, i) => i).filter((i) => !idx.includes(i));
        R[fk] = [...keepI.map((i) => (R[fk] || [])[i] || {}), ...flags]; R[key] = [...keepI.map((i) => R[key][i]), ...items]; }
      if (JSON.stringify([R[key], R[fk]]) !== before) { changed = 1; if (JSON.stringify(R[key]) !== beforeData) data = 1; }
    } else if (key === 'findings') {
      const byId = new Map(R.findings.map((f) => [f.id, f]));
      for (let i = 1; i < values.length; i++) {
        const r = values[i] || []; const f = byId.get(cellStr(r[0])); if (!f) continue;
        const sev = ['High', 'Medium', 'Low'].find((x) => x.toLowerCase() === cellStr(r[1]).toLowerCase()); if (sev && sev !== f.severity) { f.severity = sev; changed++; }
        const cat = LH.CONFIG.review_categories.find((x) => x.toLowerCase() === cellStr(r[2]).toLowerCase()); if (cat && cat !== f.category) { f.category = cat; changed++; }
        const area = AREAS.find((x) => x.toLowerCase() === cellStr(r[3]).toLowerCase() || x.replace(/^\d+\.\s*/, '').toLowerCase() === cellStr(r[3]).toLowerCase()); if (area && area !== f.area) { f.area = area; changed++; }
        if (cellStr(r[4]) && cellStr(r[4]) !== cellStr(f.test)) { f.test = cellStr(r[4]); changed++; }
        const vt = cellStr(r[6]).toLowerCase(); const st = /^fix/.test(vt) ? 'Fixed' : /^decl|^dismiss/.test(vt) ? 'Declined' : /^park/.test(vt) ? 'Parked' : /^open|^re-?open/.test(vt) ? 'Open' : null;
        if (st && st !== findingStatus(f)) { LH.applyStatus(f, st); changed++; statusMoved++; }
        [['detail', 7], ['action', 8], ['contact', 10], ['account', 11]].forEach(([k, c]) => { const v = cellStr(r[c]); if (v !== cellStr(f[k])) { f[k] = v; changed++; } });
        let note = cellStr(r[9]); if (f.note && note.startsWith(f.note)) note = note.slice(f.note.length).replace(/^\s*\|\s*/, ''); if (note !== cellStr(f.reviewerNote)) { f.reviewerNote = note; changed++; }
        const amt = r[12] === '' || r[12] == null ? null : cellNum(r[12]); if ((amt ?? null) !== (f.amount ?? null) && !(amt != null && f.amount != null && Math.abs(amt - f.amount) < 0.005)) { f.amount = amt; changed++; }
        const srs = cellStr(r[14]).split(/[;,\s]+/).map((x) => parseInt(x, 10)).filter(Number.isFinite); if (srs.join(';') !== f.srNos.slice(0, 200).join(';')) { f.srNos = srs; f.lineCount = srs.length; changed++; }
      }
    } else if (key === 'summary') { toast('The Summary sheet is calculated from the review – edits there are not saved'); return; }
    if (!changed) return;
    if (data) R.edited = { at: new Date().toISOString(), count: ((R.edited && R.edited.count) || 0) + data };
    if (key === 'findings') LH.finaliseFindings(R);
    await LH.store.save(R); S.list = await LH.store.list();
    if (key === 'findings') { renderHealth(); renderTiles(); renderPanel(); if (statusMoved) setTimeout(renderSheet, 50); }
    renderEditBar(); renderTop();
    toast(key === 'findings' ? (statusMoved ? 'Status updated – score updated' : 'Finding changes saved – score updated') : `Saved ${key.toUpperCase()} changes`);
  }
  function renderEditBar() {
    $('#claudeBtn').textContent = S.R && S.R.edited ? 'Send edited ledger to Claude' : 'Send to Claude again';
    const b = $('#editBar'); const e = S.R && S.R.edited; if (!e) { b.hidden = true; return; }
    b.hidden = false; $('#editText').textContent = `Ledger data edited here (${e.count} change${e.count === 1 ? '' : 's'}, saved ${new Date(e.at).toLocaleString('en-GB')}). Findings and scores still reflect the data before the edits – send the edited ledger to Claude to review it again.`;
  }
  $('#rerunBtn').addEventListener('click', () => resend());
  // Edited here: the edited ledger goes back. Otherwise ask for the new ledger data (Xero or a fresh export) - the saved lines are already reviewed.
  $('#claudeBtn').addEventListener('click', () => { const R = S.R; if (!R) return; if (R.edited) resend(); else if (R.xero) openXero(R); else openUpload(R); });
  async function resend() {
    if (!S.R) return; LH.sheetFlush();
    if (!S.cfg.claudeEnabled) { toast(`Claude is not set up for ${S.cfg.user || 'this login'} yet`); return; }
    const R = S.R; const file = LH.workbookFile(R);
    const e = LH.earlierReview(S.list, R.client, R.fyStart, R.fyEnd);
    await sendToClaude([file], { kinds: '["all"]', previousId: e ? e.id : '', keep: true, client: R.client, fyStart: R.fyStart, fyEnd: R.fyEnd, note: `This is the Ledger Health reviewed workbook for ${R.client}, sent again${R.edited ? ' after the reviewer edited the ledger' : ''}. Take the ledger lines from the gl sheet; its flag, Finding IDs and Review Note columns and the Review Findings sheet are from the earlier review, not ledger data; ar and ap sheets have the open items.` });
  }

  /* ---------------- finding panel ---------------- */
  const XLOGO = '<svg class="xlogo" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="12" fill="#13B5EA"/><path d="M7.6 7.6l8.8 8.8M16.4 7.6l-8.8 8.8" stroke="#fff" stroke-width="2.3" stroke-linecap="round"/></svg>';
  function xeroPanel(f) {
    const R = S.R; if (!R || !R.xero) return '';
    const refs = LH.xeroRefs(R, f); if (!refs.length) return '';
    const label = (ref) => { const g = R.gl.find((x) => (LH.xeroLine(R, x.sr) || [])[1] === ref[1]); return `${LH.XERO_LABEL[ref[0]]}${g && g.reference ? ' ' + g.reference.split(' · ')[0] : g && g.contact ? ' · ' + g.contact : ''}`; };
    return `<div class="xlinks">${refs.map((ref) => `<a href="${esc(LH.xeroUrl(R, ref))}" target="_blank" rel="noopener">${XLOGO}Open ${esc(label(ref))} in Xero ↗</a>`).join('')}</div>
      <p class="fine" style="margin:4px 0 10px">${R.xero.shortCode ? '' : `Make sure <b>${esc(R.xero.orgName)}</b> is the organisation open in Xero first.`}</p>`;
  }
  // minimised: a thin strip on the right that stays put while cells are selected, until it is opened again (remembered)
  const minKey = 'lh:panelMin'; try { S.panelMin = localStorage.getItem(minKey) === '1'; } catch {}
  function setPanelMin(on) { S.panelMin = on; try { localStorage.setItem(minKey, on ? '1' : '0'); } catch {} renderPanel(); }
  function renderPanel() {
    const p = $('#panel'); const f = S.R && S.sel ? S.R.findings.find((x) => x.id === S.sel) : null;
    const min = !!(S.panelMin && S.R); p.classList.toggle('min', min);
    if (min) { p.hidden = S.view !== 'company'; p.innerHTML = `<button id="pMax" title="Open the finding panel" aria-label="Open the finding panel"><span aria-hidden="true">‹</span><b>${f ? `Finding ${esc(f.id)}` : 'Finding details'}</b></button>`; return; }
    if (!f) { p.hidden = true; return; } p.hidden = false;
    const st = findingStatus(f);
    p.innerHTML = `<header><h3>Finding ${esc(f.id)}</h3><span class="phead"><button class="btn small" id="pMin" title="Keep this panel minimised while you work in the sheet">Minimise ›</button><button class="x" id="pClose" aria-label="Close">×</button></span></header>
      <span class="pill ${esc(f.severity)}">${esc(f.severity)}</span>
      <h4>${esc(f.test)}</h4><p class="who">${esc(f.contact || f.account || '')}</p>
      <div class="stats"><div><span>Amount</span><b>${esc(gbp(f.amount))}</b></div><div><span>Affected GL lines</span><b>${esc(f.lineCount || f.srNos.length)}</b></div></div>
      <dl><dt>Area · Category</dt><dd>${esc(f.area)} · ${esc(f.category)}</dd>${f.account ? `<dt>Account</dt><dd>${esc(f.account)}</dd>` : ''}${f.date ? `<dt>Date</dt><dd>${esc(ukd(f.date))}</dd>` : ''}
      ${f.addedOn ? `<dt>First raised</dt><dd>${esc(ukd(f.addedOn))}${S.R.continued && S.R.continued.added.includes(f.id) ? ' <span class="verdict">New in this review</span>' : ''}</dd>` : ''}<dt>Detail</dt><dd>${esc(f.detail)}</dd>${f.note ? `<dt>Claude's note</dt><dd>${esc(f.note)}</dd>` : ''}<dt>Status</dt><dd><span class="verdict">${esc(st)}</span> ${f.source === 'claude' ? '<span class="verdict">Found by Claude</span>' : `<span class="verdict">Standard test${f.verdict !== 'Unreviewed' ? ' · Claude: ' + esc(f.verdict) : ''}</span>`}${f.carried ? ' <span class="verdict">carried from last review</span>' : ''}</dd></dl>
      ${xeroPanel(f)}
      <dt style="font-size:12px;color:var(--mute)">Suggested action</dt><div class="suggest">${esc(f.action)}</div>
      <h4 style="font-size:14px">Reviewer actions</h4>
      <div class="acts">${st === 'Open' ? '<button class="btn ok" data-s="Fixed">✓ Fixed</button><button class="btn no" data-s="Declined">✕ Decline</button><button class="btn park" data-s="Parked" title="Skip this finding for the next 30 days">⏸ Park 30 days</button>'
        : `<span class="verdict st-${esc(st)}">${st === 'Fixed' ? '✓ Fixed' : st === 'Parked' ? `⏸ Parked until ${esc(ukd(f.parkedUntil))}` : '✕ Declined'}</span><button class="btn small" data-s="Open">Undo – back to open</button>`}</div>
      <div class="acts" style="margin-top:12px">${f.srNos.length ? `<button class="btn small" id="pLines">Highlight the ${f.srNos.length} linked GL line${f.srNos.length === 1 ? '' : 's'}</button><button class="btn small" id="pOnly">Show only these</button>` : ''}<button class="btn small" id="pCopy">Copy for Claude</button></div>
      ${f.changedLines ? `<div class="info"><b>Lines changed since the last review</b><div class="mono">${esc(f.changedLines.slice(0, 30).map((g) => `${ukd(g.date)}  ${g.contact || g.description}  ${gbp(g.net)}  ${g.account}`).join('\n'))}</div></div>` : ''}
      <div class="info">Fixed, declined and parked findings are filtered out of the sheet and no longer count in the score – see them with the filter on the Status heading. A parked finding comes back as Open after 30 days. Notes can be typed in the sheet's Reviewer note column.</div>`;
  }
  $('#panel').addEventListener('click', async (e) => {
    if (e.target.closest('#pMin')) { setPanelMin(true); return; }
    if (e.target.closest('#pMax')) { if (!S.sel) { const v = visibleFindings()[0]; S.sel = v ? v.id : null; } setPanelMin(false); return; }
    const f = S.R.findings.find((x) => x.id === S.sel); if (!f) return;
    if (e.target.closest('#pClose')) { S.sel = null; renderPanel(); return; }
    const sb = e.target.closest('[data-s]'); if (sb) { const st = sb.dataset.s; await setStatus(f, st); toast(st === 'Open' ? `${f.id} is open again` : st === 'Fixed' ? `${f.id} marked Fixed – score updated` : st === 'Parked' ? `${f.id} parked – it comes back as Open on ${ukd(f.parkedUntil)}` : `${f.id} marked Declined – no longer counted in the score`); return; }
    if (e.target.closest('#pNoteBtn')) { const t = $('#pNote'); t.hidden = false; t.focus(); return; }
    if (e.target.closest('#pLines')) { highlightLines(f); return; }
    if (e.target.closest('#pOnly')) { highlightLines(f, true); toast('Showing only the linked GL lines – clear the highlight to see all'); return; }
    if (e.target.closest('#pCopy')) { const lines = S.R.gl.filter((g) => f.srNos.includes(g.sr)).slice(0, 40).map((g) => [g.sr, g.date, g.source, g.contact, g.description, g.reference, g.debit, g.credit, g.vat, g.account].join(' | '));
      const text = `Ledger review finding for ${S.R.client} (FY ${S.R.fyStart} to ${S.R.fyEnd}).\n${f.id} [${f.severity}] ${f.test} – ${f.area} / ${f.category}\nDetail: ${f.detail}\nSuggested action: ${f.action}\nGL lines:\n${lines.join('\n')}\n\nAs a UK bookkeeping reviewer, explain why this matters, what to check, and the exact fix in Xero.`;
      try { await navigator.clipboard.writeText(text); toast('Copied – paste it into Claude'); } catch { toast('Could not copy'); } }
  });
  $('#panel').addEventListener('change', async (e) => { if (e.target.id === 'pNote') { const f = S.R.findings.find((x) => x.id === S.sel); f.reviewerNote = e.target.value; await save(false); toast('Note saved'); } });
  async function save(rerender = true) { LH.finaliseFindings(S.R); await LH.store.save(S.R); S.list = await LH.store.list(); if (rerender) { renderTop(); renderHealth(); renderTiles(); renderSheet(); renderPanel(); } }

  const lastKey = () => (S.cfg.user && S.cfg.primary === false ? 'lh:last:' + S.cfg.user : 'lh:last');
  /* ---------------- open a review ---------------- */
  async function openReview(id) {
    const r = await LH.store.get(id); if (!r) return;
    S.R = r; S.sel = null; S.linked = null; S.hl = null; S.area = ''; $('#fArea').value = ''; $('#fStatus').value = ''; updateFilterCount(); S.period = { start: r.fyStart, end: r.fyEnd };
    try { localStorage.setItem(lastKey(), id); } catch {}
    setView('company'); if (location.hash !== '#r=' + id) history.pushState(null, '', '#r=' + id);
    hideWaiting(); renderAll();
  }

  /* ---------------- overview: every company's latest review on one page ---------------- */
  // Each company's card comes from the list entries (no full review download); entries saved before v1.5 have no
  // severity counts, so those companies' latest reviews are read once in the background to fill them in.
  const byCompany = () => { const m = new Map(); S.list.forEach((e) => { if (!e.client) return; (m.get(e.client) || m.set(e.client, []).get(e.client)).push(e); }); m.forEach((l) => l.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')))); return m; };
  const latestFor = (client) => (byCompany().get(client) || [])[0];
  // Entries saved before v1.5 lack the area scores: those companies' latest reviews are read once in the background.
  // The same goes for an entry whose parked finding has come back since it was saved.
  const sevCache = new Map(); let sevLoading = false;
  const parkOver = (e) => !!e.parkedUntil && e.parkedUntil <= LH.isoDay();
  const wholeEntry = (e) => ({ ...e, score: LH.wholeScore(e.score, e.open), areas: e.areas && e.areas.map(([s, n]) => [LH.wholeScore(s, n), n]) });
  async function fillSeverities(entries) {
    if (sevLoading) return; const need = entries.filter((e) => (!e.areas || parkOver(e)) && !sevCache.has(e.id)); if (!need.length) return;
    sevLoading = true;
    for (const e of need) { try { const r = await LH.store.get(e.id); const sc = r ? LH.score(r.findings || []) : null; sevCache.set(e.id, sc ? { score: sc.overall, open: sc.open, areas: sc.areas.map((x) => [x.score, x.findings]), source: r.xero ? 'xero' : 'files' } : {}); } catch { sevCache.set(e.id, {}); } }
    sevLoading = false; if (S.view === 'overview') renderOverview();
  }
  function setView(v) {
    document.documentElement.classList.remove('boot-ov', 'boot-co'); S.view = v; document.body.classList.toggle('ov', v === 'overview');
    $('#overview').hidden = v !== 'overview'; $('#crumb').hidden = v !== 'company';
    $('#healthCard').hidden = v !== 'company'; document.querySelector('.card.work').hidden = v !== 'company';
    if (v !== 'company') $('#panel').hidden = true;
  }
  function goOverview(push = true) {
    $('#waiting').hidden = true; S.watching = null; setView('overview');
    if (push && location.hash) history.pushState(null, '', location.pathname + location.search);
    renderTop(); renderJobChip(); window.scrollTo(0, 0);
  }
  // list view: one row per company; columns = Books Health and the 7 score areas; click a heading to sort
  const OV = { sort: 'score', dir: 1 };
  const ovCols = () => [['client', 'Company'], ['score', 'Books Health'], ...AREAS.map((a, i) => ['a' + i, a.replace(/^\d+\.\s*/, '')]), ['date', 'Last reviewed']];
  const ovVal = (c, k) => k === 'client' ? c.client.toLowerCase() : k === 'date' ? String(c.e.createdAt || '') : k === 'score' ? Math.round(c.e.score) : k[0] === 'a' ? ((c.e.areas || [])[+k.slice(1)] || [101])[0] : 0;
  const cell = (score, n) => score == null ? '<td class="ov-a"><span class="fine">…</span></td>'
    : `<td class="ov-a"><b style="color:${barColour(score)}">${score}</b><small> /100</small><span class="ov-f"${n ? ` style="color:${barColour(score)}"` : ''}>${n} finding${n === 1 ? '' : 's'}</span></td>`;
  function renderOverview() {
    const groups = byCompany(); const live = S.jobs.filter((j) => !j.failed);
    const rows = [...groups.entries()].map(([client, list]) => { const e = list[0]; return { client, e: wholeEntry({ ...e, ...(e.areas && !parkOver(e) ? {} : sevCache.get(e.id) || {}) }), reviews: list.length, job: live.find((j) => j.client === client) }; });
    fillSeverities(rows.map((c) => c.e));
    $('#ovHead').innerHTML = '<tr>' + ovCols().map(([k, t]) => `<th class="${k === 'client' ? 'ov-name' : ''}" data-k="${k}" aria-sort="${OV.sort === k ? (OV.dir > 0 ? 'ascending' : 'descending') : 'none'}"><button>${esc(t)}${OV.sort === k ? (OV.dir > 0 ? ' ▲' : ' ▼') : ''}</button></th>`).join('') + '</tr>';
    const q = $('#ovQ').value.trim().toLowerCase();
    const shown = rows.filter((c) => !q || c.client.toLowerCase().includes(q)).sort((a, b) => { const x = ovVal(a, OV.sort), y = ovVal(b, OV.sort); return (x < y ? -1 : x > y ? 1 : 0) * OV.dir || a.client.localeCompare(b.client, 'en-GB'); });
    const pending = live.filter((j) => j.client && !groups.has(j.client)).map((j) => `<tr class="pending"><td class="ov-name"><b>${esc(j.client)}</b><span class="ov-job"><span class="spin"></span>First review in progress…</span></td><td colspan="${AREAS.length + 2}"></td></tr>`);
    $('#ovGrid').innerHTML = pending.join('') + shown.map((c) => {
      const e = c.e; const sc = Math.round(e.score); const [cls, txt] = band(sc);
      return `<tr data-id="${esc(e.id)}" tabindex="0" aria-label="Open ${esc(c.client)}">
        <td class="ov-name"><b>${esc(c.client)}</b>${e.source === 'xero' || /^Xero/.test(e.fileName || '') ? ' <span class="ov-src">Xero</span>' : ''}${c.job ? '<span class="ov-job"><span class="spin"></span>Agent is reviewing a new ledger…</span>' : ''}</td>
        <td class="ov-score"><b style="color:${band(sc)[2]}">${sc}</b><small> /100</small><span class="badge ${cls}">${txt}</span><span class="ov-f">${e.open} open finding${e.open === 1 ? '' : 's'}</span></td>
        ${AREAS.map((_, i) => { const a = (e.areas || [])[i]; return cell(a ? a[0] : null, a ? a[1] : 0); }).join('')}
        <td class="ov-date">${ukd(e.createdAt)}<span class="ov-f">${e.fyStart ? `FY ${ukd(e.fyStart)} – ${ukd(e.fyEnd)}` : ''}</span></td>
      </tr>`;
    }).join('');
    if (!shown.length && !pending.length && rows.length) $('#ovGrid').innerHTML = `<tr><td colspan="${AREAS.length + 3}" class="fine" style="padding:16px">No company matches the search.</td></tr>`;
    const any = rows.length || pending.length;
    $('#ovLoading').hidden = true; $('#ovEmpty').hidden = !!any; document.querySelector('.ov-list').hidden = !any;
    $('#ovSub').textContent = rows.length ? `${rows.length} compan${rows.length === 1 ? 'y' : 'ies'} · latest review of each · click a company to open it` : 'Nothing reviewed yet';
  }
  $('#ovHead').addEventListener('click', (e) => { const th = e.target.closest('th[data-k]'); if (!th) return; const k = th.dataset.k; if (OV.sort === k) OV.dir = -OV.dir; else { OV.sort = k; OV.dir = k === 'date' ? -1 : 1; } renderOverview(); });
  $('#ovGrid').addEventListener('click', (e) => { const r = e.target.closest('tr[data-id]'); if (r) openReview(r.dataset.id); });
  $('#ovGrid').addEventListener('keydown', (e) => { const r = e.target.closest('tr[data-id]'); if (r && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); openReview(r.dataset.id); } });
  $('#ovQ').addEventListener('input', renderOverview);
  $('#backOv').addEventListener('click', () => goOverview());
  $('#ovUpload').addEventListener('click', () => $('#uploadBtn').click()); $('#ovDemo').addEventListener('click', () => $('#demoBtn').click());
  window.addEventListener('popstate', async () => {
    const m = /^#r=([\w-]+)$/.exec(location.hash);
    if (m && S.list.some((x) => x.id === m[1])) { if (!(S.view === 'company' && S.R && S.R.id === m[1])) await openReview(m[1]); } else goOverview(false);
  });

  /* ---------------- upload: the files go to Claude exactly as exported ---------------- */
  function pickFile(accept, cb, multiple = false) { const i = document.createElement('input'); i.type = 'file'; i.accept = accept; i.multiple = multiple; i.onchange = () => i.files.length && cb(multiple ? [...i.files] : i.files[0]); i.click(); }
  const maxMb = () => S.cfg.maxMb || 5.5;
  /* Period to review (whole year, a quarter or a month) and the earlier review the run continues – used by both forms */
  const monYear = (d) => d.toLocaleDateString('en-GB', { month: 'short', year: 'numeric', timeZone: 'UTC' });
  function fillPeriods(p) {
    const s = $(`#${p}Start`).value, e = $(`#${p}End`).value, sel = $(`#${p}Period`), was = sel.value; const months = [];
    if (s && e && s < e) for (let a = s; a <= e && months.length < 24;) { const d = new Date(a + 'T00:00:00Z'); const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).toISOString().slice(0, 10); months.push([a, last < e ? last : e, monYear(d)]); a = new Date(Date.parse(last) + 864e5).toISOString().slice(0, 10); }
    const opt = (a, b, t) => `<option value="${a}|${b}">${esc(t)}</option>`; const q = [];
    for (let i = 0; i < months.length; i += 3) { const l = months.slice(i, i + 3); q.push(opt(l[0][0], l[l.length - 1][1], `Quarter ${i / 3 + 1}: ${l[0][2]} – ${l[l.length - 1][2]}`)); }
    sel.innerHTML = '<option value="">Whole year</option>' + (months.length > 1 ? `<optgroup label="Quarter">${q.join('')}</optgroup><optgroup label="Month">${months.map((m) => opt(...m)).join('')}</optgroup>` : '');
    sel.value = [...sel.options].some((o) => o.value === was) ? was : ''; sel.disabled = months.length < 2; sel.title = sel.disabled ? 'Enter the financial year first' : '';
  }
  const formClient = (p) => (p === 'x' ? (XC.orgs.find((o) => o.id === $('#xClient').value) || {}).name || '' : $('#upClient').value.trim());
  const formEarlier = (p) => LH.earlierReview(S.list, formClient(p), $(`#${p}Start`).value, $(`#${p}End`).value);
  function renderKeep(p) {
    const e = formEarlier(p); $(`#${p}KeepBox`).hidden = !e; if (!e) return;
    $(`#${p}KeepText`).innerHTML = `<b>Keep the points already raised</b> in the review of ${ukd(e.createdAt)} (${e.open} open). They stay as they are, and only new points are added, with the next IDs. Untick to start a separate review from F0001.`;
  }
  const refreshForm = (p) => { fillPeriods(p); renderKeep(p); };
  const runOptions = (p) => { const [a, b] = ($(`#${p}Period`).value || '|').split('|'); const keep = $(`#${p}Keep`).checked; const e = keep ? formEarlier(p) : null; return { periodStart: a, periodEnd: b, keep, previousId: e ? e.id : '' }; };
  ['up', 'x'].forEach((p) => ['Start', 'End'].forEach((k) => $(`#${p}${k}`).addEventListener('change', () => refreshForm(p))));
  $('#upClient').addEventListener('input', () => renderKeep('up'));
  const openUpload = (R) => {
    const again = R && R.gl ? R : null; $('#upKeep').checked = true; $('#upClient').value = again ? again.client : ''; $('#upClient').dataset.auto = again ? '0' : '1'; $('#upStart').value = again ? again.fyStart : ''; $('#upEnd').value = again ? again.fyEnd : ''; $('#upPeriod').value = '';
    $('#upClients').innerHTML = [...byCompany().keys()].map((c) => `<option value="${esc(c)}"></option>`).join(''); refreshForm('up');
 S.upload = null; $('#upInfo').hidden = true; $('#upRun').disabled = true; $('#upNote').value = ''; $('#upWarn').hidden = true; $('#file').value = ''; $('#upMax').textContent = maxMb(); renderUpload(); $('#uploadModal').hidden = false; };
  $('#uploadBtn').addEventListener('click', () => openUpload()); $('#emptyUpload').addEventListener('click', () => openUpload());
  $('#pickFile').addEventListener('click', () => { S.upKind = ''; $('#file').click(); });
  $('#file').addEventListener('change', (e) => { const fs = [...e.target.files]; e.target.value = ''; if (fs.length) chooseFiles(fs, S.upKind); });
  const drop = $('#drop');
  ['dragenter', 'dragover'].forEach((t) => drop.addEventListener(t, (e) => { e.preventDefault(); drop.classList.add('over'); }));
  ['dragleave', 'drop'].forEach((t) => drop.addEventListener(t, (e) => { e.preventDefault(); drop.classList.remove('over'); }));
  drop.addEventListener('drop', (e) => e.dataTransfer.files.length && chooseFiles([...e.dataTransfer.files]));
  const kb = (n) => (n > 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB');
  // what each file is: sent with the upload, so Claude knows which report it is reading
  const KINDS = [['gl', 'General ledger (GL)', 'Account Transactions for the whole period. Needed.'], ['ap', 'Unpaid bills (AP)', 'Aged Payables Detail as at the period end.'], ['ar', 'Unpaid invoices (AR)', 'Aged Receivables Detail as at the same date.'], ['all', 'One file with everything', 'An Excel file with GL, AP and AR as sheets.'], ['other', 'Other', 'For example a chart of accounts.']];
  const IMAGE = /\.(png|jpe?g|webp|gif|bmp|tiff?|heic|heif)$/i, OK_FILE = /\.(xlsx|xlsm|xls|csv|tsv|txt|pdf|png|jpe?g|webp|gif|bmp|tiff?|heic|heif)$/i;
  function guessKind(name, have) {
    const n = ' ' + name.replace(/\.[^.]+$/, '').replace(/[^a-z0-9]+/gi, ' ').toLowerCase() + ' ';
    if (/processing|template|ledger review/.test(n)) return 'all';
    if (/ aged pay| payables? | creditors? | bills? | ap /.test(n)) return 'ap';
    if (/ aged rec| receivables? | debtors? | invoices? | ar /.test(n)) return 'ar';
    if (/ chart of acc| coa | trial bal/.test(n)) return 'other';
    if (/ account trans| ledger | gl | transactions? | nominal /.test(n)) return 'gl';
    if (/\.xls[xm]?$/i.test(name)) return have.some((k) => k === 'gl' || k === 'all') ? 'other' : 'all';
    return 'gl';
  }
  // phone photos are 3-5 MB each: send a smaller copy that is still sharp enough to read
  async function shrinkImage(f) {
    if (!/\.(png|jpe?g|webp|bmp)$/i.test(f.name) || f.size < 700 * 1024) return f;
    try {
      const b = await createImageBitmap(f), k = Math.min(1, 1800 / Math.min(b.width, b.height)); const c = document.createElement('canvas'); c.width = Math.round(b.width * k); c.height = Math.round(b.height * k);
      const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(b, 0, 0, c.width, c.height);
      const out = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.85)); return out && out.size < f.size ? new File([out], f.name.replace(/\.[^.]+$/, '.jpg'), { type: 'image/jpeg' }) : f;
    } catch (e) { return f; }
  }
  async function chooseFiles(files, kind) {
    const up = S.upload = S.upload || { items: [] }; const bad = files.filter((f) => !OK_FILE.test(f.name));
    if (bad.length) toast(`${bad.map((f) => f.name).join(', ')}: use Excel, CSV, PDF or an image`, 6000);
    $('#upRun').disabled = true;
    for (const f of files.filter((x) => OK_FILE.test(x.name)).sort((a, b) => a.name.localeCompare(b.name, 'en-GB', { numeric: true }))) {
      const key = f.name + '|' + f.size; if (up.items.some((x) => x.key === key)) continue;
      const it = { key, file: f, kind: kind || guessKind(f.name, up.items.map((x) => x.kind)) }; up.items.push(it); it.file = await shrinkImage(f);
    }
    if (S.upload === up) renderUpload();
  }
  function renderUpload() {
    const items = (S.upload && S.upload.items) || [], total = items.reduce((n, x) => n + x.file.size, 0), has = (k) => items.some((x) => x.kind === k);
    $('#upSlots').innerHTML = KINDS.filter(([k]) => k !== 'other' || has(k)).map(([k, t, h]) => `<section class="slot${has(k) ? ' has' : ''}${k === 'other' ? ' wide' : ''}" data-slot="${k}"><header><b>${t}</b><button class="link" data-add="${k}" aria-label="Add files to ${t}">Add</button></header><p>${h}</p>${has(k) ? `<ul class="filelist">${items.map((x, i) => (x.kind !== k ? '' : `<li><span title="${esc(x.file.name)}">${esc(x.file.name)}</span><small>${kb(x.file.size)}</small><select data-kind="${i}" aria-label="What ${esc(x.file.name)} is">${KINDS.map(([v, l]) => `<option value="${v}"${v === k ? ' selected' : ''}>${l}</option>`).join('')}</select><button class="link" data-rm="${i}">Remove</button></li>`)).join('')}</ul>` : ''}</section>`).join('');
    const named = items.find((x) => !IMAGE.test(x.file.name) && (x.kind === 'gl' || x.kind === 'all'));
    if (!$('#upClient').value.trim() || $('#upClient').dataset.auto === '1') { $('#upClient').value = named ? guessClient(named.file.name) : ''; $('#upClient').dataset.auto = '1'; }
    renderKeep('up');
    const main = has('gl') || has('all'), big = total > maxMb() * 1024 * 1024, warn = [];
    if (items.length && !main) warn.push('Add the general ledger too – the review cannot run without it.');
    if (main && !has('all') && !(has('ap') && has('ar'))) warn.push(`No ${[!has('ap') && 'unpaid bills (AP)', !has('ar') && 'unpaid invoices (AR)'].filter(Boolean).join(' or ')} file yet. You can still send it, but the checks that need it only run if it is a sheet in the ledger file.`);
    if (big) warn.push(`These files are ${kb(total)} – the limit is ${maxMb()} MB. Save spreadsheets as .xlsx (smaller than .csv), or use an Excel or PDF export instead of photos.`);
    if (!S.cfg.claudeEnabled) warn.push(`Claude is not set up for ${S.cfg.user || 'this login'} yet – the site owner needs to add this login’s scheduled-task token (${S.cfg.keyName || 'ROUTINE_TOKEN_…'}) and Fire URL in the site’s environment variables.`);
    $('#upWarn').hidden = !warn.length; $('#upWarn').textContent = warn.join(' ');
    $('#upInfo').hidden = !items.length; $('#upRun').disabled = !main || big || !S.cfg.claudeEnabled;
  }
  const slots = $('#upSlots'), slotOf = (e) => e.target.closest('[data-slot]');
  slots.addEventListener('click', (e) => {
    const add = e.target.closest('[data-add]'), rm = e.target.closest('[data-rm]');
    if (add) { S.upKind = add.dataset.add; $('#file').click(); } else if (rm && S.upload) { S.upload.items.splice(+rm.dataset.rm, 1); renderUpload(); }
  });
  slots.addEventListener('change', (e) => { const i = e.target.dataset.kind; if (i === undefined || !S.upload) return; S.upload.items[+i].kind = e.target.value; renderUpload(); });
  ['dragenter', 'dragover'].forEach((t) => slots.addEventListener(t, (e) => { e.preventDefault(); const s = slotOf(e); if (s) s.classList.add('over'); }));
  ['dragleave', 'drop'].forEach((t) => slots.addEventListener(t, (e) => { e.preventDefault(); const s = slotOf(e); if (s) s.classList.remove('over'); }));
  slots.addEventListener('drop', (e) => { const s = slotOf(e); if (e.dataTransfer.files.length) chooseFiles([...e.dataTransfer.files], s ? s.dataset.slot : ''); });
  $('#upClient').addEventListener('input', () => { $('#upClient').dataset.auto = '0'; });
  const guessClient = (name) => name.replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' ').replace(/\b(gl|general ledger|account transactions|ledger|export|fy\d*|\d{4}|transactions?)\b/gi, '').replace(/\s+/g, ' ').trim() || '';
  $('#upRun').addEventListener('click', async () => {
    if (!S.upload || !S.upload.items.length) return;
    const s = $('#upStart').value, e = $('#upEnd').value; if (s && e && s > e) { toast('The financial year start is after its end'); return; }
    $('#upRun').disabled = true; $('#upRun').textContent = 'Sending…';
    const ok = await sendToClaude(S.upload.items.map((x) => x.file), { ...runOptions('up'), kinds: JSON.stringify(S.upload.items.map((x) => x.kind)), client: $('#upClient').value.trim(), fyStart: s, fyEnd: e, note: $('#upNote').value.trim() });
    $('#upRun').textContent = 'Send to Agent'; $('#upRun').disabled = false;
    if (ok) $('#uploadModal').hidden = true;
  });
  $('#demoBtn').addEventListener('click', async () => {
    const res = await fetch('demo/Demo-Trading-Ltd-GL.xlsx'); const blob = await res.blob();
    openUpload(); await chooseFiles([new File([blob], 'Demo-Trading-Ltd-GL.xlsx')], 'all'); $('#upClient').value = 'Demo Trading Ltd (demo data)'; $('#upClient').dataset.auto = '0';
  });

  /* ---------------- delete a company: every review of it, with its data ---------------- */
  function askDeleteCompany(client) {
    const ms = S.list.filter((m) => m.client === client && !m.shared); if (!ms.length) return;
    $('#coName').textContent = client; $('#coGo').dataset.client = client; $('#coGo').disabled = false; $('#coGo').textContent = ms.length === 1 ? 'Delete the review' : `Delete ${ms.length} reviews`;
    $('#coList').innerHTML = ms.map((m) => `<li><span>FY ${esc(ukd(m.fyStart))} – ${esc(ukd(m.fyEnd))}</span><small>Reviewed ${esc(ukd(m.createdAt))} · ${(+m.lines || 0).toLocaleString('en-GB')} lines</small></li>`).join('');
    $('#coModal').hidden = false; $('#coCancel').focus();
  }
  $('#coGo').addEventListener('click', async () => {
    const b = $('#coGo'), client = b.dataset.client; b.disabled = true; b.textContent = 'Deleting…';
    try {
      if (S.R && S.R.client === client) LH.sheetFlush();
      const n = await LH.store.removeCompany(client);
      S.jobs = S.jobs.filter((j) => !(j.failed && j.client === client)); saveJobs(); S.list = await LH.store.list();
      if (S.R && S.R.client === client) { S.R = null; goOverview(); } else renderTop();
      $('#coModal').hidden = true; toast(`${client} deleted (${n} review${n === 1 ? '' : 's'})`);
    } catch (err) { $('#coModal').hidden = true; toast(`Nothing was deleted: ${err.message}`, 8000); }
  });

  /* ---------------- delete data for a period (or the whole review) ---------------- */
  const inRange = (d, a, b) => !!d && (!a || d >= a) && (!b || d <= b);
  function openDelete() {
    const R = S.R; const st = new Date(R.fyStart + 'T00:00:00'); const opts = [['', 'Choose…'], [`${R.fyStart}|${R.fyEnd}`, 'Whole financial year']];
    for (let q = 0; q < 4; q++) { const a = new Date(st.getFullYear(), st.getMonth() + q * 3, 1), b = new Date(st.getFullYear(), st.getMonth() + q * 3 + 3, 0); opts.push([`${iso(a)}|${iso(b)}`, `Q${q + 1}: ${MON[a.getMonth()]}–${MON[b.getMonth()]} ${b.getFullYear()}`]); }
    for (let m = 0; m < 12; m++) { const a = new Date(st.getFullYear(), st.getMonth() + m, 1), b = new Date(st.getFullYear(), st.getMonth() + m + 1, 0); opts.push([`${iso(a)}|${iso(b)}`, `${MON[a.getMonth()]} ${a.getFullYear()}`]); }
    const dates = R.gl.map((g) => g.date).filter(Boolean).sort();
    if (dates.length && dates[0] < R.fyStart) opts.push([`${dates[0]}|${iso(new Date(st.getFullYear(), st.getMonth(), 0))}`, 'Everything before the financial year']);
    $('#delPick').innerHTML = opts.map(([v, t]) => `<option value="${v}">${esc(t)}</option>`).join('');
    $('#delFrom').value = S.period.start !== R.fyStart || S.period.end !== R.fyEnd ? S.period.start : ''; $('#delTo').value = $('#delFrom').value ? S.period.end : '';
    document.querySelector('input[name=delMode][value=period]').checked = true; $('#delRvName').textContent = `${R.client} (reviewed ${ukd(R.createdAt)})`;
    delMode(); delCounts(); $('#delModal').hidden = false;
  }
  function delMode() { const m = document.querySelector('input[name=delMode]:checked').value; $('#delPeriod').hidden = m !== 'period'; $('#delReview').hidden = m !== 'review'; delCounts(); }
  function delCounts() {
    const R = S.R; if (!R) return; const a = $('#delFrom').value, b = $('#delTo').value;
    const n = { gl: a || b ? R.gl.filter((g) => inRange(g.date, a, b)).length : 0, ar: a || b ? R.ar.filter((x) => inRange(x.invoiceDate, a, b)).length : 0, ap: a || b ? R.ap.filter((x) => inRange(x.invoiceDate, a, b)).length : 0 };
    $('#delGlN').textContent = n.gl.toLocaleString('en-GB'); $('#delArN').textContent = n.ar; $('#delApN').textContent = n.ap;
    const mode = document.querySelector('input[name=delMode]:checked').value;
    const tot = ($('#delGl').checked ? n.gl : 0) + ($('#delAr').checked ? n.ar : 0) + ($('#delAp').checked ? n.ap : 0);
    $('#delGo').disabled = mode === 'period' && !tot; $('#delGo').textContent = mode === 'review' ? 'Delete the whole review' : `Delete ${tot.toLocaleString('en-GB')} item${tot === 1 ? '' : 's'}`;
    return n;
  }
  document.querySelectorAll('input[name=delMode]').forEach((r) => r.addEventListener('change', delMode));
  ['#delFrom', '#delTo', '#delGl', '#delAr', '#delAp'].forEach((id) => $(id).addEventListener('change', delCounts));
  $('#delPick').addEventListener('change', (e) => { if (!e.target.value) return; const [a, b] = e.target.value.split('|'); $('#delFrom').value = a; $('#delTo').value = b; delCounts(); });
  $('#delGo').addEventListener('click', async () => {
    const R = S.R; if (!R) return; const mode = document.querySelector('input[name=delMode]:checked').value;
    if (mode === 'review') { await LH.store.remove(R.id); S.list = await LH.store.list(); S.R = null; $('#delModal').hidden = true; toast('Review deleted'); const next = latestFor(R.client); if (next) await openReview(next.id); else goOverview(); return; }
    const a = $('#delFrom').value, b = $('#delTo').value; if (a && b && a > b) { toast('“From” is after “To”'); return; }
    LH.sheetFlush();
    const n = { gl: 0, ar: 0, ap: 0 };
    if ($('#delGl').checked) { const before = R.gl.length; R.gl = R.gl.filter((g) => !inRange(g.date, a, b)); n.gl = before - R.gl.length; }
    if ($('#delAr').checked) { const before = R.ar.length; R.ar = R.ar.filter((x) => !inRange(x.invoiceDate, a, b)); n.ar = before - R.ar.length; }
    if ($('#delAp').checked) { const before = R.ap.length; R.ap = R.ap.filter((x) => !inRange(x.invoiceDate, a, b)); n.ap = before - R.ap.length; }
    R.deletions = [...(R.deletions || []), { from: a, to: b, ...n, at: new Date().toISOString() }];
    $('#delGo').disabled = true; $('#delGo').textContent = 'Deleting…'; await new Promise((r) => setTimeout(r, 30));
    try {
      const left = new Set(R.gl.map((g) => g.sr));
      R.findings = R.findings.filter((f) => { if (!f.srNos.length) return true; f.srNos = f.srNos.filter((s) => left.has(s)); f.lineCount = f.srNos.length; return f.srNos.length > 0; });
      Object.keys(R.flags).forEach((s) => { if (!left.has(+s)) delete R.flags[s]; });
      const tot = n.gl + n.ar + n.ap; if (tot) R.edited = { at: new Date().toISOString(), count: ((R.edited && R.edited.count) || 0) + tot };
      LH.finaliseFindings(R); await LH.store.save(R); S.list = await LH.store.list(); S.hl = null; S.sel = null; $('#delModal').hidden = true; renderAll();
      toast(`Deleted ${n.gl.toLocaleString('en-GB')} GL lines${n.ar ? `, ${n.ar} AR` : ''}${n.ap ? `, ${n.ap} AP` : ''} from ${a ? ukd(a) : 'the start'} to ${b ? ukd(b) : 'the end'} – findings on those lines removed; send to Claude again for fresh scores`, 6000);
    } catch (err) { console.error(err); toast('Delete failed: ' + (err.message || err), 6000); }
    delCounts();
  });

  /* ---------------- export ---------------- */
  $('#exportList').addEventListener('click', (e) => {
    const x = e.target.dataset.x; if (!x || !S.R) { if (x) toast('Upload a ledger first'); return; }
    if (x === 'xlsx') LH.exportWorkbook(S.R);
    if (x === 'json') LH.download(JSON.stringify(S.R), `review-${S.R.client.replace(/[^\w]+/g, '-')}-${S.R.id}.json`);
    $('#exportList').hidden = true;
  });

  /* ---------------- Review with Xero ---------------- */
  // The client list comes from this login's Agent task (its Xero connector) and is kept on the server.
  const XC = { orgs: [], updatedAt: null, refreshing: null };
  const xKey = () => 'lh:xclients:' + (S.cfg.user || '');
  async function loadXeroClients() {
    try { const r = await fetch('api/xero-clients', { cache: 'no-store' }); if (r.ok) { const j = await r.json(); XC.orgs = j.organisations || []; XC.updatedAt = j.updatedAt; } } catch {}
    renderXeroClients();
  }
  function renderXeroClients() {
    const q = $('#xFind').value.trim().toLowerCase(); const keep = $('#xClient').value;
    const list = XC.orgs.filter((o) => !q || o.name.toLowerCase().includes(q));
    $('#xClient').innerHTML = list.map((o) => `<option value="${esc(o.id)}"${o.id === keep ? ' selected' : ''}>${esc(o.name)}</option>`).join('');
    $('#xEmpty').hidden = !!XC.orgs.length || !!XC.refreshing; $('#xClient').hidden = !XC.orgs.length;
    const w = XC.refreshing, mins = w ? Math.floor((Date.now() - w.at) / 60e3) : 0;
    $('#xListInfo').innerHTML = w ? `Asking your Agent task for the client list… ${mins ? `(${mins} min)` : ''}${w.sessionUrl ? ` · <a href="${esc(w.sessionUrl)}" target="_blank" rel="noopener">Open the run ↗</a>` : ''}`
      : XC.orgs.length ? `${XC.orgs.length} clients · updated ${esc(new Date(XC.updatedAt).toLocaleString('en-GB', { dateStyle: 'short', timeStyle: 'short' }))}` : '';
    $('#xRefresh').disabled = false; $('#xRefresh').textContent = w ? 'Stop waiting' : 'Refresh Xero clients';
    $('#xRun').disabled = !$('#xClient').value;
  }
  function pickXeroClient() {
    const o = XC.orgs.find((x) => x.id === $('#xClient').value); $('#xRun').disabled = !o; if (!o) return;
    if (o.fyStart && o.fyEnd) { $('#xStart').value = o.fyStart; $('#xEnd').value = o.fyEnd; } else { $('#xStart').value = ''; $('#xEnd').value = ''; }
    refreshForm('x');
    $('#xWarn').hidden = !!(o.fyStart && o.fyEnd); if (!o.fyStart) $('#xWarn').textContent = 'Xero’s financial year was not sent for this client – Agent will use its current financial year from Xero, or enter the dates.';
  }
  async function openXero(R) {
    $('#xKeep').checked = true; $('#xPeriod').value = '';
    $('#xWarn').hidden = true; $('#xNote').value = ''; $('#xFind').value = ''; $('#xeroModal').hidden = false;
    if (!S.cfg.claudeEnabled) { $('#xWarn').hidden = false; $('#xWarn').textContent = `Agent is not set up for ${S.cfg.user || 'this login'} yet – the site owner needs to add this login’s scheduled-task token and Fire URL in the site’s environment variables.`; }
    renderXeroClients(); await loadXeroClients();
    if (R && R.xero && XC.orgs.some((o) => o.id === R.xero.orgId)) { $('#xClient').value = R.xero.orgId; pickXeroClient(); if (R.fyStart && R.fyEnd) { $('#xStart').value = R.fyStart; $('#xEnd').value = R.fyEnd; $('#xWarn').hidden = true; } }
    refreshForm('x'); setTimeout(() => $('#xFind').focus(), 50);
  }
  // A refresh being waited for: {id, at, sessionUrl}, kept so a reload carries on waiting – but never for longer than
  // XWAIT, and the user can stop waiting at any time (a list that arrives later is still saved on the server).
  const XWAIT = 12 * 60e3; let xPollT = null;
  const saveWait = () => { try { if (XC.refreshing) localStorage.setItem(xKey(), JSON.stringify(XC.refreshing)); else localStorage.removeItem(xKey()); } catch {} };
  const readWait = () => { try { const w = JSON.parse(localStorage.getItem(xKey()) || 'null'); return w && w.id && Date.now() - w.at < XWAIT ? w : null; } catch { return null; } };
  function endWait(msg) {
    clearTimeout(xPollT); XC.refreshing = null; saveWait();
    if (msg) { $('#xWarn').hidden = false; $('#xWarn').innerHTML = msg; }
    renderXeroClients();
  }
  async function refreshXeroClients() {
    if (XC.refreshing) { endWait('Stopped waiting. If your Agent task still sends the list, it is saved – open this form again to see it.'); return; }
    $('#xWarn').hidden = true; $('#xRefresh').disabled = true;
    const fd = new FormData(); fd.append('mode', 'xero-clients');
    try {
      const r = await fetch('api/review-start', { method: 'POST', body: fd }); const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || r.statusText);
      XC.refreshing = { id: j.id, at: Date.now(), sessionUrl: /^https:\/\/claude\.ai\//.test(j.sessionUrl || '') ? j.sessionUrl : '' }; saveWait(); renderXeroClients(); pollXeroClients();
    } catch (err) { $('#xWarn').hidden = false; $('#xWarn').textContent = 'Could not ask Agent for the client list: ' + err.message; renderXeroClients(); }
  }
  async function pollXeroClients() {
    clearTimeout(xPollT); const w = XC.refreshing; if (!w) return;
    const runLink = w.sessionUrl ? ` <a href="${esc(w.sessionUrl)}" target="_blank" rel="noopener">Open the run ↗</a>` : '';
    let st = {}, code = 0;
    try { const r = await fetch('api/review-status?id=' + encodeURIComponent(w.id), { cache: 'no-store' }); code = r.status; st = await r.json().catch(() => ({})); } catch {}
    if (XC.refreshing !== w) return; // stopped or replaced while the request was out
    if (code === 401) { endWait('Your sign-in has expired – sign in again, then refresh.'); return; }
    if (code === 404) { endWait('That client-list request was not found – press Refresh Xero clients to ask again.'); return; }
    if (st.status === 'done') { endWait(''); await loadXeroClients(); toast(`Xero client list updated – ${XC.orgs.length} clients`); return; }
    if (st.status === 'failed') { endWait(esc(st.error || 'The client list did not arrive.') + runLink); toast('Xero client list did not arrive', 7000); return; }
    if (Date.now() - w.at > XWAIT) { endWait('Your Agent task has not sent the client list after 12 minutes, so the page stopped waiting. Open the run to see why – most often the task’s saved prompt does not allow the Xero connector (see ROUTINE.md), or the connector is not attached.' + runLink); return; }
    if (!w.sessionUrl && st.sessionUrl) { w.sessionUrl = st.sessionUrl; saveWait(); }
    renderXeroClients(); xPollT = setTimeout(pollXeroClients, 5000);
  }
  $('#xeroBtn').addEventListener('click', () => openXero());
  $('#xRefresh').addEventListener('click', refreshXeroClients);
  $('#xFind').addEventListener('input', () => { renderXeroClients(); });
  $('#xClient').addEventListener('change', pickXeroClient);
  $('#xClient').addEventListener('dblclick', () => { if ($('#xClient').value) $('#xRun').click(); });
  $('#xRun').addEventListener('click', async () => {
    const o = XC.orgs.find((x) => x.id === $('#xClient').value); if (!o) return;
    const a = $('#xStart').value, b = $('#xEnd').value;
    if ((a && !b) || (!a && b)) { $('#xWarn').hidden = false; $('#xWarn').textContent = 'Enter both dates, or leave both blank for the financial year in Xero.'; return; }
    if (a && b && a > b) { $('#xWarn').hidden = false; $('#xWarn').textContent = 'The financial year ends before it starts.'; return; }
    $('#xRun').disabled = true;
    const ok = await sendToClaude([], { ...runOptions('x'), mode: 'xero', orgId: o.id, orgName: o.name, client: o.name, fyStart: a, fyEnd: b, note: $('#xNote').value.trim() });
    $('#xRun').disabled = false; if (ok) $('#xeroModal').hidden = true;
  });

  /* ---------------- Claude review jobs: send, wait, load the result ---------------- */
  const jobsKey = () => 'lh:jobs:' + (S.cfg.user || '');
  const saveJobs = () => { try { localStorage.setItem(jobsKey(), JSON.stringify(S.jobs)); } catch {} };
  const loadJobs = () => { try { S.jobs = JSON.parse(localStorage.getItem(jobsKey()) || '[]').filter((j) => j && j.id && Date.now() - Date.parse(j.startedAt) < 36 * 3600e3); } catch { S.jobs = []; } };
  async function sendToClaude(files, meta) {
    const fd = new FormData(); files.forEach((f) => fd.append('files', f, f.name));
    Object.entries(meta).forEach(([k, v]) => fd.append(k, v || ''));
    try {
      const res = await fetch('api/review-start', { method: 'POST', body: fd }); const j = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(j.error || res.statusText);
      const xero = meta.mode === 'xero';
      const job = { id: j.id, client: meta.client, fyStart: meta.fyStart, fyEnd: meta.fyEnd, keep: meta.keep !== false, source: xero ? 'xero' : 'files', orgId: meta.orgId || '', files: xero ? ['from Xero'] : j.files || files.map((f) => f.name), sessionUrl: j.sessionUrl || '', startedAt: new Date().toISOString() };
      S.jobs = [job, ...S.jobs.filter((x) => x.id !== job.id)]; saveJobs(); renderTop(); watchJob(job.id);
      return true;
    } catch (err) { toast('Could not send to Agent: ' + err.message, 8000); return false; }
  }
  const STEPS = [['starting', 'Starting your Claude task'], ['reading', 'Reading the uploaded ledger'], ['structuring', 'Putting it into the Ledger Processing template'], ['tests', 'Running the standard tests'], ['review', 'Reviewing account heads, VAT, allocation and more'], ['checking', 'Checking the results'], ['saving', 'Bringing the review into the dashboard']];
  const STAGE_AT = { starting: 0, reading: 1, structuring: 2, tests: 3, review: 4, checking: 5, saving: 6, done: 7 };
  function showWaiting(job, st) {
    const w = $('#waiting'); w.hidden = false; w.classList.toggle('failed', st.status === 'failed');
    $('#healthCard').hidden = true; document.querySelector('.card.work').hidden = true; $('#overview').hidden = true; $('#crumb').hidden = true;
    const at = STAGE_AT[st.stage] ?? 0; const steps = job.source === 'xero' ? STEPS.map(([k, t]) => [k, k === 'reading' ? 'Pulling the client’s data from Xero' : t]) : STEPS;
    $('#waitTitle').textContent = st.status === 'failed' ? 'The Claude review did not finish' : st.status === 'done' ? 'Review finished – loading it' : 'Claude is reviewing the ledger';
    if (st.sessionUrl && !job.sessionUrl) { job.sessionUrl = st.sessionUrl; saveJobs(); }
    $('#waitSub').textContent = st.status === 'failed' ? st.error : job.source === 'xero' ? `${job.client || 'Xero client'} · from Xero${job.fyStart ? ` · ${ukd(job.fyStart)} – ${ukd(job.fyEnd)}` : ''} · your Agent task with the Xero connector and the Ledger Review skill` : `${job.client || 'New client'} · ${job.files.join(', ')} · your Claude task with the Ledger Review skill`;
    const link = job.sessionUrl && /^https:\/\/claude\.ai\//.test(job.sessionUrl) ? job.sessionUrl : '';
    $('#waitRun').hidden = !link; if (link) $('#waitRun').href = link;
    $('#waitSteps').innerHTML = st.status === 'failed' ? '' : steps.map(([, t], i) => `<li class="${i < at ? 'done' : i === at ? 'now' : ''}">${esc(t)}</li>`).join('');
    const ev = (st.events || []).slice(-1)[0]; $('#waitLive').textContent = st.status === 'failed' ? '' : ev ? ev.text : 'Starting…';
    const mins = Math.floor((Date.now() - Date.parse(job.startedAt)) / 60000);
    $('#waitTime').textContent = st.status === 'failed' ? '' : `Sent ${mins ? mins + ' min' : 'just now'}${mins ? ' ago' : ''} · usually 5–15 minutes · you can leave this page and come back`;
    $('#waitHide').textContent = st.status === 'failed' ? 'Close' : 'View other reviews while waiting';
  }
  function hideWaiting() { $('#waiting').hidden = true; setView(S.view === 'company' && S.R ? 'company' : 'overview'); S.watching = null; }
  $('#waitHide').addEventListener('click', () => {
    const j = S.jobs.find((x) => x.id === S.watching); if (j && j.failed) { S.jobs = S.jobs.filter((x) => x.id !== j.id); saveJobs(); }
    hideWaiting(); if (S.view === 'company') renderAll(); else renderTop(); renderJobChip();
  });
  function renderJobChip() {
    const live = S.jobs.filter((j) => !j.failed); const c = $('#jobChip');
    c.hidden = !S.jobs.length || S.watching != null; $('#jobChipText').textContent = live.length ? `Claude is reviewing ${live.length > 1 ? live.length + ' ledgers' : live[0].client || 'a ledger'}…` : 'A Claude review failed';
  }
  $('#jobChip').addEventListener('click', () => { const j = S.jobs[0]; if (j) watchJob(j.id); });
  function watchJob(id) { const j = S.jobs.find((x) => x.id === id); if (!j) return; S.watching = id; renderJobChip(); showWaiting(j, j.failed ? { status: 'failed', error: j.error, sessionUrl: j.sessionUrl } : { status: 'running', stage: 'starting' }); if (!j.failed) poll(); }
  let pollT = null;
  async function poll() {
    clearTimeout(pollT);
    const live = S.jobs.filter((j) => !j.failed); if (!live.length) return;
    for (const job of live) {
      let st; try { const res = await fetch('api/review-status?id=' + encodeURIComponent(job.id)); st = await res.json().catch(() => ({})); if (!res.ok) st = { status: res.status === 404 ? 'failed' : 'running', error: st.error || res.statusText }; } catch { continue; }
      if (st.status === 'done' && st.result) {
        if (S.watching === job.id) showWaiting(job, { ...st, stage: 'saving' });
        try {
          const r = JSON.parse(await LH.gunzipBase64(st.result));
          let review = LH.reviewFromClaude(r, { ...job, createdAt: job.startedAt, seconds: st.seconds });
          if (job.source === 'xero') review.fileName = 'Xero · ' + (job.client || review.client);
          if (job.keep !== false) { // looked up now, so statuses changed while Claude was working are kept too
            S.list = await LH.store.list(true); const e = LH.earlierReview(S.list, job.client || review.client, review.fyStart, review.fyEnd, review.id);
            const old = e && (await LH.store.get(e.id)); if (e && !old) throw new Error('the earlier review could not be opened – reload the page to try again');
            if (old) review = LH.continueReview(old, review);
          }
          await LH.store.save(review); S.list = await LH.store.list();
          S.jobs = S.jobs.filter((x) => x.id !== job.id); saveJobs();
          const wasWatching = S.watching === job.id;
          if (wasWatching) await openReview(review.id); else renderTop();
          toast(`Claude review ready for ${review.client} – ${review.gl.length.toLocaleString('en-GB')} lines, ${review.continued ? addedText(review) : review.findings.length + ' findings'}`, 8000);
        } catch (err) { console.error(err); Object.assign(job, { failed: true, error: 'Claude’s result could not be loaded: ' + err.message }); saveJobs(); if (S.watching === job.id) showWaiting(job, { status: 'failed', error: job.error }); }
      } else if (st.status === 'failed') {
        Object.assign(job, { failed: true, error: st.error || 'The review failed' }); saveJobs();
        if (S.watching === job.id) showWaiting(job, st); else toast(`Claude review for ${job.client || 'a ledger'} failed – open it from Ledger reviews`, 7000);
      } else if (S.watching === job.id) showWaiting(job, st);
    }
    renderJobChip(); renderTop();
    if (S.jobs.some((j) => !j.failed)) pollT = setTimeout(poll, 5000);
  }

  function renderUser() {
    const u = S.cfg.user || ''; $('#userName').textContent = u || 'Signed in';
    $('#userAv').textContent = (u.replace(/[^a-z0-9]/gi, '').slice(0, 2) || '··').toUpperCase();
    $('#userClaude').innerHTML = S.cfg.claudeEnabled ? `Claude: <b>connected</b> for ${esc(u)} – your scheduled task ${esc(S.cfg.taskId || '')}` : `Claude: <b style="color:var(--bad)">not set up</b> for ${esc(u)} – the site owner adds <code>${esc(S.cfg.keyName || '')}</code> in the site’s environment variables`;
  }

  /* ---------------- sign out ---------------- */
  $('#logoutBtn').addEventListener('click', async () => { try { await fetch('api/logout', { method: 'POST' }); } catch {} location.href = 'login.html'; });

  /* ---------------- start ---------------- */
  (async function start() {
    try { LH.sheetInit('sheet', { onPick, onEdit }); } catch (e) { console.error('Spreadsheet failed to start', e); toast('The spreadsheet view could not start in this browser'); }
    try { const r = await fetch('api/config'); if (r.ok) S.cfg = await r.json(); } catch {}
    LH.store.setUser(S.cfg.user || '', S.cfg.primary !== false); renderUser();
    XC.refreshing = readWait(); saveWait(); if (XC.refreshing) pollXeroClients();
    await LH.store.loadShared(); S.list = await LH.store.list();
    loadJobs();
    const m = /^#r=([\w-]+)$/.exec(location.hash); const pick = m && S.list.find((x) => x.id === m[1]);
    if (pick) await openReview(pick.id); else goOverview(!!location.hash);
    renderJobChip();
    if (S.jobs.some((j) => !j.failed)) poll();
  })();
})();
