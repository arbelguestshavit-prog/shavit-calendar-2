// Cloudflare Pages: runs before every page, file and API call. Nobody gets in without logging in
// (user name + password set as secrets APP_USER / APP_PASSWORD). See server/auth.js.
// A remembered device that opens the calendar gets its year renewed (renewCookie).
import { gate, renewCookie } from '../server/auth.js';
export const onRequest = async ({ request, env, next }) => {
  const stop = await gate(request, env);
  if (stop) return stop;
  const res = await next();
  const cookie = await renewCookie(request, env);
  if (!cookie) return res;
  const out = new Response(res.body, res);
  out.headers.append('set-cookie', cookie);
  return out;
};
