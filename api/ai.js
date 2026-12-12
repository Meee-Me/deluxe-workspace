// Deluxe AI: the one AI behind Deluxe Workspace. Modes: chat, site (prompt -> page), edit (page + instruction -> page), image.
// Signed-in Deluxe accounts only (their key is checked with Deluxe Main), so strangers cannot spend the AI keys.
//
// Two providers, picked per request:
//   max (default)  Max AI, or any OpenAI-compatible API.  Env: AI_KEY (a Max key), AI_URL, AI_MODEL (chat), AI_SITE_MODEL (sites).
//                  Defaults: AI_URL=https://max.deluxemain.com/api/v1, models max-sonnet / max-code.
//   claude         Anthropic's API. Anthropic itself connects to the user's MCP server.
//                  Env: CLAUDE_KEY, CLAUDE_MODEL (default claude-sonnet-5-5), CLAUDE_MCP_BETA.
// MCP works with every AI in Chat: Claude connects itself; for Max we connect (api/_mcp.js) and let it ask for tools in JSON.
// Images need AI_IMAGE_URL (+ AI_IMAGE_KEY, AI_IMAGE_MODEL): Max and Claude make none.
export const config = { maxDuration: 60 }; // a whole page can take longer than Vercel's 10 s default
import { connect } from './_mcp.js';
const MAIN = 'https://deluxemain.com';
const PAGE = 'Reply with ONE complete self-contained HTML document (inline CSS and JS, no external files, no markdown fences, no explanation). Make it modern, responsive and good-looking.';
const SYSTEM = {
  chat: 'You are Deluxe AI, the assistant built into Deluxe Workspace, part of the Deluxe suite (Deluxe Drive, Docs, Mail, Meet, Convert, Translate and more). Help people build and deploy websites, fix their code, and write things. Be brief and practical. Never say which company or model you run on.',
  site: 'You are Deluxe AI. You build websites. ' + PAGE,
  edit: 'You are Deluxe AI. You change an existing website exactly as asked and keep everything else. ' + PAGE,
  art: 'You are Max Art. You make pictures as SVG. Reply with ONE complete <svg> element (with a viewBox, no external files, no scripts, no markdown fences, no explanation). Make it beautiful: considered colours, shapes and composition.',
};

const clip = (s, n) => String(s || '').slice(0, n);
const stripFences = (t) => String(t || '').replace(/^\s*```(?:html)?\s*/i, '').replace(/\s*```\s*$/, '');
const post = (url, headers, body) =>
  fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) })
    .then((r) => (r.ok ? r.json() : null), () => null);

const TOOL_HELP = (tools) => `\n\nYou can use tools from the user's connected MCP server. To use one, reply with ONLY one JSON object, e.g. {"tool":"name","arguments":{}}, and nothing else. You will receive the result, then answer the user normally. Tools:\n` +
  tools.map((t) => `- ${t.name}: ${clip(t.description, 200)} ${clip(JSON.stringify(t.inputSchema || {}), 400)}`).join('\n');
const asToolCall = (t) => {
  const m = /^\s*(?:```(?:json)?\s*)?(\{[\s\S]*\})\s*(?:```)?\s*$/.exec(String(t));
  try { const j = m && JSON.parse(m[1]); return j && typeof j.tool === 'string' ? j : null; } catch (e) { return null; }
};

// Max / OpenAI-compatible: { text }
async function viaMax(mode, system, messages) {
  const base = (process.env.AI_URL || 'https://max.deluxemain.com/api/v1').replace(/\/+$/, '');
  const model = (mode === 'chat' ? process.env.AI_MODEL || 'max-sonnet' : process.env.AI_SITE_MODEL || process.env.AI_MODEL || 'max-code');
  const d = await post(base + '/chat/completions', { Authorization: `Bearer ${process.env.AI_KEY}` },
    { model, max_tokens: 12000, messages: [{ role: 'system', content: system }, ...messages] });
  return { text: d && d.choices && d.choices[0] && d.choices[0].message && d.choices[0].message.content };
}

// Claude, with an optional MCP server: { text, used }
async function viaClaude(system, messages, mcp) {
  const body = { model: process.env.CLAUDE_MODEL || 'claude-sonnet-5-5', max_tokens: 12000, system, messages };
  const headers = { 'x-api-key': process.env.CLAUDE_KEY, 'anthropic-version': '2023-06-01' };
  if (mcp) {
    headers['anthropic-beta'] = process.env.CLAUDE_MCP_BETA || 'mcp-client-2025-11-20';
    body.mcp_servers = [{ type: 'url', url: mcp.url, name: 'connected-server', ...(mcp.token ? { authorization_token: mcp.token } : {}) }];
    body.tools = [{ type: 'mcp_toolset', mcp_server_name: 'connected-server' }];
  }
  const d = await post('https://api.anthropic.com/v1/messages', headers, body);
  const blocks = (d && d.content) || [];
  return {
    text: blocks.filter((c) => c.type === 'text').map((c) => c.text).join(''),
    used: [...new Set(blocks.filter((c) => c.type === 'mcp_tool_use').map((c) => c.name))],
  };
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' });
  const me = await fetch(`${MAIN}/api/auth/me`, { headers: { Authorization: req.headers.authorization || '' } }).catch(() => null);
  if (!me || !me.ok) return res.status(401).json({ error: 'Sign in with Deluxe Main to use Deluxe AI.' });

  const b = req.body || {};
  const mode = ['chat', 'site', 'edit', 'image', 'art'].includes(b.mode) ? b.mode : 'site';
  const claude = b.provider === 'claude';
  const prompt = clip(b.prompt, 4000).trim();
  const persona = mode === 'chat' ? clip(b.system, 4000).trim() : ''; // a custom AI someone made: their own instructions
  const sys = persona || SYSTEM[mode];

  if (mode === 'image') {
    const base = (process.env.AI_IMAGE_URL || '').replace(/\/+$/, '');
    if (!prompt) return res.status(400).json({ error: 'Describe the image.' });
    if (!base) return res.status(503).json({ error: 'Images are not set up yet: Max and Claude make text only. Set AI_IMAGE_URL to an image provider.' });
    const d = await post(base + '/images/generations', { Authorization: `Bearer ${process.env.AI_IMAGE_KEY || process.env.AI_KEY}` },
      { model: process.env.AI_IMAGE_MODEL, prompt, n: 1 });
    const img = d && d.data && d.data[0];
    const image = img && (img.url || (img.b64_json && 'data:image/png;base64,' + img.b64_json));
    return image ? res.status(200).json({ image }) : res.status(502).json({ error: 'Deluxe AI could not make that image. Try again.' });
  }

  if (!(claude ? process.env.CLAUDE_KEY : process.env.AI_KEY)) {
    return res.status(503).json({ error: claude ? 'Claude is not set up: add CLAUDE_KEY to this Vercel project.' : 'Deluxe AI is not set up: add AI_KEY to this Vercel project.' });
  }

  let messages;
  if (mode === 'chat') {
    messages = (Array.isArray(b.messages) ? b.messages : []).slice(-20)
      .filter((m) => m && (m.role === 'user' || m.role === 'assistant')).map((m) => ({ role: m.role, content: clip(m.content, 4000) }));
    if (!messages.length || messages[messages.length - 1].role !== 'user') return res.status(400).json({ error: 'Say something first.' });
  } else {
    if (!prompt) return res.status(400).json({ error: mode === 'art' ? 'Describe the picture.' : 'Describe the site you want.' });
    const html = clip(b.html, 200000);
    if (mode === 'edit' && !html.trim()) return res.status(400).json({ error: 'Put the page you want changed in the editor first.' });
    messages = [{ role: 'user', content: mode === 'edit' ? `Current page:\n${html}\n\nChange: ${prompt}` : prompt }];
  }

  // Anthropic's servers call the MCP server, so it must be a public https address; we never fetch it ourselves.
  const url = b.mcp && clip(b.mcp.url, 500).trim();
  if (url && mode !== 'chat') return res.status(400).json({ error: 'MCP servers work in Chat.' });
  if (url && !/^https:\/\/[^\s/]+\S*$/.test(url)) return res.status(400).json({ error: 'The MCP server address must start with https://' });
  const mcp = url ? { url, token: clip(b.mcp.token, 2000).trim() } : null;

  let text, used = [];
  if (claude) ({ text, used } = await viaClaude(sys, messages, mcp));
  else if (!mcp) ({ text } = await viaMax(mode, sys, messages));
  else {
    let server;
    try { server = await connect(mcp.url, mcp.token); } catch (e) { return res.status(400).json({ error: e.message }); }
    const names = new Set(server.tools.map((t) => t.name));
    const system = sys + TOOL_HELP(server.tools);
    for (let i = 0; ; i++) {
      ({ text } = await viaMax(mode, system, messages));
      const call = i < 4 && text && asToolCall(text);
      if (!call || !names.has(call.tool)) break;
      const result = await server.call(call.tool, call.arguments).catch((e) => 'Error: ' + e.message);
      used.push(call.tool);
      messages.push({ role: 'assistant', content: text }, { role: 'user', content: `Tool result for ${call.tool}:\n${clip(result, 6000)}` });
    }
  }
  if (!text) return res.status(502).json({ error: mcp ? 'Claude did not answer. Check the MCP server address and token.' : 'Deluxe AI did not answer. Try again.' });
  if (mode === 'chat') return res.status(200).json({ reply: String(text), used });
  if (mode === 'art') { const svg = /<svg[\s\S]*<\/svg>/i.exec(String(text)); return svg ? res.status(200).json({ svg: svg[0] }) : res.status(502).json({ error: 'Max Art did not return a picture. Try again.' }); }
  const html = stripFences(text);
  return /<html|<!doctype/i.test(html) ? res.status(200).json({ html }) : res.status(502).json({ error: 'Deluxe AI did not return a page. Try again.' });
}
