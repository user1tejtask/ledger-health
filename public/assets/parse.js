/* Ledger Health – read an uploaded GL (and optional AR / AP / chart of accounts) into the plugin's template shape.
   Follows the Ledger Review plugin's structuring conventions (template-profile.json, source-layouts.md). */
(function () {
  const LH = (window.LH = window.LH || {});
  const norm = (s) => String(s ?? '').toLowerCase().replace(/[\s\u00a0]+/g, ' ').replace(/[^a-z0-9/& ]/g, '').replace(/\s+/g, ' ').trim();

  const ALIASES = {
    date: ['date', 'txn date', 'transaction date', 'posting date', 'date posted', 'invoice date'],
    source: ['source', 'transaction type', 'txn type', 'trans type', 'type'],
    contact: ['contact', 'name', 'payee', 'supplier', 'customer', 'contact name', 'vendor'],
    description: ['description', 'details', 'memo', 'memodescription', 'narrative', 'particulars'],
    reference: ['reference', 'ref', 'num', 'no', 'number', 'invoice number', 'invoice no'],
    debit: ['debit', 'dr', 'debit gbp', 'money out', 'paid out'],
    credit: ['credit', 'cr', 'credit gbp', 'money in', 'paid in'],
    amount: ['amount', 'net', 'net amount', 'value', 'net gbp'],
    gross: ['gross', 'gross amount', 'total', 'amount inc vat'],
    vatAmount: ['vat', 'vat amount', 'tax', 'tax amount', 'gst', 'vat gbp', 'tax gbp', 'gstvat'],
    vatRate: ['vat rate', 'tax rate', 'rate'],
    vatRateName: ['vat rate name', 'tax rate name', 'tax code', 'vat code', 'tax type', 'tc'],
    accountCode: ['account code', 'code', 'nominal code', 'nc', 'account no', 'gl code'],
    account: ['account', 'account name', 'nominal', 'nominal name', 'gl account'],
    accountType: ['account type', 'accts group', 'account group', 'class', 'account class'],
  };
  const ROLE_WORDS = { gl: ['gl', 'general ledger', 'ledger', 'transactions', 'account transactions', 'detail'], ap: ['ap', 'payable', 'payables', 'bills', 'creditors', 'supplier'], ar: ['ar', 'receivable', 'receivables', 'debtors', 'customer'], coa: ['coa', 'chart', 'chart of accounts', 'accounts'] };
  const GROUP_MAP = { 'bank': 'Asset', 'current asset': 'Asset', 'fixed asset': 'Asset', 'inventory': 'Asset', 'non-current asset': 'Asset', 'noncurrent asset': 'Asset', 'prepayment': 'Asset', 'depreciation': 'Asset', 'asset': 'Asset',
    'current liability': 'Liability', 'liability': 'Liability', 'non-current liability': 'Liability', 'noncurrent liability': 'Liability', 'equity': 'Equity',
    'revenue': 'Revenue', 'sales': 'Revenue', 'other income': 'Revenue', 'income': 'Revenue', 'expense': 'Expense', 'overhead': 'Expense', 'overheads': 'Expense', 'direct costs': 'Expense', 'direct cost': 'Expense', 'cost of sales': 'Expense' };
  const SAGE_TYPES = { PI: 'Payable Invoice', PC: 'Payable Credit Note', PP: 'Payable Payment', SI: 'Receivable Invoice', SC: 'Receivable Credit Note', SR: 'Receivable Payment', JD: 'Manual Journal', JC: 'Manual Journal', BP: 'Spend Money', BR: 'Receive Money' };
  const QB_TYPES = { 'bill': 'Payable Invoice', 'bill payment (cheque)': 'Payable Payment', 'bill payment': 'Payable Payment', 'invoice': 'Receivable Invoice', 'payment': 'Receivable Payment', 'journal entry': 'Manual Journal', 'expense': 'Spend Money', 'deposit': 'Receive Money', 'transfer': 'Bank Transfer', 'credit note': 'Receivable Credit Note', 'supplier credit': 'Payable Credit Note' };

  const num = (v) => { if (v == null || v === '') return 0; if (typeof v === 'number') return v; let s = String(v).trim(); const neg = /^\(.*\)$/.test(s) || /cr$/i.test(s) || /^-/.test(s); s = s.replace(/[^0-9.]/g, ''); const n = parseFloat(s); return isNaN(n) ? 0 : neg ? -n : n; };
  const rate = (v, name) => {
    if (v !== '' && v != null) { if (typeof v === 'number') return v > 1 ? v / 100 : v; const s = String(v).replace('%', '').trim(); const n = parseFloat(s); if (!isNaN(n)) return n > 1 ? n / 100 : n; }
    const m = String(name || '').match(/(\d+(?:\.\d+)?)\s*%/); if (m) return +m[1] / 100;
    return 0;
  };
  const MON = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, sept: 8, oct: 9, nov: 10, dec: 11 };
  const iso = (y, m, d) => `${y}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  function toDate(v) {
    if (v == null || v === '') return '';
    if (v instanceof Date && !isNaN(v)) return iso(v.getFullYear(), v.getMonth(), v.getDate());
    if (typeof v === 'number' && v > 20000 && v < 80000) { const d = new Date(Math.round((v - 25569) * 864e5)); return iso(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()); }
    const s = String(v).trim(); let m;
    if ((m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/))) return iso(+m[1], +m[2] - 1, +m[3]);
    if ((m = s.match(/^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{2,4})$/))) { const y = +m[3] < 100 ? 2000 + +m[3] : +m[3]; return iso(y, +m[2] - 1, +m[1]); } // UK day-first
    if ((m = s.match(/^(\d{1,2})[\s-]([A-Za-z]{3,9})[\s-](\d{2,4})$/))) { const mo = MON[m[2].slice(0, 4).toLowerCase()] ?? MON[m[2].slice(0, 3).toLowerCase()]; if (mo != null) { const y = +m[3] < 100 ? 2000 + +m[3] : +m[3]; return iso(y, mo, +m[1]); } }
    const d = new Date(s); return isNaN(d) ? '' : iso(d.getFullYear(), d.getMonth(), d.getDate());
  }
  LH.toDate = toDate;

  function roleOf(name) {
    const n = norm(name);
    for (const [role, words] of Object.entries(ROLE_WORDS)) if (words.includes(n) || words.some((w) => !w.includes(' ') && n.split(' ').includes(w)) || words.some((w) => w.includes(' ') && n.includes(w))) return role;
    return null;
  }
  function findHeaderRow(rows, need) {
    for (let i = 0; i < Math.min(rows.length, 40); i++) {
      const cells = rows[i].map(norm); const flat = cells.map((c) => c.replace(/ /g, ''));
      const hits = need.filter((alts) => cells.some((c, j) => alts.includes(c) || alts.some((a) => a.replace(/ /g, '') === flat[j]))).length;
      if (hits >= 2) return i;
    }
    return -1;
  }
  // Loose matches used when no exact heading is found (e.g. "Nominal A/C Ref", "Txn Date", "Payee / Payer")
  const FUZZY = {
    date: (x) => /\bdate\b/.test(x) && !/due|created|modified|period/.test(x),
    debit: (x) => /\bdebit|\bdr\b|money out|paid out|payments?\b/.test(x),
    credit: (x) => /\bcredit|\bcr\b|money in|paid in|receipts?\b/.test(x),
    accountCode: (x) => /(account|nominal|gl|a\/c|ledger)/.test(x) && /(code|no|number|ref|id)\b/.test(x),
    account: (x) => /(account|nominal|a\/c|ledger|category)/.test(x) && !/(code|no|number|ref|type|group|class|id)\b/.test(x),
    accountType: (x) => /(account|nominal)/.test(x) && /(type|group|class)/.test(x),
    vatRateName: (x) => /(vat|tax|gst)/.test(x) && /(code|name|type)/.test(x),
    vatRate: (x) => /(vat|tax|gst)/.test(x) && /(rate|%)/.test(x),
    vatAmount: (x) => /(vat|tax|gst)/.test(x),
    gross: (x) => /gross|inc vat|incl/.test(x),
    amount: (x) => /amount|value|\bnet\b/.test(x),
    source: (x) => /(source|transaction type|txn type|trans type|type)/.test(x),
    contact: (x) => /(contact|payee|payer|supplier|customer|vendor|\bname\b|counterparty)/.test(x),
    description: (x) => /(desc|detail|memo|narrat|particular|text)/.test(x),
    reference: (x) => /(ref|invoice no|invoice number|\bnum\b|\bno\b)/.test(x),
  };
  LH.GL_FIELDS = [['date', 'Date'], ['source', 'Source / type'], ['contact', 'Contact'], ['description', 'Description'], ['reference', 'Reference'], ['debit', 'Debit'], ['credit', 'Credit'], ['amount', 'Amount (one column, +/-)'], ['gross', 'Gross'], ['vatAmount', 'VAT amount'], ['vatRate', 'VAT rate'], ['vatRateName', 'VAT rate name / tax code'], ['accountCode', 'Account code'], ['account', 'Account'], ['accountType', 'Account type / group']];
  function guessMap(headers) {
    const h = headers.map(norm); const used = new Set(); const map = {};
    const order = ['date', 'debit', 'credit', 'accountCode', 'account', 'accountType', 'vatRateName', 'vatRate', 'vatAmount', 'gross', 'amount', 'source', 'contact', 'description', 'reference'];
    const flat = h.map((x) => x.replace(/ /g, ''));
    for (const k of order) { const i = h.findIndex((x, j) => !used.has(j) && x && (ALIASES[k].includes(x) || ALIASES[k].some((a) => a.replace(/ /g, '') === flat[j]))); if (i >= 0) { map[k] = i; used.add(i); } }
    for (const k of order) { if (map[k] != null) continue; if (k === 'amount' && (map.debit != null || map.credit != null)) continue; const i = h.findIndex((x, j) => !used.has(j) && x && x !== 'sr no' && FUZZY[k](x)); if (i >= 0) { map[k] = i; used.add(i); } }
    return map;
  }
  LH.guessMap = guessMap;
  // The TejTeams template (also what this site exports): "Gross" holds the VAT amount and "VAT" the rate
  const isTemplateHead = (headers) => { const H = headers.map(norm); return H.includes('accts group') || (H.includes('sr no') && H.includes('vat rate name') && H.includes('gross')); };
  const groupFrom = (type, code, name) => {
    const t = norm(type); if (GROUP_MAP[t]) return { group: GROUP_MAP[t], how: 'type' };
    if (['asset', 'liability', 'equity', 'revenue', 'expense'].includes(t)) return { group: t[0].toUpperCase() + t.slice(1), how: 'type' };
    const n = parseInt(String(code).replace(/\D/g, ''), 10); const nm = norm(name);
    if (/accumulated|depreciation$|bank|cash|debtors|receivable|prepayment|stock|inventory|equipment|vehicle/.test(nm) && !/fee|charge|expense|interest/.test(nm)) return { group: 'Asset', how: 'name' };
    if (/payable|creditors|vat|paye|loan|accrual|tax|director/.test(nm) && !/fee|interest|expense/.test(nm)) return { group: 'Liability', how: 'name' };
    if (/sales|revenue|income|turnover/.test(nm)) return { group: 'Revenue', how: 'name' };
    if (!isNaN(n)) { if (n < 200) return { group: 'Asset', how: 'code' }; if (n < 300) return { group: 'Revenue', how: 'code' }; if (n < 600) return { group: 'Expense', how: 'code' }; if (n < 800) return { group: 'Asset', how: 'code' }; if (n < 900) return { group: 'Liability', how: 'code' }; return { group: 'Equity', how: 'code' }; }
    return { group: 'Expense', how: 'guess' };
  };
  const srcName = (s) => { const t = String(s || '').trim(); if (!t) return ''; if (SAGE_TYPES[t.toUpperCase()]) return SAGE_TYPES[t.toUpperCase()]; return QB_TYPES[t.toLowerCase()] || t; };

  /* GL rows from a sheet (array of arrays) with an optional column map override */
  function readGL(rows, isTemplate, mapOverride, headerRow) {
    const hi = headerRow != null && headerRow >= 0 ? headerRow : findHeaderRow(rows, [ALIASES.date, ALIASES.debit, ALIASES.credit, ALIASES.account, ALIASES.amount]);
    if (hi < 0) throw new Error('Could not find the heading row (needs Date and Debit/Credit or Amount columns).');
    const headers = rows[hi].map((x) => String(x ?? '').replace(/\s+/g, ' ').trim());
    let map = mapOverride || guessMap(headers);
    if (isTemplate == null) isTemplate = isTemplateHead(headers);
    if (isTemplate && !mapOverride) { const H = headers.map(norm); const ix = (n) => H.indexOf(norm(n)); map = { date: ix('Date'), source: ix('Source'), contact: ix('Contact'), description: ix('Description'), reference: ix('Reference'), debit: ix('Debit'), credit: ix('Credit'), vatAmount: ix('Gross'), vatRate: ix('VAT Rate'), vatRateName: ix('VAT Rate Name'), accountCode: ix('Account Code'), account: ix('Account'), accountType: ix('Accts Group') }; }
    const get = (r, k) => (map[k] != null && map[k] >= 0 ? r[map[k]] : '');
    const out = []; let block = null; const how = {};
    for (let i = hi + 1; i < rows.length; i++) {
      const r = rows[i]; if (!r || r.every((c) => c == null || String(c).trim() === '')) continue;
      const first = String(r.find((c) => c != null && String(c).trim() !== '') ?? '').trim();
      const filled = r.filter((c) => c != null && String(c).trim() !== '').length;
      if (/^(total|opening balance|closing balance|net movement|balance b\/f|balance c\/f|grand total)/i.test(first)) continue;
      const d = toDate(get(r, 'date'));
      if (!d && filled <= 2) { // account block heading, e.g. "429 - General Expenses"
        const m = first.match(/^\s*(\w+)\s*-\s*(.+)$/); block = m ? { code: m[1], name: m[2].trim() } : { code: '', name: first }; continue;
      }
      let debit = num(get(r, 'debit')), credit = num(get(r, 'credit'));
      if (map.debit == null && map.credit == null) { const a = num(get(r, 'amount')); debit = a > 0 ? a : 0; credit = a < 0 ? -a : 0; }
      if (debit < 0) { credit += -debit; debit = 0; } if (credit < 0) { debit += -credit; credit = 0; }
      if (!d && !debit && !credit) continue;
      const vName = String(get(r, 'vatRateName') || '').trim();
      let vat = num(get(r, 'vatAmount'));
      if (!vat && map.gross != null && map.amount != null) vat = num(get(r, 'gross')) - num(get(r, 'amount'));
      const rt = rate(get(r, 'vatRate'), vName);
      const accName = String(get(r, 'account') || (block && block.name) || '').trim();
      const accCode = String(get(r, 'accountCode') || (block && block.code) || '').trim();
      const typ = String(get(r, 'accountType') || '').trim();
      const g = groupFrom(typ, accCode, accName); how[accName] = g.how;
      out.push({ date: d, source: srcName(get(r, 'source')), contact: String(get(r, 'contact') || '').trim(), description: String(get(r, 'description') || '').trim(), reference: String(get(r, 'reference') ?? '').trim(),
        debit: Math.round(debit * 100) / 100, credit: Math.round(credit * 100) / 100, gross: Math.round(vat * 100) / 100, vat: rt, vatRate: rt, vatRateName: vName,
        accountCode: accCode, account: accName, acctsGroup: g.group, accType: typ });
    }
    return { rows: out, headers, map, headerRow: hi, groupHow: how, template: !!isTemplate };
  }
  function readOpenItems(rows, kind) {
    const hi = findHeaderRow(rows, [['contact', 'name', 'customer', 'supplier'], ['invoice date', 'date'], ['due date', 'due'], ['total', 'amount due', 'due', 'balance', 'outstanding']]);
    if (hi < 0) return [];
    const H = rows[hi].map(norm); const ix = (alts) => H.findIndex((h) => alts.includes(h));
    const c = { contact: ix(['contact', 'name', 'customer', 'supplier']), date: ix(['invoice date', 'date']), due: ix(['due date', 'due']), num: ix(['invoice number', 'number', 'invoice no', 'num']), ref: ix(['invoice reference', 'reference', 'ref']), total: ix(['total', 'amount due', 'balance', 'outstanding', 'due']) };
    const out = []; let block = '';
    for (let i = hi + 1; i < rows.length; i++) {
      const r = rows[i]; if (!r || r.every((x) => x == null || String(x).trim() === '')) continue;
      const first = String(r.find((x) => x != null && String(x).trim() !== '') ?? '').trim();
      if (/^total/i.test(first)) continue;
      const d = toDate(r[c.date]); if (!d) { if (r.filter((x) => x != null && String(x).trim() !== '').length <= 2) block = first; continue; }
      const contact = c.contact >= 0 && r[c.contact] ? String(r[c.contact]).trim() : block;
      const item = { contact, invoiceDate: d, dueDate: toDate(r[c.due]) || d, invoiceReference: c.ref >= 0 ? String(r[c.ref] ?? '').trim() : '', total: num(r[c.total]) };
      if (kind === 'ar') item.invoiceNumber = c.num >= 0 ? String(r[c.num] ?? '').trim() : '';
      if (kind === 'ap' && !item.invoiceReference && c.num >= 0) item.invoiceReference = String(r[c.num] ?? '').trim();
      out.push(item);
    }
    return out;
  }
  function readChart(rows) {
    const hi = findHeaderRow(rows, [['code', 'account code', 'nominal code'], ['name', 'account', 'account name'], ['type', 'account type'], ['class', 'account class']]);
    if (hi < 0) return [];
    const H = rows[hi].map(norm); const ix = (alts) => H.findIndex((h) => alts.includes(h));
    const c = { code: ix(['code', 'account code', 'nominal code', '*code']), name: ix(['name', 'account', 'account name', '*name']), type: ix(['type', 'account type', '*type']), cls: ix(['class', 'account class']) };
    return rows.slice(hi + 1).filter((r) => r && r[c.name]).map((r) => { const type = String(r[c.type] ?? '').trim(); return { code: String(r[c.code] ?? '').trim(), name: String(r[c.name]).trim(), type, group: groupFrom(r[c.cls] || type, r[c.code], r[c.name]).group }; });
  }

  /* Read one or more uploaded files. Returns {gl, ar, ap, chart, report} */
  LH.readFiles = async function (files, opts = {}) {
    const sheets = [];
    for (const f of files) {
      const buf = await f.arrayBuffer();
      const wb = XLSX.read(buf, { type: 'array', cellDates: true, raw: false });
      for (const name of wb.SheetNames) {
        const rows = XLSX.utils.sheet_to_json(wb.Sheets[name], { header: 1, defval: '', raw: true });
        if (!rows.length) continue;
        sheets.push({ file: f.name, name, rows, role: roleOf(name) || (files.length > 1 ? roleOf(f.name.replace(/\.[^.]+$/, '')) : null) });
      }
    }
    const NEED = [ALIASES.date, ALIASES.debit, ALIASES.credit, ALIASES.account, ALIASES.amount];
    sheets.forEach((s, i) => { s.key = i; s.headerRow = findHeaderRow(s.rows, NEED); });
    const isTemplateGl = (s) => s.headerRow >= 0 && isTemplateHead(s.rows[s.headerRow]);
    let glSheet = opts.sheetKey != null ? sheets[opts.sheetKey] : null;
    // prefer the sheet with an account column and the most dated rows, so a bank statement tab is not picked over the ledger
    const score = (s) => { if (s.headerRow < 0) return -1; const m = guessMap(s.rows[s.headerRow].map((x) => String(x ?? ''))); return (s.role === 'gl' ? 1e9 : 0) + (isTemplateGl(s) ? 2e9 : 0) + (m.account != null || m.accountCode != null ? 1e8 : 0) + s.rows.length; };
    if (!glSheet) glSheet = [...sheets].sort((a, b) => score(b) - score(a))[0];
    if (!glSheet || (glSheet.headerRow < 0 && opts.headerRow == null)) throw new Error('No general ledger found. Upload a GL / Account Transactions export with Date and Debit/Credit columns.');
    const gl = readGL(glSheet.rows, opts.map ? false : null, opts.map, opts.headerRow != null ? opts.headerRow : glSheet.headerRow);
    const arS = sheets.find((s) => s.role === 'ar' && s !== glSheet), apS = sheets.find((s) => s.role === 'ap' && s !== glSheet), coaS = sheets.find((s) => s.role === 'coa' && s !== glSheet);
    const ar = arS ? readOpenItems(arS.rows, 'ar') : [], ap = apS ? readOpenItems(apS.rows, 'ap') : [], chart = coaS ? readChart(coaS.rows) : [];
    // account types from the chart where we have it
    if (chart.length) { const byName = new Map(chart.map((a) => [norm(a.name), a])); const byCode = new Map(chart.map((a) => [norm(a.code), a]));
      gl.rows.forEach((g) => { const a = byCode.get(norm(g.accountCode)) || byName.get(norm(g.account)); if (a) { g.acctsGroup = a.group; g.accType = a.type; gl.groupHow[g.account] = 'chart'; } }); }
    const chartFromGl = chart.length ? chart : [...new Map(gl.rows.map((g) => [g.account, { code: g.accountCode, name: g.account, type: GROUP_MAP[norm(g.accType)] ? g.accType : '', group: g.acctsGroup }])).values()];
    const dr = gl.rows.reduce((s, g) => s + g.debit, 0), cr = gl.rows.reduce((s, g) => s + g.credit, 0);
    const dates = gl.rows.map((g) => g.date).filter(Boolean).sort();
    const guessed = Object.entries(gl.groupHow).filter(([, h]) => h === 'code' || h === 'guess' || h === 'name').map(([a]) => a);
    return { gl: gl.rows, ar, ap, chart: chartFromGl, glSheet: { key: glSheet.key, file: glSheet.file, name: glSheet.name, headers: gl.headers, map: gl.map, headerRow: gl.headerRow, template: gl.template, preview: glSheet.rows.slice(0, 40).map((r) => r.slice(0, 40).map((c) => (c instanceof Date ? c.toISOString().slice(0, 10) : String(c ?? '')).slice(0, 40))) },
      sheets: sheets.map((s) => ({ key: s.key, label: (files.length > 1 ? s.file + ' – ' : '') + s.name, rows: s.rows.length })),
      mapped: { accountCode: gl.rows.filter((g) => g.accountCode).length, account: gl.rows.filter((g) => g.account).length, contact: gl.rows.filter((g) => g.contact).length },
      report: { lines: gl.rows.length, debit: Math.round(dr * 100) / 100, credit: Math.round(cr * 100) / 100, balanced: Math.abs(dr - cr) < 0.05, from: dates[0] || '', to: dates[dates.length - 1] || '',
        arItems: ar.length, apItems: ap.length, chartAccounts: chart.length, accountsGuessed: guessed } };
  };
  LH.ALIASES = ALIASES;
})();
