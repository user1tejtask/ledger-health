// File storage for either host: Netlify Blobs on Netlify, a private Vercel Blob store on Vercel. Same calls for both.
// Every read goes to the origin (no cache), so a saved change is seen by the next request.
const onVercel = () => !!process.env.VERCEL;

// Vercel path: <store>/<key>. Characters outside A-Z a-z 0-9 . _ - are written as ~hex, so any company name is a safe address.
const enc = (s) => [...Buffer.from(String(s), 'utf8')].map((b) => (/[A-Za-z0-9._\/-]/.test(String.fromCharCode(b)) ? String.fromCharCode(b) : '~' + b.toString(16).padStart(2, '0'))).join('');
const dec = (s) => Buffer.from(String(s).replace(/~([0-9a-f]{2})/g, '%$1'), 'utf8').toString().replace(/(?:%[0-9a-f]{2})+/g, (m) => decodeURIComponent(m));

function vercelStore(name) {
  const sdk = () => import('@vercel/blob');
  const path = (key) => `${name}/${enc(key)}`;
  const write = async (key, body, contentType) => {
    const { put } = await sdk();
    await put(path(key), typeof body === 'string' ? body : Buffer.from(body), { access: 'private', addRandomSuffix: false, allowOverwrite: true, contentType });
  };
  return {
    async get(key, { type = 'text' } = {}) {
      const { get } = await sdk();
      const r = await get(path(key), { access: 'private', useCache: false });
      if (!r || r.statusCode !== 200) return null;
      const body = new Response(r.stream);
      return type === 'json' ? body.json() : type === 'arrayBuffer' ? body.arrayBuffer() : body.text();
    },
    set: (key, body) => write(key, body, 'application/octet-stream'),
    setJSON: (key, value) => write(key, JSON.stringify(value), 'application/json'),
    async delete(key) { const { del } = await sdk(); await del(path(key)); },
    async list({ prefix = '' } = {}) {
      const { list } = await sdk(); const blobs = []; let cursor;
      do {
        const r = await list({ prefix: path(prefix), cursor, limit: 1000 });
        r.blobs.forEach((b) => blobs.push({ key: dec(b.pathname.slice(name.length + 1)) }));
        cursor = r.hasMore ? r.cursor : null;
      } while (cursor);
      return { blobs };
    },
  };
}

function netlifyStore(name) {
  let s; const store = async () => (s ??= (await import('@netlify/blobs')).getStore({ name, consistency: 'strong' }));
  return Object.fromEntries(['get', 'set', 'setJSON', 'delete', 'list'].map((m) => [m, async (...a) => (await store())[m](...a)]));
}

export const getStore = ({ name }) => (onVercel() ? vercelStore(name) : netlifyStore(name));
