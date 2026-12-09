import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const { encodeSite, decodeSite } = createRequire(import.meta.url)('../codec.js');
const html = '<!doctype html><title>héllo ✓</title><script>1+1</script>'.repeat(50);
const s = await encodeSite(html);
assert.match(s, /^[\w-]+$/, 'URL-safe');
assert.equal(await decodeSite(s), html);
await assert.rejects(decodeSite('not-a-site'));
console.log('codec ok');
