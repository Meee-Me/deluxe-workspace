// The small part of the Firestore Admin SDK that functions/firestore-db.js uses, held in memory.
const exists = () => Object.assign(new Error('ALREADY_EXISTS'), { code: 6 });
const segs = (p) => p.split('/');

export class FakeFirestore {
  constructor() { this.docs = new Map(); }
  collection(path) { return new Query(this, path); }
  async recursiveDelete(ref) { for (const k of [...this.docs.keys()]) if (k === ref.path || k.startsWith(ref.path + '/')) this.docs.delete(k); }
}
class Doc {
  constructor(fs, path) { this.fs = fs; this.path = path; this.id = segs(path).pop(); }
  collection(name) { return new Query(this.fs, `${this.path}/${name}`); }
  get ref() { return this; }
  data() { return structuredClone(this.fs.docs.get(this.path)); }
  get exists() { return this.fs.docs.has(this.path); }
  async get() { return this; }
  async set(v) { this.fs.docs.set(this.path, structuredClone(v)); }
  async create(v) { if (this.exists) throw exists(); return this.set(v); }
  async update(v) { if (!this.exists) throw Object.assign(new Error('NOT_FOUND'), { code: 5 }); this.fs.docs.set(this.path, { ...this.fs.docs.get(this.path), ...structuredClone(v) }); }
  async delete() { this.fs.docs.delete(this.path); }
}
class Query {
  constructor(fs, path, f = [], order = null, max = Infinity) { Object.assign(this, { fs, path, f, order, max }); }
  doc(id) { return new Doc(this.fs, `${this.path}/${id}`); }
  where(field, op, value) { if (op !== '==') throw new Error('only =='); return new Query(this.fs, this.path, [...this.f, [field, value]], this.order, this.max); }
  orderBy(field, dir = 'asc') { return new Query(this.fs, this.path, this.f, [field, dir], this.max); }
  limit(n) { return new Query(this.fs, this.path, this.f, this.order, n); }
  all() { return [...this.fs.docs.keys()].filter((k) => k.startsWith(this.path + '/') && segs(k).length === segs(this.path).length + 1).map((k) => new Doc(this.fs, k)); }
  async get() {
    let docs = this.all().filter((d) => this.f.every(([field, v]) => d.data()[field] === v));
    if (this.order) { const [field, dir] = this.order; docs.sort((a, b) => (a.data()[field] > b.data()[field] ? 1 : -1) * (dir === 'desc' ? -1 : 1)); }
    docs = docs.slice(0, this.max);
    return { docs, empty: !docs.length, size: docs.length };
  }
  async listDocuments() { return this.all(); }
}

export class FakeFiles {
  constructor() { this.m = new Map(); }
  async put(key, data) { this.m.set(key, new Uint8Array(data)); }
  async get(key) { return this.m.has(key) ? { body: this.m.get(key) } : null; }
  async deletePrefix(prefix) { for (const k of [...this.m.keys()]) if (k.startsWith(prefix)) this.m.delete(k); }
}
