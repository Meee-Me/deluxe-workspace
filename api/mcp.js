// Deluxe Workspace as an MCP server (Streamable HTTP, stateless JSON-RPC), so any AI agent can use your repositories.
// Auth: Authorization: Bearer dwk_… (make one in the Agents tab). Text files only; one agent token reaches only its owner's data.
import { Repos } from './_repo.js';
import { importGithub } from './_github.js';
import { resolveToken } from './_tokens.js';
import { blobStore } from './_blob.js';

const VERSIONS = ['2025-06-18', '2025-03-26', '2024-11-05'];
const str = (description) => ({ type: 'string', description });
const TOOLS = [
  ['list_repos', 'List your repositories.', {}, []],
  ['create_repo', 'Create a repository (lowercase letters, numbers, dashes).', { name: str('Repository name'), description: str('Optional description') }, ['name']],
  ['list_files', 'List the files in a repository, with sizes.', { repo: str('Repository name') }, ['repo']],
  ['read_file', 'Read a text file from a repository.', { repo: str('Repository name'), path: str('File path'), commit: str('Optional commit id to read an old version') }, ['repo', 'path']],
  ['write_files', 'Commit text files to a repository: create or replace files, and/or delete paths. Up to 4 MB.', { repo: str('Repository name'), message: str('Commit message'),
    files: { type: 'array', description: 'Files to create or replace', items: { type: 'object', properties: { path: str('File path'), content: str('Full file contents') }, required: ['path', 'content'] } },
    delete: { type: 'array', description: 'Paths to delete', items: { type: 'string' } } }, ['repo', 'message']],
  ['history', 'Show the latest commits of a repository.', { repo: str('Repository name') }, ['repo']],
  ['publish_library', 'Publish the repository as a public, immutable library version.', { repo: str('Repository name'), version: str('Like 1.0.0') }, ['repo', 'version']],
  ['import_github', 'Copy a public GitHub repository into a new repository here.', { url: str('https://github.com/owner/repo'), name: str('Optional new repository name') }, ['url']],
].map(([name, description, properties, required]) => ({ name, description, inputSchema: { type: 'object', properties, required } }));

const text = (t) => ({ content: [{ type: 'text', text: typeof t === 'string' ? t : JSON.stringify(t, null, 2) }] });
const asText = (buf) => { try { const t = new TextDecoder('utf-8', { fatal: true }).decode(buf); return t.includes('\0') ? null : t; } catch (e) { return null; } };

async function callTool(r, name, a) {
  switch (name) {
    case 'list_repos': return text(await r.index());
    case 'create_repo': return text(await r.create(String(a.name || ''), a.description));
    case 'list_files': return text(Object.entries((await r.tree(String(a.repo))).files).map(([path, f]) => ({ path, size: f.size })));
    case 'read_file': {
      const f = await r.file(String(a.repo), String(a.path), a.commit);
      if (!f) throw Object.assign(new Error('No such file.'), { status: 404 });
      const t = asText(f);
      if (t === null) throw Object.assign(new Error('That is a binary file; only text files can be read here.'), { status: 400 });
      return text(t.length > 200000 ? t.slice(0, 200000) + '\n[cut: file is longer than 200,000 characters]' : t);
    }
    case 'write_files': {
      const changes = {};
      for (const f of Array.isArray(a.files) ? a.files : []) changes[String(f.path)] = Buffer.from(String(f.content ?? ''));
      for (const p of Array.isArray(a.delete) ? a.delete : []) changes[String(p)] = null;
      if (!Object.keys(changes).length) throw Object.assign(new Error('Give files to write or paths to delete.'), { status: 400 });
      return text(await r.commit(String(a.repo), a.message, changes));
    }
    case 'history': return text(await r.log(String(a.repo)));
    case 'publish_library': return text(await r.publish(String(a.repo), String(a.version)));
    case 'import_github': {
      const g = await importGithub(a.url), repo = String(a.name || g.name);
      if (!(await r.index()).some((x) => x.name === repo)) await r.create(repo, `Imported from ${g.from}`);
      return text({ repo, ...(await r.commit(repo, `Import ${g.from}`, g.changes)), skipped: g.skipped });
    }
    default: throw Object.assign(new Error('Unknown tool.'), { status: 400 });
  }
}

async function rpc(r, m) {
  const ok = (result) => ({ jsonrpc: '2.0', id: m.id, result }), err = (code, message) => ({ jsonrpc: '2.0', id: m.id, error: { code, message } });
  if (m.id === undefined) return null; // a notification: no answer
  switch (m.method) {
    case 'initialize': return ok({ protocolVersion: VERSIONS.includes(m.params && m.params.protocolVersion) ? m.params.protocolVersion : VERSIONS[0], capabilities: { tools: {} }, serverInfo: { name: 'deluxe-workspace', version: '1.0.0' }, instructions: 'Your Deluxe Workspace repositories. Read, write and publish text files.' });
    case 'ping': return ok({});
    case 'tools/list': return ok({ tools: TOOLS });
    case 'tools/call': {
      const p = m.params || {};
      if (!TOOLS.some((t) => t.name === p.name)) return err(-32602, 'Unknown tool.');
      try { return ok(await callTool(r, p.name, p.arguments || {})); }
      catch (e) { if (!e.status) console.error(e); return ok({ isError: true, content: [{ type: 'text', text: e.status ? e.message : 'Something went wrong.' }] }); }
    }
    default: return err(-32601, 'Method not found.');
  }
}

export function makeMcp(store) {
  return async function handler(req, res) {
    if (req.method !== 'POST') return res.status(405).setHeader('Allow', 'POST').json({ error: 'POST JSON-RPC to this address.' });
    const token = /^Bearer (\S+)$/.exec(req.headers.authorization || '');
    const uid = token && (await resolveToken(store, token[1]));
    if (!uid) { res.setHeader('WWW-Authenticate', 'Bearer'); return res.status(401).json({ error: 'Use an access token from the Agents tab.' }); }
    const r = new Repos(store, String(uid)), body = req.body;
    const out = Array.isArray(body) ? (await Promise.all(body.map((m) => rpc(r, m || {})))).filter(Boolean) : await rpc(r, body || {});
    return !out || (Array.isArray(out) && !out.length) ? res.status(202).end() : res.status(200).json(out);
  };
}
export default makeMcp(blobStore);
