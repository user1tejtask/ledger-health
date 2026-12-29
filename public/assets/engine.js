/* Ledger Health – review engine.
   A JavaScript port of the TejTeams Ledger Review plugin, step 3 (run_review.py) and the merge step
   (merge_review_findings.py). Rules, thresholds, categories and areas come from LH.CONFIG (rules-config.js). */
(function () {
  const LH = (window.LH = window.LH || {});
  const C = () => LH.CONFIG;

  const FLAG_COLS = ['Multiple Account Heads', 'Multiple VAT Rates', 'Low Cost Asset', 'Capital Item Review', 'Duplicate Invoice', 'Duplicate Bills'];
  const AREAS = () => C().review_areas;
  const CATS = () => C().review_categories;
  const SEV = { High: 0, Medium: 1, Low: 2 };
  // Points lost per open finding, and the most each area can lose (firm-wide checklist; total 100)
  const SEV_PTS = { High: 2, Medium: 1, Low: 0.25 };
  const AREA_CAP = { '1. Bank & cash': 25, '2. Sales ledger': 15, '3. Purchase ledger': 15, '4. Coding & VAT': 15, '5. Balance sheet integrity': 15, '6. P&L sense check': 5, '7. Compliance': 10 };

  const lower = (s) => String(s ?? '').toLowerCase();
  const hasWord = (t, words) => { t = lower(t); return words.some((w) => t.includes(w)); };
  const money = (x) => (+x || 0).toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const r2 = (x) => Math.round((+x || 0) * 100) / 100;
  const close = (a, b, tol = 0.005) => Math.abs(a - b) <= tol;
  const dnum = (iso) => (iso ? Date.parse(iso + 'T00:00:00Z') / 864e5 : NaN);
  const groupBy = (arr, keyFn) => { const m = new Map(); for (const x of arr) { const k = keyFn(x); if (!m.has(k)) m.set(k, []); m.get(k).push(x); } return m; };
  const uniq = (a) => [...new Set(a)];

  /* ------------------------------------------------------------------ fingerprint */
  function hash(str) { // FNV-1a 53-bit, good enough to detect changed lines
    let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
    for (let i = 0; i < str.length; i++) { const ch = str.charCodeAt(i); h1 = Math.imul(h1 ^ ch, 2654435761); h2 = Math.imul(h2 ^ ch, 1597334677); }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
  }
  LH.fingerprint = (g) => hash([g.date, g.source, g.contact, g.description, g.reference, r2(g.debit), r2(g.credit), r2(g.gross), g.vat, g.accountCode, g.account].join('|'));

  /* ------------------------------------------------------------------ findings */
  function Findings() { this.rows = []; }
  Findings.prototype.add = function (group, test, severity, lines, detail, action, contact = '', account = '', amount = null, date = '') {
    lines = (lines || []).filter((x) => x != null);
    this.rows.push({ id: 'F' + String(this.rows.length + 1).padStart(4, '0'), group, test, severity, srNos: lines.slice(0, 200), lineCount: lines.length,
      date, contact: contact || '', account: account || '', amount: amount == null ? null : r2(amount), detail, action, source: 'rule' });
  };

  // Within base lines, per key, flag lines whose value is not the single most common one (a tie flags every line).
  function minority(gl, base, keyFn, valFn) {
    const out = new Set();
    const groups = groupBy(gl.filter(base), keyFn);
    for (const [, lines] of groups) {
      const cnt = new Map(); lines.forEach((l) => { const v = valFn(l); cnt.set(v, (cnt.get(v) || 0) + 1); });
      if (cnt.size < 2) continue;
      const sorted = [...cnt.entries()].sort((a, b) => b[1] - a[1]);
      const main = sorted[0][1] > sorted[1][1] ? sorted[0][0] : '__TIE__';
      lines.forEach((l) => { if (valFn(l) !== main) out.add(l.sr); });
    }
    return out;
  }
  const mode = (vals) => { const c = new Map(); vals.forEach((v) => c.set(v, (c.get(v) || 0) + 1)); return [...c.entries()].sort((a, b) => b[1] - a[1]).map((e) => e[0]); };

  /* ------------------------------------------------------------------ rule tests (run_review.py) */
  LH.runTests = function (gl, ar, ap, accounts, period) {
    const cfg = C(); const F = new Findings();
    gl.forEach((g) => { g.net = r2(g.debit - g.credit); g._rate = Math.round((+g.vat || 0) * 10000) / 10000; });
    const expense = (g) => g.acctsGroup === 'Expense';
    const hasContact = (g) => !!g.contact;
    let scope = (g) => expense(g) && hasContact(g);
    if (cfg.standard_scope === 'supplier') { const s = scope; scope = (g) => s(g) && cfg.supplier_sources.includes(g.source); }
    const t = {};
    t['Multiple Account Heads'] = minority(gl, scope, (g) => g.contact, (g) => g.account);
    t['Multiple VAT Rates'] = minority(gl, scope, (g) => g.contact, (g) => g._rate);

    // fixed-asset accounts: source type first, name as fallback; never accumulated depreciation
    const faNames = new Set();
    if (accounts && accounts.length) {
      accounts.forEach((a) => { if (hasWord(a.name, cfg.accumulated_dep_words)) return;
        if (cfg.fixed_asset_types.includes(a.type) || (!a.type && a.group === 'Asset' && hasWord(a.name, cfg.fixed_asset_name_words))) faNames.add(a.name); });
    } else {
      uniq(gl.filter((g) => g.acctsGroup === 'Asset').map((g) => g.account)).forEach((n) => { if (n && hasWord(n, cfg.fixed_asset_name_words) && !hasWord(n, cfg.accumulated_dep_words)) faNames.add(n); });
    }
    const isFA = (g) => faNames.has(g.account);
    t['Low Cost Asset'] = new Set(gl.filter((g) => isFA(g) && !lower(g.description).startsWith('depreciation') && g.debit > 0 && g.debit <= cfg.low_cost_asset_max).map((g) => g.sr));
    t['Capital Item Review'] = new Set(gl.filter((g) => expense(g) && g.debit > cfg.capital_item_min).map((g) => g.sr));
    const dupSet = (lines, keyFn) => { const s = new Set(); for (const [, grp] of groupBy(lines, keyFn)) if (grp.length > 1) grp.forEach((g) => s.add(g.sr)); return s; };
    t['Duplicate Invoice'] = dupSet(gl.filter((g) => cfg.invoice_sources.includes(g.source) && g.credit > 0), (g) => [g.contact, g.reference, r2(g.credit)].join('|'));
    t['Duplicate Bills'] = dupSet(gl.filter((g) => cfg.bill_sources.includes(g.source) && g.debit > 0), (g) => [g.contact, g.reference, r2(g.debit)].join('|'));
    const flags = {};
    gl.forEach((g) => { flags[g.sr] = FLAG_COLS.map((c) => (t[c].has(g.sr) ? 'Yes' : '')); });

    // one finding per contact (or line) for each standard test
    const bySr = new Map(gl.map((g) => [g.sr, g]));
    for (const test of ['Multiple Account Heads', 'Multiple VAT Rates']) {
      const isAcc = test.startsWith('Multiple Account');
      const valOf = (g) => (isAcc ? g.account : r2(g._rate * 100) + '%');
      const flagged = gl.filter((g) => t[test].has(g.sr));
      for (const [contact, grp] of groupBy(flagged, (g) => g.contact)) {
        const vals = mode(grp.map(valOf)).map((v) => `${v} (${grp.filter((g) => valOf(g) === v).length})`);
        const usual = mode(gl.filter((g) => scope(g) && g.contact === contact).map(valOf)).slice(0, 2);
        const note = hasWord(contact, cfg.marketplace_contacts) ? ' (marketplace settlement contact - usually expected)' : '';
        F.add('Standard', test, note ? 'Low' : 'Medium', grp.map((g) => g.sr), `Usual: ${usual.join(', ')}; flagged lines on: ${vals.join(', ')}${note}`,
          'Confirm each flagged line belongs on that ' + (isAcc ? 'account' : 'VAT rate'), contact, '', grp.reduce((s, g) => s + g.net, 0), grp[0].date);
      }
    }
    gl.filter((g) => t['Low Cost Asset'].has(g.sr)).forEach((g) => F.add('Standard', 'Low Cost Asset', 'Medium', [g.sr], `${money(g.debit)} capitalised to ${g.account} - at or under £${cfg.low_cost_asset_max}`, 'Expense it unless it is part of a larger asset', g.contact, g.account, g.debit, g.date));
    gl.filter((g) => t['Capital Item Review'].has(g.sr)).forEach((g) => F.add('Standard', 'Capital Item Review', g.source !== 'Manual Journal' ? 'High' : 'Medium', [g.sr], `${money(g.debit)} to expense account ${g.account} (${g.source}): ${String(g.description).slice(0, 80)}`, 'Check whether it is a fixed asset to capitalise', g.contact, g.account, g.debit, g.date));
    for (const [test, side] of [['Duplicate Invoice', 'credit'], ['Duplicate Bills', 'debit']]) {
      const flagged = gl.filter((g) => t[test].has(g.sr));
      for (const [, grp] of groupBy(flagged, (g) => [g.contact, g.reference, r2(g[side])].join('|'))) {
        const sameDay = uniq(grp.map((g) => g.date)).length === 1; const amt = grp[0][side];
        F.add('Standard', test, sameDay ? 'Low' : 'High', grp.map((g) => g.sr), `${grp.length} lines of ${money(amt)}, ref ${grp[0].reference}: ` + (sameDay ? 'same date and reference - most likely split lines of one document, not a duplicate' : 'same reference and amount on different dates - possible double entry'),
          'Open the document; void the duplicate if entered twice', grp[0].contact, uniq(grp.map((g) => g.account)).slice(0, 3).join(', '), amt * grp.length, grp.map((g) => g.date).sort()[0]);
      }
    }

    // ---------- AR / AP payment matches ----------
    const ctrl = (words) => (g) => hasWord(g.account, words);
    const arCtrl = ctrl(['accounts receivable', 'debtors control', 'trade debtors']);
    const apCtrl = ctrl(['accounts payable', 'creditors control', 'trade creditors']);
    const anyAr = gl.some(arCtrl), anyAp = gl.some(apCtrl);
    const receipts = gl.filter((g) => cfg.receipt_sources.includes(g.source) && (!anyAr || arCtrl(g)));
    const payments = gl.filter((g) => cfg.payment_sources.includes(g.source) && (!anyAp || apCtrl(g)));
    function matchOpen(items, lines, refCols, area) {
      return items.map((r) => {
        const total = +r.total; const out = { amt: '', ref: '' };
        if (!isFinite(total)) return out;
        const sameC = lines.filter((l) => lower(l.contact) === lower(r.contact));
        const hitAmt = sameC.filter((l) => close(r2(l.debit + l.credit), Math.abs(total)));
        const refs = refCols.map((c) => String(r[c] || '').trim()).filter(Boolean);
        const hitRef = refs.length ? lines.filter((l) => refs.some((rf) => lower(l.reference + ' ' + l.description).includes(lower(rf)))) : [];
        if (hitAmt.length) out.amt = 'Yes'; if (hitRef.length) out.ref = 'Yes';
        if (hitAmt.length || hitRef.length) {
          const hits = uniq([...hitAmt, ...hitRef]);
          F.add('Allocation', `${area} open item already paid?`, 'High', hits.map((h) => h.sr),
            `Open ${area} item ${refs.join(', ') || '(no ref)'} for ${money(total)} dated ${r.invoiceDate || ''} has ${hitAmt.length ? 'a same-amount' : ''}${hitAmt.length && hitRef.length ? ' and ' : ''}${hitRef.length ? 'a same-reference' : ''} payment in the GL (${uniq(hits.map((h) => h.source)).join(', ')}, ${hits.map((h) => h.date).sort()[0]})`,
            'Allocate the payment to this item, or explain why both stay open', r.contact, '', total, r.invoiceDate || '');
        }
        return out;
      });
    }
    const arFlags = ar && ar.length ? matchOpen(ar, receipts, ['invoiceNumber', 'invoiceReference'], 'AR') : [];
    const apFlags = ap && ap.length ? matchOpen(ap, payments, ['invoiceReference'], 'AP') : [];

    // ---------- deeper: allocation ----------
    const documents = (src, ctl, side) => [...groupBy(gl.filter((g) => src.includes(g.source) && ctl(g)), (g) => [g.contact, g.reference, g.date].join('|')).values()]
      .map((grp) => ({ contact: grp[0].contact, reference: grp[0].reference, date: grp[0].date, amount: r2(grp.reduce((s, g) => s + g[side], 0)), sr: grp[0].sr }));
    const bills = anyAp ? documents(cfg.bill_sources, apCtrl, 'credit') : [];
    if (bills.length) {
      const pays = gl.filter((g) => g.source === 'Payable Payment' && apCtrl(g));
      for (const p of pays) {
        const amt = p.debit; const own = bills.filter((b) => b.contact === p.contact);
        if (amt > 0 && !own.some((b) => close(b.amount, amt))) {
          const other = bills.find((b) => close(b.amount, amt) && b.contact !== p.contact);
          if (other) F.add('Allocation', "Payment matches another supplier's bill", 'High', [p.sr, other.sr], `Payment of ${money(amt)} to ${p.contact} matches no bill of theirs but matches ${other.contact} bill ${other.reference} (${other.date})`, 'Check the payee and re-allocate if posted to the wrong contact', p.contact, '', amt, p.date);
        }
        const early = own.filter((b) => close(b.amount, amt) && dnum(b.date) > dnum(p.date) + 1);
        if (early.length && !own.some((b) => dnum(b.date) <= dnum(p.date) && close(b.amount, amt)))
          F.add('Allocation', 'Payment dated before its bill', 'Medium', [p.sr, early[0].sr], `Payment of ${money(amt)} on ${p.date} only matches bill ${early[0].reference} dated ${early[0].date}`, 'Check dates - prepayment, or allocated to the wrong bill', p.contact, '', amt, p.date);
      }
      const spend = gl.filter((g) => g.source === 'Spend Money' && expense(g) && hasContact(g));
      const sm = [...groupBy(spend, (g) => [g.contact, g.date, g.reference].join('|')).values()].map((grp) => ({ contact: grp[0].contact, date: grp[0].date, gross: r2(grp.reduce((s, g) => s + g.debit, 0) + Math.abs(grp.reduce((s, g) => s + g.gross, 0))), sr: grp[0].sr }));
      const ppay = gl.filter((g) => g.source === 'Payable Payment' && apCtrl(g)); const win = cfg.possible_duplicate_window_days;
      for (const s of sm) {
        const sameAmt = bills.filter((b) => b.contact === s.contact && close(b.amount, s.gross, 0.01));
        const paid = ppay.filter((p) => p.contact === s.contact && close(p.debit, s.gross, 0.01));
        if (paid.length >= sameAmt.length) continue;
        const b = sameAmt.find((x) => Math.abs(dnum(x.date) - dnum(s.date)) <= win);
        if (b) F.add('Allocation', 'Spend Money matches a bill', 'High', [s.sr, b.sr], `Spend Money ${money(s.gross)} to ${s.contact} on ${s.date} matches bill ${b.reference} (${b.date}) - the cost may be booked twice`, 'If it paid the bill, delete the Spend Money and allocate the bank line to the bill', s.contact, '', s.gross, s.date);
      }
      for (const [contact, grp] of groupBy(bills, (b) => b.contact)) {
        for (const [amtKey, g2] of groupBy(grp, (b) => r2(b.amount))) {
          if (g2.length < 2 || +amtKey <= 0) continue;
          g2.sort((a, b) => dnum(a.date) - dnum(b.date));
          const near = g2.some((b, i) => i > 0 && dnum(b.date) - dnum(g2[i - 1].date) <= win);
          if (near && uniq(g2.map((b) => b.reference)).length > 1) {
            const recurring = g2.length >= 4;
            F.add('Allocation', 'Possible duplicate bill (different reference)', recurring ? 'Low' : 'Medium', g2.map((b) => b.sr), `${g2.length} bills of ${money(+amtKey)} from ${contact} within ${win} days, references ${uniq(g2.map((b) => b.reference)).slice(0, 4).join(', ')}`,
              recurring ? 'Recurring price - likely genuine; spot-check one pair' : 'Compare the documents - same invoice entered with a typo in the reference?', contact, '', +amtKey, g2[0].date);
          }
        }
      }
    }

    // ---------- deeper: reconciliation ----------
    const bankFromTypes = (accounts || []).filter((a) => a.type === 'Bank').map((a) => a.name);
    const bankNames = new Set(bankFromTypes.length ? bankFromTypes : uniq(gl.map((g) => g.account)).filter((n) => n && hasWord(n, ['bank', 'current account', 'saver', 'paypal', 'card', 'cash']) && !hasWord(n, ['fee', 'charge', 'interest'])));
    const isBank = (g) => bankNames.has(g.account);
    for (const [acct, grp] of groupBy(gl.filter((g) => isBank(g) && g.source === 'Manual Journal'), (g) => g.account))
      F.add('Reconciliation', 'Manual journal posted to a bank account', 'High', grp.map((g) => g.sr), `${grp.length} manual journal lines (${money(grp.reduce((s, g) => s + g.net, 0))} net) on ${acct} - these never reconcile to a statement line`, 'Replace with bank transactions, or confirm the journal is a reconciling correction', '', acct, grp.reduce((s, g) => s + g.net, 0));
    const bl = gl.filter((g) => isBank(g) && g.source !== 'Bank Transfer');
    const low = [];
    for (const [, grp] of groupBy(bl, (g) => [g.account, g.date, g.net, g.contact].join('|'))) {
      if (grp.length < 2) continue;
      const refs = grp.map((g) => String(g.reference || '').trim()).filter(Boolean);
      let sev;
      if (uniq(grp.map((g) => g.source)).length > 1) sev = 'High';
      else if (refs.length === grp.length && uniq(refs).length === 1) sev = 'Medium';
      else { low.push(...grp); continue; }
      const g0 = grp[0];
      F.add('Reconciliation', 'Same bank movement recorded twice?', sev, grp.map((g) => g.sr), `${grp.length} lines of ${money(g0.net)} on ${g0.account} on ${g0.date} for ${g0.contact || 'no contact'} (${uniq(grp.map((g) => g.source)).join(', ')})` + (sev === 'Medium' ? `, ref ${refs[0]}` : ''), 'Check the bank statement shows the movement this many times; if not, one was reconciled against the wrong line', g0.contact, g0.account, g0.net, g0.date);
    }
    for (const [, grp] of groupBy(low, (g) => g.account + '|' + g.date.slice(0, 7))) {
      const c0 = grp.find((g) => g.contact);
      F.add('Reconciliation', 'Repeated identical bank lines (likely genuine)', 'Low', grp.map((g) => g.sr), `${grp.length} lines on ${grp[0].account} in ${grp[0].date.slice(0, 7)} repeat the same date, amount and contact (e.g. ${c0 ? c0.contact : 'no contact'} ${money(grp[0].net)})`, 'Spot-check against the statement', '', grp[0].account, grp.reduce((s, g) => s + g.net, 0));
    }
    const bt = gl.filter((g) => g.source === 'Bank Transfer');
    for (const [, grp] of groupBy(bt, (g) => g.date + '|' + r2(g.debit + g.credit))) {
      const v = r2(grp.reduce((s, g) => s + g.net, 0));
      if (Math.abs(v) > 0.01) F.add('Reconciliation', 'Bank transfer without its other side', 'Medium', grp.map((g) => g.sr), `Transfer of ${money(grp[0].debit + grp[0].credit)} on ${grp[0].date} does not net to zero (${money(v)})`, 'Check both bank accounts show the transfer', '', uniq(grp.map((g) => g.account)).join(', '), grp[0].debit + grp[0].credit, grp[0].date);
    }
    for (const [acct, grp] of groupBy(gl.filter((g) => hasWord(g.account, cfg.suspense_words)), (g) => g.account)) {
      const bal = r2(grp.reduce((s, g) => s + g.net, 0));
      if (Math.abs(bal) > 0.01) F.add('Reconciliation', 'Suspense / clearing account not cleared', Math.abs(bal) > 100 ? 'High' : 'Low', grp.map((g) => g.sr), `${acct} has ${grp.length} lines and a period movement of ${money(bal)}`, 'Clear each item to its correct account', '', acct, bal);
    }

    // ---------- deeper: account type ----------
    const bal = [...groupBy(gl, (g) => g.account + '|' + g.acctsGroup).values()].map((grp) => ({ account: grp[0].account, group: grp[0].acctsGroup, code: grp[0].accountCode, net: r2(grp.reduce((s, g) => s + g.net, 0)), lines: grp.length, firstSr: grp[0].sr }));
    for (const r of bal) {
      const g = r.group, n = r.net, name = String(r.account || '');
      if (g === 'Expense' && hasWord(name, cfg.fixed_asset_name_words) && !hasWord(name, ['repair', 'maint', 'hire', 'lease', 'rental', 'software', 'consumable', 'expense', 'running', 'fuel', 'insurance']))
        F.add('Account type', 'Asset-like account set up as an expense', 'Medium', [r.firstSr], `'${name}' is in the Expense class (${money(n)} in the period) but its name suggests a fixed asset`, 'Confirm the account type in the chart of accounts', '', name, n);
      if (hasWord(name, ['loan', 'hmrc', 'vat control', 'vat liability', 'vat payable', 'paye payable', 'accounts payable', 'accounts receivable', 'accrual', 'prepayment', 'corporation tax']) && (g === 'Expense' || g === 'Revenue') && !hasWord(name, ['interest', 'fee', 'charge', 'penalt']))
        F.add('Account type', 'Balance-sheet account in the P&L', 'High', [r.firstSr], `'${name}' is in the ${g} class - a loan / tax / control account should be a liability or asset`, 'Change the account type and move the balance', '', name, n);
      if (g === 'Revenue' && n > 0.01 && r.lines > 2 && !hasWord(name, ['refund', 'discount', 'return']))
        F.add('Account type', 'Revenue account with a debit movement', 'Low', [r.firstSr], `'${name}' moved ${money(n)} debit in the period`, 'Check for mis-posted costs or refunds', '', name, n);
      if (g === 'Expense' && n < -0.01 && r.lines > 2 && !hasWord(name, ['closing stock', 'currency', 'reimburse', 'recharge', 'rebate']))
        F.add('Account type', 'Expense account with a credit movement', 'Low', [r.firstSr], `'${name}' moved ${money(-n)} credit in the period`, 'Check for income or refunds posted to an expense', '', name, n);
      if (hasWord(name, ["director's loan", "directors' loan", 'directors loan']) && n > 0.01)
        F.add('Account type', "Directors' loan moved into debit", 'Medium', [r.firstSr], `${name} moved ${money(n)} debit in the period - may be overdrawn at the year end (s455 tax)`, 'Check the closing balance and whether it is repaid within 9 months', '', name, n);
    }

    // ---------- deeper: VAT ----------
    const vatOn = (g) => g.vat > 0;
    for (const [acct, grp] of groupBy(gl.filter((g) => vatOn(g) && expense(g) && hasWord(g.account, cfg.no_vat_account_words)), (g) => g.account))
      F.add('VAT', 'VAT claimed on a usually VAT-free cost', 'Medium', grp.map((g) => g.sr), `${grp.length} lines on ${acct} carry a ${Math.round(Math.max(...grp.map((g) => g._rate)) * 100)}% rate (VAT ${money(grp.reduce((s, g) => s + Math.abs(g.gross), 0))})`, 'Check the supplier invoices show VAT; otherwise change to Exempt / No VAT', uniq(grp.map((g) => g.contact).filter(Boolean)).slice(0, 3).join(', '), acct, grp.reduce((s, g) => s + g.net, 0));
    for (const [acct, grp] of groupBy(gl.filter((g) => vatOn(g) && hasWord(g.account, cfg.blocked_vat_words)), (g) => g.account))
      F.add('VAT', 'VAT reclaimed on entertainment', 'Medium', grp.map((g) => g.sr), `${grp.length} lines on ${acct} reclaim VAT (${money(grp.reduce((s, g) => s + Math.abs(g.gross), 0))}) - business entertainment VAT is blocked`, 'Change to No VAT unless it is staff entertainment', '', acct, grp.reduce((s, g) => s + g.net, 0));
    const badVat = gl.filter((g) => (String(g.vatRateName).includes('Income') && expense(g)) || (String(g.vatRateName).includes('Expenses') && g.acctsGroup === 'Revenue'));
    for (const [acct, grp] of groupBy(badVat, (g) => g.account))
      F.add('VAT', 'Income VAT code on a cost (or expense code on income)', 'Medium', grp.map((g) => g.sr), `${grp.length} lines on ${acct} (${grp[0].acctsGroup}) use ${uniq(grp.map((g) => g.vatRateName)).slice(0, 3).join(', ')}`, 'Use the matching VAT on Expenses / Income code - the VAT return boxes depend on it', uniq(grp.map((g) => g.contact).filter(Boolean)).slice(0, 3).join(', '), acct, grp.reduce((s, g) => s + g.net, 0));

    // ---------- deeper: other ----------
    const pers = gl.filter((g) => expense(g) && hasWord(g.contact + ' ' + g.description, cfg.personal_words));
    for (const [who, grp] of groupBy(pers, (g) => g.contact || g.description))
      F.add('Other', 'Possible personal spend', 'Medium', grp.map((g) => g.sr), `${grp.length} lines (${money(grp.reduce((s, g) => s + g.net, 0))}) to ${who} on ${uniq(grp.map((g) => g.account)).slice(0, 3).join(', ')}`, "Confirm business purpose; otherwise post to Directors' Loan", who, '', grp.reduce((s, g) => s + g.net, 0), grp[0].date);
    gl.filter((g) => expense(g) && g.debit >= cfg.round_sum_min && g.debit % 100 === 0 && g.source !== 'Manual Journal')
      .forEach((g) => F.add('Other', 'Round-sum expense', 'Low', [g.sr], `${money(g.debit)} to ${g.account} (${g.contact || g.description})`, 'Check there is an invoice behind it', g.contact, g.account, g.debit, g.date));
    for (const [, grp] of groupBy(gl.filter((g) => g.source === 'Manual Journal'), (g) => g.date + '|' + g.description)) {
      const total = grp.reduce((s, g) => s + g.debit, 0);
      if (total >= cfg.large_manual_journal_min) F.add('Other', 'Large manual journal', 'Low', grp.map((g) => g.sr), `Journal of ${money(total)} on ${grp[0].date}: ${String(grp[0].description).slice(0, 80)}`, 'Check it is supported and approved', '', '', total, grp[0].date);
    }
    if (period && (period.start || period.end)) {
      const out = gl.filter((g) => g.date && ((period.start && g.date < period.start) || (period.end && g.date > period.end)));
      if (out.length) F.add('Other', 'Lines outside the review period', 'Medium', out.map((g) => g.sr), `${out.length} lines dated outside ${period.start} to ${period.end}`, 'Check the export range or the posting dates', '', '', out.reduce((s, g) => s + g.net, 0));
    }
    const nod = gl.filter((g) => !g.date);
    if (nod.length) F.add('Other', 'Lines without a date', 'High', nod.map((g) => g.sr), `${nod.length} lines`, 'Fix the source data', '', '', nod.reduce((s, g) => s + g.net, 0));

    // ---------- material for Claude ----------
    const cm = gl.filter((g) => g.acctsGroup === 'Expense' || g.acctsGroup === 'Revenue' || isFA(g));
    const pattern = (d) => String(d || '').slice(0, 60).replace(/\d+/g, '#').replace(/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\b/gi, 'MON');
    cm.forEach((g) => { g._who = g.contact || '(no contact) ' + pattern(g.description); });
    const otherAcc = new Map([...groupBy(cm, (g) => g._who)].map(([w, grp]) => [w, mode(grp.map((g) => g.account)).slice(0, 5).join(', ')]));
    const combos = [...groupBy(cm, (g) => [g._who, g.account, g.acctsGroup].join('|')).values()].map((grp, i) => ({
      combo_id: 'C' + String(i + 1).padStart(4, '0'), who: grp[0]._who, account: grp[0].account, group: grp[0].acctsGroup, lines: grp.length,
      net: r2(grp.reduce((s, g) => s + g.net, 0)), sources: uniq(grp.map((g) => g.source).filter(Boolean)).slice(0, 3).join(','),
      examples: uniq(grp.map((g) => String(g.description || '').slice(0, 50)).filter(Boolean)).slice(0, 3).join(' | '),
      srs: grp.slice(0, 50).map((g) => g.sr), fps: grp.map((g) => g.fp), other_accounts: otherAcc.get(grp[0]._who) }));
    const typeOf = new Map((accounts || []).map((a) => [a.name, a]));
    const accts = bal.map((b) => ({ ...b, type: (typeOf.get(b.account) || {}).type || '' }));

    const summary = { glLines: gl.length, period: [gl.map((g) => g.date).filter(Boolean).sort()[0] || '', gl.map((g) => g.date).filter(Boolean).sort().slice(-1)[0] || ''],
      standardFlags: Object.fromEntries(FLAG_COLS.map((c) => [c, t[c].size])), fixedAssetAccounts: [...faNames], combos: combos.length, accounts: accts.length,
      arItems: (ar || []).length, apItems: (ap || []).length };
    return { flags, arFlags, apFlags, findings: F.rows, combos, accounts: accts, summary };
  };

  /* ------------------------------------------------------------------ categories and areas (merge_review_findings.py) */
  const KEYWORD_RULES = [
    ['Intercompany', /inter[\s-]?compan|inter[\s-]?transfer|intra[\s-]?group|group compan/],
    ['Registration', /registration|threshold/],
    ['Grossing up', /gross(ing|ed)?[\s-]?up|net of (platform|marketplace|seller|merchant)|platform fee|recorded net/],
    ['Year End Accounts', /accru|prepa(y|id)|deferred income|depreciat|year[\s-]?end|closing stock|opening stock/],
    ['Payroll', /payroll|\bpaye\b|wages?\b|salar|national insurance|\bnics?\b|pension|employment status/],
    ['HMRC', /hmrc|\bvat\b|corporation tax|cotax|\bct\b|s455|self assessment/],
  ];
  function defaultCategory(test, detail = '', account = '', area = '') {
    const t = lower(test);
    if (t === 'multiple account heads') return 'Multiple Account Heads';
    if (t === 'multiple vat rates') return 'Multiple VAT Rates';
    if (t.includes('low cost asset')) return 'Low Cost Asset';
    if (t.includes('capital item')) return 'Capital Item Review';
    if (t.includes('duplicate invoice') || t.includes('duplicate bill')) return 'Duplicate Invoice/Bills';
    if (t.includes('personal spend')) return 'Possible Personal spend';
    const text = [test, detail, account].map((x) => String(x || '')).join(' | ').toLowerCase();
    for (const [cat, pat] of KEYWORD_RULES) if (pat.test(text)) return cat;
    if (['account head', 'wrong account heads'].includes(lower(area)) || t.includes('account head')) return 'Wrong Account Heads';
    return 'Other';
  }
  function pickCategory(given, test, detail, account, area) {
    const g = CATS().find((c) => lower(c) === lower(String(given || '').trim()));
    return g || defaultCategory(test, detail, account, area);
  }
  const areaKey = (x) => String(x || '').replace(/^\s*\d+\s*[.)]\s*/, '').trim().toLowerCase();
  const CLEARING = 'clearing|paypal|stripe|shopify|klarna|amazon|ebay|etsy|square|sumup|zettle|gateway|wallet';
  function defaultArea(test, detail = '', account = '', oldArea = '', category = '') {
    const [BANK, SALES, PURCH, CODING, BS, PL, COMPL] = AREAS();
    const t = lower(test), o = areaKey(oldArea), cat = String(category || '');
    const text = [test, detail, account].map((x) => String(x || '')).join(' | ').toLowerCase(); const acc = lower(account);
    if (cat === 'Payroll' || cat === 'Registration' || /\bcis\b|domestic reverse|\bdrc\b|vat control|vat return|payroll (report|journal)|registration threshold/.test(text)) return COMPL;
    if (t === 'multiple account heads' || t === 'multiple vat rates' || t.includes('low cost asset') || t.includes('capital item')) return CODING;
    if (t.includes('duplicate invoice')) return SALES;
    if (t.includes('duplicate bill')) return PURCH;
    if (['account head', 'vat', 'coding'].includes(o)) return CODING;
    if (['Intercompany', 'Year End Accounts', 'HMRC'].includes(cat)) return BS;
    if (cat === 'Grossing up') return SALES;
    if (['Possible Personal spend', 'Wrong Account Heads', 'Multiple Account Heads', 'Multiple VAT Rates', 'Low Cost Asset', 'Capital Item Review'].includes(cat)) return CODING;
    if (o === 'allocation') return /\bar\b|invoice|customer|debtor|receivable/.test(t) ? SALES : PURCH;
    if (o === 'reconciliation' || o === 'bank') { if (/suspense|clearing/.test(t)) return new RegExp(CLEARING).test(acc) ? BANK : BS; return BANK; }
    if (o === 'account type' || o === 'account structure') return /revenue account with a debit|expense account with a credit/.test(t) ? PL : BS;
    if (/large manual journal/.test(t)) return BS;
    if (/outside the review period|without a date|cut[\s-]?off|changed after review/.test(t)) return /invoice|sales/.test(text) && t.includes('cut') ? SALES : PL;
    const kw = [[COMPL, /\bcis\b|reverse charge \(construction\)/], [BANK, new RegExp('unreconciled|reconcil|bank|transfer|' + CLEARING)],
      [BS, /suspense|rounding|historical adjustment|director|\bdla\b|s455|loan|\bhp\b|hire purchase|accru|prepa|depreciat|fixed asset|stale|control account|wrong side|intercompan/],
      [SALES, /invoice|customer|debtor|receivable|\bsales\b/], [PURCH, /\bbill|supplier|creditor|payable|attachment/],
      [PL, /missing (month|recurring)|negative (expense|income)|swing|no (sales|income)|without income/], [CODING, /vat|coded|account head|personal|disallow|entertain|capital|revenue/]];
    for (const [a, pat] of kw) if (pat.test(text)) return a;
    return CODING;
  }
  function pickArea(given, test, detail, account, oldArea, category) {
    const all = AREAS(); const g = String(given || '').trim();
    const hit = all.find((a) => lower(a) === lower(g) || areaKey(a) === areaKey(g)) ||
      ({ 'balance sheet': all[4], 'p&l': all[5], bank: all[0], sales: all[1], purchases: all[2], purchase: all[2], coding: all[3], vat: all[3] })[areaKey(g)];
    return hit || defaultArea(test, detail, account, oldArea || given, category);
  }
  LH.pickArea = pickArea; LH.pickCategory = pickCategory;

  /* Give every rule finding its category and area */
  LH.classify = function (findings) {
    findings.forEach((f) => {
      f.category = f.category && CATS().includes(f.category) ? f.category : defaultCategory(f.test, f.detail, f.account, f.group);
      f.area = pickArea(f.areaGiven || '', f.test, f.detail, f.account, f.group, f.category);
      f.verdict = f.verdict || 'Unreviewed'; f.note = f.note || ''; f.status = f.status || 'Open'; f.reviewerNote = f.reviewerNote || '';
    });
    return findings;
  };

  /* Merge Claude's claude_review.json into the review (same format as the plugin) */
  LH.mergeClaude = function (review, cr) {
    const byId = new Map(review.findings.map((f) => [f.id, f]));
    let next = review.findings.length;
    const nid = () => 'F' + String(++next).padStart(4, '0');
    (cr.findings || []).forEach((v) => {
      const f = byId.get(v.finding_id); if (!f) return;
      f.verdict = v.verdict || f.verdict; f.note = v.note || f.note;
      if (v.category) f.category = pickCategory(v.category, f.test, f.detail, f.account, f.group);
      if (v.area || v.category) f.area = pickArea(v.area, f.test, f.detail, f.account, f.group, f.category);
    });
    const cmap = new Map(review.combos.map((c) => [c.combo_id, c]));
    (cr.account_heads || []).forEach((v) => {
      const c = cmap.get(v.combo_id); if (!c) return;
      const srs = v.sr_nos ? String(v.sr_nos).split(';').map((x) => +x).filter(Boolean) : c.srs;
      const f = { id: nid(), group: 'Account head', test: v.verdict === 'Wrong' ? 'Wrong account head' : 'Account head to confirm', severity: v.verdict === 'Wrong' ? 'High' : 'Medium',
        srNos: srs, lineCount: srs.length, contact: c.who, account: c.account, amount: c.net, date: '', source: 'claude',
        detail: `${c.who} -> ${c.account} (${c.lines} lines, ${money(c.net)}): ${v.reason}`, action: v.suggested_account ? `Move to ${v.suggested_account}` : 'Confirm the account',
        verdict: v.verdict, note: v.suggested_account || '', category: CATS().find((x) => lower(x) === lower(v.category)) || 'Wrong Account Heads' };
      f.area = pickArea(v.area, f.test, f.detail, f.account, 'Account head', f.category); review.findings.push(f);
    });
    const amap = new Map(review.accounts.map((a) => [a.account, a]));
    (cr.account_types || []).forEach((v) => {
      const a = amap.get(v.account);
      const f = { id: nid(), group: 'Account type', test: v.verdict === 'Wrong' ? 'Wrong account type' : 'Account type to confirm', severity: v.verdict === 'Wrong' ? 'High' : 'Medium',
        srNos: a ? [a.firstSr] : [], lineCount: a ? a.lines : 0, contact: '', account: v.account, amount: a ? a.net : null, date: '', source: 'claude',
        detail: `${v.account} is ${a ? a.group : ''}: ${v.reason}`, action: v.suggested_type ? `Change type to ${v.suggested_type}` : 'Confirm the account type', verdict: v.verdict, note: v.suggested_type || '' };
      f.category = pickCategory(v.category, 'Account type', v.reason, v.account, 'Account type'); f.area = pickArea(v.area, f.test, f.detail, f.account, 'Account type', f.category); review.findings.push(f);
    });
    (cr.insights || []).forEach((v) => {
      const srs = String(v.sr_nos || '').split(';').map((x) => +x).filter(Boolean);
      const f = { id: nid(), group: v.area || '', test: v.test || 'Claude insight', severity: v.severity || 'Medium', srNos: srs, lineCount: srs.length, contact: v.contact || '', account: v.account || '',
        amount: v.amount ?? null, date: '', source: 'claude', detail: v.detail || '', action: v.action || '', verdict: 'Claude', note: '' };
      f.category = pickCategory(v.category, f.test, f.detail, f.account, v.area); f.area = pickArea(v.area, f.test, f.detail, f.account, v.area, f.category); review.findings.push(f);
    });
    review.findings.forEach((f) => { f.status = f.status || 'Open'; f.reviewerNote = f.reviewerNote || ''; });
    review.claude = { ...(review.claude || {}), status: 'done', reviewedAt: new Date().toISOString(), reviewed: cr.reviewed || {} };
    LH.finaliseFindings(review);
    return review;
  };

  /* Sort, fill finding dates, and build the gl notes (Finding IDs / Review Note) */
  LH.finaliseFindings = function (review) {
    const bySr = new Map(review.gl.map((g) => [g.sr, g]));
    review.findings.forEach((f) => { if (!f.date && f.srNos.length) { const d = f.srNos.map((s) => (bySr.get(s) || {}).date).filter(Boolean).sort(); f.date = d[0] || ''; } });
    // highest ID ever used, so a deleted finding's ID is never given to another one
    review.lastFindingNo = review.findings.reduce((m, f) => Math.max(m, +(/^F(\d+)/.exec(f.id) || [0, 0])[1]), review.lastFindingNo || 0);
    const ai = (a) => { const i = AREAS().indexOf(a); return i < 0 ? 99 : i; };
    review.findings.sort((a, b) => (a.verdict === 'Dismiss') - (b.verdict === 'Dismiss') || SEV[a.severity] - SEV[b.severity] || ai(a.area) - ai(b.area) || a.id.localeCompare(b.id));
    const notes = {};
    review.findings.filter((f) => LH.findingStatus(f) !== 'Declined').forEach((f) => f.srNos.forEach((s) => { (notes[s] = notes[s] || []).push(f); }));
    review.glNotes = Object.fromEntries(Object.entries(notes).map(([s, fs]) => [s, { ids: fs.map((f) => f.id).join('; '), note: uniq(fs.map((f) => f.test)).join('; ') }]));
    // lines an earlier finding points to that are no longer in the client's ledger (see continue.js)
    Object.entries(review.goneSrs || {}).forEach(([s, d]) => { const n = (review.glNotes[s] = review.glNotes[s] || { ids: '', note: '' }); n.note = [n.note, `No longer in the ledger on ${String(d).slice(0, 10).split('-').reverse().join('/')}`].filter(Boolean).join('; '); });
    return review;
  };

  /* ------------------------------------------------------------------ incremental: compare with the last review */
  LH.diffWithPrevious = function (review, prev, opts = {}) {
    if (!prev) { review.changes = { mode: 'full', newLines: review.gl.length, changedCombos: review.combos.length, removed: 0 }; return; }
    const prevFp = new Set(prev.gl.map((g) => g.fp)); const nowFp = new Set(review.gl.map((g) => g.fp));
    const newLines = review.gl.filter((g) => !prevFp.has(g.fp));
    const removed = prev.gl.filter((g) => !nowFp.has(g.fp));
    // combos Claude must look at again: any combo holding a new line, or a combo that did not exist before
    const prevCombo = new Map(prev.combos.map((c) => [c.who + '|' + c.account, c]));
    const newFp = new Set(newLines.map((g) => g.fp));
    const changedCombos = review.combos.filter((c) => !prevCombo.has(c.who + '|' + c.account) || c.fps.some((fp) => newFp.has(fp)));
    // carry Claude's earlier judgements forward where nothing changed
    const key = (f) => [f.test, f.contact, f.account, Math.round(f.amount || 0)].join('|');
    const prevByKey = new Map(prev.findings.map((f) => [key(f), f]));
    review.findings.forEach((f) => { const p = prevByKey.get(key(f)); if (p) { f.verdict = p.verdict; f.note = p.note; f.status = p.status; f.reviewerNote = p.reviewerNote; f.category = p.category; f.area = p.area; f.carried = true; } });
    const unchangedComboKeys = new Set(review.combos.filter((c) => !changedCombos.includes(c)).map((c) => c.who + '|' + c.account));
    prev.findings.filter((f) => f.source === 'claude' && (f.group === 'Account head' ? unchangedComboKeys.has(f.contact + '|' + f.account) : true) && !review.findings.some((x) => key(x) === key(f)))
      .forEach((f) => { const nf = { ...f, id: 'F' + String(review.findings.length + 1).padStart(4, '0'), carried: true };
        nf.srNos = review.gl.filter((g) => f.srNos.some((s) => { const pg = prev.gl.find((x) => x.sr === s); return pg && pg.fp === g.fp; })).map((g) => g.sr);
        const orphan = opts.inDashboard && f.srNos.length && !nf.srNos.length; // its lines were edited or deleted here
        if (!orphan && (f.group !== 'Account head' || nf.srNos.length)) review.findings.push(nf); });
    // lines changed or deleted inside a period that was already reviewed
    const reviewedTo = prev.summary.period[1];
    const touched = opts.inDashboard ? [] : removed.filter((g) => g.date && g.date <= reviewedTo);
    if (touched.length) {
      const f = { id: 'F' + String(review.findings.length + 1).padStart(4, '0'), group: 'Other', test: 'Changed after review', severity: 'High', srNos: [], lineCount: touched.length, contact: '', account: uniq(touched.map((g) => g.account)).slice(0, 3).join(', '),
        amount: r2(touched.reduce((s, g) => s + Math.abs(g.net), 0)), date: touched.map((g) => g.date).sort()[0], source: 'rule', verdict: 'Unreviewed',
        detail: `${touched.length} lines reviewed on ${String(prev.createdAt).slice(0, 10)} have since been changed or deleted (e.g. ${touched.slice(0, 3).map((g) => `${g.date} ${g.contact || g.description} ${money(g.net)} on ${g.account}`).join('; ')})`,
        action: 'Find out who changed the posted entries and why; re-check the VAT returns already filed for those periods', category: 'Other', changedLines: touched.slice(0, 200) };
      f.area = pickArea('', f.test, f.detail, f.account, 'Other', f.category); review.findings.push(f);
    }
    review.changes = { mode: 'changes', previousId: prev.id, newLines: newLines.length, removed: removed.length, changedCombos: changedCombos.length, changedComboIds: changedCombos.map((c) => c.combo_id) };
  };

  /* ------------------------------------------------------------------ the pack Claude judges (step 3 material) */
  LH.buildClaudePack = function (review) {
    const onlyChanged = review.changes && review.changes.mode === 'changes';
    const comboIds = onlyChanged ? new Set(review.changes.changedComboIds) : null;
    const combos = review.combos.filter((c) => !comboIds || comboIds.has(c.combo_id)).map(({ fps, ...c }) => ({ ...c, srs: c.srs.slice(0, 20).join(';') }));
    const needVerdict = review.findings.filter((f) => f.source === 'rule' && ['High', 'Medium'].includes(f.severity) && (!f.carried || f.verdict === 'Unreviewed'));
    const glBySr = new Map(review.gl.map((g) => [g.sr, g]));
    const lines = uniq(needVerdict.filter((f) => f.severity === 'High').flatMap((f) => f.srNos.slice(0, 15))).map((s) => glBySr.get(s)).filter(Boolean)
      .map((g) => [g.sr, g.date, g.source, g.contact, String(g.description).slice(0, 60), g.reference, g.debit, g.credit, g.vat, g.accountCode, g.account, g.acctsGroup].join('\t'));
    return {
      format: 'ledger-health-pack/1', reviewId: review.id, client: review.client, period: review.summary.period, financialYear: [review.fyStart, review.fyEnd],
      mode: onlyChanged ? 'changes-only' : 'full', changes: review.changes,
      instructions: 'Judge this pack exactly as the Ledger Review plugin step 3 (claude-review-guide.md). Return claude_review.json: {reviewed, account_heads, account_types, findings, insights}. Use only the categories and areas listed.',
      categories: CATS(), areas: AREAS(), summary: review.summary,
      combos_for_claude: combos,
      accounts_for_claude: review.accounts.map((a) => ({ account: a.account, code: a.code, group: a.group, type: a.type, net: a.net, lines: a.lines, first_sr: a.firstSr })),
      findings: needVerdict.map((f) => ({ finding_id: f.id, test: f.test, severity: f.severity, contact: f.contact, account: f.account, amount: f.amount, detail: f.detail, sr_nos: f.srNos.slice(0, 30).join(';') })),
      gl_lines_for_high_findings: ['sr\tdate\tsource\tcontact\tdescription\treference\tdebit\tcredit\tvat_rate\taccount_code\taccount\tgroup', ...lines].join('\n'),
      ar_open: (review.ar || []).slice(0, 300), ap_open: (review.ap || []).slice(0, 300),
    };
  };

  /* ------------------------------------------------------------------ scoring */
  /* Reviewer status: Open, Fixed or Declined. Fixed and Declined findings leave the score and the main findings list.
     Older reviews: Dismissed = Declined, Confirmed = Open. A finding Claude itself dismissed starts as Declined
     unless the reviewer re-opened it. */
  LH.PARK_DAYS = 30;
  LH.isoDay = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  // Parked: skipped until parkedUntil (30 days after parking); from that day it counts as Open again by itself
  LH.isParked = (f) => f.status === 'Parked' && String(f.parkedUntil || '') > LH.isoDay();
  LH.applyStatus = function (f, st) {
    f.status = st; f.reopened = st === 'Open' || st === 'Parked' ? true : undefined;
    if (st === 'Parked') { const d = new Date(); d.setDate(d.getDate() + LH.PARK_DAYS); f.parkedUntil = LH.isoDay(d); } else delete f.parkedUntil;
  };
  LH.findingStatus = (f) => f.status === 'Fixed' ? 'Fixed' : f.status === 'Declined' || f.status === 'Dismissed' ? 'Declined' : LH.isParked(f) ? 'Parked'
    : f.verdict === 'Dismiss' && !f.reopened ? 'Declined' : 'Open';
  LH.isOpen = (f) => LH.findingStatus(f) === 'Open';
  // Scores are whole numbers, but 100 means nothing is open: rounding never lifts a score with open findings to 100
  LH.wholeScore = (v, open) => { const n = Math.round(v); return open > 0 ? Math.min(99, n) : n; };
  LH.score = function (findings) {
    const open = findings.filter(LH.isOpen);
    const lost = Object.fromEntries(AREAS().map((a) => [a, 0])); const count = Object.fromEntries(AREAS().map((a) => [a, 0]));
    open.forEach((f) => { lost[f.area] = (lost[f.area] || 0) + (SEV_PTS[f.severity] || 1); count[f.area] = (count[f.area] || 0) + 1; });
    const areas = AREAS().map((a) => { const cap = AREA_CAP[a] || 10; const l = Math.min(cap, lost[a] || 0); return { area: a, cap, lost: l, raw: lost[a] || 0, score: LH.wholeScore((1 - l / cap) * 100, count[a]), findings: count[a] || 0 }; });
    const total = areas.reduce((s, a) => s + a.lost, 0);
    const sev = { High: 0, Medium: 0, Low: 0 }; open.forEach((f) => { sev[f.severity] = (sev[f.severity] || 0) + 1; });
    return { overall: LH.wholeScore(100 - total, open.length), areas, open: open.length, sev };
  };
  LH.FLAG_COLS = FLAG_COLS; LH.SEV_PTS = SEV_PTS; LH.AREA_CAP = AREA_CAP; LH.money = money; LH.r2 = r2;

  /* ------------------------------------------------------------------ one call: structured data -> review */
  LH.buildReview = function ({ client, fyStart, fyEnd, fileName, gl, ar, ap, accounts }, prev, opts = {}) {
    if (opts.keepSr) { let max = gl.reduce((m, g) => Math.max(m, +g.sr || 0), 0); const seen = new Set(); gl.forEach((g) => { if (!g.sr || seen.has(g.sr)) g.sr = ++max; seen.add(g.sr); g.fp = LH.fingerprint(g); }); }
    else gl.forEach((g, i) => { g.sr = i + 1; g.fp = LH.fingerprint(g); });
    const res = LH.runTests(gl, ar, ap, accounts, { start: fyStart, end: fyEnd });
    const review = { id: 'R' + Date.now().toString(36), client, fyStart, fyEnd, fileName, createdAt: new Date().toISOString(), gl, ar: ar || [], ap: ap || [], chart: accounts || [],
      flags: res.flags, arFlags: res.arFlags, apFlags: res.apFlags, findings: LH.classify(res.findings), combos: res.combos, summary: res.summary,
      accounts: res.accounts, claude: { status: 'not run' } };
    LH.diffWithPrevious(review, prev, opts);
    LH.finaliseFindings(review);
    return review;
  };

  /* Re-run the rule tests on a review whose data was edited or partly deleted in the dashboard.
     Keeps the review id, Sr. Nos, reviewer statuses and Claude's verdicts where the lines did not change. */
  LH.rerunReview = function (R) {
    const prev = { ...R, gl: R.gl.map((g) => ({ ...g })), findings: R.findings.map((f) => ({ ...f })) };
    const gl = R.gl.map((g) => { const c = { ...g }; delete c.fp; delete c.net; delete c._rate; return c; });
    const nr = LH.buildReview({ client: R.client, fyStart: R.fyStart, fyEnd: R.fyEnd, fileName: R.fileName, gl, ar: R.ar, ap: R.ap, accounts: R.chart }, prev, { keepSr: true, inDashboard: true });
    nr.id = R.id; nr.createdAt = R.createdAt; nr.claude = R.claude || { status: 'not run' }; nr.rerunAt = new Date().toISOString(); nr.edited = null;
    if (R.deletions) nr.deletions = R.deletions;
    if (R.changes && R.changes.mode === 'changes' && R.changes.previousId !== R.id) nr.changes.previousId = R.changes.previousId;
    return nr;
  };
})();
