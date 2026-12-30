import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { getPlatformProxy } from 'wrangler';
import app from '../src/index.js';

const ORIGIN = 'http://localhost';
let proxy, env;
const realFetch = globalThis.fetch;

before(async () => {
  proxy = await getPlatformProxy({ persist: false });
  env = { DB: proxy.env.DB, TURNSTILE_SITE_KEY: 'site', TURNSTILE_SECRET: 'secret', DEV_SHOW_LINK: '1' };
  const sql = readFileSync(new URL('../migrations/0001_accounts.sql', import.meta.url), 'utf8');
  for (const statement of sql.split(';').map((s) => s.trim()).filter(Boolean)) await env.DB.prepare(statement).run();
  // Stand in for Turnstile: only the answer "human" passes.
  globalThis.fetch = async (url, init) => String(url).includes('siteverify')
    ? Response.json({ success: init.body.get('response') === 'human' })
    : realFetch(url, init);
});
after(async () => { globalThis.fetch = realFetch; await proxy.dispose(); });
beforeEach(async () => {
  for (const t of ['sessions', 'user_roles', 'users', 'login_tokens']) await env.DB.prepare(`DELETE FROM ${t}`).run();
});

const get = (path, cookie) => app.request(ORIGIN + path, { headers: cookie ? { cookie } : {} }, env);
const post = (path, fields, { cookie, origin = ORIGIN, useEnv = env, base = ORIGIN } = {}) =>
  app.request(base + path, {
    method: 'POST',
    headers: { origin, 'content-type': 'application/x-www-form-urlencoded', ...(cookie ? { cookie } : {}) },
    body: new URLSearchParams(fields).toString(),
  }, useEnv);

const signupFields = (extra) => ({ email: 'ada@example.com', role: 'writer', adult: 'yes', 'cf-turnstile-response': 'human', ...extra });
const tokenIn = (html) => html.match(/token=([0-9a-f]{64})/)?.[1];

async function join(role = 'writer', email = 'ada@example.com') {
  const token = tokenIn(await (await post('/signup', signupFields({ role, email }))).text());
  const res = await post('/auth/verify', { token });
  return { token, cookie: res.headers.get('set-cookie').split(';')[0] };
}

test('a new writer can sign up and reach only the writer area', async () => {
  const { cookie } = await join('writer');
  assert.equal((await get('/writer', cookie)).status, 200);
  assert.equal((await get('/buyer', cookie)).status, 403);
  assert.equal((await get('/admin', cookie)).status, 403);
});

test('signed-out visitors are sent to sign in', async () => {
  for (const path of ['/account', '/writer', '/buyer', '/viewer', '/admin']) {
    const res = await get(path);
    assert.equal(res.status, 302, path);
    assert.equal(res.headers.get('location'), '/signin');
  }
});

test('nobody can sign up as admin', async () => {
  assert.equal((await post('/signup', signupFields({ role: 'admin' }))).status, 400);
});

test('age box and bot check are both required', async () => {
  assert.equal((await post('/signup', signupFields({ adult: '' }))).status, 400);
  assert.equal((await post('/signup', signupFields({ 'cf-turnstile-response': 'robot' }))).status, 400);
});

test('a sign-in link works only once', async () => {
  const { token } = await join();
  assert.equal((await post('/auth/verify', { token })).status, 400);
});

test('an expired link is refused', async () => {
  const token = tokenIn(await (await post('/signup', signupFields())).text());
  await env.DB.prepare('UPDATE login_tokens SET expires_at = 0').run();
  assert.equal((await post('/auth/verify', { token })).status, 400);
});

test('one address can ask for only three links in 15 minutes', async () => {
  for (let i = 0; i < 5; i++) await post('/signup', signupFields());
  const { n } = await env.DB.prepare('SELECT COUNT(*) AS n FROM login_tokens').first();
  assert.equal(n, 3);
});

test('signing up again does not add a role to an existing account', async () => {
  await join('writer');
  const { cookie } = await join('buyer');
  assert.equal((await get('/buyer', cookie)).status, 403);
});

test('sign-in does not reveal or create unknown accounts', async () => {
  const res = await post('/signin', { email: 'nobody@example.com', 'cf-turnstile-response': 'human' });
  assert.equal(res.status, 200);
  assert.equal(tokenIn(await res.text()), undefined);
});

test('forms posted from another website are refused', async () => {
  assert.equal((await post('/signup', signupFields(), { origin: 'https://evil.example' })).status, 403);
});

test('the test-mode link never shows on a live address', async () => {
  const base = 'https://app.example.com';
  const res = await post('/signup', signupFields(), { base, origin: base });
  assert.equal(res.status, 503); // no email service configured, so it fails instead of showing the link
  assert.equal(tokenIn(await res.text()), undefined);
});

test('signing out ends the session', async () => {
  const { cookie } = await join();
  await post('/logout', {}, { cookie });
  assert.equal((await get('/writer', cookie)).status, 302);
});
