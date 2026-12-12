// Starts a real PocketBase (the binary named by PB_BIN) on a temp folder with this repo's migration. Returns null when PB_BIN is not set.
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PocketBase } from '../server/pocketbase.js';

export async function startPb(port = 8391) {
  const bin = process.env.PB_BIN;
  if (!bin) return null;
  const dir = mkdtempSync(join(tmpdir(), 'pb-'));
  const flags = ['--dir', dir, '--migrationsDir', new URL('../server/pb_migrations', import.meta.url).pathname];
  execFileSync(bin, ['superuser', 'upsert', 'test@example.com', 'test-password-123', ...flags], { stdio: 'ignore' });
  const child = spawn(bin, ['serve', `--http=127.0.0.1:${port}`, ...flags], { stdio: 'ignore' });
  const url = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 50; i++) { if (await fetch(`${url}/api/health`).then((r) => r.ok, () => false)) break; await new Promise((r) => setTimeout(r, 200)); }
  return { pb: new PocketBase(url, 'test@example.com', 'test-password-123'), stop() { child.kill(); rmSync(dir, { recursive: true, force: true }); } };
}
