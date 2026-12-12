// Import a PUBLIC GitHub repository's files (up to 500 files, 4 MB, 1 MB each). One-way copy; fixed hosts only.
import { MAX_FILES, MAX_BYTES, PATH } from './_repo.js';

const GH = /^https:\/\/github\.com\/([\w.-]+)\/([\w.-]+?)(?:\.git)?(?:\/tree\/([\w./-]+))?\/?$/;
const seg = (p) => p.split('/').map(encodeURIComponent).join('/');

export async function importGithub(url) {
  const m = GH.exec(String(url || '').trim());
  if (!m) throw Object.assign(new Error('Paste a GitHub address like https://github.com/owner/repo'), { status: 400 });
  const [, owner, repo] = m;
  const api = (p) => fetch(`https://api.github.com/repos/${owner}/${repo}${p}`, { headers: { 'User-Agent': 'deluxe-workspace', Accept: 'application/vnd.github+json' } });
  const info = await api('');
  if (!info.ok) throw Object.assign(new Error('Could not find that public repository.'), { status: 404 });
  const branch = m[3] || (await info.json()).default_branch;
  const tr = await api(`/git/trees/${encodeURIComponent(branch)}?recursive=1`);
  if (!tr.ok) throw Object.assign(new Error('Could not read that branch.'), { status: 404 });
  const all = ((await tr.json()).tree || []).filter((t) => t.type === 'blob' && t.size <= 1024 * 1024 && PATH.test(t.path) && t.path.length <= 200);
  const pick = [];
  let bytes = 0;
  for (const t of all) { if (pick.length >= MAX_FILES || bytes + t.size > MAX_BYTES) break; pick.push(t); bytes += t.size; }
  const changes = {}, skipped = all.length - pick.length;
  for (let i = 0; i < pick.length; i += 8) {
    await Promise.all(pick.slice(i, i + 8).map(async (t) => {
      const r = await fetch(`https://raw.githubusercontent.com/${owner}/${repo}/${encodeURIComponent(branch)}/${seg(t.path)}`).catch(() => null);
      if (r && r.ok) changes[t.path] = Buffer.from(await r.arrayBuffer());
    }));
  }
  const slug = repo.toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 39);
  return { name: slug.length < 2 ? 'gh-' + (slug || 'repo') : slug, changes, skipped, from: `${owner}/${repo}@${branch}` };
}
