// Deluxe Workspace hosting server: the API the dashboard and the build call, and the sites themselves. Data and files live in PocketBase.
// Env: PB_URL, PB_EMAIL, PB_PASSWORD (PocketBase superuser), ROOT_DOMAIN, MAIN_SITE, PORT.
import { createServer } from 'node:http';
import { PlatformCore } from './platform.js';
import { PocketBase, PocketBaseDb, PocketBaseFiles } from './pocketbase.js';

const env = process.env;
for (const k of ['PB_URL', 'PB_EMAIL', 'PB_PASSWORD']) if (!env[k]) { console.error(`Set ${k}.`); process.exit(1); }
const pb = new PocketBase(env.PB_URL, env.PB_EMAIL, env.PB_PASSWORD);
const core = new PlatformCore(new PocketBaseDb(pb), new PocketBaseFiles(pb), { ROOT_DOMAIN: 'deluxemain.com', ...env }, {
  // "Whose Deluxe key is this?" is asked of Deluxe Main, the same way Deluxe Drive does.
  verify: async (header) => {
    const r = await fetch(`${env.MAIN_SITE || 'https://deluxe-main.vercel.app'}/api/auth/me`, { headers: { Authorization: header } }).catch(() => null);
    return r && r.ok ? (await r.json()).user : null;
  },
});

const MAX_BODY = 27 * 1024 * 1024; // a 25 MB file plus overhead
createServer(async (req, res) => {
  try {
    const chunks = []; let size = 0;
    for await (const c of req) { size += c.length; if (size > MAX_BODY) { res.writeHead(413).end('Too large'); return; } chunks.push(c); }
    const headers = new Headers();
    for (const [k, v] of Object.entries(req.headers)) if (typeof v === 'string' && !['host', 'content-length', 'connection'].includes(k)) headers.set(k, v);
    const get = req.method === 'GET' || req.method === 'HEAD';
    const r = await core.handle(new Request(`https://${req.headers.host}${req.url}`, { method: req.method, headers, body: get ? undefined : Buffer.concat(chunks) }));
    const out = {}; r.headers.forEach((v, k) => { out[k] = v; });
    res.writeHead(r.status, out).end(Buffer.from(await r.arrayBuffer()));
  } catch (e) { console.error(e); res.writeHead(500).end('Server error'); }
}).listen(env.PORT || 8080);
