#!/usr/bin/env node
// Uploads a built site to Deluxe Workspace. Runs in your GitHub Actions job after the build:
//   DEPLOY_URL=... DEPLOY_TOKEN=... node deploy.mjs [output-dir]
// With no folder it uses the first of dist, build, out, public (else the repo root).
import { readdir, readFile, stat } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

const { DEPLOY_URL, DEPLOY_TOKEN } = process.env;
if (!DEPLOY_URL || !DEPLOY_TOKEN) { console.error('Set DEPLOY_URL and DEPLOY_TOKEN.'); process.exit(1); }
const dir = process.argv[2] || ['dist', 'build', 'out', 'public'].find(existsSync) || (existsSync('index.html') ? '.' : '');
if (!dir) { console.error('No output folder found (dist, build, out, public) and no index.html here. Pass the folder: node deploy.mjs <folder>'); process.exit(1); }
// Dotfiles (.env, .git, ...) are never uploaded; only .well-known is.
const SKIP = (name) => name === 'node_modules' || (name.startsWith('.') && name !== '.well-known');

async function walk(d) {
  const out = [];
  for (const e of await readdir(d, { withFileTypes: true })) {
    if (SKIP(e.name)) continue;
    const p = join(d, e.name);
    if (e.isDirectory()) out.push(...(await walk(p)));
    else if (e.isFile()) out.push(p);
  }
  return out;
}
async function call(path, init = {}) {
  const r = await fetch(DEPLOY_URL.replace(/\/$/, '') + path, { ...init, headers: { Authorization: `Bearer ${DEPLOY_TOKEN}`, ...init.headers } });
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`${path}: ${body.error || r.status}`);
  return body;
}

const files = [];
for (const p of await walk(dir)) {
  const data = await readFile(p);
  files.push({ path: relative(dir, p).split(sep).join('/'), hash: createHash('sha256').update(data).digest('hex'), size: (await stat(p)).size, abs: p });
}
console.log(`Deploying ${files.length} files from ${dir}`);
const sha = process.env.GITHUB_SHA || '';
const branch = process.env.GITHUB_REF_NAME || undefined;
const d = await call('/api/deploy', {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ branch, sha, files: files.map(({ path, hash, size }) => ({ path, hash, size })) }),
});
const byHash = new Map(files.map((f) => [f.hash, f]));
console.log(`Uploading ${d.missing.length} new files`);
for (let i = 0; i < d.missing.length; i += 8) {
  await Promise.all(d.missing.slice(i, i + 8).map(async (h) => call(`/api/blob/${h}`, { method: 'PUT', body: await readFile(byHash.get(h).abs) })));
}
const done = await call(`/api/deploy/${d.id}/finalize`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ log: (process.env.BUILD_LOG && existsSync(process.env.BUILD_LOG) ? (await readFile(process.env.BUILD_LOG, 'utf8')).slice(-90000) + '\n' : '') + `Uploaded ${files.length} files (${d.missing.length} new).` }) });
console.log(done.production ? 'Production:' : 'Preview:', done.urls.join('\n  '));
