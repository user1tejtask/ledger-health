import { vercel } from '../netlify/lib/vercel.mjs';
import handler from '../netlify/functions/config.mjs';
export default vercel(handler);
