// The repo store on Vercel Blob. Needs a PRIVATE Blob store connected to this project (it sets BLOB_READ_WRITE_TOKEN).
import { put, get, list, del } from '@vercel/blob';

const missing = (e) => /not.?found/i.test(`${e && e.name} ${e && e.message}`);
export const blobStore = {
  async get(path) {
    try {
      const r = await get(path, { access: 'private', useCache: false }); // no cache: a commit must be readable at once
      return r && r.statusCode === 200 ? Buffer.from(await new Response(r.stream).arrayBuffer()) : null;
    } catch (e) { if (missing(e)) return null; throw e; }
  },
  async put(path, data) { await put(path, data, { access: 'private', allowOverwrite: true, addRandomSuffix: false }); },
  async list(prefix) {
    const out = [];
    for (let cursor; ;) {
      const r = await list({ prefix, cursor, limit: 1000 });
      out.push(...r.blobs.map((b) => b.pathname));
      if (!r.hasMore) return out;
      cursor = r.cursor;
    }
  },
  async del(paths) { for (let i = 0; i < paths.length; i += 100) await del(paths.slice(i, i + 100)); },
};
