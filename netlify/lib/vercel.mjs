// Runs one of the site's functions (netlify/functions) as a Vercel Function, with a readable answer if storage is missing.
import { json } from './session.mjs';
export const vercel = (handler) => ({
  async fetch(req) {
    try { return await handler(req); } catch (e) {
      console.error(e);
      const connected = process.env.BLOB_STORE_ID || process.env.BLOB_READ_WRITE_TOKEN;
      return json({ error: connected ? 'Server storage error: ' + String(e.message || e).slice(0, 200) : 'No storage is connected – in Vercel open Storage, create a private Blob store, connect it to this project and redeploy' }, 503);
    }
  },
});
