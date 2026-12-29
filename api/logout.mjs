import { vercel } from '../netlify/lib/vercel.mjs';
import handler from '../netlify/functions/logout.mjs';
export default vercel(handler);
