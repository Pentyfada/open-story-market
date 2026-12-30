import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { setup, join } from './helpers.js';
import { scriptText } from '../src/ai.js';

let t, realFetch, fail = false, sent = [];
before(async () => {
  t = await setup();
  Object.assign(t.env, { ANTHROPIC_API_KEY: 'ai-key', PAYMENTS: 'simulated' });
  realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    if (!String(url).startsWith('https://api.anthropic.com/')) return realFetch(url, init);
    sent.push(JSON.parse(init.body));
    return fail ? new Response('no', { status: 529 }) : Response.json({ stop_reason: 'end_turn', content: [{ type: 'text', text: 'Look at page 1.' }] });
  };
});
after(async () => { globalThis.fetch = realFetch; await t.close(); });
beforeEach(async () => { await t.reset(); sent = []; fail = false; delete t.env.AI_DAILY_LIMIT; t.env.ANTHROPIC_API_KEY = 'ai-key'; });

const q = (sql, ...v) => t.env.DB.prepare(sql).bind(...v);
async function pdf() {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Courier);
  const page = doc.addPage();
  for (let i = 0; i < 12; i++) page.drawText('INT. BAKERY - DAY. Ada kneads the dough slowly.', { x: 40, y: 700 - i * 16, size: 10, font });
  return doc.save();
}
async function writer(email = 'ada@example.com') {
  const { cookie } = await join(t, 'writer', email);
  const { id } = await q('SELECT id FROM users WHERE email = ?', email).first();
  await t.env.FILES.put('scripts/ai', await pdf());
  await q(`INSERT INTO stories (id, owner_id, title, format, genre, logline, synopsis, script_key, script_name, created_at, updated_at)
    VALUES (?, ?, 'Salt', 'Short film', 'Drama', 'Three sisters.', '', 'scripts/ai', 'salt.pdf', 1, 1)`, `s-${email}`, id).run();
  return cookie;
}
const check = (cookie, kind, extra = {}) => t.post('/polish', { story: 's-ada@example.com', kind, consent: 'yes', ...extra }, { cookie });

test('switched off without a key', async () => {
  const cookie = await writer();
  t.env.ANTHROPIC_API_KEY = '';
  assert.equal((await check(cookie, 'logline')).status, 404);
  assert.equal(sent.length, 0);
});

test('the script text is read from the PDF', async () => {
  assert.match((await scriptText(await pdf())).text, /\[Page 1\][\s\S]*BAKERY/);
  assert.ok((await scriptText(await (await PDFDocument.create()).save())).error);
});

test('consent is needed, and only the owner can check a story', async () => {
  const cookie = await writer();
  assert.equal((await check(cookie, 'logline', { consent: '' })).status, 400);
  const other = await writer('eve@example.com');
  assert.equal((await check(other, 'logline')).status, 400);
  assert.equal(sent.length, 0);
});

test('free checks run out, a failure is not counted, and a pass adds more', async () => {
  const cookie = await writer();
  fail = true;
  assert.equal((await check(cookie, 'script')).status, 400);
  fail = false;
  const done = await check(cookie, 'script');
  assert.equal(done.status, 303);
  assert.match(sent.at(-1).messages[0].content, /BAKERY/);
  assert.match(sent.at(-1).system, /never write/);
  assert.match(await (await t.get(done.headers.get('location'), cookie)).text(), /Look at page 1/);
  assert.equal((await check(cookie, 'script')).status, 400);
  for (let i = 0; i < 3; i++) assert.equal((await check(cookie, 'logline')).status, 303);
  assert.equal((await check(cookie, 'logline')).status, 400);
  await t.post('/polish/buy', {}, { cookie });
  assert.equal((await check(cookie, 'script')).status, 303);
  assert.equal((await check(cookie, 'logline')).status, 303);
});

test('a daily cap limits the bill', async () => {
  const cookie = await writer();
  t.env.AI_DAILY_LIMIT = '1';
  assert.equal((await check(cookie, 'logline')).status, 303);
  assert.equal((await check(cookie, 'logline')).status, 400);
  assert.equal(sent.length, 1);
});

test('story numbers need a pass and the owner', async () => {
  const cookie = await writer();
  const path = '/writer/stories/s-ada@example.com/numbers';
  assert.match(await (await t.get(path, cookie)).text(), /premium pass/);
  await t.post('/polish/buy', {}, { cookie });
  assert.match(await (await t.get(path, cookie)).text(), /Followers/);
  assert.equal((await t.get(path, await writer('eve@example.com'))).status, 404);
});
