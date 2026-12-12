// The dashboard's way to the hosting function (a Firebase Cloud Function). vercel.json rewrites /platform/api/... here, so the browser
// stays on one origin and the function's address lives in one place: the HOSTING_URL environment variable.
export const config = { runtime: 'edge' };
const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });

export default async function handler(req) {
  const upstream = (process.env.HOSTING_URL || '').replace(/\/+$/, '');
  if (!upstream) return json(503, { error: 'Hosting is not connected yet: set HOSTING_URL on this Vercel project to the hosting function address.' });
  const url = new URL(req.url);
  if (url.searchParams.get('config')) return json(200, { deployUrl: upstream }); // what the GitHub workflow deploys to
  const path = url.searchParams.get('p') || '';
  if (!/^\/api\/[\w/.-]*$/.test(path) || path.includes('..')) return json(404, { error: 'Not found.' });
  url.searchParams.delete('p');
  const headers = {};
  for (const h of ['authorization', 'content-type']) if (req.headers.get(h)) headers[h] = req.headers.get(h);
  const r = await fetch(upstream + path + url.search, { method: req.method, headers, body: req.method === 'GET' || req.method === 'HEAD' ? undefined : await req.text() }).catch(() => null);
  if (!r) return json(502, { error: 'Could not reach hosting. Try again.' });
  return new Response(r.body, { status: r.status, headers: { 'Content-Type': r.headers.get('content-type') || 'application/json', 'Cache-Control': 'no-store' } });
}
