import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { setup, join } from './helpers.js';
import * as gigs from '../src/gigs.js';
import * as payouts from '../src/payouts.js';
import { plan, owed, settle } from '../src/gig-stages.js';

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

const upload = async (cookie) => {
  const form = new FormData();
  form.set('script', new File(['%PDF-1.4 work'], 'work.pdf', { type: 'application/pdf' }));
  return t.post(`/gigs/${(await gig()).id}/deliver`, form, { cookie, multipart: true });
};
const stageRows = async () => (await q('SELECT * FROM gig_stages ORDER BY n').all()).results;
async function agreed() {
  const w = await writer('amy@example.com');
  const client = await post();
  await act(client, 'pay');
  await act(client, 'invite', { writer: await uid('amy@example.com') });
  await act(w, 'sign', { signed_name: 'Amy', agreed: 'yes' });
  await act(client, 'sign', { signed_name: 'Cleo', agreed: 'yes' });
  return { w, client };
}

test('stages add up: client pays the price once, writer gets 85%', () => {
  for (const budget_cents of [2000, 9999, 12000, 100001]) {
    const stages = plan({ budget_cents, fee_cents: 1000 });
    assert.equal(stages.reduce((a, s) => a + s.price_cents, 0), budget_cents - 1000);
    assert.equal(stages.reduce((a, s) => a + s.writer_cents, 0), Math.floor(budget_cents * 0.85));
    let held = 1000;
    for (const s of stages) { held += s.price_cents; held -= s.writer_cents; assert.ok(held >= 0, `short at ${budget_cents}`); }
  }
});

test('pay, deliver, ask changes, approve, stage by stage, then owed and rated', async () => {
  const { w, client } = await agreed();
  assert.equal((await upload(w)).status, 409);
  assert.equal((await act(w, 'fund')).status, 404);
  for (let n = 0; n < 3; n++) {
    assert.equal((await act(client, 'fund')).status, 303);
    assert.equal((await upload(w)).status, 303);
    if (n === 0) {
      await act(client, 'changes', { note: 'More of the father' });
      assert.match(await (await view(w)).text(), /More of the father/);
      await upload(w);
    }
    assert.equal((await act(w, 'approve')).status, 404);
    assert.equal((await act(client, 'approve')).status, 303);
  }
  assert.match(await (await view(client)).text(), /Completed/);
  const { id } = await gig();
  assert.equal((await t.get(`/gigs/${id}/stages/1/file`, client)).status, 200);
  const stranger = (await join(t, 'writer', 'eve@example.com')).cookie;
  assert.equal((await t.get(`/gigs/${id}/stages/1/file`, stranger)).status, 404);
  const due = await owed(t.env);
  assert.equal(due.reduce((a, s) => a + s.reader_cents, 0), 8500);
  assert.equal(await payouts.record(t.env, 'staff', 'paid_stage', due[0].id, 'T-1'), null);
  assert.ok(await payouts.record(t.env, 'staff', 'paid_stage', due[0].id, 'T-2'));
  assert.equal((await act(client, 'rate', { rating: '5' })).status, 303);
});

test('a problem holds payouts; ending refunds the unapproved stage', async () => {
  const { w, client } = await agreed();
  await act(client, 'fund');
  await upload(w);
  await act(client, 'approve');
  await act(client, 'fund');
  await act(w, 'problem', { problem: 'Client has gone quiet' });
  assert.equal((await owed(t.env)).length, 0);
  assert.ok(await settle(t.env, await uid('amy@example.com'), (await gig()).id, 'end', 'http://localhost'));
  assert.equal(await settle(t.env, 'staff', (await gig()).id, 'end', 'http://localhost'), null);
  assert.deepEqual((await stageRows()).map((s) => s.status), ['approved', 'refunded', 'awaiting_payment']);
  assert.equal((await gig()).status, 'cancelled');
  assert.equal((await owed(t.env)).length, 1);
});

test('roles can be added, but never admin', async () => {
  const { cookie } = await join(t, 'viewer', 'vic@example.com');
  await t.post('/account/roles', { role: 'admin' }, { cookie });
  await t.post('/account/roles', { role: 'writer' }, { cookie });
  const roles = (await q('SELECT role FROM user_roles ORDER BY role').all()).results.map((r) => r.role);
  assert.deepEqual(roles, ['viewer', 'writer']);
  assert.equal((await t.get('/gigs/profile', cookie)).status, 200);
});
