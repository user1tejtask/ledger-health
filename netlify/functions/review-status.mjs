import { verify, json } from '../lib/session.mjs';
import { loadJob, loadResult, saveJob, removeUploads, SILENT_MS } from '../lib/results.mjs';

// GET /api/review-status?id=<job id> – where the signed-in login's review is up to, and Claude's result once it is done
// (result = base64 of the gzipped ledger_review.json; the page unzips it).
// DELETE /api/review-status?id=<job id> – the user stops the review: later messages and results from the task are refused.
export default async (req) => {
  const s = await verify(req); if (!s) return json({ error: 'Sign in first' }, 401);
  const id = String(new URL(req.url).searchParams.get('id') || '').replace(/[^\w-]/g, '');
  if (!id) return json({ error: 'Missing id' }, 400);
  const job = await loadJob(s.u, id);
  if (!job) return json({ error: 'This review job was not found for ' + s.u }, 404);
  if (req.method === 'DELETE') {
    if (job.status === 'done') return json({ ok: false, status: 'done' }); // it finished first: the page loads the result
    if (job.status !== 'failed' && job.status !== 'stopped') await saveJob(s.u, id, { status: 'stopped', finishedAt: new Date().toISOString(), events: [...(job.events || []), { at: new Date().toISOString(), text: 'Stopped on the website' }].slice(-40) });
    await removeUploads(s.u, id, (job.files || []).length);
    return json({ ok: true, status: 'stopped' });
  }
  const out = { id, status: job.status, stage: job.stage, events: (job.events || []).slice(-8), createdAt: job.createdAt, startedAt: job.startedAt, error: job.error || '', files: (job.files || []).map((f) => f.name), sessionUrl: /^https:\/\/claude\.ai\//.test(job.sessionUrl || '') ? job.sessionUrl : '', taskId: job.taskId || '', kind: job.kind || 'review', source: job.source || 'files', orgName: job.orgName || '' };
  const last = Date.parse(job.updatedAt || job.createdAt || 0);
  if (job.status === 'stopped') return json({ ...out, status: 'failed', stopped: true, error: 'This review was stopped.' });
  if (job.status === 'sent' || job.status === 'running') out.quiet = Math.floor((Date.now() - last) / 60e3); // minutes since the task last sent anything
  if (job.kind === 'clients') {
    if ((job.status === 'sent' || job.status === 'running') && Date.now() - last > 10 * 60e3) { out.status = 'failed'; out.error = 'Your Agent task did not send the Xero client list. Open the run to see why – most often the task’s saved prompt does not allow the Xero connector (replace it with the one in ROUTINE.md), the connector is not attached, or the site is not on its Allowed domains.'; }
    if (job.status === 'done') out.count = job.count;
    return json(out);
  }
  if (job.status === 'sent' && Date.now() - last > 15 * 60e3) { out.status = 'failed'; out.silent = true; out.error = 'Your Agent task never collected the file. If you stopped it in Claude, close this and send the review again. Otherwise check the run (link below): most often the site is not on the task’s Allowed domains, or the site is set to Private in Netlify.'; }
  else if (job.status === 'running' && Date.now() - last > SILENT_MS) { out.status = 'failed'; out.silent = true; out.error = 'Nothing has come from the Agent for 30 minutes, so the run was probably stopped or got stuck. Open the run to check, then send the review again.'; }
  if (job.status === 'done') {
    const r = await loadResult(s.u, id);
    if (!r) return json({ ...out, status: 'failed', error: 'The result was not found' });
    Object.assign(out, { result: r.gz, seconds: job.seconds, lines: job.lines, findings: job.findings });
  }
  return json(out);
};
export const config = { path: '/api/review-status' };
