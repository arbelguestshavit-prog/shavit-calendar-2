// Cloudflare Pages Function: every /api/* request goes to the shared server handler.
import { handle } from '../../server/app.js';
export const onRequest = ({ request, env, waitUntil }) => handle(request, env, { waitUntil });
