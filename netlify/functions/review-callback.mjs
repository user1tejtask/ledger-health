import { gunzipSync } from 'node:zlib';
import { json } from '../lib/session.mjs';
import { jobFromTask } from '../lib/jobauth.mjs';
import { saveJob, saveResult, removeUploads } from '../lib/results.mjs';

// POST /api/review-callback?u=<login>&id=<job>   header X-Job-Token
// Called by the Claude scheduled task when the review is finished:
//   Content-Type application/gzip  -> body is ledger_review.json, gzipped
//   Content-Type application/json  -> {"error": "why the review could not be done"}  (or the plain result JSON)
export default async (req) => {
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  const t = await jobFromTask(req); if (!t) return json({ error: 'Invalid job or token' }, 403);
  if (t.job.status === 'stopped') return json({ error: 'The user stopped this review on the website. Do not send it again.', stopped: true }, 410);
  const buf = Buffer.from(await req.arrayBuffer());
  let text;
  try { text = buf[0] === 0x1f && buf[1] === 0x8b ? gunzipSync(buf).toString('utf8') : buf.toString('utf8'); } catch { return json({ error: 'The body is not valid gzip' }, 400); }
  let r; try { r = JSON.parse(text); } catch { return json({ error: 'The body is not valid JSON (send ledger_review.json, gzipped)' }, 400); }
  if (r && r.error && !r.gl) {
    await saveJob(t.user, t.id, { status: 'failed', error: 'Agent could not do the review: ' + String(r.error).slice(0, 500), finishedAt: new Date().toISOString() });
    await removeUploads(t.user, t.id, (t.job.files || []).length);
    return json({ ok: true, recorded: 'error' });
  }
  const problems = [];
  if (r.format !== 'ledger-health-result/1') problems.push('format must be "ledger-health-result/1"');
  if (!Array.isArray(r.gl) || !r.gl.length) problems.push('gl must be a non-empty list of rows');
  else if (r.gl.some((row) => !Array.isArray(row) || row.length !== 21)) problems.push('every gl row needs 21 values (15 template columns + 6 flags)');
  if (!Array.isArray(r.findings)) problems.push('findings must be a list');
  if (problems.length) return json({ error: 'Fix ledger_review.json and send it again', problems }, 422);
  await saveResult(t.user, t.id, text);
  const started = Date.parse(t.job.firedAt || t.job.createdAt);
  await saveJob(t.user, t.id, { status: 'done', stage: 'done', finishedAt: new Date().toISOString(), seconds: Math.round((Date.now() - started) / 1000), lines: r.gl.length, findings: r.findings.length,
    events: [...(t.job.events || []), { at: new Date().toISOString(), text: 'Result received' }].slice(-40) });
  await removeUploads(t.user, t.id, (t.job.files || []).length);
  return json({ ok: true, review_id: t.id, lines: r.gl.length, findings: r.findings.length });
};
export const config = { path: '/api/review-callback' };
