import assert from 'node:assert/strict';
Object.assign(process.env, { AI_KEY: 'k', CLAUDE_KEY: 'c' });
const { default: handler } = await import('../api/ai.js');
let signedIn = true, seen = [], mcpCalls = [], script = [];
globalThis.fetch = async (url, init) => {
  if (url.endsWith('/api/auth/me')) return new Response('{}', { status: signedIn ? 200 : 401 });
  const body = JSON.parse(init.body); seen.push({ url, headers: init.headers, body });
  if (url === 'https://93.184.216.34/mcp') {
    mcpCalls.push(body.method + (body.params && body.params.name ? ':' + body.params.name : ''));
    if (body.method === 'notifications/initialized') return new Response(null, { status: 202 });
    const result = body.method === 'initialize' ? { protocolVersion: '2025-03-26' }
      : body.method === 'tools/list' ? { tools: [{ name: 'weather', description: 'Weather for a city', inputSchema: { type: 'object' } }] }
      : { content: [{ type: 'text', text: 'Sunny in ' + body.params.arguments.city }] };
    const headers = { 'Content-Type': body.method === 'tools/list' ? 'text/event-stream' : 'application/json', 'Mcp-Session-Id': 's1' };
    const payload = JSON.stringify({ jsonrpc: '2.0', id: body.id, result });
    return new Response(headers['Content-Type'] === 'application/json' ? payload : `event: message\ndata: ${payload}\n\n`, { headers });
  }
  if (url.includes('anthropic.com')) {
    return Response.json({ content: [{ type: 'mcp_tool_use', name: 'lookup' }, { type: 'text', text: 'Claude says ' }, { type: 'text', text: 'hi' }] });
  }
  if (url.endsWith('/images/generations')) return Response.json({ data: [{ b64_json: 'AAA' }] });
  const chat = /Deluxe AI, the assistant/.test(body.messages[0].content);
  if (script.length) return Response.json({ choices: [{ message: { content: script.shift() } }] });
  return Response.json({ choices: [{ message: { content: chat ? 'Hello!' : '```html\n<!doctype html><p>x</p>\n```' } }] });
};
const call = async (body, method = 'POST') => {
  const out = {}; const res = { status(c) { out.status = c; return this; }, json(j) { out.body = j; return this; } };
  await handler({ method, body, headers: { authorization: 'Bearer t' } }, res); return out;
};
const last = () => seen.at(-1);
const hi = [{ role: 'user', content: 'hi' }];

assert.equal((await call({}, 'GET')).status, 405);

// default provider is Max
assert.equal((await call({ mode: 'chat', messages: hi })).body.reply, 'Hello!');
assert.equal(last().url, 'https://max.deluxemain.com/api/v1/chat/completions');
assert.equal(last().body.model, 'max-sonnet');
assert.equal(last().body.messages[0].role, 'system');
assert.equal((await call({ mode: 'site', prompt: 'a cafe' })).body.html, '<!doctype html><p>x</p>', 'fences stripped');
assert.equal(last().body.model, 'max-code');
assert.equal((await call({ mode: 'chat', messages: [{ role: 'assistant', content: 'x' }] })).status, 400);
assert.equal((await call({ mode: 'edit', prompt: 'blue', html: '' })).status, 400);
assert.ok((await call({ mode: 'edit', prompt: 'blue', html: '<p>a</p>' })).body.html);
assert.match(last().body.messages[1].content, /Current page:\n<p>a<\/p>/);
process.env.AI_MODEL = 'chat-m'; process.env.AI_SITE_MODEL = 'code-m';
await call({ mode: 'chat', messages: hi }); assert.equal(last().body.model, 'chat-m');
await call({ mode: 'site', prompt: 'x' }); assert.equal(last().body.model, 'code-m');

// Claude, with an MCP server
let r = await call({ mode: 'chat', provider: 'claude', messages: hi });
assert.deepEqual(r.body, { reply: 'Claude says hi', used: ['lookup'] });
assert.equal(last().url, 'https://api.anthropic.com/v1/messages');
assert.equal(last().headers['x-api-key'], 'c');
assert.equal(last().body.mcp_servers, undefined, 'no MCP unless connected');
r = await call({ mode: 'chat', provider: 'claude', messages: hi, mcp: { url: 'https://mcp.example.com/mcp', token: 'tok' } });
assert.equal(r.status, 200);
assert.deepEqual(last().body.mcp_servers, [{ type: 'url', url: 'https://mcp.example.com/mcp', name: 'connected-server', authorization_token: 'tok' }]);
assert.deepEqual(last().body.tools, [{ type: 'mcp_toolset', mcp_server_name: 'connected-server' }]);
assert.ok(last().headers['anthropic-beta']);
const n = seen.length;
assert.equal((await call({ mode: 'chat', provider: 'claude', messages: hi, mcp: { url: 'http://mcp.example.com' } })).status, 400, 'https only');
assert.equal((await call({ mode: 'chat', provider: 'claude', messages: hi, mcp: { url: 'javascript:alert(1)' } })).status, 400);
assert.equal((await call({ mode: 'site', provider: 'claude', prompt: 'x', mcp: { url: 'https://mcp.example.com' } })).status, 400);
assert.equal(seen.length, n, 'rejected requests never reach a provider');
delete process.env.CLAUDE_KEY;
assert.equal((await call({ mode: 'chat', provider: 'claude', messages: hi })).status, 503);

// MCP with Max: we connect, Max asks for a tool in JSON, we run it and give the result back
script = ['{"tool":"weather","arguments":{"city":"Oslo"}}', 'It is sunny in Oslo.'];
r = await call({ mode: 'chat', messages: hi, mcp: { url: 'https://93.184.216.34/mcp', token: 'tok' } });
assert.deepEqual(r.body, { reply: 'It is sunny in Oslo.', used: ['weather'] });
assert.deepEqual(mcpCalls, ['initialize', 'notifications/initialized', 'tools/list', 'tools/call:weather']);
const maxCalls = seen.filter((c) => c.url.includes('/chat/completions')).slice(-2);
assert.match(maxCalls[0].body.messages[0].content, /weather: Weather for a city/, 'tools are listed to the AI');
assert.match(maxCalls[1].body.messages.at(-1).content, /Tool result for weather:\nSunny in Oslo/);
script = ['{"tool":"delete_everything","arguments":{}}'];
r = await call({ mode: 'chat', messages: hi, mcp: { url: 'https://93.184.216.34/mcp' } });
assert.equal(mcpCalls.at(-1), 'tools/list', 'a tool the server does not have is never called');
// the server we fetch for the user must be public
const before = seen.length;
for (const url of ['https://127.0.0.1/mcp', 'https://10.0.0.5/mcp', 'https://192.168.1.1/mcp', 'https://169.254.169.254/latest', 'https://[::1]/mcp', 'https://localhost/mcp', 'http://93.184.216.34/mcp', 'https://u:p@93.184.216.34/mcp', 'https://93.184.216.34:8443/mcp']) {
  assert.equal((await call({ mode: 'chat', messages: hi, mcp: { url } })).status, 400, url);
}
assert.equal(seen.length, before, 'private addresses are never fetched');
assert.equal((await call({ mode: 'site', prompt: 'x', mcp: { url: 'https://93.184.216.34/mcp' } })).status, 400, 'MCP is Chat only');

// Max Art: one SVG back, never a page; a custom AI's own instructions replace the default
script = ['Here you go:\n```svg\n<svg viewBox="0 0 10 10"><circle r="3"/></svg>\n```'];
assert.match((await call({ mode: 'art', prompt: 'a moon' })).body.svg, /^<svg[\s\S]*<\/svg>$/);
assert.equal(last().body.messages[0].content.includes('Max Art'), true);
assert.equal((await call({ mode: 'art', prompt: '' })).status, 400);
script = ['no picture'];
assert.equal((await call({ mode: 'art', prompt: 'a moon' })).status, 502);
script = ['Arr!'];
assert.equal((await call({ mode: 'chat', messages: hi, system: 'You are Captain Pirate.' })).body.reply, 'Arr!');
assert.equal(last().body.messages[0].content, 'You are Captain Pirate.');

// images need their own provider
assert.equal((await call({ mode: 'image', prompt: 'gem' })).status, 503);
process.env.AI_IMAGE_URL = 'https://img.test/v1';
assert.equal((await call({ mode: 'image', prompt: 'gem' })).body.image, 'data:image/png;base64,AAA');

// signed-out callers never reach a provider
signedIn = false; const m = seen.length;
assert.equal((await call({ mode: 'chat', messages: hi })).status, 401);
assert.equal(seen.length, m);
console.log('ai ok');
