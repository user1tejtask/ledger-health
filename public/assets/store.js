/* Ledger Health – review storage. Each review is one JSON document.
   The master copy is on the server, one folder per login and company (see netlify/functions/reviews.mjs):
     smartcloud/London Blue/reviews.json   and   smartcloud/London Blue/2026-12-17_R123.json
   This browser keeps a working copy (IndexedDB) so edits save instantly and work offline; every save is sent to the
   server a moment later. Reviews that exist only in this browser (from before v1.4.1) are uploaded automatically.
   Shared JSON files listed in /data/reviews/index.json are still shown read-only. */
(function () {
  const LH = (window.LH = window.LH || {});
  let DB = 'ledger-health'; const STORE = 'reviews'; let USER = '', PRIMARY = true;
  let dbp = null;
  const open = () => dbp || (dbp = new Promise((res, rej) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE, { keyPath: 'id' });
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  }));
  const tx = async (mode, fn) => { const db = await open(); return new Promise((res, rej) => { const t = db.transaction(STORE, mode); const s = t.objectStore(STORE); const out = fn(s); t.oncomplete = () => res(out && out.result !== undefined ? out.result : out); t.onerror = () => rej(t.error); }); };
  const shared = new Map();

  /* ---- server ---- */
  let server = null;            // Map id -> list entry from the server, null until loaded
  let online = true;
  const timers = {}, queue = new Map();
  const say = (detail) => window.dispatchEvent(new CustomEvent('lh-store', { detail }));
  async function gzip(text) {
    const s = new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'));
    return new Response(s).blob();
  }
  async function gunzip(blob) { return new Response(blob.stream().pipeThrough(new DecompressionStream('gzip'))).text(); }
  async function loadServer() {
    try {
      const r = await fetch('/api/reviews', { cache: 'no-store' });
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || r.statusText || 'error ' + r.status);
      server = new Map((await r.json()).map((e) => [e.id, e])); online = true;
    } catch (e) { console.warn('server reviews unavailable', e); online = false; if (!server) server = new Map(); say({ type: 'offline', error: e.message }); }
  }
  const restore = new Set();   // imported on purpose: may bring back a deleted review
  async function upload(id) {
    const review = queue.get(id); if (!review) return; queue.delete(id);
    try {
      const r = await fetch('/api/reviews', { method: 'POST', headers: { 'Content-Type': 'application/gzip', 'X-Review-Meta': encodeURIComponent(JSON.stringify(LH.store.meta(review))), ...(restore.has(id) ? { 'X-Review-Restore': '1' } : {}) }, body: await gzip(JSON.stringify(review)) });
      const j = await r.json().catch(() => ({}));
      if (r.status === 410 && j.deleted) { // deleted on another computer: this copy goes too
        queue.delete(id); clearTimeout(timers[id]); await tx('readwrite', (s) => s.delete(id)); if (server) server.delete(id); say({ type: 'deleted', id }); return;
      }
      if (!r.ok) throw new Error(j.error || r.statusText || 'error ' + r.status);
      restore.delete(id); if (server) server.set(id, j.entry); online = true; say({ type: 'saved', path: j.path });
    } catch (e) {
      console.warn('server save failed', e); online = false;
      if (!queue.has(id)) queue.set(id, review);            // keep it for the next try
      clearTimeout(timers[id]); timers[id] = setTimeout(() => upload(id), 30000);
      say({ type: 'save-failed', error: e.message });
    }
  }
  function schedule(review, wait = 1200) { queue.set(review.id, review); clearTimeout(timers[review.id]); timers[review.id] = setTimeout(() => upload(review.id), wait); }
  window.addEventListener('beforeunload', (e) => { if (queue.size) { Object.keys(timers).forEach((id) => { clearTimeout(timers[id]); upload(id); }); e.preventDefault(); e.returnValue = ''; } });

  LH.store = {
    // each login keeps its own reviews (server folder per login; separate working copy in this browser)
    setUser(user, primary) { USER = user || ''; PRIMARY = primary !== false; DB = !USER || PRIMARY ? 'ledger-health' : 'ledger-health:' + USER; dbp = null; shared.clear(); server = null; },
    user: () => USER,
    online: () => online,
    pending: () => queue.size,
    async save(review) {
      review.updatedAt = new Date().toISOString();
      await tx('readwrite', (s) => s.put(review));
      if (server) server.set(review.id, { ...(server.get(review.id) || {}), ...LH.store.meta(review), company: review.client, updatedAt: review.updatedAt });
      schedule(review);
      return review;
    },
    async get(id) {
      if (shared.has(id)) return structuredClone(shared.get(id));
      const local = await tx('readonly', (s) => s.get(id));
      const entry = server && server.get(id);
      if (local && (!entry || queue.has(id) || String(local.updatedAt || '') >= String(entry.updatedAt || ''))) return local;
      try {
        const r = await fetch('/api/reviews?id=' + encodeURIComponent(id), { cache: 'no-store' });
        if (!r.ok) throw new Error(((await r.json().catch(() => ({}))).error) || r.statusText || 'error ' + r.status);
        const review = JSON.parse(await gunzip(await r.blob()));
        review.updatedAt = (entry && entry.updatedAt) || review.updatedAt;
        await tx('readwrite', (s) => s.put(review));
        return review;
      } catch (e) { console.warn('could not open from server', e); say({ type: 'offline', error: e.message }); return local || null; }
    },
    async remove(id) {
      queue.delete(id); clearTimeout(timers[id]);
      await tx('readwrite', (s) => s.delete(id));
      if (server) server.delete(id);
      try { const r = await fetch('/api/reviews?id=' + encodeURIComponent(id), { method: 'DELETE' }); if (!r.ok) throw new Error(((await r.json().catch(() => ({}))).error) || r.statusText || 'error ' + r.status); }
      catch (e) { say({ type: 'save-failed', error: 'The review was removed here but not on the server: ' + e.message }); }
    },
    // every review of a company: the server first, so nothing disappears here if that fails
    async removeCompany(client) {
      const own = (await LH.store.list()).filter((m) => m.client === client && !m.shared).map((m) => m.id);
      own.forEach((id) => { clearTimeout(timers[id]); });
      const r = await fetch(`/api/reviews?company=${encodeURIComponent(client)}&ids=${own.map(encodeURIComponent).join(',')}`, { method: 'DELETE' });
      if (!r.ok) { own.forEach((id) => { if (queue.has(id)) schedule(queue.get(id)); }); throw new Error(((await r.json().catch(() => ({}))).error) || r.statusText || 'error ' + r.status); }
      for (const id of own) { queue.delete(id); clearTimeout(timers[id]); await tx('readwrite', (s) => s.delete(id)); if (server) server.delete(id); }
      return own.length;
    },
    async list(refresh) {
      if (!server || refresh) await loadServer();
      const local = (await tx('readonly', (s) => s.getAll())) || [];
      // reviews only in this browser (older versions, or saved while offline) go up to the server
      if (online) local.filter((r) => !server.has(r.id) && !queue.has(r.id)).forEach((r, i) => schedule(r, 400 + i * 600));
      const byId = new Map([...server.values()].map((e) => [e.id, e]));
      local.forEach((r) => { if (!byId.has(r.id)) byId.set(r.id, { ...LH.store.meta(r), company: r.client }); });
      shared.forEach((r) => { if (!byId.has(r.id)) byId.set(r.id, { ...LH.store.meta(r), shared: true }); });
      return [...byId.values()].sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
    },
    meta(r) { const sc = LH.score(r.findings || []); return { id: r.id, client: r.client, fyStart: r.fyStart, fyEnd: r.fyEnd, createdAt: r.createdAt, fileName: r.fileName, lines: (r.gl || []).length, score: sc.overall, open: sc.open, claude: (r.claude || {}).status || 'not run', mode: (r.changes || {}).mode || 'full',
      high: sc.sev.High, med: sc.sev.Medium, low: sc.sev.Low, source: r.xero ? 'xero' : 'files',
      parkedUntil: (r.findings || []).filter(LH.isParked).map((f) => f.parkedUntil).sort()[0] || '',  // the first parked finding to come back
      areas: sc.areas.map((a) => [a.score, a.findings]) }; },  // in the order of config review_areas
    async latestFor(client, fyStart, fyEnd, exceptId) {
      const l = (await LH.store.list()).filter((m) => m.client === client && m.fyStart === fyStart && m.fyEnd === fyEnd && m.id !== exceptId);
      return l.length ? LH.store.get(l[0].id) : null;
    },
    async loadShared() {
      try {
        const dirs = USER ? ['data/reviews/' + encodeURIComponent(USER) + '/'] : []; if (PRIMARY) dirs.push('data/reviews/');
        for (const dir of dirs) {
          let idx = []; try { const r = await fetch(dir + 'index.json', { cache: 'no-store' }); if (!r.ok) continue; idx = await r.json(); } catch (e) { continue; }
          for (const f of idx || []) { try { const r = await (await fetch(dir + f, { cache: 'no-store' })).json(); if (r && r.id) shared.set(r.id, r); } catch (e) { /* skip bad file */ } }
        }
      } catch (e) { /* no shared reviews */ }
    },
    async importJson(text) {
      const data = JSON.parse(text); const list = Array.isArray(data) ? data : data.reviews ? data.reviews : [data];
      let n = 0; for (const r of list) if (r && r.id && r.gl) { restore.add(r.id); await LH.store.save(r); n++; }
      return n;
    },
    async exportAll() {
      const all = [];
      for (const m of await LH.store.list()) if (!m.shared) { const r = await LH.store.get(m.id); if (r) all.push(r); }
      return JSON.stringify({ format: 'ledger-health-reviews/1', exportedAt: new Date().toISOString(), reviews: all });
    },
  };
})();
