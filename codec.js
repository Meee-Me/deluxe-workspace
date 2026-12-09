// A site <-> a URL-safe string (gzip + base64url), so a share link carries the whole site.
async function pipe(bytes, stream) {
  return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer());
}
async function encodeSite(html) {
  const z = await pipe(new TextEncoder().encode(html), new CompressionStream('gzip'));
  let s = ''; for (const b of z) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
async function decodeSite(str) {
  const bin = atob(str.replace(/-/g, '+').replace(/_/g, '/'));
  const z = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  return new TextDecoder().decode(await pipe(z, new DecompressionStream('gzip')));
}
if (typeof module !== 'undefined') module.exports = { encodeSite, decodeSite };
