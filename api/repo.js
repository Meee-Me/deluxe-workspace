// The code home's API: one POST endpoint, { action, ... }, signed-in Deluxe accounts only (the key is checked with Deluxe Main).
// Files travel as { text } or { b64 }; a commit may carry up to 4 MB (Vercel's request limit).
// Import brings in a PUBLIC GitHub repository (files up to 1 MB each); there is no push back to GitHub.
import { Repos, MAX_FILES, MAX_BYTES, PATH } from './_repo.js';
import { blobStore } from './_blob.js';

const MAIN = 'https://deluxemain.com';
const GH = /^https:\/\/github\.com\/([\w.-]+)\/([\w.-]+?)(?:\.git)?(?:\/tree\/([\w./-]+))?\/?$/;
const seg = (p) => p.split('/').map(encodeURIComponent).join('/');
const buf = (f) => (f === null ? null : typeof f.b64 === 'string' ? Buffer.from(f.b64, 'base64') : Buffer.from(String(f.text ?? '')));

async function importGithub(url) {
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

export function makeHandler(store) {
  return async function handler(req, res) {
    if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' });
    const me = await fetch(`${MAIN}/api/auth/me`, { headers: { Authorization: req.headers.authorization || '' } }).catch(() => null);
    const user = me && me.ok && (await me.json().catch(() => null));
    if (!user || !user.user || !user.user.id) return res.status(401).json({ error: 'Sign in with Deluxe Main.' });
    const r = new Repos(store, String(user.user.id));
    const b = req.body || {};
    try {
      switch (b.action) {
        case 'list': return res.json({ repos: await r.index() });
        case 'create': return res.status(201).json(await r.create(String(b.name || ''), b.desc));
        case 'remove': await r.remove(String(b.name)); return res.json({ ok: true });
        case 'tree': return res.json(await r.tree(String(b.name), b.rev));
        case 'log': return res.json({ commits: await r.log(String(b.name)) });
        case 'file': {
          const f = await r.file(String(b.name), String(b.path), b.rev);
          return f ? res.json({ b64: f.toString('base64') }) : res.status(404).json({ error: 'No such file.' });
        }
        case 'commit': {
          const changes = {};
          for (const [p, f] of Object.entries(b.changes || {})) changes[p] = buf(f);
          return res.status(201).json(await r.commit(String(b.name), b.message, changes));
        }
        case 'publish': return res.status(201).json(await r.publish(String(b.name), String(b.version)));
        case 'import': {
          const g = await importGithub(b.url);
          const name = String(b.name || g.name);
          if (!(await r.index()).some((x) => x.name === name)) await r.create(name, `Imported from ${g.from}`);
          const c = await r.commit(name, `Import ${g.from}`, g.changes);
          return res.status(201).json({ name, ...c, skipped: g.skipped });
        }
        default: return res.status(400).json({ error: 'Unknown action.' });
      }
    } catch (e) {
      if (e.status) return res.status(e.status).json({ error: e.message });
      console.error(e);
      return res.status(500).json({ error: /BLOB_READ_WRITE_TOKEN|token/i.test(e.message) ? 'Storage is not connected: create a private Blob store and connect it to this Vercel project.' : 'Something went wrong.' });
    }
  };
}
export default makeHandler(blobStore);
