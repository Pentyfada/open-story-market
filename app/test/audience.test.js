import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import app from '../src/index.js';
import { setup, join, signupFields, tokenIn } from './helpers.js';
import * as audience from '../src/audience.js';

let t;
before(async () => { t = await setup(); });
after(() => t.close());
beforeEach(() => t.reset());

async function story(writer, title, extra = {}) {
  const form = new FormData();
  for (const [k, v] of Object.entries({ title, format: 'Feature screenplay', genre: 'Thriller', logline: `${title} logline.`, logline_public: 'yes', ...extra })) form.set(k, v);
  const path = (await t.post('/writer/stories', form, { cookie: writer })).headers.get('location');
  await t.post(`/writer${path}/publish`, { rights: 'yes' }, { cookie: writer });
  await t.post(`/writer${path}/enter`, {}, { cookie: writer });
  return path;
}
const writerCookie = async () => (await join(t, 'writer', 'ada@example.com')).cookie;
const viewer = async (email = 'vic@example.com') => (await join(t, 'viewer', email)).cookie;
const count = async (table) => (await t.env.DB.prepare(`SELECT COUNT(*) AS n FROM ${table}`).first()).n;
const nextMonth = () => { const d = new Date(); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 2) / 1000; };

test('three picks a month, one per story, and a pick can be swapped', async () => {
  const w = await writerCookie();
  const paths = [];
  for (const n of ['One', 'Two', 'Three', 'Four']) paths.push(await story(w, n));
  const v = await viewer();
  for (const p of paths.slice(0, 3)) assert.equal((await t.post(`${p}/vote`, {}, { cookie: v })).status, 303);
  await t.post(`${paths[0]}/vote`, {}, { cookie: v });
  assert.equal((await t.post(`${paths[3]}/vote`, {}, { cookie: v })).status, 400);
  assert.equal(await count('votes'), 3);
  await t.post(`${paths[0]}/unvote`, {}, { cookie: v });
  assert.equal((await t.post(`${paths[3]}/vote`, {}, { cookie: v })).status, 303);
});

test('writers cannot vote for themselves, and private loglines cannot enter', async () => {
  const w = await writerCookie();
  const open = await story(w, 'Open');
  assert.equal((await t.post(`${open}/vote`, {}, { cookie: w })).status, 400);
  const secret = await story(w, 'Secret', { logline_public: '' });
  assert.ok(!(await (await t.get('/most-wanted')).text()).includes('Secret logline'));
  assert.equal((await t.post(`${secret}/vote`, {}, { cookie: await viewer() })).status, 400);
  assert.ok(!(await (await t.get(secret)).text()).includes('Secret logline'));
});

test('a voter gets the early supporter badge and can follow', async () => {
  const path = await story(await writerCookie(), 'Ferry');
  const v = await viewer();
  await t.post(`${path}/vote`, {}, { cookie: v });
  await t.post(`${path}/follow`, {}, { cookie: v });
  const page = await (await t.get(path, v)).text();
  assert.match(page, /I backed it first/);
  assert.match(page, /Following/);
  assert.match(await (await t.get('/viewer', v)).text(), /Ferry/);
});

test('the winner is fixed after the month and leaves the next board', async () => {
  const w = await writerCookie();
  const one = await story(w, 'One');
  const two = await story(w, 'Two');
  await t.post(`${one}/vote`, {}, { cookie: await viewer('a@example.com') });
  await t.post(`${two}/vote`, {}, { cookie: await viewer('b@example.com') });
  await t.post(`${two}/vote`, {}, { cookie: await viewer('c@example.com') });
  await audience.closeMonth(t.env.DB, nextMonth());
  const won = await audience.lastWinner(t.env.DB);
  assert.equal(won.title, 'Two');
  assert.deepEqual((await audience.board(t.env.DB, '')).map((s) => s.title), ['One']);
  assert.match(await (await t.get(`/most-wanted/winner/${won.month}`)).text(), /og:title/);
});

test('followers get one email for an update; the writer may post weekly', async () => {
  const w = await writerCookie();
  const path = await story(w, 'Ferry');
  const v = await viewer();
  await t.post(`${path}/follow`, {}, { cookie: v });
  assert.equal((await t.post(`/writer${path}/updates`, { body: 'New draft finished' }, { cookie: w })).status, 303);
  assert.equal((await t.post(`/writer${path}/updates`, { body: 'Again' }, { cookie: w })).status, 400);
  t.mail.length = 0;
  assert.equal(await audience.sendUpdates(t.env), 1);
  assert.equal(await audience.sendUpdates(t.env), 0);
  assert.deepEqual(t.mail[0].to, ['vic@example.com']);
});

test('no update email after unfollowing', async () => {
  const w = await writerCookie();
  const path = await story(w, 'Ferry');
  const v = await viewer();
  await t.post(`${path}/follow`, {}, { cookie: v });
  await t.post(`/writer${path}/updates`, { body: 'News' }, { cookie: w });
  await t.post(`${path}/unfollow`, {}, { cookie: v });
  assert.equal(await audience.sendUpdates(t.env), 0);
});

test('demand figures hide small request numbers and name nobody', async () => {
  const w = await writerCookie();
  const path = await story(w, 'Ferry');
  const { id } = await t.env.DB.prepare('SELECT id FROM stories').first();
  const v = await viewer();
  const user = await t.env.DB.prepare("SELECT id FROM users WHERE email = 'vic@example.com'").first();
  await t.env.DB.prepare("INSERT INTO deals (id, story_id, writer_id, buyer_id, stage, created_at, updated_at) SELECT 'd1', ?, owner_id, ?, 'requested', ?, ? FROM stories")
    .bind(id, user.id, Math.floor(Date.now() / 1000), 0).run();
  await t.get('/discover?genre=Thriller');
  const page = await (await t.get('/insights', v)).text();
  assert.match(page, /1 searches/);
  assert.match(page, /Access requests: under 5/);
  assert.ok(!page.includes('vic@'));
  assert.match(await (await t.get('/writer', w)).text(), /1 requests in 30 days/);
});

test('a shared story brings a new voter back to it, and only to our own pages', async () => {
  const path = await story(await writerCookie(), 'Ferry');
  const arrive = async (next, email) => {
    const cookie = (await t.get(`/signup?next=${encodeURIComponent(next)}`)).headers.get('set-cookie')?.split(';')[0];
    const token = tokenIn(await (await t.post('/signup', signupFields({ role: 'viewer', email }))).text());
    return (await t.post('/auth/verify', { token }, { cookie })).headers.get('location');
  };
  assert.equal(await arrive(path, 'a@example.com'), path);
  assert.equal(await arrive('https://evil.example', 'b@example.com'), '/account');
});

test('only an admin with a code can remove a contest entry', async () => {
  const w = await writerCookie();
  await story(w, 'Ferry');
  const { id } = await t.env.DB.prepare('SELECT id FROM stories').first();
  assert.equal((await t.post(`/admin/contest/${id}`, { action: 'remove', note: 'x' }, { cookie: w })).status, 403);
  await audience.setRemoved(t.env.DB, 'staff', id, true, 'Copied');
  assert.equal((await audience.board(t.env.DB, '')).length, 0);
});
