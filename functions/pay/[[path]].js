// Cloudflare Pages Function: the guest's permanent payment link, /pay/<token>.
import { handle } from '../../server/app.js';
export const onRequest = ({ request, env, waitUntil }) => handle(request, env, { waitUntil });
