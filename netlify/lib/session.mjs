// Signed session cookie shared by the Netlify functions (Node) – the edge gate has its own copy.
// Token = base64url(JSON{u,exp}) + "." + HMAC-SHA256(secret)
const enc = new TextEncoder();
export const COOKIE = 'lh_session';
// Largest upload: Netlify takes 6 MB a request, Vercel 4.5 MB
export const maxMb = () => (process.env.VERCEL ? 4.3 : 5.5);
export const env = (k, d = '') => (globalThis.Netlify?.env?.get?.(k) ?? process.env[k] ?? d);
export const secret = () => env('SESSION_SECRET') || ('lh-fallback-' + env('LOGIN_PASSWORD', 'smart@123')); // set SESSION_SECRET in Netlify
const b64u = (buf) => Buffer.from(buf).toString('base64url');
async function hmac(data) {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret()), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return b64u(await crypto.subtle.sign('HMAC', key, enc.encode(data)));
}
export async function makeToken(user, hours = 12) {
  const body = b64u(JSON.stringify({ u: user, exp: Date.now() + hours * 3600e3 }));
  return body + '.' + (await hmac(body));
}
export async function verify(req) {
  const m = (req.headers.get('cookie') || '').match(new RegExp('(?:^|;\\s*)' + COOKIE + '=([^;]+)'));
  if (!m) return null;
  const [body, sig] = m[1].split('.');
  if (!body || !sig || sig !== (await hmac(body))) return null;
  try { const p = JSON.parse(Buffer.from(body, 'base64url').toString()); return p.exp > Date.now() ? p : null; } catch { return null; }
}
export const json = (obj, status = 200, headers = {}) => new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers } });

// Token that lets the start function hand one review job to the background function (works for that job only)
export async function runToken(user, id) { return (await hmac('review-run:' + user + ':' + id)).slice(0, 40); }
