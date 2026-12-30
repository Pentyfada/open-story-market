import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { setup, join } from './helpers.js';
import * as readers from '../src/readers.js';
import { AREAS, PARTS } from '../src/report-template.js';

let t;
before(async () => { t = await setup(); });
after(() => t.close());
beforeEach(() => t.reset());

const application = (extra = {}) => ({ name: 'Ren Reader', experience: 'Six years of script notes.', languages: 'English', 'genre:Drama': 'yes', sample_one: 'a'.repeat(150), sample_two: 'b'.repeat(150), ...extra });
const report = () => Object.fromEntries([
  ...PARTS.map(([key]) => [key, 'A thoughtful answer.']),
  ...AREAS.flatMap((_, i) => [[`score${i}`, '3'], [`comment${i}`, 'Fine.']]),
  ['verdict', 'Needs more work'],
]);
const row = () => t.env.DB.prepare('SELECT * FROM readers').first();
const reader = async (extra) => {
  const { cookie } = await join(t, 'viewer', 'ren@example.com');
  const res = await t.post('/reader/apply', application(extra), { cookie });
  return { cookie, res };
};
const staff = (action, extra) => row().then((r) => readers.decide(t.env, 'staff', r.user_id, action, extra, 'http://localhost'));
const sign = (cookie, name = 'Ren Reader') => t.post('/reader/sign', { signed_name: name, agreed: 'yes' }, { cookie });
const listed = async () => (await (await t.get('/readers')).text()).includes('Ren Reader');

test('contact details are refused in public fields', async () => {
  for (const extra of [{ experience: 'Email me: ren@mail.com' }, { experience: 'See rennotes.com' }, { experience: 'Call +234 801 234 5678' }]) {
    t.env.DB.prepare('DELETE FROM users').run();
    assert.equal((await reader(extra)).res.status, 400, JSON.stringify(extra));
  }
});

test('a reader is public only after test, scores and signature', async () => {
  const { cookie } = await reader();
  assert.equal((await t.post('/reader/test', report(), { cookie })).status, 409);
  assert.equal(await listed(), false);
  assert.equal(await staff('test'), null);
  assert.match(await (await t.get('/reader', cookie)).text(), /THE LAST STALL/);
  assert.equal((await t.post('/reader/test', { ...report(), score0: '9' }, { cookie })).status, 400);
  assert.equal((await t.post('/reader/test', report(), { cookie })).status, 303);
  assert.ok(await staff('offer', { scores: [4, 4, 0, 4] }));
  assert.equal(await staff('offer', { scores: [4, 4, 5, 4] }), null);
  assert.equal(await listed(), false);
  assert.equal((await sign(cookie, 'Someone Else')).status, 400);
  assert.equal((await sign(cookie)).status, 303);
  assert.equal(await listed(), true);
  const page = await (await t.get(`/readers/${(await row()).slug}`)).text();
  assert.ok(!page.includes('ren@example.com') && !page.includes('aaaa'));
});

test('staff cannot skip the test, and a paused reader disappears', async () => {
  const { cookie } = await reader();
  assert.ok(await staff('offer', { scores: [5, 5, 5, 5] }));
  await staff('test');
  await t.post('/reader/test', report(), { cookie });
  await staff('offer', { scores: [5, 5, 5, 5] });
  await sign(cookie);
  await staff('suspend', { note: 'Complaint under review' });
  assert.equal(await listed(), false);
  assert.equal((await sign(cookie)).status, 400);
});

test('a declined applicant sees why and can apply again', async () => {
  const { cookie } = await reader();
  await staff('decline', { note: 'Samples too short' });
  assert.match(await (await t.get('/reader', cookie)).text(), /Samples too short/);
  assert.equal((await t.post('/reader/apply', application(), { cookie })).status, 303);
  assert.equal((await row()).status, 'applied');
});

test('only an admin with a code can decide, and never on themselves', async () => {
  const { cookie } = await reader();
  const { user_id } = await row();
  assert.equal((await t.post(`/admin/readers/${user_id}`, { action: 'test' }, { cookie })).status, 403);
  assert.ok(await readers.decide(t.env, user_id, user_id, 'test', {}, 'http://localhost'));
});
