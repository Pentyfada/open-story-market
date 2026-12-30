import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { setup, join } from './helpers.js';

let t;
before(async () => { t = await setup(); Object.assign(t.env, { ALERT_EMAIL: 'ops@example.com', CONTACT_EMAIL: 'help@example.com' }); });
after(async () => { await t.close(); });
beforeEach(async () => { await t.reset(); });

const q = (sql, ...v) => t.env.DB.prepare(sql).bind(...v);
const idOf = async (email) => (await q('SELECT id FROM users WHERE email = ?', email).first()).id;
async function story() {
  const { cookie } = await join(t, 'writer', 'ada@example.com');
  await t.env.FILES.put('scripts/x', 'script');
  await q(`INSERT INTO stories (id, owner_id, title, format, genre, logline, script_key, script_name, published_at, created_at, updated_at)
    VALUES ('s1', ?, 'Salt', 'Short film', 'Drama', 'Three sisters.', 'scripts/x', 'salt.pdf', 1, 1, 1)`, await idOf('ada@example.com')).run();
  return cookie;
}

test('terms and privacy are public', async () => {
  for (const p of ['/terms', '/privacy']) assert.match(await (await t.get(p)).text(), /help@example\.com/);
});

test('a reported story can be taken down, stays down, and can be restored', async () => {
  const writer = await story();
  const { cookie } = await join(t, 'viewer', 'vic@example.com');
  const send = () => t.post('/stories/s1/report', { reason: 'Scam or spam', details: 'Bad' }, { cookie });
  await send(); await send();
  assert.equal((await q('SELECT COUNT(*) AS n FROM reports').first()).n, 1);
  assert.equal(t.mail.filter((m) => m.to[0] === 'ops@example.com').length, 1);

  const { decide } = await import('../src/safety.js');
  const { id } = await q('SELECT id FROM reports').first();
  assert.ok(await decide(t.env, 'admin', 'remove', id, ''));
  assert.equal(await decide(t.env, 'admin', 'remove', id, 'Copied'), null);
  assert.equal((await t.get('/stories/s1', cookie)).status, 404);
  assert.equal((await t.post('/writer/stories/s1/publish', { rights: 'yes' }, { cookie: writer })).status, 400);
  assert.equal(await decide(t.env, 'admin', 'restore', 's1', 'Cleared'), null);
  assert.equal((await t.post('/writer/stories/s1/publish', { rights: 'yes' }, { cookie: writer })).status, 303);
});

test('reports and admin pages need the right person', async () => {
  const writer = await story();
  assert.equal((await t.get('/admin/reports/any', writer)).status, 403);
  assert.equal((await t.post('/stories/s1/report', { reason: 'Scam or spam', details: 'x' })).status, 302);
});

test('deleting an account removes stories and files', async () => {
  const cookie = await story();
  assert.equal((await t.post('/account/delete', {}, { cookie })).status, 400);
  assert.equal((await t.post('/account/delete', { sure: 'yes' }, { cookie })).status, 200);
  for (const table of ['users', 'stories', 'sessions']) assert.equal((await q(`SELECT COUNT(*) AS n FROM ${table}`).first()).n, 0);
  assert.equal(await t.env.FILES.get('scripts/x'), null);
});

test('open work blocks deletion', async () => {
  const cookie = await story();
  await q(`INSERT INTO orders (id, writer_id, reader_id, story_id, title, format, genre, logline, synopsis, type, pages, price_cents, reader_cents, status, created_at)
    VALUES ('o1', ?, 'r', 's1', 'Salt', 'Short film', 'Drama', 'l', 's', 'quick', 1, 1500, 1050, 'paid', 1)`, await idOf('ada@example.com')).run();
  assert.equal((await t.post('/account/delete', { sure: 'yes' }, { cookie })).status, 400);
  assert.equal((await q('SELECT COUNT(*) AS n FROM users').first()).n, 1);
});

test('a writer keeps an order after the reader leaves', async () => {
  await q(`INSERT INTO orders (id, writer_id, reader_id, story_id, title, format, genre, logline, synopsis, type, pages, price_cents, reader_cents, status, created_at)
    VALUES ('o2', 'w', 'gone', 's', 'Salt', 'Short film', 'Drama', 'l', 's', 'quick', 1, 1500, 1050, 'delivered', 1)`).run();
  const orders = await import('../src/orders.js');
  assert.equal((await orders.get(t.env.DB, 'o2')).reader_name, 'Former reader');
  assert.equal((await orders.listFor(t.env.DB, 'w')).length, 1);
});
