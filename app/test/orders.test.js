import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { PDFDocument } from 'pdf-lib';
import { setup, join } from './helpers.js';
import * as orders from '../src/orders.js';
import { AREAS, PARTS } from '../src/report-template.js';

let t;
before(async () => { t = await setup(); t.env.PAYMENTS = 'simulated'; });
after(() => t.close());
beforeEach(() => { t.env.PAYMENTS = 'simulated'; return t.reset(); });

const q = (sql, ...v) => t.env.DB.prepare(sql).bind(...v);
const order = () => q('SELECT * FROM orders').first();
const uid = async (email) => (await q('SELECT id FROM users WHERE email = ?', email).first()).id;

async function world(pages = 12) {
  const writer = (await join(t, 'writer', 'ada@example.com')).cookie;
  const reader = (await join(t, 'viewer', 'ren@example.com')).cookie;
  await q(`INSERT INTO readers (user_id, slug, name, experience, genres, languages, sample_one, sample_two, status, updated_at)
    VALUES (?, 'ren', 'Ren Reader', 'x', 'Drama', 'English', 'x', 'x', 'active', 1)`, await uid('ren@example.com')).run();
  const doc = await PDFDocument.create();
  for (let i = 0; i < pages; i++) doc.addPage([300, 400]);
  await t.env.FILES.put('scripts/test', await doc.save());
  await q(`INSERT INTO stories (id, owner_id, title, format, genre, logline, synopsis, script_key, script_name, created_at, updated_at)
    VALUES ('s1', ?, 'Salt', 'Feature', 'Drama', 'Three sisters.', 'They inherit a bakery.', 'scripts/test', 'salt.pdf', 1, 1)`, await uid('ada@example.com')).run();
  return { writer, reader };
}
const place = (cookie, type = 'full') => t.post('/orders', { reader: 'ren', story: 's1', type, opinion: 'yes' }, { cookie });
const act = async (cookie, action, fields = {}) => t.post(`/orders/${(await order()).id}/${action}`, fields, { cookie });
const open = async (cookie, path = '') => t.get(`/orders/${(await order()).id}${path}`, cookie);
const report = (quick) => Object.fromEntries([
  ...PARTS.filter(([k]) => !quick || k !== 'market').map(([key]) => [key, `The ${key}.`]),
  ...(quick ? [] : [...AREAS.flatMap((_, i) => [[`score${i}`, '3'], [`comment${i}`, 'Fine.']]), ['verdict', 'Nearly ready']]),
]);
const check = async (action, note = '') => orders.check(t.env, 'staff', (await order()).id, action, note, 'http://localhost');

test('ordering is closed unless payments are set up', async () => {
  const { writer } = await world();
  t.env.PAYMENTS = '';
  assert.equal((await place(writer)).status, 404);
  assert.equal(await order(), null);
});

test('order, accept, report, check and deliver', async () => {
  const { writer, reader } = await world();
  assert.equal((await place(writer)).status, 303);
  assert.equal((await open(reader)).status, 404);
  assert.equal((await act(reader, 'pay')).status, 404);
  assert.equal((await act(writer, 'pay')).status, 303);
  assert.equal((await open(reader, '/script')).status, 404);
  assert.equal((await act(reader, 'accept')).status, 303);
  assert.equal((await open(reader, '/script')).status, 200);
  assert.equal((await open(writer, '/script')).status, 404);
  const pdf = await t.get(`/orders/${(await order()).id}/script.pdf`, reader, { 'x-osm-viewer': '1' });
  assert.equal(pdf.status, 200);
  assert.equal((await act(reader, 'report', { ...report(), verdict: '' })).status, 400);
  assert.equal((await act(reader, 'report', report())).status, 303);
  assert.ok(!(await (await open(writer)).text()).includes('The strengths.'));
  assert.equal(await check('return', 'Add page numbers'), null);
  assert.match(await (await open(reader)).text(), /Add page numbers/);
  await act(reader, 'report', report());
  assert.equal(await check('deliver'), null);
  assert.ok((await (await open(writer)).text()).includes('The strengths.'));
  assert.equal((await open(reader, '/script')).status, 404);
  assert.equal(await t.env.FILES.get((await order()).script_key), null);
  assert.equal((await act(writer, 'feedback', { rating: '4', complaint: '' })).status, 303);
  assert.equal((await order()).rating, 4);
});

test('quick notes give the reader only 10 pages and a shorter form', async () => {
  const { writer, reader } = await world();
  await place(writer, 'quick');
  const copy = await t.env.FILES.get((await order()).script_key);
  assert.equal((await PDFDocument.load(await copy.arrayBuffer())).getPageCount(), 10);
  await act(writer, 'pay');
  await act(reader, 'accept');
  assert.equal((await act(reader, 'report', report(true))).status, 303);
});

test('page limits and the split', async () => {
  const { writer } = await world(41);
  assert.equal((await place(writer, 'short')).status, 400);
  await place(writer, 'full');
  assert.equal((await order()).reader_cents, 4200);
  await q('DELETE FROM orders').run();
  await t.post('/orders', { reader: 'ren', story: 's1', type: 'full', opinion: 'yes' }, { cookie: `${writer}; osm_ref=ren` });
  assert.equal((await order()).reader_cents, 4800);
});

test('a declared conflict needs the writer, who may cancel instead', async () => {
  const { writer, reader } = await world();
  await place(writer);
  await act(writer, 'pay');
  await act(reader, 'accept', { conflicts: 'I know the writer' });
  assert.equal((await open(reader, '/script')).status, 404);
  assert.equal((await act(writer, 'cancel')).status, 303);
  assert.equal((await act(writer, 'continue')).status, 409);
  assert.equal((await order()).status, 'cancelled');
});

test('no cancelling work in time, but yes when late; outsiders see nothing', async () => {
  const { writer, reader } = await world();
  await place(writer);
  await act(writer, 'pay');
  await act(reader, 'accept');
  assert.equal((await act(writer, 'cancel')).status, 409);
  const stranger = (await join(t, 'writer', 'eve@example.com')).cookie;
  assert.equal((await open(stranger)).status, 404);
  await q('UPDATE orders SET due_at = 1').run();
  assert.equal((await act(writer, 'cancel')).status, 303);
});
