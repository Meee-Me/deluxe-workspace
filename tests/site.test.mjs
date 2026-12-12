import assert from 'node:assert/strict';
process.env.HOSTING_URL = 'https://platform-abc-uc.a.run.app';
const { default: handler } = await import('../api/site.js');
let sent;
globalThis.fetch = async (url, init) => { sent = { url, init }; return new Response('PAGE', { status: 200, headers: { 'content-type': 'text/html', 'content-encoding': 'gzip', 'content-length': '999', etag: '"h"' } }); };
const call = (url, headers = {}, method = 'GET') => handler(new Request(url, { method, headers }));

let r = await call('https://shop.deluxemain.com/api/site?p=/about&v=1', { host: 'shop.deluxemain.com', accept: 'text/html' });
assert.equal(r.status, 200); assert.equal(await r.text(), 'PAGE');
assert.equal(sent.url, 'https://platform-abc-uc.a.run.app/about?v=1', 'path restored, p removed, query kept');
assert.equal(sent.init.headers['X-Site-Host'], 'shop.deluxemain.com');
assert.equal(r.headers.get('content-encoding'), null, 'headers that no longer match the body are dropped'); assert.equal(r.headers.get('etag'), '"h"');
r = await call('https://x/api/site?p=/', { 'x-forwarded-host': 'a--1234abcd.deluxemain.com, other', host: 'ignored' });
assert.equal(sent.init.headers['X-Site-Host'], 'a--1234abcd.deluxemain.com');
const n = sent.url;
for (const host of ['evil.com', 'deluxemain.com.evil.com', 'deluxemain.com', '']) { r = await call('https://x/api/site?p=/', { host }); assert.equal(r.status, 404, host); }
assert.equal((await call('https://s.deluxemain.com/api/site?p=/', { host: 's.deluxemain.com' }, 'POST')).status, 405);
assert.equal(sent.url, n, 'rejected requests never reach the Worker');
delete process.env.HOSTING_URL;
assert.equal((await call('https://s.deluxemain.com/api/site?p=/', { host: 's.deluxemain.com' })).status, 503, 'no hosting address, no pretending');
console.log('site ok');
