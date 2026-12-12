// Serves <project>.<ROOT_DOMAIN> through Vercel: DNS for the domain (and its wildcard certificate) is on Vercel, the files are on the
// hosting function. vercel.json rewrites every request for a subdomain here, and this passes it on with the original hostname.
// Env: ROOT_DOMAIN (default deluxemain.com), HOSTING_URL (the hosting Cloud Function).
export const config = { runtime: 'edge' };
const DROP = ['content-encoding', 'content-length', 'transfer-encoding', 'connection'];

export default async function handler(req) {
  const root = (process.env.ROOT_DOMAIN || 'deluxemain.com').toLowerCase();
  const host = String(req.headers.get('x-forwarded-host') || req.headers.get('host') || '').split(',')[0].trim().toLowerCase().replace(/:\d+$/, '');
  if (!host.endsWith('.' + root)) return new Response('Not found', { status: 404 });
  if (req.method !== 'GET' && req.method !== 'HEAD') return new Response('Method not allowed', { status: 405, headers: { Allow: 'GET, HEAD' } });

  const url = new URL(req.url);
  const path = url.searchParams.get('p') || '/';
  url.searchParams.delete('p');
  const upstream = (process.env.HOSTING_URL || '').replace(/\/+$/, '');
  if (!upstream) return new Response('Hosting is not connected yet.', { status: 503 });
  // Sent by us, so a visitor cannot choose which site they are shown: the function only trusts this header for hosts under ROOT_DOMAIN.
  const headers = { 'X-Site-Host': host };
  for (const h of ['if-none-match', 'accept', 'accept-language']) if (req.headers.get(h)) headers[h] = req.headers.get(h);
  const r = await fetch(upstream + (path.startsWith('/') ? path : '/' + path) + url.search, { method: req.method, headers, redirect: 'manual' }).catch(() => null);
  if (!r) return new Response('This site is unavailable right now.', { status: 502 });
  const out = new Headers(r.headers);
  DROP.forEach((h) => out.delete(h));
  return new Response(r.body, { status: r.status, headers: out });
}
