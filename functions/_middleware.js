// Cloudflare Pages: runs before every page, file and API call. Nobody gets in without logging in
// (user name + password set as secrets APP_USER / APP_PASSWORD). See server/auth.js.
import { gate, renewal } from '../server/auth.js';
export const onRequest = async ({ request, env, next }) => {
  const stop = await gate(request, env);
  if (stop) return stop;
  const res = await next();
  const fresh = await renewal(request, env);
  if (!fresh) return res;
  const out = new Response(res.body, res);
  out.headers.append('set-cookie', fresh);
  return out;
};
