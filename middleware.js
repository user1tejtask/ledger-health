// Vercel's sign-in gate (Netlify uses netlify/edge-functions/auth.js): every page and file needs a valid session.
import { next } from '@vercel/functions';
import { verify, json } from './netlify/lib/session.mjs';

const OPEN = new Set(['/login.html', '/favicon.svg', '/api/login', '/api/review-input', '/api/review-progress', '/api/review-callback', '/api/xero-clients']); // used by the Claude task – they check their own per-job token
export const config = { runtime: 'nodejs', matcher: '/:path*' };

export default async function middleware(request) {
  const url = new URL(request.url);
  if (OPEN.has(url.pathname) || (await verify(request))) return next();
  if (url.pathname.startsWith('/api/')) return json({ error: 'Sign in first' }, 401);
  return Response.redirect(new URL('/login.html?next=' + encodeURIComponent(url.pathname), url), 302);
}
