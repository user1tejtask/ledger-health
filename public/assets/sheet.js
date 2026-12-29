/* Ledger Health – spreadsheet view built on Univer (open-source sheets, pre-bundled in /vendor).
   One workbook with the plugin's sheets: gl, ap, ar, Review Findings, Summary.
   Excel-style ribbon (formatting, number formats, formulas, sort, filter, find & replace, conditional formatting,
   data validation). Cells are editable; edits are read back per sheet and handed to the app to save. */
(function () {
  const LH = (window.LH = window.LH || {});
  let api = null, unitId = null, onPick = null, onEdit = null, sheetIds = {}, rowMap = {}, silent = 0, cmdSub = null;
  const HEAD = { bl: 1, bg: { rgb: '#EEF3FA' }, cl: { rgb: '#1B2A41' }, ff: 'Inter', fs: 10, vt: 2, tb: 3 };
  const BODY = { ff: 'Inter', fs: 10 };
  const YES = { ff: 'Inter', fs: 10, bl: 1, cl: { rgb: '#C0352B' }, ht: 2 };
  const LINK = { ff: 'Inter', fs: 10, bl: 1, cl: { rgb: '#1F5FD1' }, ul: { s: 1 } };
  const SEVC = { High: '#C0352B', Medium: '#C77700', Low: '#2E7D4F' };
  const MONEY = { ff: 'Inter', fs: 10, n: { pattern: '#,##0.00;-#,##0.00;-' } };
  const PCT = { ff: 'Inter', fs: 10, n: { pattern: '0%' } };
  const HL = { rgb: '#FFE58A' }; // highlighted GL lines

  LH.sheetInit = function (containerId, handlers) {
    onPick = handlers.onPick; onEdit = handlers.onEdit;
    const B = window.UniverBundle;
    const locale = B.merge({}, ...(B.locales || [B.enUS]));
    const presets = [B.UniverSheetsCorePreset({ container: containerId, header: true, toolbar: true, ribbonType: 'classic', formulaBar: true,
      footer: { sheetBar: false, statisticBar: true, menus: false, zoomSlider: true } })];
    ['UniverSheetsSortPreset', 'UniverSheetsFilterPreset', 'UniverSheetsFindReplacePreset', 'UniverSheetsConditionalFormattingPreset', 'UniverSheetsDataValidationPreset']
      .forEach((n) => { if (B[n]) presets.push(B[n]()); });
    const u = B.createUniver({ locale: B.LocaleType.EN_US, locales: { [B.LocaleType.EN_US]: locale }, presets });
    api = u.univerAPI; LH.univer = () => api;
    return api;
  };

  let bound = false;
  function bindClicks() {
    if (bound) return; bound = true;
    const handler = (p) => {
      try {
        const ws = p.worksheet; const row = p.row != null ? p.row : (p.selections && p.selections[0] ? p.selections[0].startRow : null);
        const col = p.column != null ? p.column : p.col;
        if (row == null || !ws) return;
        const sid = ws.getSheetId(); const key = Object.keys(sheetIds).find((k) => sheetIds[k] === sid);
        const item = (rowMap[key] || [])[row]; if (item && onPick) onPick(key, item, col);
      } catch (e) { /* ignore */ }
    };
    try { api.addEvent(api.Event.CellClicked, handler); } catch (e) { console.warn('Univer click events unavailable', e); }
  }

  /* edits: any value or row/column mutation on a sheet schedules a read-back of that sheet */
  const EDIT_RX = /^sheet\.mutation\.(set-range-values|insert-row|remove-rows|move-rows|move-range|reorder-range|insert-col|remove-col|move-cols)/;
  const pending = {};
  function watchEdits(fwb) {
    try { if (cmdSub) cmdSub.dispose(); } catch (e) {}
    cmdSub = fwb.onCommandExecuted((cmd) => {
      if (silent || !cmd || !EDIT_RX.test(cmd.id || '')) return;
      const sid = cmd.params && cmd.params.subUnitId; const key = Object.keys(sheetIds).find((k) => sheetIds[k] === sid);
      if (!key) return;
      clearTimeout(pending[key]); pending[key] = setTimeout(() => readBack(key), 700);
    });
  }
  function readBack(key) {
    try {
      const wb = api.getActiveWorkbook(); const ws = wb && wb.getSheetBySheetId(sheetIds[key]); if (!ws || !onEdit) return;
      const last = ws.getLastRow(); const cols = (LH.sheetCols || {})[key] || ws.getLastColumn() + 1;
      const values = last >= 0 ? ws.getRange(0, 0, last + 1, cols).getValues() : [];
      onEdit(key, values);
    } catch (e) { console.warn('read-back failed', e); }
  }
  LH.sheetFlush = function () { Object.keys(pending).forEach((k) => { if (pending[k]) { clearTimeout(pending[k]); pending[k] = null; readBack(k); } }); };

  const cellsOf = (headers, rows, styleFn, headRow = 0) => {
    const cd = {}; cd[headRow] = {}; headers.forEach((h, c) => { cd[headRow][c] = { v: h, s: HEAD }; });
    rows.forEach((r, i) => { const ri = i + headRow + 1; cd[ri] = {}; r.forEach((v, c) => { if (v === '' || v == null) { const s = styleFn && styleFn(i, c, v); if (s && s.bg) cd[ri][c] = { s }; return; } cd[ri][c] = { v, s: (styleFn && styleFn(i, c, v)) || BODY }; }); });
    return cd;
  };
  const sheet = (id, name, headers, rows, widths, styleFn, opts = {}) => {
    const headRow = opts.headRow || 0;
    return { id, name, rowCount: Math.max(rows.length + headRow + 200, 300), columnCount: Math.max(headers.length + 4, 26), defaultRowHeight: 24,
      freeze: { xSplit: opts.xSplit || 0, ySplit: headRow + 1, startRow: headRow + 1, startColumn: opts.xSplit || 0 },
      columnData: Object.fromEntries(widths.map((w, i) => [i, (opts.hide || []).includes(i) ? { w, hd: 1 } : { w }])), rowData: { [headRow]: { h: 34 } }, cellData: cellsOf(headers, rows, styleFn, headRow), showGridlines: 1 };
  };
  const withBg = (s, on) => (on ? { ...(s || BODY), bg: HL } : s);
  /* Summary sheet in the template layout (LH.summaryLayout): title, period, a navy heading band over
     Standard tests | Open findings by severity (coloured) | Open findings by area, then the review details */
  const BAND = { ff: 'Inter', fs: 10, bl: 1, cl: { rgb: '#FFFFFF' }, bg: { rgb: '#1F3864' }, vt: 2 };
  const SEVBG = { High: '#F8CBAD', Medium: '#FFE699', Low: '#E2EFDA' };
  function summarySheet(lay) {
    const cd = {};
    lay.rows.forEach((row, ri) => {
      cd[ri] = {};
      const band = ri === lay.head || ri === lay.details;
      const n = band ? lay.cols : row.length;
      for (let c = 0; c < n; c++) {
        const v = row[c];
        let st = BODY;
        if (ri === 0) st = { ff: 'Inter', fs: 14, bl: 1, cl: { rgb: '#1B2A41' } };
        else if (band) st = BAND;
        else if (c === 2 && lay.sev[ri]) st = { ...BODY, bg: { rgb: SEVBG[lay.sev[ri]] } };
        else if (ri > lay.details && c === 0) st = { ...BODY, bl: 1 };
        if (v === '' || v == null) { if (st !== BODY) cd[ri][c] = { s: st }; continue; }
        cd[ri][c] = { v, s: st };
      }
    });
    const rowData = { 0: { h: 30 }, [lay.head]: { h: 26 }, [lay.details]: { h: 26 } };
    return { id: 'summary', name: 'Summary', rowCount: Math.max(lay.rows.length + 100, 200), columnCount: 26, defaultRowHeight: 22,
      columnData: Object.fromEntries([260, 70, 220, 70, 240, 70].map((w, i) => [i, { w }])), rowData, cellData: cd, showGridlines: 1 };
  }

  /* data = {gl, ap, ar, findings, summary} as arrays of rows + headers, plus item maps for clicks.
     opts.highlight = Set of GL Sr. Nos to colour; opts.focusSr = Sr. No. to scroll to */
  LH.sheetRender = function (data, active, opts = {}) {
    if (!api) return;
    silent++;
    LH.sheetFlush();
    keepStatusFilter(opts.reviewKey);
    if (unitId) { try { api.disposeUnit(unitId); } catch (e) {} }
    unitId = 'lh-' + Date.now();
    sheetIds = { gl: 'gl', ap: 'ap', ar: 'ar', findings: 'findings', summary: 'summary' };
    LH.sheetCols = { gl: data.gl.headers.length, ap: data.ap.headers.length, ar: data.ar.headers.length, findings: data.findings.headers.length, summary: 6 };
    // rowMap is indexed by sheet row: header row(s) map to nothing
    rowMap = { gl: [null, ...data.gl.items], findings: [null, ...data.findings.items], ar: [null, null, ...data.ar.items], ap: [null, null, ...data.ap.items], summary: [] };
    const hl = opts.highlight || null;
    const glHl = (i) => !!(hl && data.gl.items[i] && hl.has(data.gl.items[i].g.sr));
    const glStyle = (i, c, v) => withBg(c >= 15 && c <= 20 && v === 'Yes' ? YES : (c === 21 || c === 23) && v ? LINK : c >= 6 && c <= 8 ? MONEY : c === 9 || c === 10 ? PCT : null, glHl(i));
    const STC = { Open: '#1F5FD1', Fixed: '#2E7D4F', Declined: '#6B7280', Parked: '#9A5A00' };
    const fStyle = (i, c, v) => (c === 1 ? { ff: 'Inter', fs: 10, bl: 1, cl: { rgb: SEVC[v] || '#333' } } : c === 6 ? { ff: 'Inter', fs: 10, bl: 1, cl: { rgb: STC[v] || '#333' } } : c === 0 || c === 14 || (c === 15 && v) ? LINK : c === 12 ? MONEY : null);
    const oStyle = (i, c, v) => (v === 'Yes' ? YES : typeof v === 'number' ? MONEY : null);
    const wb = { id: unitId, name: 'Ledger review', appVersion: '', locale: 'enUS', styles: {}, sheetOrder: ['gl', 'ap', 'ar', 'findings', 'summary'], sheets: {
      gl: sheet('gl', 'gl', data.gl.headers, data.gl.rows, [56, 86, 120, 160, 220, 110, 90, 90, 70, 56, 64, 150, 70, 170, 84, 86, 86, 74, 80, 80, 74, 90, 220, 110], glStyle, { xSplit: 2 }),
      ap: sheet('ap', 'ap', data.ap.headers, data.ap.rows, [200, 96, 96, 150, 100, 96, 96], oStyle, { headRow: 1 }),
      ar: sheet('ar', 'ar', data.ar.headers, data.ar.rows, [200, 96, 96, 120, 150, 100, 96, 96], oStyle, { headRow: 1 }),
      findings: sheet('findings', 'Review Findings', data.findings.headers, data.findings.rows, [64, 70, 150, 170, 200, 80, 80, 380, 260, 180, 170, 150, 96, 54, 200, 110], fStyle, { hide: [4, 5] }),
      summary: data.summary.layout ? summarySheet(data.summary.layout) : sheet('summary', 'Summary', data.summary.headers, data.summary.rows, [300, 120, 120, 120, 120, 120], null),
    } };
    const fwb = api.createWorkbook(wb);
    try { fwb.setEditable(true); } catch (e) {}
    addFilters(fwb, data);
    if (opts.statusFilter !== false) applyStatusFilter(fwb, opts.reviewKey);
    bindClicks(); watchEdits(fwb);
    LH.sheetShow(active || 'gl');
    if (opts.focusSr != null && active === 'gl') {
      const r = data.gl.items.findIndex((x) => x.g.sr === opts.focusSr);
      if (r >= 0) setTimeout(() => LH.sheetScrollTo('gl', r + 1), 60);
    }
    setTimeout(() => { silent = Math.max(0, silent - 1); }, 300);
  };
  /* Review Findings: the Status heading's own filter starts on Open. Every finding is in the sheet, the others are only
     filtered out. The sheet is rebuilt after each change, so what the reviewer picks in that drop-down (another status, or
     cleared) is carried over while the same review is open; another review starts on Open again. */
  const STATUS_COL = 6; let statusPick = null; // { key, crit, on }
  function keepStatusFilter(key) {
    if (!statusPick || statusPick.key !== key || !statusPick.on || !unitId) return;
    try { const ft = api.getActiveWorkbook().getSheetBySheetId(sheetIds.findings).getFilter(); const c = ft && ft.getColumnFilterCriteria(STATUS_COL);
      statusPick.crit = c ? JSON.parse(JSON.stringify(c)) : null; } catch (e) { console.warn('status filter not read', e); }
    statusPick.on = false;
  }
  function applyStatusFilter(fwb, key) {
    if (!statusPick || statusPick.key !== key) statusPick = { key, crit: { colId: STATUS_COL, filters: { filters: ['Open'] } } };
    try { const ft = fwb.getSheetBySheetId(sheetIds.findings).getFilter(); if (ft && statusPick.crit) ft.setColumnFilterCriteria(STATUS_COL, statusPick.crit); statusPick.on = true; }
    catch (e) { console.warn('status filter not set', e); }
  }
  /* a filter (drop-down on every heading) on every column of every tab, like Excel's AutoFilter */
  function addFilters(fwb, data) {
    const head = { gl: 0, ap: 1, ar: 1, findings: 0, summary: 0 };
    Object.keys(head).forEach((key) => {
      try {
        const ws = fwb.getSheetBySheetId(sheetIds[key]); const d = data[key]; if (!ws || !d) return;
        if (key === 'summary' && d.layout) { const L = d.layout; ws.getRange(L.head, 0, L.countEnd - L.head + 1, L.cols).createFilter(); return; }
        const cols = Math.max(d.headers.length, ...d.rows.map((r) => r.length), 1);
        ws.getRange(head[key], 0, Math.max(d.rows.length, 1) + 1, cols).createFilter();
      } catch (e) { console.warn('filter not added on ' + key, e); }
    });
  }
  LH.sheetShow = function (key) {
    try { const wb = api.getActiveWorkbook(); const ws = wb.getSheetBySheetId(sheetIds[key]); if (ws) wb.setActiveSheet(ws); } catch (e) { console.warn(e); }
  };
  LH.sheetScrollTo = function (key, row) {
    try {
      const wb = api.getActiveWorkbook(); const ws = wb.getSheetBySheetId(sheetIds[key]); if (!ws) return; wb.setActiveSheet(ws);
      ws.getRange(row, 0, 1, 1).activate();
      if (ws.scrollToCell) ws.scrollToCell(Math.max(1, row - 3), 0);
    } catch (e) { console.warn(e); }
  };
})();
