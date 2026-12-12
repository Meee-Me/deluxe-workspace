# Deluxe Workspace

Sign in with Deluxe Main. Tabs:

- **Code**: repositories with history (every commit is kept), a file editor, uploads, **import a public GitHub repository**, and **publish a library**. A published version never changes and is public at `https://<this site>/lib/<name>/<version>/<file>` (CORS on), so any page can `import` it.
- **Editor**: a video made with code. Write a scene (`export default function draw(ctx, t, w, h)`) or have Max write it, preview and scrub it, export `.webm`, save scenes into a repository. Scenes run in a sandboxed iframe (no access to your account) and can `import` your published libraries.
- **Max Art**: Max draws a picture as an SVG; save it into your `max-art` repository or download it.
- **Deluxe AI**: chat, rewrite a file in a repository, make a page, make an image, and **Make an AI** (a name plus instructions, saved in your account, runs on Max). **Ask Max** is a small chat on every tab. Default **Max AI** (`AI_KEY`, `AI_URL`); **Claude** is an option (`CLAUDE_KEY`); both can use an MCP server.
- **Agents**: make an access token (`dwk_…`, only its SHA-256 is stored, revocable, up to 10) and connect any MCP agent to `https://<this site>/api/mcp` (Streamable HTTP, stateless). Tools: `list_repos`, `create_repo`, `list_files`, `read_file`, `write_files`, `history`, `publish_library`, `import_github`. Text files only.
- **Quick share**: one HTML file, one link (the link carries the page).

## Set it up (Vercel only, no other server)

1. In the Vercel dashboard: **Storage → Create → Blob**, choose **Private**, and connect it to this project. That adds `BLOB_READ_WRITE_TOKEN`. (A Public store will not work: repositories must be private.)
2. Environment variables: `AI_KEY` (a Max key), optionally `CLAUDE_KEY`.
3. Redeploy. The address must be listed for `workspace` in Deluxe Main's `worker/apps.js`.

## How it is built

`api/_repo.js` (repositories and libraries over any blob store, tested in memory), `api/_blob.js` (Vercel Blob), `api/repo.js` (the one POST API), `api/lib.js` (public library files, served with `Content-Security-Policy: sandbox`), `api/ai.js`, `api/_mcp.js`, `index.html`. `npm test` runs everything.

## Limits and not built

20 repositories per person, 500 files per repository, 4 MB per commit (Vercel's request limit; larger files need client uploads, not built). GitHub import is a one-way copy of public repositories: no push to GitHub, no private repositories, no branches, merges or pull requests. Video export records in real time in the browser (keep the tab open and visible). Not built yet: games.
