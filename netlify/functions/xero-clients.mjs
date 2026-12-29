import { verify, json } from '../lib/session.mjs';
import { jobFromTask } from '../lib/jobauth.mjs';
import { isUuid } from '../lib/runtext.mjs';
import { loadXeroClients, saveXeroClients, saveJob } from '../lib/results.mjs';

// The signed-in login's Xero clients, for the "Review with Xero" form.
// GET  /api/xero-clients                          (signed in)  -> {updatedAt, organisations: [{id, name, fyStart, fyEnd}]}
// POST /api/xero-clients?u=<login>&id=<job>       (the Claude task, header X-Job-Token)
//      body {"organisations": [{"id", "name", "fy_start", "fy_end"}]}  or  {"error": "..."}
const day = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) ? String(v) : '');
export default async (req) => {
  if (req.method === 'GET') {
    const s = await verify(req); if (!s) return json({ error: 'Sign in first' }, 401);
    return json((await loadXeroClients(s.u)) || { updatedAt: null, organisations: [] });
  }
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  const t = await jobFromTask(req); if (!t || t.job.kind !== 'clients') return json({ error: 'Invalid job or token' }, 403);
  let b = {}; try { b = await req.json(); } catch { return json({ error: 'Send JSON' }, 400); }
  const now = new Date().toISOString();
  if (b.error && !Array.isArray(b.organisations)) {
    await saveJob(t.user, t.id, { status: 'failed', error: String(b.error).slice(0, 400), finishedAt: now });
    return json({ ok: true, recorded: 'error' });
  }
  const orgs = (Array.isArray(b.organisations) ? b.organisations : [])
    .filter((o) => o && isUuid(o.id || o.organisation_id))
    .map((o) => ({ id: String(o.id || o.organisation_id).toLowerCase(), name: String(o.name || '').replace(/\s+/g, ' ').slice(0, 120).trim() || 'Unnamed organisation', fyStart: day(o.fy_start || o.fyStart), fyEnd: day(o.fy_end || o.fyEnd) }))
    .sort((a, c) => a.name.localeCompare(c.name, 'en-GB'));
  if (!orgs.length) return json({ error: 'No organisations in the body – send {"organisations": [{"id", "name", "fy_start", "fy_end"}]}' }, 422);
  await saveXeroClients(t.user, orgs);
  await saveJob(t.user, t.id, { status: 'done', stage: 'done', finishedAt: now, count: orgs.length, events: [...(t.job.events || []), { at: now, text: `${orgs.length} Xero clients received` }] });
  return json({ ok: true, organisations: orgs.length });
};
export const config = { path: '/api/xero-clients' };
