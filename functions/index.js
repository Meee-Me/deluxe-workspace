// Deluxe Workspace hosting as one Firebase Cloud Function (2nd gen): the API the dashboard and the build call, and the sites themselves.
// Data in Firestore, files in Cloud Storage. Config in functions/.env (ROOT_DOMAIN, MAIN_SITE). No secrets: the function uses its own service account.
import { onRequest } from 'firebase-functions/v2/https';
import { initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { getStorage } from 'firebase-admin/storage';
import { PlatformCore } from './platform.js';
import { FirestoreDb } from './firestore-db.js';
import { GcsFiles } from './gcs-files.js';

initializeApp();
let core;
const get = () => core || (core = new PlatformCore(new FirestoreDb(getFirestore()), new GcsFiles(getStorage().bucket()), process.env, {
  // "Whose Deluxe key is this?" is asked of Deluxe Main, the same way Deluxe Drive does.
  verify: async (header) => {
    const r = await fetch(`${process.env.MAIN_SITE || 'https://deluxe-main.vercel.app'}/api/auth/me`, { headers: { Authorization: header } }).catch(() => null);
    return r && r.ok ? (await r.json()).user : null;
  },
}));

// maxInstances caps the bill; the 32 MB request limit of Cloud Run fits the 25 MB file limit.
export const platform = onRequest({ region: 'us-central1', memory: '512MiB', timeoutSeconds: 60, maxInstances: 10, invoker: 'public' }, async (req, res) => {
  const headers = new Headers();
  for (const [k, v] of Object.entries(req.headers)) if (typeof v === 'string' && !['host', 'content-length', 'connection'].includes(k)) headers.set(k, v);
  const body = req.method === 'GET' || req.method === 'HEAD' ? undefined : req.rawBody;
  const r = await get().handle(new Request(`https://${req.get('host')}${req.originalUrl}`, { method: req.method, headers, body }));
  res.status(r.status);
  r.headers.forEach((v, k) => res.setHeader(k, v));
  res.send(Buffer.from(await r.arrayBuffer()));
});
