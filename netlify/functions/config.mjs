import { verify, json, maxMb } from '../lib/session.mjs';
import { claudeFor, primaryUser } from '../lib/users.mjs';

// GET /api/config – who is signed in and whether their Claude scheduled task is set up (never the token itself)
export default async (req) => {
  const s = await verify(req); if (!s) return json({ error: 'Sign in first' }, 401);
  const c = claudeFor(s.u);
  return json({ user: s.u, primary: s.u === primaryUser(), maxMb: maxMb(), claudeEnabled: !!(c.token && c.fireUrl), taskId: c.taskId, keyName: c.tokenName });
};
export const config = { path: '/api/config' };
