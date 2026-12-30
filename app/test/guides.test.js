import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './helpers.js';

let t;
before(async () => { t = await setup(); });
after(async () => { await t.close(); });

test('guides are open to everyone', async () => {
  assert.match(await (await t.get('/guides')).text(), /Logline/);
  for (const id of ['logline', 'synopsis', 'genre', 'format']) assert.equal((await t.get(`/guides/${id}`)).status, 200);
  assert.equal((await t.get('/guides/toString')).status, 404);
});
