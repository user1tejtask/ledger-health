import { vercel } from '../netlify/lib/vercel.mjs';
import handler from '../netlify/functions/review-input.mjs';
export default vercel(handler);
