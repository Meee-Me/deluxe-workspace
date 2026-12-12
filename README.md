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
- **Deluxe AI** (`api/ai.js`): chat (history saved in your account), make a site, change the site in the editor, make an image. Branded as Deluxe AI. **Default: Max AI** (`AI_KEY` = a Max key; `AI_URL` defaults to Max's API, models max-sonnet / max-code via `AI_MODEL` / `AI_SITE_MODEL`). **Claude is an option** in the dashboard (`CLAUDE_KEY`, optional `CLAUDE_MODEL`), and Chat can **connect an MCP server** with either AI (public https address, optional token). Claude connects to it itself; for Max, Workspace connects (`api/_mcp.js`, private addresses refused) and Max asks for tools in JSON, up to 4 per message. Images work only if `AI_IMAGE_URL` (+ `AI_IMAGE_KEY`, `AI_IMAGE_MODEL`) points at an image provider. Signed-in accounts only.
- **Quick share** (one HTML file, link carries the site) and **Build with AI** (`api/ai.js`) are the first version and still there.

## Deploy it

Sites are served at `<project>.deluxemain.com` through Vercel: the domain's DNS and wildcard certificate are on Vercel, the files are on a Cloudflare Worker.

1. Hosting Worker (Cloudflare): `npx wrangler login`, `npx wrangler r2 bucket create deluxe-workspace-files`, `npx wrangler deploy`. `ROOT_DOMAIN` in `wrangler.jsonc` is `deluxemain.com`. No domain or route is needed on Cloudflare: the Worker's `workers.dev` address is enough.
2. Dashboard and site proxy (Vercel): import this repo (no build). Add the domains `deluxe-workspace.vercel.app` and `*.deluxemain.com` to the project (Settings, Domains). Put the Worker's address in `vercel.json` (the `/platform/api` rewrite), in `WORKER` in `index.html`, and, if it differs from the default, in the `HOSTING_URL` env var. Set `AI_KEY` (a Max key), and `CLAUDE_KEY` to offer Claude.
3. The Vercel address must be in Deluxe Main's `worker/apps.js` (`workspace`).

If the sites' domain changes, change it in `wrangler.jsonc` (`ROOT_DOMAIN`), `vercel.json` (the host rule) and the `ROOT_DOMAIN` env var of the Vercel project.

## Compared with Vercel

| | Vercel | Workspace |
|---|---|---|
| Deploy from Git, every push | yes | yes (GitHub Actions builds, `deploy.mjs` uploads) |
| Preview URL per branch and per deployment | yes | yes |
| Production alias, instant rollback | yes | yes ("Promote") |
| Build logs | yes | yes (Log button; sent from the Actions build) |
| Redirects, SPA routing | `vercel.json` | `_redirects` file (301/302/307/308, `:splat`, 200 rewrites) |
| Clean URLs (`/about` -> `about.html`), custom 404 | yes | yes |
| Dotfiles never published | n/a | yes (`.env` etc. are skipped; `.well-known` is kept) |
| AI that builds and edits sites, chat, MCP | v0 / AI SDK | Deluxe AI (Max or Claude, MCP for both) |
| One-click page sharing | no | Quick share |
| Env vars | yes | not needed for static sites: use GitHub secrets at build time |
| Custom domains, automatic TLS | yes | no (needs Cloudflare for SaaS) |
| Serverless / edge functions, cron | yes | no |
| Image optimisation, analytics, firewall, KV/Blob | yes | no |
| Teams, roles, SSO, deployment protection | yes | no (one owner per project) |
| Frameworks with a server (Next.js SSR) | yes | no: static output only (`next export`, Vite, Astro static, plain HTML) |

## Not built yet

Env vars, custom domains/TLS, serverless functions, redirects/headers config, password-protected previews, team roles, per-team rate limits (only: 20 projects and 20 Quick share pages per person, 5000 files, 25 MB per file and 500 MB per deployment).
Serving goes through one Durable Object with no CDN cache.

Test: `npm test`.
