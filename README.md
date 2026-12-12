# Deluxe Workspace

A small Vercel-style platform inside the Deluxe suite: push to GitHub, get a live URL; or paste a page / let AI build it.

## How it works (see Vercel_Like_Platform_Spec.pdf)

```
git push -> GitHub Actions builds (GitHub's isolated runner) -> deploy.mjs uploads files by hash
         -> functions/platform.js: deployment (immutable) -> alias (hostname -> deployment) -> served from Cloud Storage
```

- **Hosting** is one Firebase Cloud Function (`functions/`): projects, deployments and aliases in **Firestore**, site files in **Cloud Storage**. Production branch -> `<project>.deluxemain.com`; every deployment -> `<project>--<id>.…`; every branch -> `<project>--git-<branch>.…`. Rollback = repoint the production alias.
- **Builds run on GitHub, not here**, so no untrusted code ever runs on this server (the spec's biggest risk). Deviation from the spec: no GitHub App/webhook/queue/builder.
- **Dashboard** (`index.html`, Vercel): sign in with Deluxe Main, projects grid, project page with deployments, logs, promote (rollback), deploy token.
- **Vercel functions**: `api/platform.js` (dashboard -> hosting function), `api/site.js` (`<project>.deluxemain.com` -> hosting function), `api/ai.js` (Deluxe AI).
- **Deluxe AI** (`api/ai.js`): chat (history saved in your account), make a site, change the site in Quick share, make an image. **Default: Max AI** (`AI_KEY` = a Max key; `AI_URL` defaults to Max's API, models max-sonnet / max-code via `AI_MODEL` / `AI_SITE_MODEL`). **Claude is an option** in the dashboard (`CLAUDE_KEY`, optional `CLAUDE_MODEL`), and Chat can **connect an MCP server** with either AI (public https address, optional token). Claude connects to it itself; for Max, Workspace connects (`api/_mcp.js`, private addresses refused) and Max asks for tools in JSON, up to 4 per message. Images work only if `AI_IMAGE_URL` (+ `AI_IMAGE_KEY`, `AI_IMAGE_MODEL`) points at an image provider. Signed-in accounts only.
- **Quick share**: one HTML file, one link; the link carries the whole page. Up to 20 per person (enforced in the page only).

## Deploy it

1. **Firebase** (console.firebase.google.com): create a project, upgrade it to the Blaze plan (Functions and Storage need it), then turn on **Firestore** (production mode) and **Storage**.
   Then, here:
   ```
   npm install -g firebase-tools && firebase login
   firebase use --add            # pick the project
   (cd functions && npm install)
   firebase deploy --only functions,firestore:rules
   ```
   It prints the function's address (`https://platform-xxxx-uc.a.run.app`). `functions/.env` holds `ROOT_DOMAIN` and `MAIN_SITE`. `maxInstances: 10` in `functions/index.js` caps the cost.
2. **Vercel**: import this repo (no build). Add the domains `deluxe-workspace.vercel.app` and `*.deluxemain.com` to the project. Environment variables: `HOSTING_URL` (the function address), `AI_KEY` (a Max key), and `CLAUDE_KEY` to offer Claude. Redeploy.
3. The Vercel address must be in Deluxe Main's `worker/apps.js` (`workspace`).

If the sites' domain changes: `functions/.env` (`ROOT_DOMAIN`), `vercel.json` (the host rule) and the `ROOT_DOMAIN` variable on Vercel.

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
