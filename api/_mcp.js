// A minimal MCP client (Streamable HTTP) for AIs that cannot connect to a server themselves (Max).
// The server we call is chosen by the user, so it must be a public https address: no localhost, no private networks.
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';

const TIMEOUT = 15000;
const MAX_BYTES = 1e6;

// v4 private/loopback/link-local/CGNAT ranges; any IPv6 that is loopback, unique-local, link-local or v4-mapped.
export function isPrivate(ip) {
  ip = ip.toLowerCase();
  if (isIP(ip) === 6) return ip === '::' || ip === '::1' || /^(f[cd]|fe[89ab])/.test(ip) || ip.startsWith('::ffff:');
  const [a, b] = ip.split('.').map(Number);
  return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b < 128) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b < 32) || (a === 192 && b === 168) || a >= 224;
}

// shortcut: the name is resolved here and again by fetch, so a hostile DNS server could answer differently the second time; pin the IP if this ever serves untrusted tenants.
export async function assertPublic(raw) {
  let u;
  try { u = new URL(raw); } catch (e) { throw new Error('That is not a web address.'); }
  const host = u.hostname.replace(/^\[|\]$/g, '');
  if (u.protocol !== 'https:' || u.username || u.password || (u.port && u.port !== '443')) throw new Error('Use a plain https:// address.');
  const addrs = isIP(host) ? [{ address: host }] : await lookup(host, { all: true }).catch(() => []);
  if (!addrs.length) throw new Error('Could not find that MCP server.');
  if (addrs.some((a) => isPrivate(a.address))) throw new Error('That MCP address is private.');
  return u.href;
}

async function rpc(url, token, sid, body) {
  const r = await fetch(url, {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(TIMEOUT),
    headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(sid ? { 'Mcp-Session-Id': sid } : {}) },
    body: JSON.stringify(body),
  });
  if (!r.ok) throw new Error(`The MCP server answered ${r.status}.`);
  const text = (await r.text()).slice(0, MAX_BYTES);
  let msg = null;
  if (text.trim()) {
    const events = /event-stream/.test(r.headers.get('content-type') || '')
      ? text.split('\n').filter((l) => l.startsWith('data:')).map((l) => l.slice(5)) : [text];
    for (const e of events) { try { const j = JSON.parse(e); if (j.id === body.id) msg = j; } catch (err) { /* keep-alive noise */ } }
  }
  if (body.id !== undefined) {
    if (!msg) throw new Error('The MCP server gave no answer.');
    if (msg.error) throw new Error(String(msg.error.message || 'The MCP server refused.').slice(0, 200));
  }
  return { sid: r.headers.get('mcp-session-id'), result: msg && msg.result };
}

// -> { tools: [{ name, description, inputSchema }], call(name, args) -> text }
export async function connect(raw, token) {
  const url = await assertPublic(raw);
  const init = await rpc(url, token, null, { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'Deluxe Workspace', version: '1' } } });
  const sid = init.sid;
  await rpc(url, token, sid, { jsonrpc: '2.0', method: 'notifications/initialized' });
  const listed = await rpc(url, token, sid, { jsonrpc: '2.0', id: 2, method: 'tools/list' });
  const tools = ((listed.result && listed.result.tools) || []).slice(0, 40);
  let n = 2;
  return {
    tools,
    async call(name, args) {
      const { result } = await rpc(url, token, sid, { jsonrpc: '2.0', id: ++n, method: 'tools/call', params: { name, arguments: args && typeof args === 'object' ? args : {} } });
      const text = ((result && result.content) || []).map((c) => (c.type === 'text' ? c.text : `[${c.type}]`)).join('\n');
      return (result && result.isError ? 'Error: ' : '') + text;
    },
  };
}
