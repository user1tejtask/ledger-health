import { vercel } from '../netlify/lib/vercel.mjs';
import handler from '../netlify/functions/review-start.mjs';
export default vercel(handler);
