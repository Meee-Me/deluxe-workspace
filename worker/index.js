// Deluxe Workspace hosting, on Cloudflare: one Durable Object (SQLite) for projects/deployments/aliases,
// R2 (FILES) for the files. Dashboard and build calls go to /api/..., and every <name>.<ROOT_DOMAIN> is a site.
import { DurableObject } from 'cloudflare:workers';
import { PlatformCore } from './platform.js';

export class Platform extends DurableObject {
  constructor(state, env) {
    super(state, env);
    // "Whose Deluxe key is this?" is asked of Deluxe Main, the same way Deluxe Drive does.
    const verify = async (header) => {
      const r = await fetch(`${env.MAIN_SITE || 'https://deluxe-main.vercel.app'}/api/auth/me`, { headers: { Authorization: header } }).catch(() => null);
      return r && r.ok ? (await r.json()).user : null;
    };
    this.core = new PlatformCore(state.storage.sql, env, { verify });
  }
  fetch(request) { return this.core.handle(request); }
}

export default {
  fetch(request, env) {
    return env.PLATFORM.get(env.PLATFORM.idFromName('platform')).fetch(request);
  },
};
