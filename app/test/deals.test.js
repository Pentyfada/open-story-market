import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { PDFDocument } from 'pdf-lib';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import app from '../src/index.js';
import { setup, join } from './helpers.js';

let t;
before(async () => { t = await setup(); });
after(() => t.close());
beforeEach(() => t.reset());

async function scriptFile() {
  const doc = await PDFDocument.create();
  doc.addPage().drawText('FADE IN: a ferry at night.', { x: 50, y: 700 });
  doc.addPage();
  return new File([await doc.save()], 'ferry.pdf', { type: 'application/pdf' });
}
async function writerWithStory(file) {
  const { cookie } = await join(t, 'writer', 'ada@example.com');
  const form = new FormData();
  for (const [k, v] of Object.entries({ title: 'The Night Ferry', format: 'Feature screenplay', genre: 'Thriller', logline: 'One passenger too many.', synopsis: 'Secret ending.' })) form.set(k, v);
  form.set('script', file ?? (await scriptFile()));
  const story = (await t.post('/writer/stories', form, { cookie })).headers.get('location');
  assert.equal((await t.post(`/writer${story}/publish`, { rights: 'yes' }, { cookie })).status, 303);
  return { cookie, story };
}
async function verifiedBuyer(email = 'bea@example.com', name = 'Bea Mensah') {
  const { cookie } = await join(t, 'buyer', email);
  const { id } = await t.env.DB.prepare('SELECT id FROM users WHERE email = ?').bind(email).first();
  await t.env.DB.batch([
    t.env.DB.prepare('INSERT INTO buyer_verifications (user_id, verified_at) VALUES (?, 1)').bind(id),
    t.env.DB.prepare("INSERT INTO buyer_applications (user_id, full_name, country, status, updated_at) VALUES (?, ?, 'Ghana', 'approved', 1)").bind(id, name),
  ]);
  return { cookie, id };
}
async function requested() {
  const writer = await writerWithStory();
  const buyer = await verifiedBuyer();
  const res = await t.post(`${writer.story}/request`, { message: 'May I read it?' }, { cookie: buyer.cookie });
  assert.equal(res.status, 303);
  return { writer, buyer, deal: res.headers.get('location') };
}
async function reviewing() {
  const d = await requested();
  await t.post(`${d.deal}/accept`, { writer_name: 'Ada Obi' }, { cookie: d.writer.cookie });
  assert.equal((await t.post(`${d.deal}/sign`, { signed_name: 'bea  mensah', agreed: 'yes' }, { cookie: d.buyer.cookie })).status, 303);
  return d;
}
const pdf = (deal, cookie, header = '1') => app.request(`http://localhost${deal}/script.pdf`, { headers: { cookie, ...(header ? { 'x-osm-viewer': header } : {}) } }, t.env);
const count = async (table) => (await t.env.DB.prepare(`SELECT COUNT(*) AS n FROM ${table}`).first()).n;

test('only verified buyers can ask for access, and only once', async () => {
  const { story } = await writerWithStory();
  const { cookie } = await join(t, 'buyer', 'new@example.com');
  assert.equal((await t.post(`${story}/request`, {}, { cookie })).status, 403);
  const buyer = await verifiedBuyer();
  const first = (await t.post(`${story}/request`, {}, { cookie: buyer.cookie })).headers.get('location');
  const second = (await t.post(`${story}/request`, {}, { cookie: buyer.cookie })).headers.get('location');
  assert.equal(first, second);
  assert.equal(await count('deals'), 1);
});

test('no script before the writer accepts and the NDA is signed', async () => {
  const { writer, buyer, deal } = await requested();
  assert.equal((await pdf(deal, buyer.cookie)).status, 404);
  await t.post(`${deal}/accept`, { writer_name: 'Ada Obi' }, { cookie: writer.cookie });
  assert.equal((await pdf(deal, buyer.cookie)).status, 404);
  assert.equal((await t.post(`${deal}/sign`, { signed_name: 'Someone Else', agreed: 'yes' }, { cookie: buyer.cookie })).status, 400);
  assert.equal((await t.post(`${deal}/sign`, { signed_name: 'Bea Mensah' }, { cookie: buyer.cookie })).status, 400);
  assert.equal((await pdf(deal, buyer.cookie)).status, 404);
  assert.equal(await count('view_log'), 0);
});

test('the buyer cannot accept their own request', async () => {
  const { buyer, deal } = await requested();
  assert.equal((await t.post(`${deal}/accept`, { writer_name: 'Ada Obi' }, { cookie: buyer.cookie })).status, 404);
});

test('each view is watermarked with the reader and logged for the writer', async () => {
  const { writer, buyer, deal } = await reviewing();
  const res = await pdf(deal, buyer.cookie);
  assert.equal(res.status, 200);
  const doc = await pdfjs.getDocument({ data: new Uint8Array(await res.arrayBuffer()), verbosity: 0 }).promise;
  for (const n of [1, 2]) {
    const text = (await (await doc.getPage(n)).getTextContent()).items.map((i) => i.str).join(' ');
    assert.match(text, /Bea Mensah \| bea@example\.com/);
  }
  assert.equal(await count('view_log'), 1);
  assert.match(await (await t.get(deal, writer.cookie)).text(), /Views \(1\)/);
});

test('the file address shows nothing when opened directly', async () => {
  const { buyer, deal } = await reviewing();
  assert.equal((await pdf(deal, buyer.cookie, null)).status, 404);
});

test('other people cannot see or use a deal room', async () => {
  const { deal } = await reviewing();
  const other = await verifiedBuyer('kofi@example.com', 'Kofi Owusu');
  assert.equal((await t.get(deal, other.cookie)).status, 404);
  assert.equal((await pdf(deal, other.cookie)).status, 404);
  assert.equal((await t.post(`${deal}/close`, {}, { cookie: other.cookie })).status, 404);
});

test('closing the room or losing verification ends access', async () => {
  const a = await reviewing();
  await t.env.DB.prepare('DELETE FROM buyer_verifications').run();
  assert.equal((await pdf(a.deal, a.buyer.cookie)).status, 404);
  await t.env.DB.prepare('INSERT INTO buyer_verifications (user_id, verified_at) VALUES (?, 1)').bind(a.buyer.id).run();
  await t.post(`${a.deal}/close`, {}, { cookie: a.writer.cookie });
  assert.equal((await pdf(a.deal, a.buyer.cookie)).status, 404);
});

test('a damaged script is refused and not logged as viewed', async () => {
  const writer = await writerWithStory(new File(['%PDF-1.7 broken'], 'bad.pdf'));
  const buyer = await verifiedBuyer();
  const deal = (await t.post(`${writer.story}/request`, {}, { cookie: buyer.cookie })).headers.get('location');
  await t.post(`${deal}/accept`, { writer_name: 'Ada Obi' }, { cookie: writer.cookie });
  await t.post(`${deal}/sign`, { signed_name: 'Bea Mensah', agreed: 'yes' }, { cookie: buyer.cookie });
  assert.equal((await pdf(deal, buyer.cookie)).status, 422);
  assert.equal(await count('view_log'), 0);
});

test('the signed NDA is kept if the story is deleted', async () => {
  const { writer } = await reviewing();
  await t.post(`/writer${writer.story}/delete`, {}, { cookie: writer.cookie });
  assert.equal(await count('deals'), 0);
  assert.equal(await count('nda_signatures'), 1);
});
