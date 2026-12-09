import assert from 'node:assert/strict';
process.env.AI_KEY = 'k';
const { default: handler } = await import('../api/ai.js');
let signedIn = true, seen = [];
globalThis.fetch = async (url, init) => {
  if (url.endsWith('/api/auth/me')) return new Response('{}', { status: signedIn ? 200 : 401 });
  seen.push({ url, body: JSON.parse(init.body) });
  if (url.endsWith('/images/generations')) return Response.json({ data: [{ b64_json: 'AAA' }] });
  const mode = seen[seen.length - 1].body.messages[0].content;
  return Response.json({ choices: [{ message: { content: /Deluxe AI, the assistant/.test(mode) ? 'Hello!' : '```html\n<!doctype html><p>x</p>\n```' } }] });
};
const call = async (body, method = 'POST') => {
  const out = {}; const res = { status(c) { out.status = c; return this; }, json(j) { out.body = j; return this; } };
  await handler({ method, body, headers: { authorization: 'Bearer t' } }, res); return out;
};
assert.equal((await call({}, 'GET')).status, 405);
assert.equal((await call({ mode: 'chat', messages: [{ role: 'user', content: 'hi' }] })).body.reply, 'Hello!');
assert.equal(seen.at(-1).body.messages[0].role, 'system');
assert.equal((await call({ mode: 'chat', messages: [{ role: 'assistant', content: 'x' }] })).status, 400, 'last message must be the user');
assert.equal((await call({ mode: 'site', prompt: 'a cafe' })).body.html, '<!doctype html><p>x</p>', 'fences stripped');
assert.equal((await call({ mode: 'edit', prompt: 'make it blue', html: '' })).status, 400);
assert.ok((await call({ mode: 'edit', prompt: 'blue', html: '<p>a</p>' })).body.html);
assert.match(seen.at(-1).body.messages[1].content, /Current page:\n<p>a<\/p>/);
assert.equal((await call({ mode: 'image', prompt: 'gem' })).body.image, 'data:image/png;base64,AAA');
signedIn = false;
const n = seen.length;
assert.equal((await call({ mode: 'chat', messages: [{ role: 'user', content: 'hi' }] })).status, 401);
assert.equal(seen.length, n, 'signed-out callers never reach the AI');
console.log('ai ok');
