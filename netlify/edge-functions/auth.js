// Edge gate: every page and file needs a valid session cookie, except the login page and its assets.
const OPEN = new Set(['/login.html', '/favicon.svg', '/api/login', '/api/review-input', '/api/review-progress', '/api/review-callback', '/api/xero-clients']); // used by the Claude task – they check their own per-job token
const enc = new TextEncoder();
const b64u = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const fromB64u = (s) => atob(s.replace(/-/g, '+').replace(/_/g, '/'));

async function valid(cookie, secret) {
  const m = (cookie || '').match(/(?:^|;\s*)lh_session=([^;]+)/); if (!m) return false;
  const [body, sig] = m[1].split('.'); if (!body || !sig) return false;
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  if (b64u(await crypto.subtle.sign('HMAC', key, enc.encode(body))) !== sig) return false;
  try { return JSON.parse(fromB64u(body)).exp > Date.now(); } catch { return false; }
}

export default async (request, context) => {
  const url = new URL(request.url);
  if (OPEN.has(url.pathname)) return context.next();
  const secret = Netlify.env.get('SESSION_SECRET') || 'lh-fallback-' + (Netlify.env.get('LOGIN_PASSWORD') || 'smart@123');
  if (await valid(request.headers.get('cookie'), secret)) return context.next();
  if (url.pathname.startsWith('/api/')) return new Response(JSON.stringify({ error: 'Sign in first' }), { status: 401, headers: { 'Content-Type': 'application/json' } });
  return Response.redirect(new URL('/login.html?next=' + encodeURIComponent(url.pathname), url), 302);
};

export const config = { path: '/*' };
