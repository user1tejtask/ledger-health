import { json } from '../lib/session.mjs';
import { jobFromTask } from '../lib/jobauth.mjs';
import { loadUpload, saveJob, loadEarlier } from '../lib/results.mjs';
import { SKILL_FILES } from '../lib/skill-bundle.mjs';

// GET /api/review-input?u=<login>&id=<job>&part=skill|file|previous&n=<index>   header X-Job-Token
// Called by the Claude scheduled task: part=skill gives the Ledger Health review skill ({path: text}),
// part=previous gives the client's earlier review (points and lines) when this run continues one,
// part=file&n=0 gives uploaded file 0 exactly as the user uploaded it.
export default async (req) => {
  const t = await jobFromTask(req); if (!t) return json({ error: 'Invalid job or token' }, 403);
  if (t.job.status === 'stopped') return json({ error: 'The user stopped this review on the website. Stop now.' }, 410);
  const q = new URL(req.url).searchParams; const part = q.get('part');
  if (part === 'skill') {
    if (t.job.status === 'sent') await saveJob(t.user, t.id, { status: 'running', stage: 'reading', startedAt: new Date().toISOString(), events: [...(t.job.events || []), { at: new Date().toISOString(), text: 'Agent has started and is downloading the ledger' }] });
    return json(SKILL_FILES);
  }
  if (part === 'previous') {
    const r = t.job.previousId ? await loadEarlier(t.user, t.job.previousId) : null;
    return r ? new Response(new Blob([JSON.stringify(r)]).stream(), { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } }) : json({ error: 'No earlier review for this run' }, 404);
  }
  if (part === 'file') {
    const n = parseInt(q.get('n'), 10); const f = (t.job.files || [])[n];
    if (!f) return json({ error: 'No such file' }, 404);
    const buf = await loadUpload(t.user, t.id, n);
    if (!buf) return json({ error: 'The file is no longer stored – upload it again' }, 410);
    return new Response(buf, { headers: { 'Content-Type': f.type || 'application/octet-stream', 'Content-Disposition': `attachment; filename="${encodeURIComponent(f.name)}"`, 'Cache-Control': 'no-store' } });
  }
  return json({ error: 'part must be skill, file or previous' }, 400);
};
export const config = { path: '/api/review-input' };
