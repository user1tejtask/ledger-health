import { vercel } from '../netlify/lib/vercel.mjs';
import handler from '../netlify/functions/review-callback.mjs';
export default vercel(handler);
