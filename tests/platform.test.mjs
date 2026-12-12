import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { PlatformCore, slug } from '../server/platform.js';
import { PocketBaseDb, PocketBaseFiles } from '../server/pocketbase.js';
import { startPb } from './pb.mjs';

// Runs against a real PocketBase: set PB_BIN to its binary (https://pocketbase.io/docs/). Without it this test is skipped.
const pbRun = await startPb();
if (!pbRun) { console.log('platform SKIPPED (set PB_BIN to a PocketBase binary)'); process.exit(0); }
const FILES = new PocketBaseFiles(pbRun.pb);
const USERS = { 'Bearer alice': { id: 'a' }, 'Bearer bob': { id: 'b' }, 'Bearer carol': { id: 'c' } };
const core = new PlatformCore(new PocketBaseDb(pbRun.pb), FILES, { ROOT_DOMAIN: 'sites.test' }, { verify: async (h) => USERS[h] || null });

const call = (method, host, path, { auth, body } = {}) => core.handle(new Request(`https://${host}${path}`, {
  method, headers: { ...(auth ? { Authorization: auth } : {}) }, body: body === undefined ? undefined : typeof body === 'string' || body instanceof Uint8Array ? body : JSON.stringify(body),
}));
const api = (m, p, o) => call(m, 'api.test', p, o);
const sha = (s) => createHash('sha256').update(s).digest('hex');
const get = async (host, path = '/') => { const r = await call('GET', host, path); return [r.status, await r.text(), r]; };

async function deploy(token, branch, site) {
  const files = Object.entries(site).map(([path, c]) => ({ path, hash: sha(c), size: c.length }));
  const d = await (await api('POST', '/api/deploy', { auth: 'Bearer ' + token, body: { branch, sha: 'abc123', files } })).json();
  for (const h of d.missing) await api('PUT', '/api/blob/' + h, { auth: 'Bearer ' + token, body: Object.values(site).find((c) => sha(c) === h) });
  return [d, await (await api('POST', `/api/deploy/${d.id}/finalize`, { auth: 'Bearer ' + token, body: { log: 'ok' } })).json()];
}

// 20 projects per person, no more
for (let i = 1; i <= 20; i++) assert.equal((await api('POST', '/api/projects', { auth: 'Bearer carol', body: { name: 'p' + String(i).padStart(2, '0') } })).status, 201);
assert.equal((await api('POST', '/api/projects', { auth: 'Bearer carol', body: { name: 'p21' } })).status, 429);
assert.equal((await (await api('GET', '/api/projects', { auth: 'Bearer carol' })).json()).limit, 20);
assert.equal((await api('POST', '/api/projects', { auth: 'Bearer bob', body: { name: 'bobs' } })).status, 201, 'the limit is per person');
assert.equal((await api('DELETE', '/api/projects/p20', { auth: 'Bearer carol' })).status, 200);
assert.equal((await api('POST', '/api/projects', { auth: 'Bearer carol', body: { name: 'p21' } })).status, 201, 'deleting makes room');

// projects: sign-in required, names validated, unique
assert.equal((await api('GET', '/api/projects')).status, 401);
assert.equal((await api('POST', '/api/projects', { auth: 'Bearer alice', body: { name: 'a--b' } })).status, 400);
for (const n of ['www', 'mail', 'workspace', 'api']) assert.equal((await api('POST', '/api/projects', { auth: 'Bearer alice', body: { name: n } })).status, 409, n + ' is reserved');
// the visitor's hostname may arrive in X-Site-Host (from the Vercel proxy)
assert.equal((await core.handle(new Request('https://worker.example/x', { headers: { 'x-site-host': 'nothing.sites.test' } }))).status, 404);
const made = await (await api('POST', '/api/projects', { auth: 'Bearer alice', body: { name: 'shop' } })).json();
assert.match(made.token, /^dpl_[0-9a-f]{64}$/);
assert.equal((await api('POST', '/api/projects', { auth: 'Bearer bob', body: { name: 'shop' } })).status, 409);

// deploy to production, then serve
const [d1, f1] = await deploy(made.token, 'main', { 'index.html': '<h1>v1</h1>', 'about.html': 'about', 'docs/index.html': 'docs', '404.html': 'nope' });
assert.equal(d1.production, true); assert.equal(d1.missing.length, 4); assert.equal(f1.production, true);
assert.deepEqual(await get('shop.sites.test').then((r) => r.slice(0, 2)), [200, '<h1>v1</h1>']);
assert.equal((await get('shop.sites.test', '/about'))[1], 'about');
assert.equal((await get('shop.sites.test', '/docs/'))[1], 'docs');
assert.deepEqual((await get('shop.sites.test', '/missing')).slice(0, 2), [404, 'nope']);
assert.equal((await get('shop.sites.test', '/%2e%2e/x'))[0], 404);
const [, , r1] = await get('shop.sites.test');
assert.equal(r1.headers.get('content-type'), 'text/html; charset=utf-8');
assert.equal((await call('GET', 'shop.sites.test', '/', { auth: undefined }).then(async () => core.handle(new Request('https://shop.sites.test/', { headers: { 'If-None-Match': r1.headers.get('etag') } })))).status, 304);

// a branch gets a preview URL and leaves production alone; identical files are not uploaded twice
const [d2, f2] = await deploy(made.token, 'feature/x', { 'index.html': '<h1>v2</h1>', 'about.html': 'about' });
assert.equal(d2.missing.length, 1); assert.equal(f2.production, false);
assert.equal((await get('shop--git-feature-x.sites.test'))[1], '<h1>v2</h1>');
assert.equal((await get('shop.sites.test'))[1], '<h1>v1</h1>');

// promote then roll back, instantly
const mine = { auth: 'Bearer alice' };
assert.equal((await api('POST', '/api/projects/shop/promote', { ...mine, body: { deployment: d2.id } })).status, 200);
assert.equal((await get('shop.sites.test'))[1], '<h1>v2</h1>');
await api('POST', '/api/projects/shop/promote', { ...mine, body: { deployment: d1.id } });
assert.equal((await get('shop.sites.test'))[1], '<h1>v1</h1>');
const list = await (await api('GET', '/api/projects/shop/deployments', mine)).json();
assert.equal(list.deployments.length, 2); assert.equal(list.deployments.find((d) => d.production).id, d1.id);

// security: other users, bad tokens, bad hashes, bad paths, unfinished uploads
assert.equal((await api('GET', '/api/projects/shop/deployments', { auth: 'Bearer bob' })).status, 404);
assert.equal((await api('POST', '/api/deploy', { auth: 'Bearer dpl_' + '0'.repeat(64), body: {} })).status, 401);
assert.equal((await api('POST', '/api/deploy', { auth: 'Bearer alice', body: {} })).status, 401, 'a Deluxe key cannot deploy');
assert.equal((await api('PUT', '/api/blob/' + sha('x'), { auth: 'Bearer ' + made.token, body: 'y' })).status, 400, 'content must match hash');
assert.equal((await api('POST', '/api/deploy', { auth: 'Bearer ' + made.token, body: { files: [{ path: '../x', hash: sha('x'), size: 1 }] } })).status, 400);
const half = await (await api('POST', '/api/deploy', { auth: 'Bearer ' + made.token, body: { files: [{ path: 'index.html', hash: sha('new'), size: 3 }] } })).json();
assert.equal((await api('POST', `/api/deploy/${half.id}/finalize`, { auth: 'Bearer ' + made.token, body: {} })).status, 400);
assert.equal((await get('shop.sites.test'))[1], '<h1>v1</h1>', 'a failed deploy never changes the live site');
// another project cannot reuse this project's files
const other = await (await api('POST', '/api/projects', { auth: 'Bearer bob', body: { name: 'blog' } })).json();
const probe = await (await api('POST', '/api/deploy', { auth: 'Bearer ' + other.token, body: { files: [{ path: 'index.html', hash: sha('<h1>v1</h1>'), size: 11 }] } })).json();
assert.equal(probe.missing.length, 1);

// token rotation kills the old token; delete removes everything
const t2 = (await (await api('POST', '/api/projects/shop/token', mine)).json()).token;
assert.equal((await api('POST', '/api/deploy', { auth: 'Bearer ' + made.token, body: {} })).status, 401);
assert.notEqual(t2, made.token);
assert.equal((await api('DELETE', '/api/projects/shop', mine)).status, 200);
assert.equal((await get('shop.sites.test'))[0], 404);
assert.equal((await pbRun.pb.all('files', "project='shop'")).length, 0, 'deleting a project deletes its files');
assert.equal((await pbRun.pb.all('deployments', "project='shop'")).length + (await pbRun.pb.all('projects', "name='shop'")).length, 0, 'and its records');
assert.equal((await pbRun.pb.all('aliases', "project='shop'")).length, 0, 'and its addresses');
assert.equal((await api('POST', '/api/projects', { auth: 'Bearer bob', body: { name: 'shop' } })).status, 201, 'a deleted name can be used again');
assert.equal(slug('Feature/Add_Login!!'), 'feature-add-login');

// _redirects: redirects always apply, rewrites (200) only when no file matches; SPA fallback; splats
const spa = await (await api('POST', '/api/projects', { auth: 'Bearer alice', body: { name: 'spaapp' } })).json();
await deploy(spa.token, 'main', { 'index.html': 'APP', 'old.html': 'OLD', '_redirects': '# comment\n/old /new 301\n/blog/* /posts/:splat 302\n/go https://example.com/x 307\n/*  /index.html  200\n/bad nope 301\n' });
const redirected = await call('GET', 'spaapp.sites.test', '/old');
assert.equal(redirected.status, 301); assert.equal(redirected.headers.get('location'), '/new');
assert.equal((await call('GET', 'spaapp.sites.test', '/blog/a/b')).headers.get('location'), '/posts/a/b');
assert.equal((await call('GET', 'spaapp.sites.test', '/go')).headers.get('location'), 'https://example.com/x');
assert.deepEqual((await get('spaapp.sites.test', '/any/deep/route')).slice(0, 2), [200, 'APP'], 'SPA fallback');
assert.equal((await get('spaapp.sites.test', '/old.html'))[1], 'OLD', 'a real file beats a rewrite');
assert.equal((await call('POST', 'spaapp.sites.test', '/', { body: 'x' })).status, 405);
assert.equal((await call('HEAD', 'spaapp.sites.test', '/')).status, 200);
// build log
const logs = await (await api('GET', '/api/projects/spaapp/deployments', { auth: 'Bearer alice' })).json();
const lg = await (await api('GET', `/api/projects/spaapp/deployments/${logs.deployments[0].id}/log`, { auth: 'Bearer alice' })).json();
assert.equal(lg.log, 'ok');
assert.equal((await api('GET', `/api/projects/spaapp/deployments/${logs.deployments[0].id}/log`, { auth: 'Bearer bob' })).status, 404, 'logs are private to the owner');
pbRun.stop();
console.log('platform ok');
