import assert from 'node:assert/strict';
import { makeHandler } from '../api/repo.js';
import { makeLib } from '../api/lib.js';

const m = new Map();
const store = { async get(p) { return m.has(p) ? Buffer.from(m.get(p)) : null; }, async put(p, d) { m.set(p, Buffer.from(d)); }, async list(pre) { return [...m.keys()].filter((k) => k.startsWith(pre)); }, async del(ps) { ps.forEach((p) => m.delete(p)); } };
const GH_TREE = { tree: [{ type: 'blob', path: 'README.md', size: 5 }, { type: 'blob', path: 'src/ok.js', size: 9 }, { type: 'blob', path: 'src/a b.js', size: 9 }, { type: 'tree', path: 'src' }, { type: 'blob', path: 'big.bin', size: 5e6 }] };
const USERS = { 'Bearer alice': 'a', 'Bearer bob': 'b' };
globalThis.fetch = async (url, init) => {
  if (url.endsWith('/api/auth/me')) { const id = USERS[init.headers.Authorization]; return id ? Response.json({ user: { id } }) : new Response('{}', { status: 401 }); }
  if (url === 'https://api.github.com/repos/o/r') return Response.json({ default_branch: 'main' });
  if (url === 'https://api.github.com/repos/o/r/git/trees/main?recursive=1') return Response.json(GH_TREE);
  if (url === 'https://raw.githubusercontent.com/o/r/main/README.md') return new Response('hello');
  if (url === 'https://raw.githubusercontent.com/o/r/main/src/ok.js') return new Response('export 1;');
  return new Response('no', { status: 404 });
};
const run = async (h, { method = 'POST', auth, body, query } = {}) => {
  let out = { status: 200, headers: {} };
  const res = { status(s) { out.status = s; return this; }, json(b) { out.body = b; return this; }, send(b) { out.body = b; return this; }, end() { return this; }, setHeader(k, v) { out.headers[k] = v; } };
  await h({ method, headers: { authorization: auth || '' }, body, query }, res);
  return out;
};
const api = makeHandler(store), lib = makeLib(store);
const as = (u) => (body) => run(api, { auth: 'Bearer ' + u, body });
const alice = as('alice'), bob = as('bob');

assert.equal((await run(api, { body: { action: 'list' } })).status, 401, 'sign in first');
assert.equal((await run(api, { method: 'GET', auth: 'Bearer alice' })).status, 405);
assert.equal((await alice({ action: 'create', name: 'game-one' })).status, 201);
assert.equal((await alice({ action: 'create', name: 'game-one' })).status, 409);
const c = await alice({ action: 'commit', name: 'game-one', message: 'hi', changes: { 'index.js': { text: 'export const a = 1' }, 'pic.png': { b64: Buffer.from([1, 2, 3]).toString('base64') } } });
assert.equal(c.status, 201);
assert.deepEqual([...Buffer.from((await alice({ action: 'file', name: 'game-one', path: 'pic.png' })).body.b64, 'base64')], [1, 2, 3], 'binary files survive');
assert.equal((await bob({ action: 'tree', name: 'game-one' })).status, 404, 'private to the owner');
assert.equal((await alice({ action: 'commit', name: 'game-one', changes: { 'x/../y.js': { text: '1' } } })).status, 400);

// publish, then anyone can import it
assert.equal((await alice({ action: 'publish', name: 'game-one', version: '1.0.0' })).status, 201);
const pub = await run(lib, { method: 'GET', query: { name: 'game-one', v: '1.0.0', p: 'index.js' } });
assert.equal(pub.body.toString(), 'export const a = 1'); assert.equal(pub.headers['Content-Type'], 'text/javascript');
assert.equal(pub.headers['Access-Control-Allow-Origin'], '*'); assert.match(pub.headers['Cache-Control'], /immutable/); assert.equal(pub.headers['Content-Security-Policy'], 'sandbox');
assert.equal((await run(lib, { method: 'GET', query: { name: 'game-one', v: '1.0.0', p: '../x' } })).status, 404);
assert.equal((await run(lib, { method: 'GET', query: { name: 'nope', v: 'latest', p: 'index.js' } })).status, 404);

// import from GitHub: big and nested files handled, name from the repo
const imp = await alice({ action: 'import', url: 'https://github.com/o/r' });
assert.equal(imp.status, 201); assert.equal(imp.body.name, 'gh-r'); assert.equal(imp.body.files, 2); assert.equal(imp.body.skipped, 0);
assert.equal((await alice({ action: 'import', url: 'https://evil.example/o/r' })).status, 400);
assert.equal((await alice({ action: 'import', url: 'https://github.com/o/missing' })).status, 404);
console.log('repo api ok');
