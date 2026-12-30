import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { setup, join } from './helpers.js';
import { sendReminders } from '../src/reminders.js';

let t;
before(async () => { t = await setup(); });
after(() => t.close());
beforeEach(() => t.reset());

const DAY = 86400;
const later = (days) => Math.floor(Date.now() / 1000) + days * DAY;
const row = () => t.env.DB.prepare('SELECT * FROM deals').first();
const to = () => t.mail.map((m) => m.to[0]);

async function requested() {
  const writer = (await join(t, 'writer', 'ada@example.com')).cookie;
  const form = new FormData();
  for (const [k, v] of Object.entries({ title: 'The Night Ferry', format: 'Feature screenplay', genre: 'Thriller', logline: 'One too many.' })) form.set(k, v);
  const story = (await t.post('/writer/stories', form, { cookie: writer })).headers.get('location');
  await t.post(`/writer${story}/publish`, { rights: 'yes' }, { cookie: writer });
  const buyer = (await join(t, 'buyer', 'bea@example.com')).cookie;
  const { id } = await t.env.DB.prepare("SELECT id FROM users WHERE email = 'bea@example.com'").first();
  await t.env.DB.batch([
    t.env.DB.prepare('INSERT INTO buyer_verifications (user_id, verified_at) VALUES (?, 1)').bind(id),
    t.env.DB.prepare("INSERT INTO buyer_applications (user_id, full_name, country, status, updated_at) VALUES (?, 'Bea Mensah', 'Ghana', 'approved', 1)").bind(id),
  ]);
  const deal = (await t.post(`${story}/request`, {}, { cookie: buyer })).headers.get('location');
  return { writer, buyer, deal };
}
async function reviewing() {
  const d = await requested();
  await t.post(`${d.deal}/accept`, { writer_name: 'Ada Obi' }, { cookie: d.writer });
  await t.post(`${d.deal}/sign`, { signed_name: 'Bea Mensah', agreed: 'yes' }, { cookie: d.buyer });
  t.mail.length = 0;
  return d;
}
const step = (d, who, name) => t.post(`${d.deal}/step`, { step: name }, { cookie: d[who] });

test('the writer is emailed once about a new request', async () => {
  const d = await requested();
  assert.deepEqual(to(), ['ada@example.com']);
  await t.post(`/stories/${(await row()).story_id}/request`, {}, { cookie: d.buyer });
  assert.equal(t.mail.length, 1);
});

test('chat opens only after the NDA is signed', async () => {
  const d = await requested();
  await t.post(`${d.deal}/accept`, { writer_name: 'Ada Obi' }, { cookie: d.writer });
  assert.equal((await t.post(`${d.deal}/messages`, { body: 'Hello' }, { cookie: d.writer })).status, 400);
  assert.equal((await t.get(`${d.deal}/messages`, d.writer)).status, 404);
});

test('messages reach the other side, escaped, with one email an hour and no text in it', async () => {
  const d = await reviewing();
  await t.post(`${d.deal}/messages`, { body: '<img src=x> secret plan' }, { cookie: d.buyer });
  await t.post(`${d.deal}/messages`, { body: 'Second' }, { cookie: d.buyer });
  const page = await (await t.get(`${d.deal}/messages`, d.writer)).text();
  assert.match(page, /&lt;img src=x&gt; secret plan/);
  assert.deepEqual(to(), ['ada@example.com']);
  assert.ok(!t.mail[0].text.includes('secret'));
});

test('outsiders and unverified buyers cannot read or write the chat', async () => {
  const d = await reviewing();
  const { cookie } = await join(t, 'writer', 'eve@example.com');
  assert.equal((await t.get(`${d.deal}/messages`, cookie)).status, 404);
  assert.equal((await t.post(`${d.deal}/messages`, { body: 'Hi' }, { cookie })).status, 404);
  await t.env.DB.prepare('DELETE FROM buyer_verifications').run();
  assert.equal((await t.get(`${d.deal}/messages`, d.buyer)).status, 404);
  assert.equal((await t.post(`${d.deal}/messages`, { body: 'Hi' }, { cookie: d.buyer })).status, 404);
});

test('the live connection refuses other websites', async () => {
  const d = await reviewing();
  assert.equal((await t.get(`${d.deal}/live`, d.buyer)).status, 403);
});

test('a deal moves through every stage, with both sides confirming', async () => {
  const d = await reviewing();
  await step(d, 'writer', 'meet');
  assert.equal((await row()).stage, 'reviewing'); // only the buyer asks to meet
  await step(d, 'buyer', 'meet');
  await step(d, 'buyer', 'met');
  await step(d, 'buyer', 'met');
  assert.equal((await row()).stage, 'meeting');
  await step(d, 'writer', 'met');
  assert.equal((await row()).stage, 'terms');
  await step(d, 'writer', 'agreed');
  assert.equal((await row()).stage, 'terms'); // no skipping
  await step(d, 'writer', 'offer');
  await step(d, 'writer', 'agreed');
  assert.equal((await row()).stage, 'offer');
  await step(d, 'buyer', 'agreed');
  assert.equal((await row()).stage, 'agreed');
  assert.match(await (await t.get(d.deal, d.writer)).text(), /Stage 7 of 7/);
});

test('a closed room keeps its history but takes no new messages', async () => {
  const d = await reviewing();
  await t.post(`${d.deal}/messages`, { body: 'Before closing' }, { cookie: d.writer });
  await t.post(`${d.deal}/close`, {}, { cookie: d.writer });
  assert.equal((await t.post(`${d.deal}/messages`, { body: 'After' }, { cookie: d.buyer })).status, 400);
  assert.match(await (await t.get(d.deal, d.buyer)).text(), /Before closing/);
  await step(d, 'buyer', 'meet');
  assert.equal((await row()).stage, 'closed');
});

test('reminders go after seven quiet days, weekly, three times at most', async () => {
  await requested();
  t.mail.length = 0;
  assert.equal(await sendReminders(t.env, later(6)), 0);
  assert.equal(await sendReminders(t.env, later(7)), 1);
  assert.deepEqual(to(), ['ada@example.com']);
  assert.match(t.mail[0].text, /https:\/\/app\.example\/deals\//);
  assert.equal(await sendReminders(t.env, later(8)), 0);
  assert.equal(await sendReminders(t.env, later(14)), 1);
  assert.equal(await sendReminders(t.env, later(21)), 1);
  assert.equal(await sendReminders(t.env, later(28)), 0);
});

test('only the side that has not confirmed is reminded', async () => {
  const d = await reviewing();
  await step(d, 'buyer', 'meet');
  await step(d, 'buyer', 'met');
  t.mail.length = 0;
  await sendReminders(t.env, later(8));
  assert.deepEqual(to(), ['ada@example.com']);
});

test('no reminders after a room is closed', async () => {
  const d = await reviewing();
  await t.post(`${d.deal}/close`, {}, { cookie: d.buyer });
  t.mail.length = 0;
  assert.equal(await sendReminders(t.env, later(30)), 0);
});
