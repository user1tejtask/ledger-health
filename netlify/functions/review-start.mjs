import { verify, json, env, runToken, maxMb } from '../lib/session.mjs';
import { claudeFor, validFireUrl } from '../lib/users.mjs';
import { saveJob, saveUpload, removeUploads, hasReview } from '../lib/results.mjs';
import { runText, xeroRunText, clientsRunText, isUuid } from '../lib/runtext.mjs';

// POST /api/review-start  (multipart form: files[] = the ledger files exactly as exported, client, fyStart, fyEnd, note)
//   mode=xero          -> review one Xero organisation through the task's Xero connector: orgId, orgName, fyStart, fyEnd, note (no files)
//   mode=xero-clients  -> ask the task for the list of Xero organisations it can see (sent back to /api/xero-clients)
// Keeps the files for this job (Netlify Blobs) and starts the signed-in login's Claude scheduled task through its API
// trigger. The task downloads the files and the Ledger Health review skill from /api/review-input, reports progress to
// /api/review-progress and posts ledger_review.json to /api/review-callback (all with a token for this job only).
const MAX_BYTES = maxMb() * 1024 * 1024;
const MAX_TEXT = 65536;              // the trigger API's limit for the run text
const OK_EXT = /\.(xlsx|xlsm|xls|csv|tsv|txt|json|xml|pdf|png|jpe?g|webp|gif|bmp|tiff?|heic|heif)$/i;

export default async (req) => {
  const s = await verify(req); if (!s) return json({ error: 'Sign in first' }, 401);
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  const c = claudeFor(s.u);
  if (!c.token || !c.fireUrl) return json({ error: `Claude is not set up for ${s.u} yet – the site owner needs to add ${c.tokenName}${c.fireUrl ? '' : ' and ' + c.urlName} in the site’s environment variables (Site configuration → Environment variables) and redeploy.` }, 400);
  if (!validFireUrl(c.fireUrl)) return json({ error: `${c.urlName} should look like https://api.anthropic.com/v1/claude_code/routines/trig_…/fire (copy it from the task’s API trigger)` }, 400);
  if (!/^sk-ant-/.test(c.token)) return json({ error: `${c.tokenName} should be the whole token from the task’s API trigger (it starts sk-ant-oat01-)` }, 400);
  const site = (env('PUBLIC_SITE_URL') || (env('VERCEL_ENV') === 'production' && env('VERCEL_PROJECT_PRODUCTION_URL') ? 'https://' + env('VERCEL_PROJECT_PRODUCTION_URL') : new URL(req.url).origin)).replace(/\/+$/, '');
  if (/^https?:\/\/(localhost|127\.|0\.0\.0\.0|\[::1\])/i.test(site)) return json({ error: 'Claude runs in the cloud and cannot reach localhost. Set PUBLIC_SITE_URL to your site address or a tunnel URL (see README) and restart.' }, 400);

  let form; try { form = await req.formData(); } catch { return json({ error: 'Send the ledger files as a form upload' }, 400); }
  const mode = String(form.get('mode') || 'files');
  const id = 'R' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const now = new Date().toISOString();
  const fyStart = String(form.get('fyStart') || '').slice(0, 10), fyEnd = String(form.get('fyEnd') || '').slice(0, 10);
  const note = String(form.get('note') || '').replace(/\s+/g, ' ').slice(0, 1500);
  // the part of the year to review (blank = all of it), and the client's earlier review this run continues
  const day = (k) => { const v = String(form.get(k) || ''); return /^\d{4}-\d\d-\d\d$/.test(v) ? v : ''; };
  const periodStart = day('periodStart'), periodEnd = day('periodEnd'); const prev = String(form.get('previousId') || '').slice(0, 40);
  if (periodStart && periodEnd && periodStart > periodEnd) return json({ error: 'The review period ends before it starts' }, 400);
  const previousId = prev && mode !== 'xero-clients' && (await hasReview(s.u, prev).catch(() => false)) ? prev : '';
  let job, text, files = [];
  if (mode === 'xero' || mode === 'xero-clients') {
    if (mode === 'xero') {
      const orgId = String(form.get('orgId') || '').trim(), orgName = String(form.get('orgName') || '').replace(/[\r\n"]+/g, ' ').slice(0, 120).trim();
      if (!isUuid(orgId)) return json({ error: 'Choose the Xero client first' }, 400);
      if (fyStart && fyEnd && fyStart > fyEnd) return json({ error: 'The financial year ends before it starts' }, 400);
      job = { id, user: s.u, kind: 'review', source: 'xero', status: 'sent', stage: 'starting', client: orgName, orgId, orgName, fyStart, fyEnd, periodStart, periodEnd, previousId, note, files: [], taskId: c.taskId, createdAt: now,
        events: [{ at: now, text: `Asking your Agent task to review ${orgName} from Xero` }] };
    } else {
      job = { id, user: s.u, kind: 'clients', source: 'xero', status: 'sent', stage: 'starting', client: 'Xero client list', files: [], taskId: c.taskId, createdAt: now, events: [{ at: now, text: 'Asking your Agent task for the Xero client list' }] };
    }
    await saveJob(s.u, id, job);
    const token = await runToken(s.u, id);
    text = mode === 'xero' ? xeroRunText({ id, user: s.u, site, token, job }) : clientsRunText({ id, user: s.u, site, token });
  } else {
    files = form.getAll('files').filter((f) => f && typeof f.arrayBuffer === 'function' && f.size > 0);
    if (!files.length) return json({ error: 'No file received' }, 400);
    const total = files.reduce((n, f) => n + f.size, 0);
    if (total > MAX_BYTES) return json({ error: `The files are ${(total / 1048576).toFixed(1)} MB – the limit is ${maxMb()} MB. Save the ledger as .xlsx (smaller than .csv) or upload fewer files.` }, 413);
    let kinds = []; try { kinds = JSON.parse(String(form.get('kinds') || '[]')); } catch (e) { /* older page: no labels */ }
    const kindOf = (i) => (Array.isArray(kinds) && ['gl', 'ap', 'ar', 'all', 'other'].includes(kinds[i]) ? kinds[i] : '');
    if (files.every((_, i) => ['ap', 'ar', 'other'].includes(kindOf(i)))) return json({ error: 'Add the general ledger too – the review cannot run without it' }, 400);
    const bad = files.find((f) => !OK_EXT.test(f.name || '')); if (bad) return json({ error: `${bad.name}: upload Excel, CSV, PDF or image files` }, 400);
    job = { id, user: s.u, kind: 'review', source: 'files', status: 'sent', stage: 'starting', client: String(form.get('client') || '').slice(0, 120).trim(), fyStart, fyEnd, periodStart, periodEnd, previousId, note,
      files: files.map((f, i) => ({ name: f.name, size: f.size, type: f.type || '', kind: kindOf(i) })), taskId: c.taskId, createdAt: now, events: [{ at: now, text: 'Ledger received – starting your Claude task' }] };
    for (let n = 0; n < files.length; n++) await saveUpload(s.u, id, n, await files[n].arrayBuffer());
    await saveJob(s.u, id, job);
    text = runText({ id, user: s.u, site, token: await runToken(s.u, id), job });
  }
  if (text.length > MAX_TEXT) { await removeUploads(s.u, id, files.length); return json({ error: 'The request is too long for the task – shorten the note' }, 400); }
  let r, j = {};
  try {
    r = await fetch(c.fireUrl, { method: 'POST', headers: { Authorization: `Bearer ${c.token}`, 'anthropic-version': '2023-06-01', 'anthropic-beta': 'experimental-cc-routine-2026-04-01', 'Content-Type': 'application/json' }, body: JSON.stringify({ text }) });
    j = await r.json().catch(() => ({}));
  } catch (e) { r = { ok: false, status: 0, statusText: e.message }; }
  if (!r.ok) {
    const msg = (j.error && j.error.message) || r.statusText;
    const err = r.status === 429 ? `Claude's run limit for this task is reached – try again later (${msg})`
      : r.status === 401 || r.status === 403 ? `The Claude task token for ${s.u} was refused – generate a new token on the task (Edit → Trigger → API) and put the whole token in ${c.tokenName} in the site’s environment variables, then redeploy`
      : r.status === 404 ? `The Claude task was not found – check ${c.urlName} in the site’s environment variables` : `Claude task did not start: ${msg}`;
    await saveJob(s.u, id, { status: 'failed', error: err }); await removeUploads(s.u, id, files.length);
    return json({ error: err }, r.status === 429 ? 429 : 502);
  }
  await saveJob(s.u, id, { sessionUrl: j.claude_code_session_url || '', sessionId: j.claude_code_session_id || '', firedAt: new Date().toISOString() });
  return json({ ok: true, id, kind: job.kind, source: job.source, files: job.files.map((f) => f.name), sessionUrl: j.claude_code_session_url || '', taskId: c.taskId });
};
export const config = { path: '/api/review-start' };
