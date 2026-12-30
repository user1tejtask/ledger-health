// Review jobs, uploaded ledger files and Claude's results, in Netlify Blobs, kept apart per login.
//   store "review-jobs":    <user>/<id>         -> job status (sent / running / done / failed / stopped, stage, events, error)
//   store "review-uploads": <user>/<id>/<n>     -> the uploaded file n, exactly as exported (deleted once the review is in)
//   store "claude-results": <user>/<id>         -> {receivedAt, gz: base64 of the gzipped ledger_review.json}
import { getStore } from './store.mjs';
import { gunzipSync, gzipSync } from 'node:zlib';

const jobs = () => getStore({ name: 'review-jobs', consistency: 'strong' });
const uploads = () => getStore({ name: 'review-uploads', consistency: 'strong' });
const results = () => getStore({ name: 'claude-results', consistency: 'strong' });

export const loadJob = (user, id) => jobs().get(`${user}/${id}`, { type: 'json' });
export async function saveJob(user, id, patch) {
  const cur = (await loadJob(user, id)) || {};
  const next = { ...cur, ...patch, updatedAt: new Date().toISOString() };
  if (cur.status === 'stopped') next.status = 'stopped'; // stopped by the user: nothing the task still sends starts it again
  await jobs().setJSON(`${user}/${id}`, next);
  return next;
}
export const saveUpload = (user, id, n, bytes) => uploads().set(`${user}/${id}/${n}`, bytes);
export const loadUpload = (user, id, n) => uploads().get(`${user}/${id}/${n}`, { type: 'arrayBuffer' });
export async function removeUploads(user, id, count) { for (let n = 0; n < count; n++) await uploads().delete(`${user}/${id}/${n}`).catch(() => {}); }
export const saveResult = (user, id, text) => results().setJSON(`${user}/${id}`, { receivedAt: new Date().toISOString(), gz: gzipSync(Buffer.from(text, 'utf8'), { level: 9 }).toString('base64') });
export const loadResult = (user, id) => results().get(`${user}/${id}`, { type: 'json' });

// Everything kept about past runs of a company: status, Claude's raw result and any uploaded file still there.
// Claude does not tell the site when a run is stopped there, so a run is given up on after this long without news.
export const SILENT_MS = 30 * 60e3;
const running = (j) => (j.status === 'sent' || j.status === 'running') && Date.now() - Date.parse(j.updatedAt || j.createdAt || 0) < SILENT_MS;
export async function companyRuns(user, client, ids = []) {
  const { blobs } = await jobs().list({ prefix: `${user}/` }); const out = [];
  await Promise.all(blobs.map(async ({ key }) => {
    const id = key.split('/').pop(); const j = await loadJob(user, id); if (!j || j.kind === 'clients') return;
    let name = j.client || '';
    if (!name && !ids.includes(id) && j.status === 'done') { try { name = JSON.parse(gunzipSync(Buffer.from((await loadResult(user, id)).gz, 'base64')).toString('utf8')).client || ''; } catch { /* no result kept */ } }
    if (ids.includes(id) || (client && name === client)) out.push({ id, files: (j.files || []).length, running: running(j) });
  }));
  return out;
}
export async function removeRuns(user, runs) {
  for (const r of runs) { await removeUploads(user, r.id, r.files); await results().delete(`${user}/${r.id}`); await jobs().delete(`${user}/${r.id}`); }
}

// Each login's list of Xero clients (organisations), kept in the login's own folder of the "reviews" store:
//   smartcloud/companies.json   cigma/companies.json   -> {login, updatedAt, organisations: [{id, name, fyStart, fyEnd}]}
// It is only replaced when the user presses "Refresh Xero clients" and the Agent task sends a new list back;
// opening the Review with Xero form just reads this file.
const reviewsStore = () => getStore({ name: 'reviews', consistency: 'strong' });
const companiesKey = (user) => `${user}/companies.json`;
export const loadXeroClients = (user) => reviewsStore().get(companiesKey(user), { type: 'json' });
export const saveXeroClients = (user, organisations) => reviewsStore().setJSON(companiesKey(user), { login: user, updatedAt: new Date().toISOString(), organisations });

// The client's earlier review, trimmed to what the Agent needs to tell new ledger lines and points from old ones.
const folder = (s) => String(s || '').replace(/[\/\\\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().replace(/^\.+/, '').slice(0, 80);
export async function hasReview(user, id) { return !!(await reviewKey(user, id)); }
async function reviewKey(user, id) {
  if (!/^[\w-]{1,40}$/.test(String(id || ''))) return null;
  const u = folder(user); const { blobs } = await reviewsStore().list({ prefix: u + '/' });
  const hit = blobs.find((b) => b.key.split('/').length === 3 && b.key.endsWith(`_${id}.json`)); return hit ? hit.key : null;
}
export async function loadEarlier(user, id) {
  const key = await reviewKey(user, id); const r = key && (await reviewsStore().get(key, { type: 'json' })); if (!r) return null;
  const today = new Date().toISOString().slice(0, 10); const no = (x) => +(/^F(\d+)/.exec(String(x || '')) || [0, 0])[1];
  const status = (f) => f.status === 'Fixed' ? 'Fixed' : f.status === 'Declined' || f.status === 'Dismissed' || (f.verdict === 'Dismiss' && !f.reopened) ? 'Declined' : f.status === 'Parked' && String(f.parkedUntil || '') > today ? 'Parked' : 'Open';
  const next = (r.findings || []).reduce((m, f) => Math.max(m, no(f.id)), r.lastFindingNo || 0) + 1;
  return { review_id: r.id, reviewed_on: String(r.createdAt || '').slice(0, 10), financial_year: { start: r.fyStart, end: r.fyEnd }, next_id: 'F' + String(next).padStart(4, '0'),
    findings: (r.findings || []).map((f) => ({ id: f.id, status: status(f), severity: f.severity, category: f.category, area: f.area, test: f.test, contact: f.contact, account: f.account, amount: f.amount, date: f.date, detail: f.detail, action: f.action, sr_nos: f.srNos || [] })),
    gl: (r.gl || []).map((g) => [g.sr, g.date, g.contact, g.description, g.reference, g.debit, g.credit, g.vatRate || g.vat || 0, g.accountCode, g.account, g.ed ? 1 : 0]) };
}
