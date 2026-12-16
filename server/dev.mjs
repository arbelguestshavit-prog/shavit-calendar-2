/* Run the whole app on this computer without Cloudflare tools:
     node server/dev.mjs            -> http://localhost:8788 (data in .data/dev.sqlite)
   The official way is `npm run dev` (wrangler pages dev, a real local D1).
   This runner exists for the automated tests and for a quick look. */
import { createServer } from 'node:http';
import { readFile, mkdir } from 'node:fs/promises';
import { extname, join, normalize, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openD1 } from './sqlite-d1.js';
import { handle } from './app.js';
import { gate, renewCookie } from './auth.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };

export async function start({ port = 8788, file, env = {} } = {}) {
  if (!file) { await mkdir(join(root, '.data'), { recursive: true }); file = join(root, '.data', 'dev.sqlite'); }
  const DB = openD1(file).migrate();
  const ENV = Object.assign({ DB, INTEGRATIONS: 'mock', DEMO_MODE: '1', PAY_CALLBACK_SECRET: 'dev-secret', BEDS24_WEBHOOK_SECRET: 'dev-secret' }, env);
  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url, `http://${req.headers.host}`);
      // Same login lock as the live site, only when a user name and password are given
      // (APP_USER / APP_PASSWORD in env), so the existing tests keep running without it.
      if (ENV.APP_USER || ENV.APP_PASSWORD) {
        const chunks = [];
        for await (const c of req) chunks.push(c);
        req.bodyBuf = Buffer.concat(chunks);
        const g = await gate(new Request(url, { method: req.method, headers: req.headers, body: ['GET', 'HEAD'].includes(req.method) ? undefined : req.bodyBuf }), ENV);
        if (g) { res.writeHead(g.status, Object.fromEntries(g.headers)); res.end(Buffer.from(await g.arrayBuffer())); return; }
        const c = await renewCookie(new Request(url, { method: req.method, headers: req.headers }), ENV);
        if (c) res.setHeader('set-cookie', c);
      }
      if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/pay/')) {
        let buf = req.bodyBuf;
        if (!buf) { const chunks = []; for await (const c of req) chunks.push(c); buf = Buffer.concat(chunks); }
        const r = await handle(new Request(url, { method: req.method, headers: req.headers, body: ['GET', 'HEAD'].includes(req.method) ? undefined : buf }), ENV, { waitUntil() {} });
        res.writeHead(r.status, Object.fromEntries(r.headers));
        res.end(Buffer.from(await r.arrayBuffer()));
        return;
      }
      const rel = normalize(decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname)).replace(/^(\.\.[/\\])+/, '');
      const data = await readFile(join(root, 'public', rel));
      res.writeHead(200, { 'content-type': TYPES[extname(rel)] || 'application/octet-stream' });
      res.end(data);
    } catch (e) {
      res.writeHead(e.code === 'ENOENT' ? 404 : 500); res.end(e.code === 'ENOENT' ? 'not found' : String(e));
    }
  });
  await new Promise(r => server.listen(port, r));
  return { server, DB, url: `http://localhost:${server.address().port}`, close: () => new Promise(r => { server.close(r); DB.close(); }) };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const s = await start({ port: +process.env.PORT || 8788 });
  console.log(`יומן שביט רץ: ${s.url}  (כל החיבורים מדומים)`);
}
