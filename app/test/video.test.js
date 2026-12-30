import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { setup, join } from './helpers.js';
import { sendReminders } from '../src/reminders.js';

let t;
before(async () => { t = await setup(); });
after(() => t.close());
beforeEach(() => t.reset());

async function room({ signed = true } = {}) {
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
  await t.post(`${deal}/accept`, { writer_name: 'Ada Obi' }, { cookie: writer });
  if (signed) await t.post(`${deal}/sign`, { signed_name: 'Bea Mensah', agreed: 'yes' }, { cookie: buyer });
  t.mail.length = 0;
  return { writer, buyer, deal };
}
const inHours = (h) => new Date(Date.now() + h * 3600000).toISOString().slice(0, 16);
const booking = () => t.env.DB.prepare('SELECT * FROM bookings').first();
const join_ = (d, cookie) => t.post(`${d.deal}/call`, {}, { cookie });

test('no video or booking before the NDA is signed', async () => {
  const d = await room({ signed: false });
  assert.equal((await join_(d, d.writer)).status, 404);
  assert.equal((await t.post(`${d.deal}/booking`, { time: inHours(48) }, { cookie: d.writer })).status, 404);
  assert.equal(t.rtk.length, 0);
});

test('both sides join the same room with their own passes', async () => {
  const d = await room();
  const first = await join_(d, d.writer);
  assert.equal(first.status, 200);
  assert.match(first.headers.get('content-security-policy'), /wss:\/\/\*\.realtime\.cloudflare\.com/);
  assert.match(await first.text(), /data-token="token-/);
  await join_(d, d.buyer);
  await join_(d, d.buyer);
  assert.equal(t.rtk.filter((r) => r.path === '/meetings').length, 1);
  assert.deepEqual(t.rtk.filter((r) => r.path.endsWith('/participants')).map((r) => r.body.name), ['Ada Obi', 'Bea Mensah']);
  assert.match(t.rtk.at(-1).path, /\/participants\/id-\d+\/token$/); // returning people get a fresh pass
  assert.doesNotMatch((await t.get(d.deal, d.writer)).headers.get('content-security-policy'), /realtime/);
});

test('outsiders cannot join, and closing removes both people', async () => {
  const d = await room();
  const eve = (await join(t, 'writer', 'eve@example.com')).cookie;
  assert.equal((await join_(d, eve)).status, 404);
  await join_(d, d.writer);
  await join_(d, d.buyer);
  await t.post(`${d.deal}/close`, {}, { cookie: d.writer });
  assert.equal(t.rtk.filter((r) => r.method === 'DELETE').length, 2);
  assert.equal((await join_(d, d.buyer)).status, 404);
});

test('a time is proposed in local time and only the other side confirms it', async () => {
  const d = await room();
  const time = inHours(48);
  assert.equal((await t.post(`${d.deal}/booking`, { time, offset: '-60' }, { cookie: d.buyer })).status, 303);
  const { at } = await booking();
  assert.equal(at, Date.parse(`${time}Z`) / 1000 - 3600); // Lagos is one hour ahead of UTC
  assert.equal((await t.post(`${d.deal}/booking/confirm`, { at }, { cookie: d.buyer })).status, 409);
  assert.equal((await t.post(`${d.deal}/booking/confirm`, { at }, { cookie: d.writer })).status, 303);
  assert.equal((await booking()).confirmed, 1);
  assert.deepEqual(t.mail.map((m) => m.to[0]), ['ada@example.com', 'bea@example.com']);
});

test('a past time is refused', async () => {
  const d = await room();
  assert.equal((await t.post(`${d.deal}/booking`, { time: inHours(-2) }, { cookie: d.buyer })).status, 400);
});

test('both are reminded once before a confirmed meeting', async () => {
  const d = await room();
  await t.post(`${d.deal}/booking`, { time: inHours(20) }, { cookie: d.buyer });
  t.mail.length = 0;
  assert.equal(await sendReminders(t.env), 0); // not confirmed yet
  await t.post(`${d.deal}/booking/confirm`, { at: (await booking()).at }, { cookie: d.writer });
  assert.equal(await sendReminders(t.env), 2);
  assert.equal(await sendReminders(t.env), 0);
});
