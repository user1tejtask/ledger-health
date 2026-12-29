// Checks the per-job token the Claude task sends (X-Job-Token), for the task-facing endpoints.
import { runToken } from './session.mjs';
import { loadJob } from './results.mjs';
export async function jobFromTask(req) {
  const q = new URL(req.url).searchParams;
  const user = String(q.get('u') || '').slice(0, 80), id = String(q.get('id') || '').replace(/[^\w-]/g, '');
  if (!user || !id || req.headers.get('x-job-token') !== (await runToken(user, id))) return null;
  const job = await loadJob(user, id);
  return job ? { user, id, job } : null;
}
