// Cloudflare Pages: runs before every page, file and API call. Nobody gets in without logging in
// (user name + password set as secrets APP_USER / APP_PASSWORD). See server/auth.js.
import { gate } from '../server/auth.js';
export const onRequest = async ({ request, env, next }) => (await gate(request, env)) || next();
