import assert from 'node:assert/strict';
const { default: handler } = await import('../api/platform.js');
let sent;
globalThis.fetch = async (url, init) => { sent = { url, init }; return new Response('{"ok":true}', { status: 201, headers: { 'content-type': 'application/json', 'set-cookie': 'x=1' } }); };
const call = (url, init = {}) => handler(new Request(url, init));

assert.equal((await call('https://d.test/api/platform?p=/api/projects')).status, 503, 'not connected until HOSTING_URL is set');
process.env.HOSTING_URL = 'https://platform-abc-uc.a.run.app/';
assert.deepEqual(await (await call('https://d.test/api/platform?config=1')).json(), { deployUrl: 'https://platform-abc-uc.a.run.app' });
let r = await call('https://d.test/api/platform?p=/api/projects/shop/promote&x=1', { method: 'POST', headers: { authorization: 'Bearer t', 'content-type': 'application/json', cookie: 'secret' }, body: '{"deployment":"a"}' });
assert.equal(r.status, 201); assert.equal(r.headers.get('set-cookie'), null, 'upstream cookies are not passed on');
assert.equal(sent.url, 'https://platform-abc-uc.a.run.app/api/projects/shop/promote?x=1');
assert.equal(sent.init.body, '{"deployment":"a"}'); assert.deepEqual(Object.keys(sent.init.headers).sort(), ['authorization', 'content-type'], 'cookies are not forwarded');
const n = sent.url;
for (const p of ['/', '/etc/passwd', '/api/../x', 'https://evil.com/api/x', '/apix', '//evil.com/api/x']) assert.equal((await call('https://d.test/api/platform?p=' + encodeURIComponent(p))).status, 404, p);
assert.equal(sent.url, n, 'only /api/ paths on the hosting function are reachable');
console.log('platform proxy ok');
