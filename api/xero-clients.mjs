import { vercel } from '../netlify/lib/vercel.mjs';
import handler from '../netlify/functions/xero-clients.mjs';
export default vercel(handler);
