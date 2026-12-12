// Deluxe Workspace code home: repos with commits, and published libraries, on any blob store:
//   store = { get(path) -> Buffer | null, put(path, Buffer), list(prefix) -> [path], del([path]) }   (api/_blob.js is Vercel Blob; tests use memory)
// Layout:  u/<uid>/index.json                      [{name, desc, created}]
//          u/<uid>/<repo>/repo.json                {head, published:[versions]}
//          u/<uid>/<repo>/o/<sha256>               file contents (shared by every commit)
//          u/<uid>/<repo>/c/<id>.json              {id, parent, message, time, files:{path:{hash,size}}}
//          lib/<name>/owner.json  lib/<name>/<version>.json  lib/<name>/o/<sha256>   a published library: immutable copies, public by URL
import { createHash } from 'node:crypto';

export const MAX_REPOS = 20, MAX_FILES = 500, MAX_BYTES = 4 * 1024 * 1024; // MAX_BYTES: Vercel's request limit is 4.5 MB
const NAME = /^[a-z0-9][a-z0-9-]{1,38}$/, VERSION = /^\d{1,4}\.\d{1,4}\.\d{1,4}$/;
export const PATH = /^(?!.*(^|\/)\.\.?(\/|$))[\w.@+-]+(\/[\w.@+-]+)*$/;
const TYPES = { js: 'text/javascript', mjs: 'text/javascript', json: 'application/json', css: 'text/css', html: 'text/html', svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', mp3: 'audio/mpeg', wav: 'audio/wav', webm: 'video/webm', mp4: 'video/mp4', md: 'text/markdown', txt: 'text/plain', wasm: 'application/wasm' };
export const typeOf = (p) => TYPES[p.split('.').pop().toLowerCase()] || 'application/octet-stream';
const sha = (b) => createHash('sha256').update(b).digest('hex');
const fail = (status, error) => Object.assign(new Error(error), { status });
const j = async (store, p) => { const b = await store.get(p); return b ? JSON.parse(b.toString()) : null; };
const w = (store, p, v) => store.put(p, Buffer.from(JSON.stringify(v)));

export class Repos {
  constructor(store, uid) { this.s = store; this.uid = uid; this.base = `u/${uid}/`; }

  async index() { return (await j(this.s, this.base + 'index.json')) || []; }

  async create(name, desc = '') {
    if (!NAME.test(name)) throw fail(400, 'Repository names are 2-39 characters: lowercase letters, numbers and dashes.');
    const idx = await this.index();
    if (idx.some((r) => r.name === name)) throw fail(409, 'You already have a repository with that name.');
    if (idx.length >= MAX_REPOS) throw fail(429, `You can have ${MAX_REPOS} repositories.`);
    idx.push({ name, desc: String(desc).slice(0, 200), created: Date.now() });
    await w(this.s, this.base + name + '/repo.json', { head: null, published: [] });
    await w(this.s, this.base + 'index.json', idx);
    return idx[idx.length - 1];
  }

  async remove(name) {
    const idx = await this.index();
    if (!idx.some((r) => r.name === name)) throw fail(404, 'No such repository.');
    await w(this.s, this.base + 'index.json', idx.filter((r) => r.name !== name));
    await this.s.del(await this.s.list(`${this.base}${name}/`));
  }

  async repo(name) {
    if (!(await this.index()).some((r) => r.name === name)) throw fail(404, 'No such repository.');
    return j(this.s, `${this.base}${name}/repo.json`);
  }

  // changes: { "src/a.js": Buffer | null (delete) }
  async commit(name, message, changes) {
    const meta = await this.repo(name);
    const old = meta.head ? (await j(this.s, `${this.base}${name}/c/${meta.head}.json`)).files : {};
    const files = { ...old };
    let bytes = 0;
    for (const [p, data] of Object.entries(changes)) {
      if (!PATH.test(p) || p.length > 200) throw fail(400, `Bad file name: ${p}`);
      if (data === null) { delete files[p]; continue; }
      bytes += data.length;
      if (bytes > MAX_BYTES) throw fail(413, 'Too much in one commit (4 MB). Commit in parts.');
      const hash = sha(data);
      await this.s.put(`${this.base}${name}/o/${hash}`, data);
      files[p] = { hash, size: data.length };
    }
    if (Object.keys(files).length > MAX_FILES) throw fail(413, `A repository holds up to ${MAX_FILES} files.`);
    if (meta.head && JSON.stringify(files) === JSON.stringify(old)) throw fail(400, 'Nothing changed.');
    const id = sha(JSON.stringify([meta.head, files, Date.now(), Math.random()])).slice(0, 10);
    await w(this.s, `${this.base}${name}/c/${id}.json`, { id, parent: meta.head, message: String(message || 'Update').slice(0, 200), time: Date.now(), files });
    await w(this.s, `${this.base}${name}/repo.json`, { ...meta, head: id });
    return { id, files: Object.keys(files).length };
  }

  async commitData(name, id) {
    const c = id && (await j(this.s, `${this.base}${name}/c/${id}.json`));
    return c || null;
  }
  async tree(name, rev) {
    const meta = await this.repo(name);
    const c = await this.commitData(name, rev || meta.head);
    return { head: meta.head, published: meta.published, commit: c && { id: c.id, message: c.message, time: c.time }, files: c ? c.files : {} };
  }
  async file(name, path, rev) {
    const t = await this.tree(name, rev);
    const f = t.files[path];
    return f ? this.s.get(`${this.base}${name}/o/${f.hash}`) : null;
  }
  async log(name, n = 20) {
    const out = [];
    for (let id = (await this.repo(name)).head; id && out.length < n;) {
      const c = await this.commitData(name, id); if (!c) break;
      out.push({ id: c.id, message: c.message, time: c.time, files: Object.keys(c.files).length }); id = c.parent;
    }
    return out;
  }

  // Publishing copies the files, so deleting or changing the repo never breaks a library people import.
  async publish(name, version) {
    if (!VERSION.test(version)) throw fail(400, 'A version looks like 1.0.0.');
    const t = await this.tree(name);
    if (!t.head) throw fail(400, 'Commit some files first.');
    const owner = await j(this.s, `lib/${name}/owner.json`);
    if (owner && owner.uid !== this.uid) throw fail(409, 'Someone else already published a library with that name.');
    if (await this.s.get(`lib/${name}/${version}.json`)) throw fail(409, `${name}@${version} is already published. Versions never change; use a new one.`);
    if (!owner) await w(this.s, `lib/${name}/owner.json`, { uid: this.uid });
    for (const f of Object.values(t.files)) await this.s.put(`lib/${name}/o/${f.hash}`, await this.s.get(`${this.base}${name}/o/${f.hash}`));
    await w(this.s, `lib/${name}/${version}.json`, { version, files: t.files, time: Date.now() });
    await w(this.s, `lib/${name}/latest.json`, { version });
    const meta = await this.repo(name);
    await w(this.s, `${this.base}${name}/repo.json`, { ...meta, published: [...meta.published, version] });
    return { name, version, url: `/lib/${name}/${version}/` };
  }
}

// Public read of a published library file: /lib/<name>/<version|latest>/<path>
export async function libFile(store, name, version, path) {
  if (!NAME.test(name) || !PATH.test(path || 'index.js')) return null;
  if (version === 'latest') version = ((await j(store, `lib/${name}/latest.json`)) || {}).version;
  if (!VERSION.test(version || '')) return null;
  const m = await j(store, `lib/${name}/${version}.json`);
  const f = m && m.files[path || 'index.js'];
  const body = f && (await store.get(`lib/${name}/o/${f.hash}`));
  return body ? { body, type: typeOf(path || 'index.js'), version } : null;
}
