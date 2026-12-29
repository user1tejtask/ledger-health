import { makeToken, json, COOKIE } from '../lib/session.mjs';
import { checkLogin } from '../lib/users.mjs';

// POST /api/login {username, password} – checks against LOGIN_USERS (see netlify/lib/users.mjs)
export default async (req) => {
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  let body = {}; try { body = await req.json(); } catch {}
  const user = checkLogin(body.username, body.password);
  if (!user) { await new Promise((r) => setTimeout(r, 600)); return json({ error: 'Wrong username or password' }, 401); }
  const token = await makeToken(user);
  return json({ ok: true, user }, 200, { 'Set-Cookie': `${COOKIE}=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=43200` });
};
export const config = { path: '/api/login' };
