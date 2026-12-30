import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { setup, join } from './helpers.js';
import { parseTeaser } from '../src/stories.js';

let t;
before(async () => { t = await setup(); });
after(() => t.close());
beforeEach(() => t.reset());

const SCRIPT = '%PDF-1.4 SECRET-SCRIPT-TEXT';
function storyForm(extra = {}, file = new File([SCRIPT], 'ferry.pdf')) {
  const form = new FormData();
  const fields = { title: 'The Night Ferry', format: 'Feature screenplay', genre: 'Thriller', language: 'English', country: 'Nigeria',
    logline: 'PRIVATE-LOGLINE', synopsis: 'PRIVATE-SYNOPSIS', budget: 'PRIVATE-BUDGET', team: 'PRIVATE-TEAM', ...extra };
  for (const [k, v] of Object.entries(fields)) form.set(k, v);
  if (file) form.set('script', file);
  return form;
}
async function draft(extra, file) {
  const { cookie } = await join(t, 'writer');
  const res = await t.post('/writer/stories', storyForm(extra, file), { cookie });
  assert.equal(res.status, 303);
  return { cookie, id: res.headers.get('location').split('/').pop() };
}
const publish = (s) => t.post(`/writer/stories/${s.id}/publish`, { rights: 'yes' }, { cookie: s.cookie });
const text = async (path, cookie) => (await t.get(path, cookie)).text();
const row = (id) => t.env.DB.prepare('SELECT * FROM stories WHERE id = ?').bind(id).first();

test('a draft is visible to its writer only', async () => {
  const s = await draft();
  assert.equal((await t.get(`/stories/${s.id}`, s.cookie)).status, 200);
  assert.equal((await t.get(`/stories/${s.id}`)).status, 404);
  assert.ok(!(await text('/discover')).includes('Night Ferry'));
});

test('the public never sees a private logline, synopsis, budget or team', async () => {
  const s = await draft(); await publish(s);
  for (const path of [`/stories/${s.id}`, '/discover']) {
    const body = await text(path);
    assert.ok(body.includes('The Night Ferry'));
    assert.ok(!body.includes('PRIVATE-'), path);
  }
});

test('a public logline shows, but nothing else private', async () => {
  const s = await draft({ logline_public: 'yes' }); await publish(s);
  const body = await text(`/stories/${s.id}`);
  assert.ok(body.includes('PRIVATE-LOGLINE'));
  assert.ok(!body.includes('PRIVATE-SYNOPSIS'));
});

test('only a verified buyer sees the synopsis', async () => {
  const s = await draft(); await publish(s);
  const buyer = await join(t, 'buyer', 'bea@example.com');
  assert.ok(!(await text(`/stories/${s.id}`, buyer.cookie)).includes('PRIVATE-SYNOPSIS'));
  await t.env.DB.prepare("INSERT INTO buyer_verifications SELECT id, 1 FROM users WHERE email = 'bea@example.com'").run();
  assert.ok((await text(`/stories/${s.id}`, buyer.cookie)).includes('PRIVATE-SYNOPSIS'));
});

test('only the writer can download the script, even once published', async () => {
  const s = await draft(); await publish(s);
  const path = `/writer/stories/${s.id}/script`;
  const mine = await t.get(path, s.cookie);
  assert.equal(await mine.text(), SCRIPT);
  assert.match(mine.headers.get('content-disposition'), /^attachment/);

  assert.equal((await t.get(path)).status, 302);
  const otherWriter = await join(t, 'writer', 'eve@example.com');
  assert.equal((await t.get(path, otherWriter.cookie)).status, 404);
  const buyer = await join(t, 'buyer', 'bea@example.com');
  await t.env.DB.prepare("INSERT INTO buyer_verifications SELECT id, 1 FROM users WHERE email = 'bea@example.com'").run();
  assert.equal((await t.get(path, buyer.cookie)).status, 403);

  const key = (await row(s.id)).script_key;
  for (const guess of [`/${key}`, `/files/${key}`]) assert.equal((await t.get(guess)).status, 404);
  assert.ok(!(await text(`/stories/${s.id}`)).includes(key));
});

test("another writer cannot edit, publish or delete someone else's story", async () => {
  const s = await draft();
  const { cookie } = await join(t, 'writer', 'eve@example.com');
  assert.equal((await t.get(`/writer/stories/${s.id}/edit`, cookie)).status, 404);
  assert.equal((await t.post(`/writer/stories/${s.id}`, storyForm({ title: 'Stolen' }), { cookie })).status, 404);
  assert.equal((await t.post(`/writer/stories/${s.id}/publish`, { rights: 'yes' }, { cookie })).status, 404);
  assert.equal((await t.post(`/writer/stories/${s.id}/delete`, {}, { cookie })).status, 404);
  assert.equal((await row(s.id)).title, 'The Night Ferry');
});

test('publishing needs the rights box and a logline', async () => {
  const s = await draft({ logline: '' });
  assert.equal((await t.post(`/writer/stories/${s.id}/publish`, {}, { cookie: s.cookie })).status, 400);
  assert.equal((await publish(s)).status, 400);
  assert.equal((await row(s.id)).published_at, null);
});

test('files that only pretend to be PDF or Word are refused', async () => {
  const { cookie } = await join(t, 'writer');
  for (const file of [new File(['<script>'], 'x.pdf'), new File([SCRIPT], 'x.html')]) {
    assert.equal((await t.post('/writer/stories', storyForm({}, file), { cookie })).status, 400);
  }
});

test('oversized uploads are refused', async () => {
  const { cookie } = await join(t, 'writer');
  const big = new File([new Uint8Array(11 * 1024 * 1024)], 'big.pdf');
  const res = await t.post('/writer/stories', storyForm({}, big), { cookie });
  assert.ok([400, 413].includes(res.status), String(res.status));
});

test('replacing or deleting a story removes the old script', async () => {
  const s = await draft();
  const first = (await row(s.id)).script_key;
  await t.post(`/writer/stories/${s.id}`, storyForm({}, new File(['%PDF-1.4 v2'], 'v2.pdf')), { cookie: s.cookie });
  const second = (await row(s.id)).script_key;
  assert.notEqual(first, second);
  assert.equal(await t.env.FILES.get(first), null);
  await t.post(`/writer/stories/${s.id}/delete`, {}, { cookie: s.cookie });
  assert.equal(await t.env.FILES.get(second), null);
});

test('words typed by writers cannot inject code into pages', async () => {
  const s = await draft({ title: '<script>alert(1)</script>', logline_public: 'yes' }); await publish(s);
  assert.ok(!(await text(`/stories/${s.id}`)).includes('<script>alert'));
});

test('only real YouTube and Vimeo links become teasers', () => {
  assert.deepEqual(parseTeaser('https://youtu.be/dQw4w9WgXcQ'), { provider: 'youtube', id: 'dQw4w9WgXcQ' });
  assert.deepEqual(parseTeaser('https://vimeo.com/123456789'), { provider: 'vimeo', id: '123456789' });
  for (const bad of ['javascript:alert(1)', 'https://evil.example/watch?v=dQw4w9WgXcQ', 'https://youtube.com.evil.example/watch?v=dQw4w9WgXcQ', 'http://youtu.be/dQw4w9WgXcQ']) {
    assert.equal(parseTeaser(bad), null, bad);
  }
});
