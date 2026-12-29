import { vercel } from '../netlify/lib/vercel.mjs';
import handler from '../netlify/functions/review-status.mjs';
export default vercel(handler);
