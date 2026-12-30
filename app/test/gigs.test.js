import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { setup, join } from './helpers.js';
import * as gigs from '../src/gigs.js';

let t;
before(async () => { t = await setup(); t.env.PAYMENTS = 'simulated'; });
after(() => t.close());
beforeEach(() => { t.env.PAYMENTS = 'simulated'; return t.reset(); });

const q = (sql, ...v) => t.env.DB.prepare(sql).bind(...v);
const gig = () => q('SELECT * FROM gigs').first();
const uid = async (email) => (await q('SELECT id FROM users WHERE email = ?', email).first()).id;
const act = async (cookie, action, fields = {}) => t.post(`/gigs/${(await gig()).id}/${action}`, fields, { cookie });
const view = async (cookie) => t.get(`/gigs/${(await gig()).id}`, cookie);
const soon = () => new Date(Date.now() + 30 * 86400e3).toISOString().slice(0, 10);
const brief = (extra) => ({ format: 'Short film', genre: 'Drama', language: 'English', pitch: 'A baker finds a map.', details: 'THE SECRET ENDING', budget: '100', deadline: soon(), not_california: 'yes', ...extra });
const profile = (name, extra) => ({ name, bio: 'I write shorts.', languages: 'English, Yoruba', 'format:Short film': 'yes', 'genre:Drama': 'yes', min_budget: '50', min_days: '7', available: 'yes', not_california: 'yes', ...extra });
async function writer(email, extra) {
  const { cookie } = await join(t, 'writer', email);
  await t.post('/gigs/profile', profile(email.split('@')[0], extra), { cookie });
  return cookie;
}
async function post(extra) {
  const { cookie } = await join(t, 'viewer', 'cleo@example.com');
  await t.post('/gigs', brief(extra), { cookie });
  return cookie;
}
const names = async () => (await gigs.matches(t.env.DB, await gig())).map((p) => p.name);

test('closed without payment settings, or with live money', async () => {
  const { cookie } = await join(t, 'viewer', 'cleo@example.com');
  t.env.PAYMENTS = '';
  assert.equal((await t.get('/gigs', cookie)).status, 404);
  Object.assign(t.env, { PAYMENTS: 'live', FLW_SECRET_KEY: 'FLWSECK-x', FLW_SECRET_HASH: 'h', PAYOUT_KEY: 'k' });
  assert.equal((await t.get('/gigs', cookie)).status, 404);
});

test('California is refused', async () => {
  assert.equal(gigs.inCalifornia({ country: 'US', regionCode: 'CA' }), true);
  assert.equal(gigs.inCalifornia({ country: 'CA', regionCode: 'ON' }), false);
  const { cookie } = await join(t, 'viewer', 'cleo@example.com');
  assert.equal((await t.post('/gigs', brief({ not_california: '' }), { cookie })).status, 400);
});

test('matching needs format, language, budget and deadline, ranks genre first and stops at three', async () => {
  await writer('other@example.com', { 'genre:Drama': '', 'genre:Comedy': 'yes' });
  for (const n of ['amy', 'ben', 'cat']) await writer(`${n}@example.com`);
  await writer('dear@example.com', { min_budget: '500' });
  await writer('slow@example.com', { min_days: '90' });
  await writer('away@example.com', { available: '' });
  await writer('french@example.com', { languages: 'French' });
  await post();
  assert.deepEqual((await names()).sort(), ['amy', 'ben', 'cat']);
  await q("DELETE FROM gig_profiles WHERE name IN ('amy','ben','cat')").run();
  assert.deepEqual(await names(), ['other']);
});

test('fee, choose, both sign, and only then does the writer see the full idea', async () => {
  const w = await writer('amy@example.com');
  const client = await post();
  assert.ok(!(await (await view(client)).text()).includes('Your matches'));
  assert.equal((await act(client, 'pay')).status, 303);
  assert.equal((await view(w)).status, 404);
  assert.equal((await act(client, 'invite', { writer: await uid('amy@example.com') })).status, 303);
  assert.ok(!(await (await view(w)).text()).includes('SECRET ENDING'));
  assert.equal((await act(client, 'sign', { signed_name: 'Cleo', agreed: 'yes' })).status, 400);
  assert.equal((await act(w, 'sign', { signed_name: 'Amy', agreed: 'yes' })).status, 303);
  assert.ok(!(await (await view(w)).text()).includes('SECRET ENDING'));
  assert.equal((await act(client, 'sign', { signed_name: 'Cleo', agreed: 'yes' })).status, 303);
  assert.equal((await gig()).status, 'active');
  assert.ok((await (await view(w)).text()).includes('SECRET ENDING'));
  assert.equal((await act(client, 'cancel')).status, 409);
});

test('no writer, or every writer declining, ends the brief', async () => {
  const client = await post();
  await act(client, 'pay');
  assert.equal((await gig()).status, 'no_match');
  await t.reset();
  const w = await writer('amy@example.com');
  const c2 = await post();
  await act(c2, 'pay');
  await act(c2, 'invite', { writer: await uid('amy@example.com') });
  assert.equal((await act(w, 'decline')).status, 303);
  assert.equal((await gig()).status, 'no_match');
  assert.equal((await view(w)).status, 404);
});

test('cancelling after paying leaves the fee for staff', async () => {
  await writer('amy@example.com');
  const client = await post();
  await act(client, 'pay');
  await act(client, 'cancel');
  assert.equal((await gigs.feesToDecide(t.env.DB)).length, 1);
  assert.equal(await gigs.decideFee(t.env, 'staff', (await gig()).id, 'keep'), null);
  assert.equal((await gigs.feesToDecide(t.env.DB)).length, 0);
});
