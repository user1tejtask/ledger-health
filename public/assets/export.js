/* Ledger Health – export the reviewed Ledger Processing File in the plugin's template layout
   (sheets ap, ar, gl, Summary, Review Findings; filters on every column). */
(function () {
  const LH = (window.LH = window.LH || {});
  const GL_HEAD = ['Sr. No.', 'Date', 'Source', 'Contact', 'Description', 'Reference', 'Debit', 'Credit', 'Gross', 'VAT', 'VAT Rate', 'VAT Rate Name', 'Account Code', 'Account', 'Accts Group',
    'Multiple Account Heads', 'Multiple VAT Rates', 'Low Cost Asset', 'Capital Item Review', 'Duplicate Invoice', 'Duplicate Bills', 'Finding IDs', 'Review Note'];
  const AR_HEAD = ['Contact', 'Invoice Date', 'Due Date', 'Invoice Number', 'Invoice Reference', 'Total', 'Same Amt rece', 'Same Ref rece'];
  const AP_HEAD = ['Contact', 'Invoice Date', 'Due Date', 'Invoice Reference', 'Total', 'Same Amt Pay', 'Same Ref Pay'];
  const RF_HEAD = ['ID', 'Severity', 'Category', 'Area', 'Test', 'Verdict', 'Status', 'Detail', 'Action', 'Reviewer note', 'Contact', 'Account', 'Amount', 'Lines', 'Sr. Nos (gl)'];
  const ukd = (s) => (s ? s.split('-').reverse().join('/') : '');
  LH.TEMPLATE = { GL_HEAD, AR_HEAD, AP_HEAD, RF_HEAD };

  LH.glRow = (r, g) => { const f = r.flags[g.sr] || []; const n = (r.glNotes || {})[g.sr] || {};
    const own = (r.glUserNotes || {})[g.sr];
    return [g.sr, ukd(g.date), g.source, g.contact, g.description, g.reference, g.debit, g.credit, g.gross, g.vat, g.vatRate, g.vatRateName, g.accountCode, g.account, g.acctsGroup, ...LH.FLAG_COLS.map((_, i) => f[i] || ''), n.ids || '', own != null ? own : n.note || '']; };
  LH.arRow = (r, a, i) => [a.contact, ukd(a.invoiceDate), ukd(a.dueDate), a.invoiceNumber || '', a.invoiceReference || '', a.total, (r.arFlags[i] || {}).amt || '', (r.arFlags[i] || {}).ref || ''];
  LH.apRow = (r, a, i) => [a.contact, ukd(a.invoiceDate), ukd(a.dueDate), a.invoiceReference || '', a.total, (r.apFlags[i] || {}).amt || '', (r.apFlags[i] || {}).ref || ''];
  LH.rfRow = (f) => [f.id, f.severity, f.category, f.area, f.test, f.verdict === 'Unreviewed' ? '' : f.verdict || '', LH.findingStatus(f), f.detail, f.action,
    [f.note, f.reviewerNote].filter(Boolean).join(' | '), f.contact, f.account, f.amount ?? '', f.lineCount || f.srNos.length, f.srNos.slice(0, 200).join(';')];
  /* The Summary sheet, in the Ledger Review template layout:
       row 1 title, row 2 period line, row 4 a coloured heading band over three side-by-side tables
       (Standard tests | Open findings by severity | Open findings by area - the 7 score areas),
       then the review details. Used for the on-screen sheet and the Excel export. */
  LH.summaryLayout = function (r) {
    const sc = LH.score(r.findings); const open = r.findings.filter(LH.isOpen);
    const fixedN = r.findings.filter((f) => LH.findingStatus(f) === 'Fixed').length, declN = r.findings.filter((f) => LH.findingStatus(f) === 'Declined').length, parkN = r.findings.filter(LH.isParked).length;
    const rows = [[`Ledger Review - ${r.client}`], [`Period ${ukd(r.summary.period[0])} to ${ukd(r.summary.period[1])} · ${r.gl.length.toLocaleString('en-GB')} ledger lines · reviewed ${ukd(String(r.createdAt).slice(0, 10))}`], []];
    const head = rows.length;
    rows.push(['Standard tests (lines flagged)', 'Count', 'Open findings by severity', 'Count', 'Open findings by area', 'Count']);
    const tests = LH.FLAG_COLS.map((c) => [c, r.summary.standardFlags[c] || 0]);
    const sevs = ['High', 'Medium', 'Low'].map((sv) => [sv, open.filter((f) => f.severity === sv).length]);
    const areas = sc.areas.map((a) => [a.area, open.filter((f) => f.area === a.area).length]);
    const n = Math.max(tests.length, sevs.length, areas.length); const sev = {};
    for (let i = 0; i < n; i++) {
      rows.push([...(tests[i] || ['', '']), ...(sevs[i] || ['', '']), ...(areas[i] || ['', ''])]);
      if (sevs[i]) sev[rows.length - 1] = sevs[i][0];
    }
    const countEnd = rows.length - 1;
    rows.push([]);
    const details = rows.length;
    rows.push(['Review details', '', '', '', '', '']);
    rows.push(['Books Health score', sc.overall + ' / 100']);
    rows.push(['Open findings', `${sc.open} (High ${sevs[0][1]}, Medium ${sevs[1][1]}, Low ${sevs[2][1]})`]);
    rows.push(['Fixed / declined / parked', `${fixedN} fixed · ${declN} declined · ${parkN} parked (not counted in the score)`]);
    rows.push(['Ledger lines reviewed', r.gl.length]);
    const c = r.claude || {};
    rows.push(['Reviewed by', c.status === 'done' ? `Claude, Ledger Review skill – ${ukd(String(c.reviewedAt).slice(0, 10))}` : 'Not reviewed yet']);
    if (c.source && c.source.layout) rows.push(['Source layout', `${c.source.layout}${c.source.sheet ? ' – sheet ' + c.source.sheet : ''}`]);
    if (c.source && c.source.debit != null) rows.push(['Debits / credits', `${(+c.source.debit || 0).toLocaleString('en-GB', { minimumFractionDigits: 2 })} / ${(+c.source.credit || 0).toLocaleString('en-GB', { minimumFractionDigits: 2 })}${c.source.balanced ? ' (balanced)' : ' (not balanced)'}`]);
    (c.warnings || []).forEach((w) => rows.push(['Warning', w]));
    if (c.headline) rows.push(['Claude summary', c.headline]);
    (c.keyPoints || []).forEach((k, i) => rows.push([i ? '' : 'Key points', k]));
    if (r.edited) rows.push(['Edited here after the review', `${r.edited.count} change(s) – send to Claude again to refresh findings`]);
    (r.deletions || []).forEach((d) => rows.push(['Data deleted ' + ukd(String(d.at).slice(0, 10)), `${d.from ? ukd(d.from) : 'start'} to ${d.to ? ukd(d.to) : 'end'}: ${d.gl} GL lines${d.ar ? `, ${d.ar} AR` : ''}${d.ap ? `, ${d.ap} AP` : ''}`]));
    return { rows, head, countEnd, details, sev, cols: 6 };
  };

  /* SheetJS (community) writes no cell colours, so the Summary's look is added to the finished file:
     a few styles go into xl/styles.xml and the Summary sheet's cells point at them. */
  const SUM_XML = { fonts: '<fonts count="4"><font><sz val="11"/><name val="Calibri"/><family val="2"/></font><font><b/><sz val="11"/><name val="Calibri"/><family val="2"/></font><font><b/><sz val="14"/><name val="Calibri"/><family val="2"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/><family val="2"/></font></fonts>',
    fills: '<fills count="6"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>' + ['1F3864', 'F8CBAD', 'FFE699', 'E2EFDA'].map((c) => `<fill><patternFill patternType="solid"><fgColor rgb="FF${c}"/><bgColor indexed="64"/></patternFill></fill>`).join('') + '</fills>',
    xfs: '<cellXfs count="7"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1"/><xf numFmtId="0" fontId="3" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/><xf numFmtId="0" fontId="0" fillId="3" borderId="0" xfId="0" applyFill="1"/><xf numFmtId="0" fontId="0" fillId="4" borderId="0" xfId="0" applyFill="1"/><xf numFmtId="0" fontId="0" fillId="5" borderId="0" xfId="0" applyFill="1"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs>' };
  function styleSummary(bytes, sheetNo, lay) {
    try {
      const CFB = XLSX.CFB; const cfb = CFB.read(bytes, { type: 'array' });
      const td = (p) => new TextDecoder().decode(CFB.find(cfb, p).content); const put = (p, t) => { CFB.find(cfb, p).content = new TextEncoder().encode(t); };
      let st = td('/xl/styles.xml');
      st = st.replace(/<fonts[\s\S]*?<\/fonts>/, SUM_XML.fonts).replace(/<fills[\s\S]*?<\/fills>/, SUM_XML.fills).replace(/<cellXfs[\s\S]*?<\/cellXfs>/, SUM_XML.xfs);
      put('/xl/styles.xml', st);
      const col = (i) => String.fromCharCode(65 + i); const want = {};
      want['A1'] = 1;
      for (let c = 0; c < lay.cols; c++) { want[col(c) + (lay.head + 1)] = 2; want[col(c) + (lay.details + 1)] = 2; }
      Object.entries(lay.sev).forEach(([ri, sv]) => { want['C' + (+ri + 1)] = { High: 3, Medium: 4, Low: 5 }[sv]; });
      for (let ri = lay.details + 1; ri < lay.rows.length; ri++) want['A' + (ri + 1)] = 6;
      const path = `/xl/worksheets/sheet${sheetNo}.xml`; let sh = td(path);
      sh = sh.replace(/<c r="([A-Z]+\d+)"/g, (m, ref) => (want[ref] ? `<c r="${ref}" s="${want[ref]}"` : m));
      put(path, sh);
      return CFB.write(cfb, { type: 'array', fileType: 'zip' });
    } catch (e) { console.warn('Summary colours not added', e); return bytes; }
  }

  function buildWorkbook(r) {
    const wb = XLSX.utils.book_new();
    const add = (name, aoa, widths, filterRow) => {
      const ws = XLSX.utils.aoa_to_sheet(aoa); ws['!cols'] = widths.map((w) => ({ wch: w }));
      const width = Math.max(1, ...aoa.slice(filterRow || 0).map((row) => row.length));
      if (filterRow != null && aoa.length > filterRow) ws['!autofilter'] = { ref: XLSX.utils.encode_range({ s: { r: filterRow, c: 0 }, e: { r: aoa.length - 1, c: width - 1 } }) };
      XLSX.utils.book_append_sheet(wb, ws, name);
    };
    add('ap', [[], AP_HEAD, ...r.ap.map((a, i) => LH.apRow(r, a, i))], [32, 12, 12, 20, 12, 12, 12], 1);
    add('ar', [[], AR_HEAD, ...r.ar.map((a, i) => LH.arRow(r, a, i))], [32, 12, 12, 16, 20, 12, 12, 12], 1);
    const xl = !!r.xero; const glLink = (g) => LH.xeroUrl(r, LH.xeroLine(r, g.sr)); const fLink = (f) => { const x = LH.xeroRefs(r, f)[0]; return x ? LH.xeroUrl(r, x) : ''; };
    add('gl', [xl ? [...GL_HEAD, 'Xero link'] : GL_HEAD, ...r.gl.map((g) => (xl ? [...LH.glRow(r, g), glLink(g)] : LH.glRow(r, g)))], [7, 11, 18, 26, 36, 16, 12, 12, 10, 7, 9, 22, 10, 28, 12, 12, 12, 10, 12, 12, 12, 14, 40], 0);
    const lay = LH.summaryLayout(r); wb.__summary = lay;
    add('Summary', lay.rows, [34, 10, 28, 10, 30, 10], null);
    wb.Sheets.Summary['!autofilter'] = { ref: XLSX.utils.encode_range({ s: { r: lay.head, c: 0 }, e: { r: lay.countEnd, c: lay.cols - 1 } }) };
    add('Review Findings', [xl ? [...RF_HEAD, 'Xero link'] : RF_HEAD, ...r.findings.map((f) => (xl ? [...LH.rfRow(f), fLink(f)] : LH.rfRow(f)))], [8, 9, 22, 24, 34, 11, 10, 70, 50, 34, 26, 24, 12, 7, 30], 0);
    wb.Sheets['Review Findings']['!cols'].forEach((c, i) => { if (i === 4 || i === 5) c.hidden = true; }); // Test and Verdict
    return wb;
  }
  const fileName = (r) => `Ledger_Review_${String(r.client).replace(/[^\w .-]/g, '').replace(/\s+/g, '_')}_${new Date().toISOString().slice(0, 10)}.xlsx`;
  // the finished .xlsx bytes, with the Summary's colours (Summary is the 4th sheet: ap, ar, gl, Summary, Review Findings)
  const workbookBytes = (r) => { const wb = buildWorkbook(r); return styleSummary(new Uint8Array(XLSX.write(wb, { bookType: 'xlsx', type: 'array' })), 4, wb.__summary); };
  LH.exportWorkbook = (r) => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([workbookBytes(r)], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })); a.download = fileName(r); document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000); };
  // the review as a workbook File, to send edited data back to Claude
  LH.workbookFile = (r) => new File([workbookBytes(r)], fileName(r).replace('Ledger_Review_', 'Edited_Ledger_'), { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  LH.download = function (text, name, type = 'application/json') {
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type })); a.download = name; document.body.appendChild(a); a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  };
})();
