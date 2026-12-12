// Site files in Cloud Storage (the Admin SDK's bucket is passed in). Same small interface the tests fake.
export class GcsFiles {
  constructor(bucket) { this.bucket = bucket; }
  put(key, data) { return this.bucket.file(key).save(Buffer.from(data)); }
  async get(key) {
    try { const [body] = await this.bucket.file(key).download(); return { body }; } catch (e) { if (e.code === 404) return null; throw e; }
  }
  deletePrefix(prefix) { return this.bucket.deleteFiles({ prefix, force: true }); }
}
