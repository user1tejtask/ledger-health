import { vercel } from '../netlify/lib/vercel.mjs';
import handler from '../netlify/functions/review-progress.mjs';
export default vercel(handler);
