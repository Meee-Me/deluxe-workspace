# Deluxe Workspace

A small Vercel-style platform inside the Deluxe suite: push to GitHub, get a live URL; or paste a page / let AI build it.

## How it works (see Vercel_Like_Platform_Spec.pdf)

```
git push -> GitHub Actions builds (GitHub's isolated runner) -> deploy.mjs uploads files by hash
         -> server/platform.js: deployment (immutable) -> alias (hostname -> deployment) -> served from PocketBase
```

- **Hosting** is one small Node server (`server/`) with **PocketBase** for everything it stores: projects, deployments, aliases and the site files. Production branch -> `<project>.deluxemain.com`; every deployment -> `<project>--<id>.…`; every branch -> `<project>--git-<branch>.…`. Rollback = repoint the production alias.
- **Builds run on GitHub, not here**, so no untrusted code ever runs on this server (the spec's biggest risk). Deviation from the spec: no GitHub App/webhook/queue/builder.
- **Dashboard** (`index.html`, Vercel): sign in with Deluxe Main, projects grid, project page with deployments, logs, promote (rollback), deploy token.
- **Vercel functions**: `api/platform.js` (dashboard -> hosting server), `api/site.js` (`<project>.deluxemain.com` -> hosting server), `api/ai.js` (Deluxe AI).
- **Deluxe AI** (`api/ai.js`): chat (history saved in your account), make a site, change the site in Quick share, make an image. **Default: Max AI** (`AI_KEY` = a Max key; `AI_URL` defaults to Max's API, models max-sonnet / max-code via `AI_MODEL` / `AI_SITE_MODEL`). **Claude is an option** in the dashboard (`CLAUDE_KEY`, optional `CLAUDE_MODEL`), and Chat can **connect an MCP server** with either AI (public https address, optional token). Claude connects to it itself; for Max, Workspace connects (`api/_mcp.js`, private addresses refused) and Max asks for tools in JSON, up to 4 per message. Images work only if `AI_IMAGE_URL` (+ `AI_IMAGE_KEY`, `AI_IMAGE_MODEL`) points at an image provider. Signed-in accounts only.
- **Quick share**: one HTML file, one link; the link carries the whole page. Up to 20 per person (enforced in the page only).

## Deploy it

1. **Hosting server** (`server/`): PocketBase (data and files) plus a small Node server, in one container (`server/Dockerfile`). Run it anywhere that keeps a disk, for example Fly.io, Railway or a VPS. Mount a persistent volume at `/pb/pb_data` and set `PB_EMAIL` + `PB_PASSWORD` (a PocketBase admin login you choose), `ROOT_DOMAIN` (deluxemain.com) and `MAIN_SITE`. Only port 8080 is public; PocketBase stays inside. The first start creates the collections from `server/pb_migrations`.
   ```
   cd server
   fly launch --copy-config --no-deploy          # uses server/fly.toml; change `app` if the name is taken
   fly volumes create pb_data --size 10 --region iad
   fly secrets set PB_EMAIL=you@example.com PB_PASSWORD=<a long password only you know>
   fly deploy
   ```
   `HOSTING_URL` is then `https://<app>.fly.dev`. Keep it to one machine: the data is a single file on one volume.
   (Without Docker: run `pocketbase serve` with `--migrationsDir server/pb_migrations`, create the admin with `pocketbase superuser upsert`, then `PB_URL=... PB_EMAIL=... PB_PASSWORD=... node server/index.js`.)
2. **Vercel**: import this repo (no build). Add the domains `deluxe-workspace.vercel.app` and `*.deluxemain.com` to the project. Environment variables: `HOSTING_URL` (the hosting server's address), `AI_KEY` (a Max key), and `CLAUDE_KEY` to offer Claude. Redeploy.
3. The Vercel address must be in Deluxe Main's `worker/apps.js` (`workspace`).

If the sites' domain changes: the server's `ROOT_DOMAIN` variable, `vercel.json` (the host rule) and the `ROOT_DOMAIN` variable on Vercel.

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
| Custom domains, automatic TLS | yes | no (one wildcard domain only) |
| Serverless / edge functions, cron | yes | no |
| Image optimisation, analytics, firewall, KV/Blob | yes | no |
| Teams, roles, SSO, deployment protection | yes | no (one owner per project) |
| Frameworks with a server (Next.js SSR) | yes | no: static output only (`next export`, Vite, Astro static, plain HTML) |

## Not built yet

Env vars, custom domains/TLS, serverless functions, redirects/headers config, password-protected previews, team roles, per-team rate limits (only: 20 projects and 20 Quick share pages per person, 3000 files, 25 MB per file and 500 MB per deployment).
Serving goes through one Durable Object with no CDN cache.

Test: `npm test`.
