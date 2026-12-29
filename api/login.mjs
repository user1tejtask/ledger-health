import { vercel } from '../netlify/lib/vercel.mjs';
import handler from '../netlify/functions/login.mjs';
export default vercel(handler);
