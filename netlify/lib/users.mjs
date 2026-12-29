// Logins, and the Claude scheduled task each login uses.
//
// Logins: LOGIN_USERS="smartcloud:smart@123,cigma:cigma@123" (username:password pairs, comma separated).
//   LOGIN_USERNAME / LOGIN_PASSWORD still work and add one more login. With nothing set, the two default logins apply.
// Claude, per login - set by the site owner in Netlify, never entered or shown in the dashboard:
//   ROUTINE_TOKEN_<USER>     the task's API trigger token (sk-ant-oat01-...), e.g. ROUTINE_TOKEN_SMARTCLOUD
//   ROUTINE_FIRE_URL_<USER>  the task's Fire URL (https://api.anthropic.com/v1/claude_code/routines/trig_.../fire)
//   The first login (smartcloud) also accepts ROUTINE_TOKEN / ROUTINE_FIRE_URL, and its Fire URL defaults to the
//   Ledger Health task.
import { env } from './session.mjs';

const DEFAULT_USERS = 'smartcloud:smart@123,cigma:cigma@123';
export const DEFAULT_TASK = 'https://api.anthropic.com/v1/claude_code/routines/trig_01R67vSKQiPnU3LxLG2Uvfih/fire';

export function users() {
  const list = [];
  const add = (u, p) => { u = String(u || '').trim(); if (u && p != null && !list.some((x) => x.user === u)) list.push({ user: u, pass: String(p) }); };
  const raw = env('LOGIN_USERS', DEFAULT_USERS);
  raw.split(',').forEach((pair) => { const i = pair.indexOf(':'); if (i > 0) add(pair.slice(0, i), pair.slice(i + 1)); });
  if (env('LOGIN_USERNAME')) add(env('LOGIN_USERNAME'), env('LOGIN_PASSWORD', ''));
  return list;
}
export const primaryUser = () => (users()[0] || {}).user || 'smartcloud';
export const envKey = (u) => String(u).toUpperCase().replace(/[^A-Z0-9]/g, '_');
const safeEq = (a, b) => { a = String(a); b = String(b); let d = a.length ^ b.length; for (let i = 0; i < Math.max(a.length, b.length); i++) d |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0); return d === 0; };
export function checkLogin(user, pass) {
  const u = users().find((x) => x.user.toLowerCase() === String(user || '').trim().toLowerCase());
  return u && safeEq(u.pass, pass || '') ? u.user : null;
}

/* The Claude scheduled task for a login (from the environment only) */
export function claudeFor(user) {
  const k = envKey(user), primary = user === primaryUser();
  const token = env('ROUTINE_TOKEN_' + k) || (primary ? env('ROUTINE_TOKEN') : '');
  const fireUrl = env('ROUTINE_FIRE_URL_' + k) || (primary ? env('ROUTINE_FIRE_URL', DEFAULT_TASK) : '');
  return { token, fireUrl, tokenName: 'ROUTINE_TOKEN_' + k, urlName: 'ROUTINE_FIRE_URL_' + k, taskId: (fireUrl.match(/routines\/(trig_[A-Za-z0-9]+)/) || [])[1] || '' };
}
export const validFireUrl = (u) => /^https:\/\/api\.anthropic\.com\/v1\/claude_code\/routines\/trig_[A-Za-z0-9]+\/fire$/.test(String(u || '').trim());
