import { json } from '../lib/session.mjs';
import { jobFromTask } from '../lib/jobauth.mjs';
import { saveJob } from '../lib/results.mjs';

// POST /api/review-progress?u=<login>&id=<job>   header X-Job-Token   body {"stage": "...", "text": "..."}
// Called by the Claude scheduled task at each stage, so the dashboard's waiting screen can move on.
const STAGES = ['reading', 'structuring', 'tests', 'review', 'checking'];
export default async (req) => {
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  const t = await jobFromTask(req); if (!t) return json({ error: 'Invalid job or token' }, 403);
  if (t.job.status === 'stopped') return json({ ok: true, stopped: true, message: 'The user stopped this review on the website. Stop now and do not send a result.' });
  if (t.job.status === 'done' || t.job.status === 'failed') return json({ ok: true, ignored: true });
  let b = {}; try { b = await req.json(); } catch {}
  const stage = STAGES.includes(b.stage) ? b.stage : t.job.stage;
  const keep = STAGES.indexOf(t.job.stage) > STAGES.indexOf(stage) ? t.job.stage : stage; // never move backwards
  const events = [...(t.job.events || []), ...(b.text ? [{ at: new Date().toISOString(), text: String(b.text).slice(0, 240) }] : [])].slice(-40);
  await saveJob(t.user, t.id, { status: 'running', stage: keep, events, ...(t.job.startedAt ? {} : { startedAt: new Date().toISOString() }) });
  return json({ ok: true });
};
export const config = { path: '/api/review-progress' };
