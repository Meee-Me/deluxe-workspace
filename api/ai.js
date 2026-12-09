// Deluxe Workspace AI: turns a prompt into one HTML page. Only signed-in Deluxe accounts may call it
// (their key is checked with Deluxe Main), so the AI key's owner is not billed for strangers.
// Env: AI_KEY (required), AI_URL (OpenAI-compatible, default unorouter), AI_MODEL.
const MAIN = 'https://deluxe-main.vercel.app';
const SYSTEM = 'You build websites. Reply with ONE complete self-contained HTML document (inline CSS and JS, no external files, no markdown fences, no explanation). Make it modern, responsive and good-looking.';

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' });
  const prompt = String((req.body && req.body.prompt) || '').trim().slice(0, 4000);
  if (!prompt) return res.status(400).json({ error: 'Describe the site you want.' });
  const key = process.env.AI_KEY;
  if (!key) return res.status(503).json({ error: 'AI is not set up: add AI_KEY to this Vercel project.' });

  const me = await fetch(`${MAIN}/api/auth/me`, { headers: { Authorization: req.headers.authorization || '' } }).catch(() => null);
  if (!me || !me.ok) return res.status(401).json({ error: 'Sign in with Deluxe Main to use AI.' });

  const ai = await fetch(process.env.AI_URL || 'https://api.unorouter.com/v1/chat/completions', {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: process.env.AI_MODEL || 'gpt-4o-mini',
      messages: [{ role: 'system', content: SYSTEM }, { role: 'user', content: prompt }],
    }),
  }).catch(() => null);
  if (!ai || !ai.ok) return res.status(502).json({ error: 'The AI did not answer. Try again.' });
  const data = await ai.json().catch(() => ({}));
  const html = String((data.choices && data.choices[0] && data.choices[0].message.content) || '')
    .replace(/^\s*```(?:html)?\s*/i, '').replace(/\s*```\s*$/, '');
  if (!/<html|<!doctype/i.test(html)) return res.status(502).json({ error: 'The AI did not return a page. Try again.' });
  res.status(200).json({ html });
}
