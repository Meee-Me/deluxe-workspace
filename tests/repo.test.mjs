import assert from 'node:assert/strict';
import { Repos, libFile } from '../api/_repo.js';

const m = new Map();
const store = { async get(p) { return m.has(p) ? Buffer.from(m.get(p)) : null; }, async put(p, d) { m.set(p, Buffer.from(d)); }, async list(pre) { return [...m.keys()].filter((k) => k.startsWith(pre)); }, async del(ps) { ps.forEach((p) => m.delete(p)); } };
const me = new Repos(store, 'alice'), you = new Repos(store, 'bob');
const T = (s) => Buffer.from(s);
const bad = async (fn, status) => assert.equal(await fn().then(() => 0, (e) => e.status), status);

await me.create('cool-lib', 'a library');
await bad(() => me.create('cool-lib'), 409);
await bad(() => me.create('Bad Name'), 400);
await bad(() => me.create('x'), 400);
assert.equal((await me.index()).length, 1);
assert.equal((await you.index()).length, 0, 'repos are private to their owner');

const c1 = await me.commit('cool-lib', 'first', { 'index.js': T('export const hi = () => "hi";'), 'src/util.js': T('export const x = 1;') });
await bad(() => me.commit('cool-lib', 'x', { '../evil.js': T('x') }), 400);
await bad(() => me.commit('cool-lib', 'x', { '/abs.js': T('x') }), 400);
await bad(() => me.commit('cool-lib', 'x', { 'index.js': T('export const hi = () => "hi";') }), 400);
const c2 = await me.commit('cool-lib', 'edit', { 'index.js': T('export const hi = () => "hello";'), 'src/util.js': null });
assert.deepEqual(Object.keys((await me.tree('cool-lib')).files), ['index.js']);
assert.equal((await me.file('cool-lib', 'src/util.js', c1.id)).toString(), 'export const x = 1;', 'old commits stay readable');
assert.deepEqual((await me.log('cool-lib')).map((c) => c.message), ['edit', 'first']);
await bad(() => you.tree('cool-lib'), 404);

// publish: immutable, owned, public by URL
await bad(() => you.publish('cool-lib', '1.0.0'), 404);
await bad(() => me.publish('cool-lib', 'v1'), 400);
await me.publish('cool-lib', '1.0.0');
await bad(() => me.publish('cool-lib', '1.0.0'), 409);
await me.commit('cool-lib', 'v2', { 'index.js': T('export const hi = () => "v2";') });
await me.publish('cool-lib', '1.1.0');
let f = await libFile(store, 'cool-lib', '1.0.0', 'index.js');
assert.equal(f.body.toString(), 'export const hi = () => "hello";'); assert.equal(f.type, 'text/javascript');
assert.equal((await libFile(store, 'cool-lib', 'latest', 'index.js')).version, '1.1.0');
assert.equal(await libFile(store, 'cool-lib', '9.9.9', 'index.js'), null);
assert.equal(await libFile(store, 'cool-lib', '1.0.0', '../x'), null);
await you.create('cool-lib'); await bad(() => you.commit('cool-lib', 'm', { 'index.js': T('1') }).then(() => you.publish('cool-lib', '2.0.0')), 409);

// deleting the repo does not break the published library
await me.remove('cool-lib');
assert.equal((await libFile(store, 'cool-lib', '1.0.0', 'index.js')).body.toString(), 'export const hi = () => "hello";');
assert.equal((await me.index()).length, 0);

for (let i = 0; i < 20; i++) await me.create('r' + String(i).padStart(2, '0'));
await bad(() => me.create('r-extra'), 429);
console.log('repo ok');
