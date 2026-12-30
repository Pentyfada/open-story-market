import { readFileSync, readdirSync } from 'node:fs';
import { getPlatformProxy } from 'wrangler';
import app from '../src/index.js';

export const ORIGIN = 'http://localhost';
const TABLES = ['event_room_people', 'event_rooms', 'event_state', 'event_passes', 'scores', 'judges', 'event_entries', 'reports', 'alerts', 'ai_checks', 'premium_passes', 'gig_stages', 'gig_signatures', 'gig_declines', 'gigs', 'gig_profiles', 'refunds', 'payout_accounts', 'orders', 'reader_agreements', 'readers', 'outbox', 'story_updates', 'follows', 'votes', 'winners', 'search_counts', 'bookings', 'call_participants', 'call_rooms', 'messages', 'view_log', 'nda_signatures', 'deals', 'id_checks', 'audit_log', 'admin_mfa', 'buyer_applications', 'buyer_verifications', 'stories', 'sessions', 'user_roles', 'users', 'login_tokens'];

export async function setup() {
  const proxy = await getPlatformProxy({ persist: false });
  const env = { DB: proxy.env.DB, FILES: proxy.env.FILES, TURNSTILE_SITE_KEY: 'site', TURNSTILE_SECRET: 'secret', DEV_SHOW_LINK: '1', MFA_KEY: 'test-key', DIDIT_API_KEY: 'didit-key', DIDIT_WORKFLOW_ID: 'flow-1', DIDIT_WEBHOOK_SECRET: 'hook-secret', RESEND_API_KEY: 'mail-key', APP_URL: 'https://app.example', CF_ACCOUNT_ID: 'acct', RTK_APP_ID: 'app', RTK_API_TOKEN: 'rtk-key', RTK_PRESET: 'group_call_participant' };
  const rtk = [];
  let rtkIds = 0;
  const mail = [];
  const didit = fakeDidit();
  const dir = new URL('../migrations/', import.meta.url);
  for (const file of readdirSync(dir).sort()) {
    const sql = readFileSync(new URL(file, dir), 'utf8').replace(/^--.*$/gm, '');
    for (const statement of sql.split(';').map((s) => s.trim()).filter(Boolean)) await env.DB.prepare(statement).run();
  }
  const realFetch = globalThis.fetch;
  // Stand in for Turnstile: only the answer "human" passes.
  const video = (url, init) => {
    const path = url.split('/realtime/kit/app')[1];
    rtk.push({ method: init.method, path, body: init.body && JSON.parse(init.body) });
    const id = `id-${++rtkIds}`;
    return Response.json({ success: true, data: { id, token: `token-${id}` } });
  };
  globalThis.fetch = async (url, init) => String(url).startsWith('https://api.cloudflare.com/client/v4/accounts/acct/realtime/')
    ? video(String(url), init)
    : String(url).startsWith('https://api.resend.com/')
    ? (mail.push(JSON.parse(init.body)), Response.json({ id: 'sent' }))
    : String(url).includes('siteverify')
    ? Response.json({ success: init.body.get('response') === 'human' })
    : String(url).startsWith('https://verification.didit.me/') ? didit.handle(String(url), init) : realFetch(url, init);

  const get = (path, cookie, headers = {}) => app.request(ORIGIN + path, { headers: { ...headers, ...(cookie ? { cookie } : {}) } }, env);
  const post = (path, fields, { cookie, origin = ORIGIN, base = ORIGIN } = {}) => {
    const multipart = fields instanceof FormData;
    return app.request(base + path, {
      method: 'POST',
      headers: { origin, ...(multipart ? {} : { 'content-type': 'application/x-www-form-urlencoded' }), ...(cookie ? { cookie } : {}) },
      body: multipart ? fields : new URLSearchParams(fields).toString(),
    }, env);
  };
  return {
    env, get, post, didit, mail, rtk,
    hook: (path, body, headers) => app.request(ORIGIN + path, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) }, env),
    async reset() { didit.clear(); mail.length = 0; rtk.length = 0; for (const t of TABLES) await env.DB.prepare(`DELETE FROM ${t}`).run(); },
    async close() { globalThis.fetch = realFetch; await proxy.dispose(); },
  };
}

// Stands in for the ID service. Tests set the result it reports.
function fakeDidit() {
  const sessions = new Map();
  let count = 0;
  return {
    sessions,
    clear: () => { sessions.clear(); },
    set(userId, status, name = 'BEA BUYER') {
      for (const s of sessions.values()) if (s.vendor_data === userId) Object.assign(s, { status, id_verifications: [{ full_name: name }] });
    },
    handle(url, init) {
      if (init.headers['x-api-key'] !== 'didit-key') return new Response('no', { status: 401 });
      if (url.endsWith('/v3/session/')) {
        const { vendor_data } = JSON.parse(init.body);
        const open = [...sessions.values()].find((s) => s.vendor_data === vendor_data && ['Not Started', 'In Progress'].includes(s.status));
        const s = open ?? { session_id: `s-${++count}`, vendor_data, status: 'Not Started' };
        sessions.set(s.session_id, s);
        return Response.json({ ...s, url: `https://verify.didit.me/session/${s.session_id}` }, { status: 201 });
      }
      const s = sessions.get(url.split('/').at(-3));
      return s ? Response.json(s) : new Response('none', { status: 404 });
    },
  };
}

export const signupFields = (extra) => ({ email: 'ada@example.com', role: 'writer', adult: 'yes', 'cf-turnstile-response': 'human', ...extra });
export const tokenIn = (html) => html.match(/token=([0-9a-f]{64})/)?.[1];

export async function join(t, role = 'writer', email = 'ada@example.com') {
  const token = tokenIn(await (await t.post('/signup', signupFields({ role, email }))).text());
  const res = await t.post('/auth/verify', { token });
  return { token, cookie: res.headers.get('set-cookie').split(';')[0] };
}
