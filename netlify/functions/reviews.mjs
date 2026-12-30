import { gzipSync, gunzipSync } from 'node:zlib';
import { getStore } from '../lib/store.mjs';
import { companyRuns, removeRuns } from '../lib/results.mjs';
import { verify, json } from '../lib/session.mjs';

// Saved reviews, on the server (Netlify Blobs store "reviews"), one folder per login and company:
//   smartcloud/London Blue/reviews.json           list of that company's reviews (date, period, score...)
//   smartcloud/London Blue/2026-12-17_R123.json   the full review (gl, ap, ar, findings, summary...)
//   smartcloud/companies.json                     the login's Xero client list (see lib/results.mjs) – not a company folder
//
// GET    /api/reviews              -> [{company, id, file, date, period, score, ...}] for the signed-in login
// GET    /api/reviews?id=R123      -> the full review, gzipped (application/gzip)
// POST   /api/reviews              -> save a review: body = the review JSON (gzipped or plain), header X-Review-Meta = list entry
// DELETE /api/reviews?id=R123      -> delete a review
// DELETE /api/reviews?company=NAME  -> delete every review of a company, with Claude's raw results and any upload left
// Deleted ids are remembered in <login>/deleted.json, so a copy in another browser is not uploaded again.
const store = () => getStore({ name: 'reviews', consistency: 'strong' });
const INDEX = 'reviews.json';
const folderName = (s) => String(s || '').replace(/[\/\\\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().replace(/^\.+/, '').slice(0, 80) || 'Unnamed company';
const cleanId = (s) => String(s || '').replace(/[^\w-]/g, '').slice(0, 40);

async function companies(user) {
  const { blobs } = await store().list({ prefix: user + '/' });
  return [...new Set(blobs.map((b) => b.key.split('/')).filter((p) => p.length >= 3 && p[1]).map((p) => p[1]))];
}
const readIndex = async (user, company) => (await store().get(`${user}/${company}/${INDEX}`, { type: 'json' })) || [];
const writeIndex = (user, company, list) => list.length ? store().setJSON(`${user}/${company}/${INDEX}`, list) : store().delete(`${user}/${company}/${INDEX}`);
const deletedKey = (user) => `${user}/deleted.json`;
const readDeleted = async (user) => (await store().get(deletedKey(user), { type: 'json' })) || {};
async function markDeleted(user, ids) { const all = await readDeleted(user); const now = new Date().toISOString(); ids.forEach((i) => { all[i] = now; }); await store().setJSON(deletedKey(user), all); }

async function deleteCompany(user, login, client, extra) {
  const company = folderName(client); const index = await readIndex(user, company);
  const mine = index.filter((e) => e.client === client), rest = index.filter((e) => e.client !== client); const ids = [...new Set([...mine.map((e) => e.id), ...extra])];
  const runs = await companyRuns(login, client, ids);
  if (runs.some((r) => r.running)) return json({ error: `Claude is reviewing ${client} now. Wait until that review has finished, then delete` }, 409);
  await markDeleted(user, ids); await removeRuns(login, runs);
  const { blobs } = rest.length ? { blobs: mine.map((e) => ({ key: `${user}/${company}/${e.file}` })) } : await store().list({ prefix: `${user}/${company}/` });
  for (const b of blobs) if (!b.key.endsWith('/' + INDEX)) await store().delete(b.key);
  await writeIndex(user, company, rest);          // last, so a delete that was cut short can be repeated
  return json({ ok: true, deleted: mine.length });
}

async function locate(user, id) {
  for (const company of await companies(user)) {
    const entry = (await readIndex(user, company)).find((e) => e.id === id);
    if (entry) return { company, entry };
  }
  return null;
}

export default async (req) => {
  const s = await verify(req); if (!s) return json({ error: 'Sign in first' }, 401);
  const user = folderName(s.u); const id = cleanId(new URL(req.url).searchParams.get('id'));

  if (req.method === 'GET' && !id) {
    const out = [];
    for (const company of await companies(user)) for (const e of await readIndex(user, company)) out.push({ ...e, company });
    out.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
    return json(out);
  }
  if (req.method === 'GET') {
    const at = await locate(user, id); if (!at) return json({ error: 'Review not found' }, 404);
    const text = await store().get(`${user}/${at.company}/${at.entry.file}`, { type: 'text' });
    if (text == null) return json({ error: 'Review file missing' }, 404);
    return new Response(gzipSync(Buffer.from(text, 'utf8')), { headers: { 'Content-Type': 'application/gzip', 'Cache-Control': 'no-store' } });
  }
  if (req.method === 'POST') {
    const buf = Buffer.from(await req.arrayBuffer());
    let text; try { text = buf[0] === 0x1f && buf[1] === 0x8b ? gunzipSync(buf).toString('utf8') : buf.toString('utf8'); } catch { return json({ error: 'Body is not valid gzip' }, 400); }
    let r; try { r = JSON.parse(text); } catch { return json({ error: 'Body is not valid JSON' }, 400); }
    const rid = cleanId(r.id); if (!rid || !Array.isArray(r.gl)) return json({ error: 'Not a review' }, 400);
    const gone = await readDeleted(user);
    if (gone[rid]) {
      if (req.headers.get('x-review-restore') !== '1') return json({ error: 'This review was deleted', deleted: true }, 410);
      delete gone[rid]; await store().setJSON(deletedKey(user), gone);   // imported again on purpose
    }
    let meta = {}; try { meta = JSON.parse(decodeURIComponent(req.headers.get('x-review-meta') || '{}')); } catch {}
    const company = folderName(r.client);
    const prev = await locate(user, rid);
    const date = String(r.createdAt || new Date().toISOString()).slice(0, 10).replace(/[^\d-]/g, '') || new Date().toISOString().slice(0, 10);
    const file = prev && prev.company === company ? prev.entry.file : `${date}_${rid}.json`;
    await store().set(`${user}/${company}/${file}`, text);
    const entry = { ...meta, id: rid, client: r.client, file, date, period: [r.fyStart || '', r.fyEnd || ''], updatedAt: new Date().toISOString(), bytes: text.length };
    const list = (await readIndex(user, company)).filter((e) => e.id !== rid); list.push(entry);
    list.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
    await writeIndex(user, company, list);
    if (prev && prev.company !== company) { // company name changed: move it out of the old folder
      await store().delete(`${user}/${prev.company}/${prev.entry.file}`);
      await writeIndex(user, prev.company, (await readIndex(user, prev.company)).filter((e) => e.id !== rid));
    }
    return json({ ok: true, path: `${user}/${company}/${file}`, entry: { ...entry, company } });
  }
  if (req.method === 'DELETE') {
    const q = new URL(req.url).searchParams; const client = q.get('company');
    if (client) return deleteCompany(user, s.u, client, (q.get('ids') || '').split(',').map(cleanId).filter(Boolean));
    if (!id) return json({ error: 'Missing id' }, 400);
    await markDeleted(user, [id]); await removeRuns(s.u, (await companyRuns(s.u, '', [id])).filter((r) => !r.running));
    const at = await locate(user, id); if (!at) return json({ ok: true, missing: true });
    await store().delete(`${user}/${at.company}/${at.entry.file}`);
    await writeIndex(user, at.company, (await readIndex(user, at.company)).filter((e) => e.id !== id));
    return json({ ok: true });
  }
  return json({ error: 'Method not allowed' }, 405);
};
export const config = { path: '/api/reviews' };
