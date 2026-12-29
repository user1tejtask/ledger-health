import { json, COOKIE } from '../lib/session.mjs';

export default async () => json({ ok: true }, 200, { 'Set-Cookie': `${COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0` });
export const config = { path: '/api/logout' };
