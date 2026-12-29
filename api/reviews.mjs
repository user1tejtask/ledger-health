import { vercel } from '../netlify/lib/vercel.mjs';
import handler from '../netlify/functions/reviews.mjs';
export default vercel(handler);
