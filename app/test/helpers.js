import { readFileSync, readdirSync } from 'node:fs';
import { getPlatformProxy } from 'wrangler';
import app from '../src/index.js';

export const ORIGIN = 'http://localhost';
const TABLES = ['audit_log', 'admin_mfa', 'buyer_applications', 'buyer_verifications', 'stories', 'sessions', 'user_roles', 'users', 'login_tokens'];

export async function setup() {
  const proxy = await getPlatformProxy({ persist: false });
  const env = { DB: proxy.env.DB, FILES: proxy.env.FILES, TURNSTILE_SITE_KEY: 'site', TURNSTILE_SECRET: 'secret', DEV_SHOW_LINK: '1', MFA_KEY: 'test-key' };
  const dir = new URL('../migrations/', import.meta.url);
  for (const file of readdirSync(dir).sort()) {
    const sql = readFileSync(new URL(file, dir), 'utf8').replace(/^--.*$/gm, '');
    for (const statement of sql.split(';').map((s) => s.trim()).filter(Boolean)) await env.DB.prepare(statement).run();
  }
  const realFetch = globalThis.fetch;
  // Stand in for Turnstile: only the answer "human" passes.
  globalThis.fetch = async (url, init) => String(url).includes('siteverify')
    ? Response.json({ success: init.body.get('response') === 'human' })
    : realFetch(url, init);

  const get = (path, cookie) => app.request(ORIGIN + path, { headers: cookie ? { cookie } : {} }, env);
  const post = (path, fields, { cookie, origin = ORIGIN, base = ORIGIN } = {}) => {
    const multipart = fields instanceof FormData;
    return app.request(base + path, {
      method: 'POST',
      headers: { origin, ...(multipart ? {} : { 'content-type': 'application/x-www-form-urlencoded' }), ...(cookie ? { cookie } : {}) },
      body: multipart ? fields : new URLSearchParams(fields).toString(),
    }, env);
  };
  return {
    env, get, post,
    async reset() { for (const t of TABLES) await env.DB.prepare(`DELETE FROM ${t}`).run(); },
    async close() { globalThis.fetch = realFetch; await proxy.dispose(); },
  };
}

export const signupFields = (extra) => ({ email: 'ada@example.com', role: 'writer', adult: 'yes', 'cf-turnstile-response': 'human', ...extra });
export const tokenIn = (html) => html.match(/token=([0-9a-f]{64})/)?.[1];

export async function join(t, role = 'writer', email = 'ada@example.com') {
  const token = tokenIn(await (await t.post('/signup', signupFields({ role, email }))).text());
  const res = await t.post('/auth/verify', { token });
  return { token, cookie: res.headers.get('set-cookie').split(';')[0] };
}
