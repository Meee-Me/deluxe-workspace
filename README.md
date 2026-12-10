# Deluxe Workspace

A small Vercel-style platform inside the Deluxe suite: push to GitHub, get a live URL; or paste a page / let AI build it.

## How it works (see Vercel_Like_Platform_Spec.pdf)

```
git push -> GitHub Actions builds (GitHub's isolated runner) -> deploy.mjs uploads files by hash
         -> worker/platform.js: deployment (immutable) -> alias (hostname -> deployment) -> served from R2
```

- **Projects, deployments, aliases, rollback**: `worker/platform.js` (Durable Object SQLite + R2). Production branch -> `<project>.<ROOT_DOMAIN>`;
  every deployment -> `<project>--<id>.…`; every branch -> `<project>--git-<branch>.…`. Rollback = repoint the production alias.
- **Builds run on GitHub, not here**, so no untrusted code ever runs on this server (the spec's biggest risk). Deviation from the spec: no GitHub App/webhook/queue/builder.
- **Dashboard**: `index.html` (sign in with Deluxe Main): create a project, copy the token + workflow, see deployments, roll back.
- **Deluxe AI** (`api/ai.js`): chat (history saved in your account), make a site, change the site in the editor, make an image. Branded as Deluxe AI; runs on **Groq** by default, or on Claude (`AI_URL=https://api.anthropic.com/v1`, `AI_MODEL=claude-sonnet-5-5`) or on Max AI (`AI_URL=https://learning-ai-lilac.vercel.app/api/v1`, `AI_MODEL=max-sonnet`, `AI_SITE_MODEL=max-code`) (`AI_KEY`, optional `AI_MODEL`, default llama-3.3-70b-versatile). Groq makes no images: Make an image works only if `AI_IMAGE_URL` (+ `AI_IMAGE_KEY`, `AI_IMAGE_MODEL`) points at an image provider. Signed-in accounts only.
- **Quick share** (one HTML file, link carries the site) and **Build with AI** (`api/ai.js`) are the first version and still there.

## Deploy it

1. Hosting Worker: `npx wrangler r2 bucket create deluxe-workspace-files`, set `ROOT_DOMAIN` in `wrangler.jsonc` (a domain of its own, with a wildcard DNS record and a Workers route `*.<domain>/*`), `npx wrangler deploy`.
2. Dashboard: import this repo on Vercel (no build). Put the Worker's address in `vercel.json` (rewrite) and `WORKER` in `index.html`. Set `AI_KEY` (a Groq key) for the AI.
3. The Vercel address must be in Deluxe Main's `worker/apps.js` (`workspace`).

## Not built yet

Env vars, custom domains/TLS, serverless functions, redirects/headers config, password-protected previews, team roles, per-team rate limits (only: 20 projects/user, 2000 files, 25 MB/file, 200 MB/deployment).
Serving goes through one Durable Object with no CDN cache.

Test: `npm test`.
