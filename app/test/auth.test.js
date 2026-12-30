import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { setup, signupFields, tokenIn, join as joinWith } from './helpers.js';

let t, env, get, post;
const join = (role, email) => joinWith(t, role, email);
before(async () => { t = await setup(); ({ env, get, post } = t); });
after(() => t.close());
beforeEach(() => t.reset());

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

test('the test-mode link never shows on a live address', async (ctx) => {
  const key = t.env.RESEND_API_KEY;
  delete t.env.RESEND_API_KEY; // email not set up
  ctx.after(() => { t.env.RESEND_API_KEY = key; });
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

test('pages let browsers send an Origin header with our own forms', async () => {
  const res = await t.get('/signin');
  assert.equal(res.headers.get('referrer-policy'), 'same-origin');
});
