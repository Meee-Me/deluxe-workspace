// Deluxe Workspace's data and site files in PocketBase, over its REST API (no dependencies). Same small interface the tests use:
//   projects(name, owner, repo, prod_branch, token_hash, created_at)   deployments(project, did, branch, sha, status, log, manifest, rules, created_at)
//   aliases(label, project, deployment_id)   files(project, hash, file)   Created by pb_migrations/1_workspace.js.
// Only the server talks to PocketBase, as its superuser (PB_EMAIL / PB_PASSWORD); the collections have no public rules.
const esc = (v) => `'${String(v).replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;

export class PocketBase {
  constructor(url, email, password) { this.url = url.replace(/\/$/, ''); this.email = email; this.password = password; this.token = ''; }

  async login() {
    const r = await fetch(`${this.url}/api/collections/_superusers/auth-with-password`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ identity: this.email, password: this.password }) });
    if (!r.ok) throw new Error(`PocketBase login failed (${r.status}). Check PB_EMAIL and PB_PASSWORD.`);
    this.token = (await r.json()).token;
  }

  // One retry with a fresh login when the token has expired.
  async call(method, path, body) {
    for (let again = 0; ; again++) {
      if (!this.token) await this.login();
      const form = body instanceof FormData;
      const r = await fetch(`${this.url}${path}`, { method, headers: { authorization: this.token, ...(body && !form ? { 'content-type': 'application/json' } : {}) }, body: body ? (form ? body : JSON.stringify(body)) : undefined });
      if (r.status === 401 && !again) { this.token = ''; continue; }
      if (r.status === 204) return null;
      const out = await r.json().catch(() => ({}));
      if (!r.ok) throw Object.assign(new Error(out.message || `PocketBase ${r.status}`), { status: r.status, data: out.data });
      return out;
    }
  }

  async list(col, filter, { sort = '', perPage = 200, page = 1 } = {}) {
    const q = new URLSearchParams({ filter, perPage, page, skipTotal: 1, ...(sort ? { sort } : {}) });
    return (await this.call('GET', `/api/collections/${col}/records?${q}`)).items;
  }
  async one(col, filter) { return (await this.list(col, filter, { perPage: 1 }))[0] || null; }
  async all(col, filter) { // every page
    const out = [];
    for (let page = 1; ; page++) { const items = await this.list(col, filter, { perPage: 500, page }); out.push(...items); if (items.length < 500) return out; }
  }
  create(col, data) { return this.call('POST', `/api/collections/${col}/records`, data); }
  update(col, id, data) { return this.call('PATCH', `/api/collections/${col}/records/${id}`, data); }
  remove(col, id) { return this.call('DELETE', `/api/collections/${col}/records/${id}`); }
}

const project = (r) => r && { name: r.name, owner: r.owner, repo: r.repo, prod_branch: r.prod_branch, token_hash: r.token_hash, created_at: r.created_at };
const deployment = (r) => r && { id: r.did, branch: r.branch, sha: r.sha, status: r.status, manifest: typeof r.manifest === 'string' ? r.manifest : JSON.stringify(r.manifest), log: r.log, rules: r.rules, created_at: r.created_at };

export class PocketBaseDb {
  constructor(pb) { this.pb = pb; }
  dep(name, id) { return this.pb.one('deployments', `project=${esc(name)} && did=${esc(id)}`); }

  async getProject(name) { return project(await this.pb.one('projects', `name=${esc(name)}`)); }
  async projectByToken(hash) { return project(await this.pb.one('projects', `token_hash=${esc(hash)}`)); }
  async projectsByOwner(owner) { return (await this.pb.all('projects', `owner=${esc(owner)}`)).map(project).sort((a, b) => b.created_at - a.created_at); }

  // false when the name is taken (the unique index on name refuses the second one).
  async createProject(p) {
    try { await this.pb.create('projects', p); return true; } catch (e) { if (e.status === 400 && e.data?.name) return false; throw e; }
  }
  async setToken(name, token_hash) { const r = await this.pb.one('projects', `name=${esc(name)}`); if (r) await this.pb.update('projects', r.id, { token_hash }); }

  async deleteProject(name) {
    const f = `project=${esc(name)}`;
    for (const col of ['aliases', 'deployments', 'files']) for (const r of await this.pb.all(col, f)) await this.pb.remove(col, r.id);
    const r = await this.pb.one('projects', `name=${esc(name)}`);
    if (r) await this.pb.remove('projects', r.id);
  }

  async addDeployment(name, d) { await this.pb.create('deployments', { project: name, did: d.id, branch: d.branch, sha: d.sha, status: d.status, manifest: d.manifest, log: d.log, rules: d.rules, created_at: d.created_at }); }
  async getDeployment(name, id) { return deployment(await this.dep(name, id)); }
  async updateDeployment(name, id, patch) { const r = await this.dep(name, id); if (r) await this.pb.update('deployments', r.id, patch); }
  async listDeployments(name, limit) { return (await this.pb.list('deployments', `project=${esc(name)}`, { sort: '-created_at', perPage: limit })).map(deployment); }

  async getAlias(label) { const r = await this.pb.one('aliases', `label=${esc(label)}`); return r && { label: r.label, project: r.project, deployment_id: r.deployment_id }; }
  async setAlias(label, project, deployment_id) {
    const r = await this.pb.one('aliases', `label=${esc(label)}`);
    if (r) await this.pb.update('aliases', r.id, { project, deployment_id }); else await this.pb.create('aliases', { label, project, deployment_id });
  }

  // Uploaded files are recorded by PocketBaseFiles.put, so there is nothing more to add per blob.
  async blobHashes(name) { return new Set((await this.pb.all('files', `project=${esc(name)}`)).map((r) => r.hash)); }
  async addBlob() {}
}

// Site files, keyed b/<project>/<hash> like the platform asks for them.
export class PocketBaseFiles {
  constructor(pb) { this.pb = pb; }
  split(key) { const [, project, hash] = key.split('/'); return [project, hash]; }
  async put(key, data) {
    const [project, hash] = this.split(key);
    const form = new FormData();
    form.set('project', project); form.set('hash', hash); form.set('file', new Blob([data]), 'f');
    try { await this.pb.create('files', form); } catch (e) { if (!(e.status === 400 && e.data?.hash)) throw e; } // same hash again: already stored
  }
  async get(key) {
    const [project, hash] = this.split(key);
    const r = await this.pb.one('files', `project=${esc(project)} && hash=${esc(hash)}`);
    if (!r) return null;
    const res = await fetch(`${this.pb.url}/api/files/files/${r.id}/${r.file}`);
    return res.ok ? { body: new Uint8Array(await res.arrayBuffer()) } : null;
  }
  async deletePrefix(prefix) { for (const r of await this.pb.all('files', `project=${esc(prefix.split('/')[1])}`)) await this.pb.remove('files', r.id); }
}
