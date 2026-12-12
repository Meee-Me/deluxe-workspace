// Access tokens for agents (api/mcp.js): dwk_<48 hex>. Only the SHA-256 is stored, so a leaked blob never reveals a token.
//   tok/<sha256>        { uid }                      what the MCP server looks up
//   u/<uid>/tokens.json [{ id, name, created, hash }] what the owner sees and revokes
import { createHash, randomBytes } from 'node:crypto';

const MAX_TOKENS = 10;
const sha = (t) => createHash('sha256').update(t).digest('hex');
const fail = (status, error) => Object.assign(new Error(error), { status });
const read = async (store, p) => { const b = await store.get(p); return b ? JSON.parse(b.toString()) : null; };

export async function listTokens(store, uid) {
  return ((await read(store, `u/${uid}/tokens.json`)) || []).map(({ id, name, created }) => ({ id, name, created }));
}
export async function createToken(store, uid, name) {
  const all = (await read(store, `u/${uid}/tokens.json`)) || [];
  if (all.length >= MAX_TOKENS) throw fail(429, `You can have ${MAX_TOKENS} tokens. Revoke one first.`);
  const token = 'dwk_' + randomBytes(24).toString('hex'), hash = sha(token);
  const entry = { id: hash.slice(0, 8), name: name.trim().slice(0, 40) || 'My agent', created: Date.now(), hash };
  await store.put(`tok/${hash}`, Buffer.from(JSON.stringify({ uid })));
  await store.put(`u/${uid}/tokens.json`, Buffer.from(JSON.stringify([...all, entry])));
  return { token, id: entry.id, name: entry.name };
}
export async function revokeToken(store, uid, id) {
  const all = (await read(store, `u/${uid}/tokens.json`)) || [];
  const t = all.find((x) => x.id === id);
  if (!t) throw fail(404, 'No such token.');
  await store.put(`u/${uid}/tokens.json`, Buffer.from(JSON.stringify(all.filter((x) => x.id !== id))));
  await store.del([`tok/${t.hash}`]);
}
// token -> uid, or null
export async function resolveToken(store, token) {
  if (!/^dwk_[0-9a-f]{48}$/.test(token || '')) return null;
  const t = await read(store, `tok/${sha(token)}`);
  return t ? t.uid : null;
}
