# Deluxe Workspace

A small Vercel-style place inside the Deluxe suite: deploy a website, share its link, or have AI build it.

- **Deploy**: paste or upload one HTML file (CSS/JS inline). It is saved to your Deluxe account.
- **Share link**: `/view.html#<site>`. The link carries the whole site (gzip + base64url), so anyone can open it; it runs in a sandboxed frame.
- **Build with AI**: `api/ai.js` writes a page from a prompt. Signed-in Deluxe accounts only.

Deploy this repo on Vercel (no build). Set `AI_KEY` (and optionally `AI_URL`, `AI_MODEL`) for the AI.
Its address must be listed in Deluxe Main's `worker/apps.js` (`workspace`): currently `https://deluxe-workspace.vercel.app`.
Test: `node tests/codec.test.mjs`.
