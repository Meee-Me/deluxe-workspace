// The code home's API: one POST endpoint, { action, ... }, signed-in Deluxe accounts only (the key is checked with Deluxe Main).
// Files travel as { text } or { b64 }; a commit may carry up to 4 MB (Vercel's request limit).
// Import brings in a PUBLIC GitHub repository (files up to 1 MB each); there is no push back to GitHub.
import { Repos } from './_repo.js';
import { importGithub } from './_github.js';
import { createToken, listTokens, revokeToken } from './_tokens.js';
import { blobStore } from './_blob.js';

const MAIN = 'https://deluxemain.com';
const buf = (f) => (f === null ? null : typeof f.b64 === 'string' ? Buffer.from(f.b64, 'base64') : Buffer.from(String(f.text ?? '')));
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
        case 'tokens': return res.json({ tokens: await listTokens(store, r.uid) });
        case 'token_create': return res.status(201).json(await createToken(store, r.uid, String(b.name || '')));
        case 'token_revoke': await revokeToken(store, r.uid, String(b.id)); return res.json({ ok: true });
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
