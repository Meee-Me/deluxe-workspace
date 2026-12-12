import assert from 'node:assert/strict';
import { makeMcp } from '../api/mcp.js';
import { makeHandler } from '../api/repo.js';

const m = new Map();
const store = { async get(p) { return m.has(p) ? Buffer.from(m.get(p)) : null; }, async put(p, d) { m.set(p, Buffer.from(d)); }, async list(pre) { return [...m.keys()].filter((k) => k.startsWith(pre)); }, async del(ps) { ps.forEach((p) => m.delete(p)); } };
globalThis.fetch = async (url, init) => url.endsWith('/api/auth/me') ? (init.headers.Authorization === 'Bearer alice' ? Response.json({ user: { id: 'a' } }) : init.headers.Authorization === 'Bearer bob' ? Response.json({ user: { id: 'b' } }) : new Response('{}', { status: 401 })) : new Response('no', { status: 404 });
const run = async (h, { method = 'POST', auth, body } = {}) => {
  const out = { status: 200, headers: {} };
  const res = { status(s) { out.status = s; return this; }, json(b) { out.body = b; return this; }, end() { return this; }, setHeader(k, v) { out.headers[k] = v; return this; } };
  await h({ method, headers: { authorization: auth || '' }, body }, res); return out;
};
const api = makeHandler(store), mcp = makeMcp(store);
const web = (u, body) => run(api, { auth: 'Bearer ' + u, body });

// tokens: made in the web app, shown once, revocable
const t1 = (await web('alice', { action: 'token_create', name: 'Claude' })).body;
assert.match(t1.token, /^dwk_[0-9a-f]{48}$/);
const listed = (await web('alice', { action: 'tokens' })).body.tokens;
assert.deepEqual(listed.map((t) => t.name), ['Claude']); assert.equal(JSON.stringify(listed).includes(t1.token), false, 'the secret is never listed');
assert.equal([...m.values()].some((v) => v.toString().includes(t1.token)), false, 'only a hash is stored');
assert.equal((await web('bob', { action: 'token_revoke', id: t1.id })).status, 404, 'tokens are private to their owner');
const rpc = (token, method, params, id = 1) => run(mcp, { auth: token && 'Bearer ' + token, body: { jsonrpc: '2.0', id, method, params } });
const call = async (token, name, args) => (await rpc(token, 'tools/call', { name, arguments: args })).body.result;

// auth
assert.equal((await rpc(null, 'ping')).status, 401);
assert.equal((await rpc('dwk_' + '0'.repeat(48), 'ping')).status, 401);
assert.equal((await run(mcp, { method: 'GET', auth: 'Bearer ' + t1.token })).status, 405);
// protocol
const init = (await rpc(t1.token, 'initialize', { protocolVersion: '2025-03-26' })).body.result;
assert.equal(init.protocolVersion, '2025-03-26'); assert.ok(init.capabilities.tools);
assert.equal((await run(mcp, { auth: 'Bearer ' + t1.token, body: { jsonrpc: '2.0', method: 'notifications/initialized' } })).status, 202);
const tools = (await rpc(t1.token, 'tools/list')).body.result.tools.map((t) => t.name);
assert.deepEqual(tools, ['list_repos', 'create_repo', 'list_files', 'read_file', 'write_files', 'history', 'publish_library', 'import_github']);
assert.equal((await rpc(t1.token, 'nope')).body.error.code, -32601);

// an agent works in its owner's repositories
assert.equal((await call(t1.token, 'create_repo', { name: 'agent-lab' })).isError, undefined);
assert.equal((await call(t1.token, 'create_repo', { name: 'agent-lab' })).isError, true);
await call(t1.token, 'write_files', { repo: 'agent-lab', message: 'hello', files: [{ path: 'index.js', content: 'export const x = 1;' }, { path: 'a.txt', content: 'old' }] });
await call(t1.token, 'write_files', { repo: 'agent-lab', message: 'tidy', delete: ['a.txt'] });
assert.equal((await call(t1.token, 'read_file', { repo: 'agent-lab', path: 'index.js' })).content[0].text, 'export const x = 1;');
assert.equal((await call(t1.token, 'read_file', { repo: 'agent-lab', path: 'a.txt' })).isError, true);
assert.deepEqual(JSON.parse((await call(t1.token, 'list_files', { repo: 'agent-lab' })).content[0].text), [{ path: 'index.js', size: 19 }]);
assert.equal(JSON.parse((await call(t1.token, 'history', { repo: 'agent-lab' })).content[0].text).length, 2);
assert.equal((await call(t1.token, 'write_files', { repo: 'agent-lab', message: 'x', files: [{ path: '../evil', content: '1' }] })).isError, true);
assert.equal((await call(t1.token, 'publish_library', { repo: 'agent-lab', version: '0.1.0' })).isError, undefined);
// the same repo shows up in the web app, and a second user's token sees nothing of it
assert.equal((await web('alice', { action: 'list' })).body.repos[0].name, 'agent-lab');
const t2 = (await web('bob', { action: 'token_create', name: 'bob agent' })).body;
assert.equal((await call(t2.token, 'list_files', { repo: 'agent-lab' })).isError, true);
assert.equal(JSON.parse((await call(t2.token, 'list_repos', {})).content[0].text).length, 0);

// revoking stops the agent at once
await web('alice', { action: 'token_revoke', id: t1.id });
assert.equal((await rpc(t1.token, 'ping')).status, 401);
for (let i = 0; i < 9; i++) await web('bob', { action: 'token_create', name: 'n' + i });
assert.equal((await web('bob', { action: 'token_create', name: 'one too many' })).status, 429);
console.log('mcp ok');
