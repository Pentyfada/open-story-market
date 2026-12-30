import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { PDFDocument } from 'pdf-lib';
import { setup, join } from './helpers.js';
import * as orders from '../src/orders.js';
import * as payouts from '../src/payouts.js';

let t, realFetch;
const txs = new Map();
const calls = [];
let failRefund = false;
before(async () => {
  t = await setup();
  Object.assign(t.env, { PAYMENTS: 'test', FLW_SECRET_KEY: 'FLWSECK_TEST-x', FLW_SECRET_HASH: 'hook-hash', PAYOUT_KEY: 'payout-key' });
  realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    if (!String(url).startsWith('https://api.flutterwave.com/')) return realFetch(url, init);
    const path = new URL(url).pathname.replace('/v3', '');
    calls.push({ path, body: init.body && JSON.parse(init.body) });
    if (path === '/payments') return Response.json({ status: 'success', data: { link: 'https://checkout.flutterwave.com/v3/hosted/pay/abc' } });
    if (path.endsWith('/refund')) return failRefund ? Response.json({ status: 'error' }, { status: 400 }) : Response.json({ status: 'success', data: {} });
    const tx = txs.get(path.split('/')[2]);
    return tx ? Response.json({ status: 'success', data: tx }) : Response.json({ status: 'error' }, { status: 404 });
  };
});
after(async () => { globalThis.fetch = realFetch; await t.close(); });
beforeEach(async () => { await t.reset(); txs.clear(); calls.length = 0; failRefund = false; t.env.FLW_SECRET_KEY = 'FLWSECK_TEST-x'; });

const q = (sql, ...v) => t.env.DB.prepare(sql).bind(...v);
const order = () => q('SELECT * FROM orders').first();
const uid = async (email) => (await q('SELECT id FROM users WHERE email = ?', email).first()).id;
const act = async (cookie, action, fields = {}) => t.post(`/orders/${(await order()).id}/${action}`, fields, { cookie });
const bank = { bank: 'Access Bank', country: 'Nigeria', number: '0690000040', name: 'Ren Reader' };
const refunds = () => calls.filter((c) => c.path.endsWith('/refund'));

async function world({ details = true } = {}) {
  const writer = (await join(t, 'writer', 'ada@example.com')).cookie;
  const reader = (await join(t, 'viewer', 'ren@example.com')).cookie;
  await q(`INSERT INTO readers (user_id, slug, name, experience, genres, languages, sample_one, sample_two, status, updated_at)
    VALUES (?, 'ren', 'Ren Reader', 'x', 'Drama', 'English', 'x', 'x', 'active', 1)`, await uid('ren@example.com')).run();
  const doc = await PDFDocument.create();
  doc.addPage();
  await t.env.FILES.put('scripts/pay', await doc.save());
  await q(`INSERT INTO stories (id, owner_id, title, format, genre, logline, synopsis, script_key, script_name, created_at, updated_at)
    VALUES ('s1', ?, 'Salt', 'Feature', 'Drama', 'L.', 'S.', 'scripts/pay', 'salt.pdf', 1, 1)`, await uid('ada@example.com')).run();
  if (details) await t.post('/reader/payout', bank, { cookie: reader });
  await t.post('/orders', { reader: 'ren', story: 's1', type: 'full', opinion: 'yes' }, { cookie: writer });
  return { writer, reader };
}
const paid = async (id = 100, extra = {}) => { txs.set(String(id), { id, tx_ref: `${(await order()).id}.abc`, status: 'successful', currency: 'USD', amount: 60, ...extra }); return id; };
const back = async (cookie, id) => t.get(`/orders/${(await order()).id}/paid?transaction_id=${id}`, cookie);
const hook = (id, hash = 'hook-hash') => t.hook('/webhooks/flutterwave', { event: 'charge.completed', data: { id } }, { 'verif-hash': hash });

test('mode and keys must match', async () => {
  const { writer } = await world();
  t.env.FLW_SECRET_KEY = 'FLWSECK-live';
  assert.equal((await act(writer, 'pay')).status, 409);
  assert.equal(calls.length, 0);
});

test('pay sends the price to Flutterwave and only a verified payment counts', async () => {
  const { writer } = await world();
  assert.match(await (await act(writer, 'pay')).text(), /checkout\.flutterwave\.com/);
  assert.equal(calls[0].body.amount, 60);
  assert.equal(calls[0].body.currency, 'USD');
  await back(writer, 999);
  await back(writer, await paid(101, { status: 'failed' }));
  await back(writer, await paid(102, { amount: 1 }));
  assert.equal((await order()).status, 'awaiting_payment');
  await back(writer, await paid(100));
  assert.equal((await order()).status, 'paid');
});

test('the webhook needs the secret, repeats are harmless and a second payment is refunded', async () => {
  await world();
  await paid(100);
  assert.equal((await hook(100, 'wrong')).status, 401);
  assert.equal((await order()).status, 'awaiting_payment');
  assert.equal((await hook(100)).status, 200);
  await hook(100);
  assert.equal(refunds().length, 0);
  await paid(200);
  await hook(200);
  await hook(200);
  assert.deepEqual(refunds().map((c) => c.path), ['/transactions/200/refund']);
});

test('a decline refunds once; a failed refund waits for staff', async () => {
  const { writer, reader } = await world();
  await back(writer, await paid());
  failRefund = true;
  await act(reader, 'decline');
  assert.equal(refunds().length, 1);
  assert.equal((await payouts.failedRefunds(t.env.DB)).length, 1);
  assert.equal(await payouts.record(t.env, 'staff', 'refunded', '100', 'R-1'), null);
  assert.equal((await payouts.failedRefunds(t.env.DB)).length, 0);
});

test('a payment arriving after cancellation is sent back', async () => {
  const { writer } = await world();
  await act(writer, 'cancel');
  await paid();
  await hook(100);
  assert.equal((await order()).status, 'cancelled');
  assert.equal(refunds().length, 1);
});

test('readers need bank details, which are stored encrypted, and are owed only after delivery', async () => {
  const { writer, reader } = await world({ details: false });
  await back(writer, await paid());
  assert.equal((await act(reader, 'accept')).status, 400);
  assert.equal((await t.post('/reader/payout', bank, { cookie: reader })).status, 303);
  assert.ok(!(await q('SELECT sealed FROM payout_accounts').first()).sealed.includes('0690000040'));
  const page = await (await t.get('/reader', reader)).text();
  assert.ok(page.includes('ending 0040') && !page.includes('0690000040'));
  assert.equal((await act(reader, 'accept')).status, 303);
  assert.equal((await payouts.owed(t.env)).length, 0);
  await q("UPDATE orders SET status = 'delivered'").run();
  const [due] = await payouts.owed(t.env);
  assert.equal(due.account.number, '0690000040');
  assert.equal(due.reader_cents, 4200);
  const { id } = await order();
  assert.ok(await payouts.record(t.env, await uid('ren@example.com'), 'paid_out', id, 'T-1'));
  assert.equal(await payouts.record(t.env, 'staff', 'paid_out', id, 'T-1'), null);
  assert.ok(await payouts.record(t.env, 'staff', 'paid_out', id, 'T-2'));
  assert.equal((await payouts.owed(t.env)).length, 0);
});

test('a gig fee paid through Flutterwave is verified, and refunded when nobody matches', async () => {
  const { cookie } = await join(t, 'viewer', 'cleo@example.com');
  const deadline = new Date(Date.now() + 30 * 86400e3).toISOString().slice(0, 10);
  await t.post('/gigs', { format: 'Short film', genre: 'Drama', language: 'English', pitch: 'A map.', details: '', budget: '100', deadline, not_california: 'yes' }, { cookie });
  const { id } = await q('SELECT id FROM gigs').first();
  assert.match(await (await t.post(`/gigs/${id}/pay`, {}, { cookie })).text(), /checkout\.flutterwave\.com/);
  assert.equal(calls[0].body.amount, 10);
  assert.match(calls[0].body.redirect_url, new RegExp(`/gigs/${id}/paid$`));
  txs.set('300', { id: 300, tx_ref: `${id}.abc`, status: 'successful', currency: 'USD', amount: 10 });
  await hook(300);
  await hook(300);
  assert.equal((await q('SELECT status FROM gigs').first()).status, 'no_match');
  assert.deepEqual(refunds().map((c) => c.path), ['/transactions/300/refund']);
});

test('a gig stage is funded only by a verified payment of its price', async () => {
  await t.env.DB.prepare(`INSERT INTO gigs (id, client_id, writer_id, format, genre, language, pitch, details, budget_cents, deadline, fee_cents, status, created_at)
    VALUES ('gig-1', 'c', 'w', 'Short film', 'Drama', 'English', 'p', '', 10000, 2000000000, 1000, 'active', 1)`).run();
  await t.env.DB.prepare("INSERT INTO gig_stages (id, gig_id, n, name, price_cents, writer_cents, status) VALUES ('stg-1', 'gig-1', 1, 'Outline', 2700, 2550, 'awaiting_payment')").run();
  txs.set('400', { id: 400, tx_ref: 'stg-1.abc', status: 'successful', currency: 'USD', amount: 27 });
  await hook(400);
  await hook(400);
  assert.equal((await q('SELECT status FROM gig_stages').first()).status, 'funded');
  assert.equal(refunds().length, 0);
});

test('an AI pass starts only after its $5 is verified', async () => {
  await t.env.DB.prepare("INSERT INTO premium_passes (id, user_id, status, price_cents, created_at) VALUES ('pre-1', 'u', 'awaiting_payment', 500, 1)").run();
  txs.set('500', { id: 500, tx_ref: 'pre-1.abc', status: 'successful', currency: 'USD', amount: 5 });
  await hook(500);
  await hook(500);
  assert.equal((await q('SELECT status FROM premium_passes').first()).status, 'active');
  assert.equal(refunds().length, 0);
});
