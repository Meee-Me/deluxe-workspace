// Deluxe AI: the one AI behind Deluxe Workspace. Modes: chat, site (prompt -> page), edit (page + instruction -> page), image.
// Signed-in Deluxe accounts only (their key is checked with Deluxe Main), so strangers cannot spend the AI key.
// Runs on any OpenAI-compatible API (Groq by default; Max AI: AI_URL=https://learning-ai-lilac.vercel.app/api/v1; Claude: AI_URL=https://api.anthropic.com/v1).
// Env: AI_KEY (required); AI_URL; AI_MODEL (chat); AI_SITE_MODEL (make/change a site; defaults to AI_MODEL).
// Groq makes no images: set AI_IMAGE_URL (+ AI_IMAGE_KEY, AI_IMAGE_MODEL) to an image provider to turn Make an image on.
export const config = { maxDuration: 60 }; // a whole page can take longer than Vercel's 10 s default
const MAIN = 'https://deluxe-main.vercel.app';
const BASE = () => (process.env.AI_URL || 'https://api.groq.com/openai/v1').replace(/\/+$/, '');
const PAGE = 'Reply with ONE complete self-contained HTML document (inline CSS and JS, no external files, no markdown fences, no explanation). Make it modern, responsive and good-looking.';
const SYSTEM = {
  chat: 'You are Deluxe AI, the assistant built into Deluxe Workspace, part of the Deluxe suite (Deluxe Drive, Docs, Mail, Meet, Convert, Translate and more). Help people build and deploy websites, fix their code, and write things. Be brief and practical. Never say which company or model you run on.',
  site: 'You are Deluxe AI. You build websites. ' + PAGE,
  edit: 'You are Deluxe AI. You change an existing website exactly as asked and keep everything else. ' + PAGE,
};

const clip = (s, n) => String(s || '').slice(0, n);
const stripFences = (t) => String(t || '').replace(/^\s*```(?:html)?\s*/i, '').replace(/\s*```\s*$/, '');

async function ai(path, body, base = BASE(), key = process.env.AI_KEY) {
  const r = await fetch(base + path, {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  }).catch(() => null);
  return r && r.ok ? r.json().catch(() => null) : null;
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' });
  if (!process.env.AI_KEY) return res.status(503).json({ error: 'Deluxe AI is not set up: add AI_KEY to this Vercel project.' });
  const me = await fetch(`${MAIN}/api/auth/me`, { headers: { Authorization: req.headers.authorization || '' } }).catch(() => null);
  if (!me || !me.ok) return res.status(401).json({ error: 'Sign in with Deluxe Main to use Deluxe AI.' });

  const b = req.body || {};
  const mode = ['chat', 'site', 'edit', 'image'].includes(b.mode) ? b.mode : 'site';
  const prompt = clip(b.prompt, 4000).trim();
  const model = (mode === 'chat' ? '' : process.env.AI_SITE_MODEL) || process.env.AI_MODEL || 'llama-3.3-70b-versatile';

  if (mode === 'image') {
    if (!prompt) return res.status(400).json({ error: 'Describe the image.' });
    const base = (process.env.AI_IMAGE_URL || '').replace(/\/+$/, '');
    if (!base) return res.status(503).json({ error: 'Images are not set up yet: Groq makes text only. Set AI_IMAGE_URL to an image provider.' });
    const d = await ai('/images/generations', { model: process.env.AI_IMAGE_MODEL, prompt, n: 1 }, base, process.env.AI_IMAGE_KEY || process.env.AI_KEY);
    const img = d && d.data && d.data[0];
    const image = img && (img.url || (img.b64_json && 'data:image/png;base64,' + img.b64_json));
    return image ? res.status(200).json({ image }) : res.status(502).json({ error: 'Deluxe AI could not make that image. Try again.' });
  }

  let messages;
  if (mode === 'chat') {
    messages = (Array.isArray(b.messages) ? b.messages : []).slice(-20)
      .filter((m) => m && (m.role === 'user' || m.role === 'assistant')).map((m) => ({ role: m.role, content: clip(m.content, 4000) }));
    if (!messages.length || messages[messages.length - 1].role !== 'user') return res.status(400).json({ error: 'Say something first.' });
  } else {
    if (!prompt) return res.status(400).json({ error: 'Describe the site you want.' });
    const html = clip(b.html, 200000);
    if (mode === 'edit' && !html.trim()) return res.status(400).json({ error: 'Put the page you want changed in the editor first.' });
    messages = [{ role: 'user', content: mode === 'edit' ? `Current page:\n${html}\n\nChange: ${prompt}` : prompt }];
  }
  const d = await ai('/chat/completions', { model, max_tokens: 12000, messages: [{ role: 'system', content: SYSTEM[mode] }, ...messages] });
  const text = d && d.choices && d.choices[0] && d.choices[0].message && d.choices[0].message.content;
  if (!text) return res.status(502).json({ error: 'Deluxe AI did not answer. Try again.' });
  if (mode === 'chat') return res.status(200).json({ reply: String(text) });
  const html = stripFences(text);
  return /<html|<!doctype/i.test(html) ? res.status(200).json({ html }) : res.status(502).json({ error: 'Deluxe AI did not return a page. Try again.' });
}
