// Public, read-only: a published library's files at /lib/<name>/<version|latest>/<path> (vercel.json rewrites here), so
//   import { x } from 'https://<this site>/lib/cool-lib/1.0.0/index.js'   works in any page, including the video editor.
import { libFile } from './_repo.js';
import { blobStore } from './_blob.js';

export function makeLib(store) {
  return async function handler(req, res) {
    res.setHeader('Access-Control-Allow-Origin', '*');
    if (req.method !== 'GET' && req.method !== 'HEAD') return res.status(405).end();
    const { name, v, p } = req.query;
    const f = await libFile(store, String(name || ''), String(v || ''), String(p || 'index.js')).catch(() => null);
    if (!f) return res.status(404).json({ error: 'No such library file.' });
    res.setHeader('Content-Type', f.type);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', 'sandbox'); // a library's .html or .svg must never run as a page on this site
    // a pinned version never changes; "latest" does
    res.setHeader('Cache-Control', v === 'latest' ? 'public, max-age=60' : 'public, max-age=31536000, immutable');
    return res.status(200).send(f.body);
  };
}
export default makeLib(blobStore);
