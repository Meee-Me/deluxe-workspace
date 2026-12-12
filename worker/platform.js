// Deluxe Workspace's hosting server: projects, immutable deployments, aliases (the table the router reads),
// instant rollback, and static serving. No Node APIs: it takes a SQL handle, an R2 bucket (env.FILES) and an env,
// so the same code runs in the Durable Object and in the tests.
//
// Builds do NOT run here. The user's GitHub Actions runner builds (GitHub's own isolated VM) and uploads the output
// with deploy.mjs, so no untrusted code ever runs on this server.

export const MAX_PROJECTS = 20; // per person
const MAX_FILES = 5000;
const MAX_FILE = 25 * 1024 * 1024;
const MAX_TOTAL = 500 * 1024 * 1024;
const VERIFY_MS = 60 * 1000;
const NAME = /^[a-z0-9](?:[a-z0-9]|-(?!-)){0,28}[a-z0-9]$/; // 2-30 chars, no "--" (that is the separator for derived hostnames)
const HASH = /^[0-9a-f]{64}$/;
// Names that are, or may become, real addresses on the domain (the dashboard, mail, the other Deluxe sites).
const RESERVED = new Set(['www', 'api', 'app', 'admin', 'mail', 'email', 'smtp', 'imap', 'pop', 'ftp', 'ns', 'ns1', 'ns2', 'main', 'workspace', 'drive', 'docs', 'meet', 'search',
  'convert', 'translate', 'transfer', 'dashboard', 'status', 'login', 'auth', 'account', 'accounts', 'cdn', 'assets', 'static', 'support', 'help', 'deluxe']);
const enc = new TextEncoder();

const TYPES = {
  html: 'text/html; charset=utf-8', htm: 'text/html; charset=utf-8', css: 'text/css; charset=utf-8',
  js: 'text/javascript; charset=utf-8', mjs: 'text/javascript; charset=utf-8', json: 'application/json; charset=utf-8',
  txt: 'text/plain; charset=utf-8', xml: 'application/xml', svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg',
  jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif', ico: 'image/x-icon', woff: 'font/woff',
  woff2: 'font/woff2', ttf: 'font/ttf', mp4: 'video/mp4', webm: 'video/webm', mp3: 'audio/mpeg', pdf: 'application/pdf',
  wasm: 'application/wasm', webmanifest: 'application/manifest+json', map: 'application/json',
};
const typeOf = (path) => TYPES[(path.split('.').pop() || '').toLowerCase()] || 'application/octet-stream';

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS project (id TEXT PRIMARY KEY, owner TEXT NOT NULL, name TEXT NOT NULL UNIQUE, repo TEXT,
     prod_branch TEXT NOT NULL, token_hash TEXT NOT NULL UNIQUE, created_at INTEGER)`,
  `CREATE TABLE IF NOT EXISTS deployment (id TEXT PRIMARY KEY, project_id TEXT NOT NULL, branch TEXT, sha TEXT,
     status TEXT NOT NULL, manifest TEXT NOT NULL, log TEXT, rules TEXT, created_at INTEGER)`,
  `CREATE TABLE IF NOT EXISTS alias (hostname TEXT PRIMARY KEY, deployment_id TEXT NOT NULL, project_id TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS blob (project_id TEXT NOT NULL, hash TEXT NOT NULL, PRIMARY KEY (project_id, hash))`,
];

const json = (status, body) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });
const fail = (status, error, extra) => json(status, { error, ...extra });
const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
const sha256 = async (data) => hex(await crypto.subtle.digest('SHA-256', typeof data === 'string' ? enc.encode(data) : data));
const randomHex = (bytes) => hex(crypto.getRandomValues(new Uint8Array(bytes)));
export const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 20).replace(/-$/, '') || 'x';

// "a/../b" and friends are refused; the manifest only ever holds clean relative paths.
function cleanPath(p) {
  if (typeof p !== 'string' || !p || p.length > 300 || /[\\\0]/.test(p) || p.startsWith('/')) return null;
  return p.split('/').some((s) => s === '' || s === '.' || s === '..') ? null : p;
}

// A "_redirects" file in the output, one rule per line:  /from  /to  [status]   (status 301 default; 200 = rewrite, used only when no file matches)
//   /old   /new   301        /blog/*   /posts/:splat   302        /*   /index.html   200   (single-page apps)
export function parseRedirects(text) {
  const rules = [];
  for (const line of String(text || '').split('\n')) {
    const [from, to, status = '301'] = line.trim().split(/\s+/);
    if (!from || from.startsWith('#') || !from.startsWith('/') || !to || !/^(\/|https?:\/\/)/.test(to) || ![200, 301, 302, 307, 308].includes(Number(status))) continue;
    rules.push({ from, to, status: Number(status) });
    if (rules.length >= 200) break;
  }
  return rules;
}
function matchRule(rules, path, fileExists) {
  for (const r of rules) {
    let splat = '';
    if (r.from.endsWith('/*')) { if (!path.startsWith(r.from.slice(0, -1))) continue; splat = path.slice(r.from.length - 1); } else if (r.from !== path) continue;
    if (r.status === 200 && fileExists) continue;
    return { to: r.to.replace(':splat', splat), status: r.status };
  }
  return null;
}

export class PlatformCore {
  // options.verify(authorizationHeader) -> { id, name } | null, i.e. "whose Deluxe key is this?" (Deluxe Main).
  constructor(sql, env, options = {}) {
    this.sql = sql;
    this.env = env || {};
    this.root = String(this.env.ROOT_DOMAIN || '').toLowerCase();
    this.verifyCall = options.verify;
    this.verified = new Map();
    for (const s of SCHEMA) this.sql.exec(s);
  }

  all(q, ...p) { return this.sql.exec(q, ...p).toArray(); }
  one(q, ...p) { return this.all(q, ...p)[0] || null; }
  run(q, ...p) { this.sql.exec(q, ...p); }
  url(host) { return `https://${host}`; }

  async handle(request) {
    const url = new URL(request.url);
    // api/site.js (Vercel) sends the visitor's real hostname here. Anyone can send it too, which only shows them a public site.
    const host = (request.headers.get('x-site-host') || url.hostname).toLowerCase();
    if (this.root && host.endsWith('.' + this.root)) return this.serve(host.slice(0, -this.root.length - 1), url.pathname, request);
    try {
      return await this.api(request, url);
    } catch (error) {
      return fail(400, error instanceof SyntaxError ? 'Send valid JSON.' : 'Something went wrong.');
    }
  }

  /* ---------------- who is calling ---------------- */

  async user(request) {
    const header = request.headers.get('authorization') || '';
    if (!/^Bearer\s+\S+/i.test(header) || /^Bearer\s+dpl_/i.test(header)) return null;
    const hit = this.verified.get(header);
    if (hit && hit.until > Date.now()) return hit.user;
    const user = await this.verifyCall(header);
    if (user && user.id) this.verified.set(header, { user, until: Date.now() + VERIFY_MS });
    return user && user.id ? user : null;
  }

  async deployer(request) {
    const m = /^Bearer\s+(dpl_[0-9a-f]{64})$/i.exec(request.headers.get('authorization') || '');
    return m ? this.one(`SELECT * FROM project WHERE token_hash = ?`, await sha256(m[1])) : null;
  }

  /* ---------------- API ---------------- */

  async api(request, url) {
    const path = url.pathname.replace(/\/+$/, '');
    const method = request.method;
    let m;

    // Called by the build (GitHub Actions) with a project's deploy token.
    if (path === '/api/deploy' || (m = /^\/api\/deploy\/([0-9a-f]{8})\/finalize$/.exec(path)) || (m = /^\/api\/blob\/([0-9a-f]{64})$/.exec(path))) {
      const project = await this.deployer(request);
      if (!project) return fail(401, 'Bad deploy token.');
      if (path === '/api/deploy' && method === 'POST') return this.createDeployment(project, await request.json());
      if (m && path.startsWith('/api/blob/') && method === 'PUT') return this.putBlob(project, m[1], request);
      if (m && method === 'POST') return this.finalize(project, m[1], await request.json().catch(() => ({})));
      return fail(405, 'Method not allowed.');
    }

    // Called by the dashboard with a Deluxe Main key.
    const owner = await this.user(request);
    if (!owner) return fail(401, 'Sign in with Deluxe Main.');

    if (path === '/api/projects' && method === 'GET') return this.listProjects(owner);
    if (path === '/api/projects' && method === 'POST') return this.createProject(owner, await request.json());

    if ((m = /^\/api\/projects\/([a-z0-9-]+)\/deployments\/([0-9a-f]{8})\/log$/.exec(path)) && method === 'GET') {
      const d = this.one(`SELECT d.log FROM deployment d JOIN project p ON p.id = d.project_id WHERE p.name = ? AND p.owner = ? AND d.id = ?`, m[1], owner.id, m[2]);
      return d ? json(200, { log: d.log || '' }) : fail(404, 'No such deployment.');
    }
    if ((m = /^\/api\/projects\/([a-z0-9-]+)(?:\/(token|deployments|promote))?$/.exec(path))) {
      const project = this.one(`SELECT * FROM project WHERE name = ? AND owner = ?`, m[1], owner.id);
      if (!project) return fail(404, 'No such project.');
      if (!m[2] && method === 'DELETE') return this.deleteProject(project);
      if (m[2] === 'token' && method === 'POST') return this.rotateToken(project);
      if (m[2] === 'deployments' && method === 'GET') return this.listDeployments(project);
      if (m[2] === 'promote' && method === 'POST') return this.promote(project, await request.json());
    }
    return fail(404, 'Not found.');
  }

  /* ---------------- projects ---------------- */

  async newToken(projectId) {
    const token = 'dpl_' + randomHex(32);
    this.run(`UPDATE project SET token_hash = ? WHERE id = ?`, await sha256(token), projectId);
    return token;
  }

  async createProject(owner, body) {
    const name = String((body && body.name) || '').toLowerCase();
    if (!NAME.test(name)) return fail(400, 'Name: 2-30 letters, digits and single hyphens.');
    if (RESERVED.has(name) || this.one(`SELECT 1 AS x FROM project WHERE name = ?`, name)) return fail(409, 'That name is taken.');
    if (this.one(`SELECT COUNT(*) AS n FROM project WHERE owner = ?`, owner.id).n >= MAX_PROJECTS) return fail(429, `You have ${MAX_PROJECTS} projects, the most allowed. Delete one to make room.`);
    const id = randomHex(8);
    const branch = /^[\w./-]{1,100}$/.test(body.branch || '') ? body.branch : 'main';
    this.run(`INSERT INTO project (id, owner, name, repo, prod_branch, token_hash, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      id, owner.id, name, String(body.repo || '').slice(0, 200), branch, randomHex(32), Date.now());
    // The token is shown once; only its hash is kept.
    return json(201, { name, url: this.url(`${name}.${this.root}`), token: await this.newToken(id) });
  }

  listProjects(owner) {
    return json(200, {
      limit: MAX_PROJECTS,
      projects: this.all(`SELECT name, repo, prod_branch, created_at FROM project WHERE owner = ? ORDER BY created_at DESC`, owner.id)
        .map((p) => ({ ...p, url: this.url(`${p.name}.${this.root}`) })),
    });
  }

  async rotateToken(project) { return json(200, { token: await this.newToken(project.id) }); }

  async deleteProject(project) {
    let cursor;
    do {
      const page = await this.env.FILES.list({ prefix: `b/${project.id}/`, cursor });
      if (page.objects.length) await this.env.FILES.delete(page.objects.map((o) => o.key));
      cursor = page.truncated ? page.cursor : null;
    } while (cursor);
    for (const t of ['alias', 'deployment', 'blob']) this.run(`DELETE FROM ${t} WHERE project_id = ?`, project.id);
    this.run(`DELETE FROM project WHERE id = ?`, project.id);
    return json(200, { ok: true });
  }

  /* ---------------- deployments ---------------- */

  async createDeployment(project, body) {
    const files = body && body.files;
    if (!Array.isArray(files) || !files.length || files.length > MAX_FILES) return fail(400, `Send 1-${MAX_FILES} files.`);
    const manifest = {};
    let total = 0;
    for (const f of files) {
      const path = cleanPath(f && f.path);
      if (!path || manifest[path] || !HASH.test(f.hash) || !Number.isInteger(f.size) || f.size < 0 || f.size > MAX_FILE) return fail(400, `Bad file entry: ${f && f.path}`);
      total += f.size;
      manifest[path] = { hash: f.hash, size: f.size, type: typeOf(path) };
    }
    if (total > MAX_TOTAL) return fail(413, 'Too much: 500 MB per deployment.');
    const id = randomHex(4);
    const branch = /^[\w./-]{1,100}$/.test(body.branch || '') ? body.branch : project.prod_branch;
    const sha = /^[0-9a-f]{0,64}$/.test(body.sha || '') ? body.sha || '' : '';
    this.run(`INSERT INTO deployment (id, project_id, branch, sha, status, manifest, created_at) VALUES (?, ?, ?, ?, 'queued', ?, ?)`,
      id, project.id, branch, sha, JSON.stringify(manifest), Date.now());
    const have = new Set(this.all(`SELECT hash FROM blob WHERE project_id = ?`, project.id).map((r) => r.hash));
    return json(201, { id, production: branch === project.prod_branch, missing: [...new Set(Object.values(manifest).map((f) => f.hash))].filter((h) => !have.has(h)) });
  }

  async putBlob(project, hash, request) {
    if (Number(request.headers.get('content-length') || 0) > MAX_FILE) return fail(413, 'File too large.');
    const data = await request.arrayBuffer();
    if (data.byteLength > MAX_FILE) return fail(413, 'File too large.');
    // The key is the content's own hash, so a tenant can never store something under a name it does not match.
    if ((await sha256(data)) !== hash) return fail(400, 'Content does not match its hash.');
    await this.env.FILES.put(`b/${project.id}/${hash}`, data);
    this.run(`INSERT OR IGNORE INTO blob (project_id, hash) VALUES (?, ?)`, project.id, hash);
    return json(200, { ok: true });
  }

  async finalize(project, id, body) {
    const d = this.one(`SELECT * FROM deployment WHERE id = ? AND project_id = ?`, id, project.id);
    if (!d) return fail(404, 'No such deployment.');
    if (d.status !== 'queued') return fail(409, 'Already finished.');
    const have = new Set(this.all(`SELECT hash FROM blob WHERE project_id = ?`, project.id).map((r) => r.hash));
    const missing = [...new Set(Object.values(JSON.parse(d.manifest)).map((f) => f.hash))].filter((h) => !have.has(h));
    const log = String((body && body.log) || '').slice(-100000);
    if (missing.length) {
      this.run(`UPDATE deployment SET status = 'error', log = ? WHERE id = ?`, log, id);
      return fail(400, 'Some files were not uploaded.', { missing });
    }
    const manifest = JSON.parse(d.manifest);
    let rules = [];
    if (manifest['_redirects'] && manifest['_redirects'].size <= 100000) {
      const o = await this.env.FILES.get(`b/${project.id}/${manifest['_redirects'].hash}`);
      if (o) rules = parseRedirects(await new Response(o.body).text());
    }
    this.run(`UPDATE deployment SET status = 'ready', log = ?, rules = ? WHERE id = ?`, log, JSON.stringify(rules), id);
    const hosts = [`${project.name}--${id}`, `${project.name}--git-${slug(d.branch)}`];
    if (d.branch === project.prod_branch) hosts.push(project.name);
    for (const h of hosts) this.run(`INSERT OR REPLACE INTO alias (hostname, deployment_id, project_id) VALUES (?, ?, ?)`, h, id, project.id);
    return json(200, { id, urls: hosts.map((h) => this.url(`${h}.${this.root}`)), production: hosts.includes(project.name) });
  }

  listDeployments(project) {
    const live = this.one(`SELECT deployment_id FROM alias WHERE hostname = ?`, project.name);
    return json(200, {
      deployments: this.all(`SELECT id, branch, sha, status, created_at FROM deployment WHERE project_id = ? ORDER BY created_at DESC LIMIT 50`, project.id)
        .map((d) => ({ ...d, production: !!live && live.deployment_id === d.id, url: this.url(`${project.name}--${d.id}.${this.root}`) })),
    });
  }

  // Rollback is this: point the production name at an older ready deployment. Nothing is rebuilt.
  promote(project, body) {
    const d = this.one(`SELECT id FROM deployment WHERE id = ? AND project_id = ? AND status = 'ready'`, String((body && body.deployment) || ''), project.id);
    if (!d) return fail(404, 'No such ready deployment.');
    this.run(`INSERT OR REPLACE INTO alias (hostname, deployment_id, project_id) VALUES (?, ?, ?)`, project.name, d.id, project.id);
    return json(200, { ok: true, url: this.url(`${project.name}.${this.root}`) });
  }

  /* ---------------- serving ---------------- */

  // shortcut: every site request goes through one Durable Object and R2, no CDN cache; put a cache in front when traffic grows.
  async serve(label, pathname, request) {
    if (request.method !== 'GET' && request.method !== 'HEAD') return new Response('Method not allowed', { status: 405, headers: { Allow: 'GET, HEAD' } });
    const a = this.one(`SELECT deployment_id, project_id FROM alias WHERE hostname = ?`, label);
    if (!a) return new Response('No site here.', { status: 404 });
    const d = this.one(`SELECT manifest, rules FROM deployment WHERE id = ?`, a.deployment_id);
    const manifest = JSON.parse(d.manifest);
    let p;
    try { p = decodeURIComponent(pathname).replace(/^\/+/, ''); } catch (e) { return new Response('Bad path', { status: 400 }); }
    if (p.split('/').includes('..') || p.includes('\0')) return new Response('Bad path', { status: 400 });
    const find = (q) => {
      const hit = (q === '' || q.endsWith('/') ? [q + 'index.html'] : [q, q + '.html', q + '/index.html']).find((c) => manifest[c]);
      return hit && manifest[hit];
    };
    let entry = find(p);
    const rule = matchRule(JSON.parse(d.rules || '[]'), '/' + p, !!entry);
    if (rule && rule.status !== 200) return new Response(null, { status: rule.status, headers: { Location: rule.to, 'Cache-Control': 'no-store' } });
    if (rule && rule.to.startsWith('/')) entry = find(rule.to.replace(/^\/+/, '')) || entry;
    const notFound = !entry && manifest['404.html'];
    const file = entry || notFound;
    if (!file) return new Response('Not found', { status: 404 });
    const headers = { 'Content-Type': file.type, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'public, max-age=0, must-revalidate', ETag: `"${file.hash}"` };
    if (entry && request.headers.get('if-none-match') === headers.ETag) return new Response(null, { status: 304, headers });
    const object = await this.env.FILES.get(`b/${a.project_id}/${file.hash}`);
    if (!object) return new Response('Missing file', { status: 500 });
    return new Response(request.method === 'HEAD' ? null : object.body, { status: entry ? 200 : 404, headers });
  }
}
