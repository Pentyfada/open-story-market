import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { PDFDocument } from 'pdf-lib';
import { setup, join } from './helpers.js';
import * as event from '../src/event.js';

let t;
before(async () => { t = await setup(); t.env.PAYMENTS = 'simulated'; });
after(async () => { await t.close(); });
beforeEach(async () => { await t.reset(); delete t.env.EVENT_CLOSES; });

const q = (sql, ...v) => t.env.DB.prepare(sql).bind(...v);
const idOf = async (email) => (await q('SELECT id FROM users WHERE email = ?', email).first()).id;
async function writer(email = 'ada@example.com') {
  const { cookie } = await join(t, 'writer', email);
  const doc = await PDFDocument.create();
  doc.addPage();
  await t.env.FILES.put(`scripts/${email}`, await doc.save());
  await q(`INSERT INTO stories (id, owner_id, title, format, genre, logline, synopsis, script_key, script_name, created_at, updated_at)
    VALUES (?, ?, 'Secret Title', 'Short film', 'Drama', 'Three sisters.', 'They bake.', ?, 'a.pdf', 1, 1)`, `s-${email}`, await idOf(email), `scripts/${email}`).run();
  return cookie;
}
const submit = (cookie, email = 'ada@example.com') => t.post('/event/submit', { story: `s-${email}`, name_removed: 'yes' }, { cookie });
async function judge(email = 'jo@example.com') {
  const { cookie } = await join(t, 'viewer', email);
  await event.manage(t.env, 'admin', { action: 'judge', email }, 'http://localhost');
  await t.post('/judge/agree', { agreed: 'yes' }, { cookie });
  return cookie;
}

test('a writer submits once, and not after closing', async () => {
  const cookie = await writer();
  assert.equal((await submit(cookie)).status, 303);
  assert.equal((await submit(cookie)).status, 400);
  await t.env.DB.prepare('DELETE FROM event_entries').run();
  t.env.EVENT_CLOSES = '1';
  assert.equal((await submit(cookie)).status, 400);
});

test('judges see no title or name, score once, and outsiders see nothing', async () => {
  await submit(await writer());
  const cookie = await judge();
  const page = await (await t.get('/judge', cookie)).text();
  assert.match(page, /Three sisters/);
  assert.doesNotMatch(page, /Secret Title|ada@example/);
  const { n } = await q('SELECT n FROM event_entries').first();
  for (const score of ['4', '8']) assert.equal((await t.post(`/judge/${n}`, { score }, { cookie })).status, 303);
  assert.equal((await t.post(`/judge/${n}`, { score: '11' }, { cookie })).status, 400);
  assert.equal((await event.forStaff(t.env.DB)).entries[0].average, 8);
  assert.equal((await t.get(`/judge/${n}/script.pdf`, cookie)).status, 404);
  assert.equal((await t.get(`/judge/${n}/script.pdf`, cookie, { 'x-osm-viewer': '1' })).status, 200);
  const { cookie: other } = await join(t, 'viewer', 'eve@example.com');
  assert.equal((await t.get('/judge', other)).status, 404);
  assert.equal((await t.get(`/judge/${n}/script.pdf`, other, { 'x-osm-viewer': '1' })).status, 404);
});

test('results stay private until published', async () => {
  await submit(await writer());
  const { n } = await q('SELECT n FROM event_entries').first();
  await event.manage(t.env, 'admin', { action: 'entry', id: String(n), selected: 'yes', award: 'Best Drama' }, 'http://localhost');
  assert.doesNotMatch(await (await t.get('/event')).text(), /Best Drama/);
  assert.equal(await event.manage(t.env, 'admin', { action: 'publish', sure: 'yes' }, 'http://localhost'), null);
  const page = await (await t.get('/event')).text();
  assert.match(page, /Best Drama/);
  assert.doesNotMatch(page, /Secret Title/);
  assert.equal(t.mail.at(-1).to[0], 'ada@example.com');
});

test('a pitch opens only near its time, to the writer and pass holders', async () => {
  await submit(await writer());
  const { n } = await q('SELECT n FROM event_entries').first();
  const soon = new Date(Date.now() + 300_000).toISOString().slice(0, 16);
  await event.manage(t.env, 'admin', { action: 'entry', id: String(n), selected: 'yes', pitch_at: soon }, 'http://localhost');
  await event.manage(t.env, 'admin', { action: 'publish', sure: 'yes' }, 'http://localhost');
  const { cookie } = await join(t, 'viewer', 'vic@example.com');
  const enter = () => t.post(`/event/pitch/${n}`, {}, { cookie });
  assert.equal((await enter()).status, 404);
  assert.equal((await t.post('/event/pass', { kind: 'buyer' }, { cookie })).status, 400);
  assert.equal((await t.post('/event/pass', { kind: 'attendee' }, { cookie })).status, 303);
  assert.equal((await enter()).status, 200);
  await q('UPDATE event_entries SET pitch_at = pitch_at + 7200').run();
  assert.equal((await enter()).status, 404);
});
