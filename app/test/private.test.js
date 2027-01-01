import test from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './helpers.js';

test('private test mode lets in only invited emails', async () => {
  const t = await setup();
  try {
    const join = (email) => t.post('/signup', { email, role: 'writer', adult: 'yes', 'cf-turnstile-response': 'human' }, { base: 'http://localhost' });
    const enter = async (html) => {
      const token = html.match(/token=([\w-]+)/)[1];
      return (await t.post('/auth/verify', { token })).headers.get('set-cookie').split(';')[0];
    };
    const outsider = await enter(await (await join('out@example.com')).text()); // joined while open

    t.env.PRIVATE_TEST = '1';
    assert.doesNotMatch(await (await join('ada@example.com')).text(), /token=/, 'an empty list lets nobody in');
    t.env.TESTERS = 'Ada@Example.com, bea@example.com';
    assert.doesNotMatch(await (await join('eve@example.com')).text(), /token=/);
    assert.doesNotMatch(await (await join('da@example.com')).text(), /token=/, 'part of an email is not a match');

    const ada = await enter(await (await join('ada@example.com')).text());
    assert.equal((await t.get('/account', ada)).status, 200);
    for (const path of ['/', '/stories', '/most-wanted', '/event', '/guides', '/account']) {
      const res = await t.get(path);
      assert.equal(res.headers.get('location'), '/signin', path);
      assert.equal((await t.get(path, outsider)).headers.get('location'), '/signin', path);
    }
    assert.equal((await t.get('/signin')).status, 200);
    assert.equal((await t.get('/signin')).headers.get('x-robots-tag'), 'noindex');

    t.env.PRIVATE_TEST = '';
    assert.equal((await t.get('/most-wanted')).status, 200);
  } finally { await t.close(); }
});
