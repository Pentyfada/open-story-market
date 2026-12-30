import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import app from '../src/index.js';
import { setup, join } from './helpers.js';
import * as totp from '../src/totp.js';

let t;
before(async () => { t = await setup(); });
after(() => t.close());
beforeEach(() => t.reset());

const details = (extra = {}) => ({ full_name: 'Bea Buyer', country: 'Ghana', work_email: 'bea@studio.example', proof_type: 'Company website', proof_details: 'https://studio.example', ...extra });
const userId = async (email) => (await t.env.DB.prepare('SELECT id FROM users WHERE email = ?').bind(email).first()).id;
const status = async (email) => (await t.env.DB.prepare('SELECT status FROM buyer_applications WHERE user_id = ?').bind(await userId(email)).first())?.status;
const isVerified = async (email) => Boolean(await t.env.DB.prepare('SELECT 1 FROM buyer_verifications WHERE user_id = ?').bind(await userId(email)).first());

async function applicant(extra) {
  const { cookie } = await join(t, 'buyer', 'bea@example.com');
  const res = await t.post('/buyer/application', details(extra), { cookie });
  return { cookie, res };
}
async function confirmEmail(cookie) {
  const body = await (await t.post('/buyer/work-email', {}, { cookie })).text();
  return t.post('/verify-work-email', { token: body.match(/token=([0-9a-f]{64})/)[1] });
}
async function pendingApplicant() {
  const a = await applicant();
  await confirmEmail(a.cookie);
  await passId(a.cookie);
  await t.post('/buyer/submit', {}, { cookie: a.cookie });
  return a;
}
async function passId(cookie, status = 'Approved', name) {
  await t.post('/buyer/id-check', {}, { cookie });
  t.didit.set(await userId('bea@example.com'), status, name);
  await t.get('/buyer/id-return', cookie);
}
async function adminAccount(email = 'boss@example.com') {
  const { cookie } = await join(t, 'writer', email);
  await t.env.DB.prepare("INSERT INTO user_roles VALUES (?, 'admin')").bind(await userId(email)).run();
  return cookie;
}
async function secretFor(email) {
  const row = await t.env.DB.prepare('SELECT secret_enc FROM admin_mfa WHERE user_id = ?').bind(await userId(email)).first();
  return totp.open('test-key', row.secret_enc);
}
async function admin() {
  const cookie = await adminAccount();
  await t.get('/admin', cookie);
  const code = await totp.codeFor(await secretFor('boss@example.com'), Math.floor(Date.now() / 30000));
  assert.equal((await t.post('/admin/mfa', { code }, { cookie })).status, 303);
  return { cookie, code };
}
const decide = async (cookie, fields, email = 'bea@example.com') => t.post(`/admin/buyers/${await userId(email)}`, fields, { cookie });

test('authenticator codes match the published test value', async () => {
  const secret = new TextEncoder().encode('12345678901234567890');
  assert.equal(await totp.codeFor(secret, Math.floor(59 / 30)), '287082');
});

test('free email addresses do not count as work email', async () => {
  const { res } = await applicant({ work_email: 'bea@gmail.com' });
  assert.equal(res.status, 400);
});

test('an unconfirmed work email cannot be sent for review', async () => {
  const { cookie } = await applicant();
  assert.equal((await t.post('/buyer/submit', {}, { cookie })).status, 400);
  assert.equal(await status('bea@example.com'), 'draft');
});

test('registration number with a project plan and reference is enough to apply', async () => {
  const { cookie } = await applicant({ work_email: '', registration_number: 'RC123', proof_type: '', proof_details: '', project_plan: 'A short film', reference_name: 'Kofi', reference_contact: 'kofi@example.com' });
  await passId(cookie);
  await t.post('/buyer/submit', {}, { cookie });
  assert.equal(await status('bea@example.com'), 'pending');
});

test('changing the work email removes its confirmation', async () => {
  const { cookie } = await applicant();
  await confirmEmail(cookie);
  await t.post('/buyer/application', details({ work_email: 'other@studio.example' }), { cookie });
  assert.equal((await t.post('/buyer/submit', {}, { cookie })).status, 400);
});

test('details cannot be changed while under review', async () => {
  const { cookie } = await pendingApplicant();
  assert.equal((await t.post('/buyer/application', details({ full_name: 'Someone Else' }), { cookie })).status, 409);
});

test('admin pages need a code, not just the admin role', async () => {
  await pendingApplicant();
  const cookie = await adminAccount();
  const page = await (await t.get('/admin', cookie)).text();
  assert.ok(!page.includes('Bea Buyer'));
  assert.equal((await decide(cookie, { action: 'approve', id_checked: 'yes' })).status, 401);
  assert.equal(await isVerified('bea@example.com'), false);
});

test('wrong codes are limited and a used code cannot be reused', async () => {
  const { cookie, code } = await admin();
  assert.equal((await t.post('/admin/mfa', { code }, { cookie })).status, 400);
  for (let i = 0; i < 5; i++) await t.post('/admin/mfa', { code: '000000' }, { cookie });
  assert.equal((await t.post('/admin/mfa', { code: '000000' }, { cookie })).status, 429);
});

test('buyers and writers cannot reach admin actions', async () => {
  const { cookie } = await pendingApplicant();
  assert.equal((await decide(cookie, { action: 'approve', id_checked: 'yes' })).status, 403);
  assert.equal((await t.get('/admin', cookie)).status, 403);
});

test('approval needs a passed ID check, and removal takes access away', async () => {
  await pendingApplicant();
  const { cookie } = await admin();
  await t.env.DB.prepare("UPDATE id_checks SET status = 'In Review'").run();
  assert.equal((await decide(cookie, { action: 'approve', id_checked: 'yes' })).status, 400);
  await t.env.DB.prepare("UPDATE id_checks SET status = 'Approved'").run();
  assert.equal((await decide(cookie, { action: 'approve', id_checked: 'yes' })).status, 303);
  assert.equal(await isVerified('bea@example.com'), true);
  assert.equal((await decide(cookie, { action: 'revoke', note: 'Company closed' })).status, 303);
  assert.equal(await isVerified('bea@example.com'), false);
  const { n } = await t.env.DB.prepare('SELECT COUNT(*) AS n FROM audit_log').first();
  assert.equal(n, 2);
});

test('a declined buyer sees the reason and can apply again', async () => {
  const a = await pendingApplicant();
  const { cookie } = await admin();
  await decide(cookie, { action: 'decline', note: 'Website did not load' });
  assert.ok((await (await t.get('/buyer', a.cookie)).text()).includes('Website did not load'));
  await t.post('/buyer/application', details(), { cookie: a.cookie });
  await t.post('/buyer/submit', {}, { cookie: a.cookie });
  assert.equal(await status('bea@example.com'), 'pending');
});

const check = async () => t.env.DB.prepare('SELECT * FROM id_checks').first();
async function webhook(body, { secret = 'hook-secret', age = 0 } = {}) {
  const raw = JSON.stringify(body);
  const signature = createHmac('sha256', secret).update(raw).digest('hex');
  return app.request('http://localhost/webhooks/didit', { method: 'POST', body: raw,
    headers: { 'content-type': 'application/json', 'x-signature': signature, 'x-timestamp': String(Math.floor(Date.now() / 1000) - age) } }, t.env);
}
async function started() {
  const { cookie } = await applicant();
  await confirmEmail(cookie);
  const res = await t.post('/buyer/id-check', {}, { cookie });
  assert.equal(res.status, 303);
  assert.match(res.headers.get('location'), /^https:\/\/verify\.didit\.me\//);
  return cookie;
}

test('the ID check is only offered once other details are complete', async () => {
  const { cookie } = await applicant();
  assert.equal((await t.post('/buyer/id-check', {}, { cookie })).status, 400);
  assert.equal(t.didit.sessions.size, 0);
});

test('an application cannot be sent without an ID result', async () => {
  const cookie = await started();
  assert.equal((await t.post('/buyer/submit', {}, { cookie })).status, 400);
});

test('the address bar cannot fake a pass', async () => {
  const cookie = await started();
  await t.get('/buyer/id-return?status=Approved', cookie);
  assert.equal((await check()).status, 'Not Started');
});

test('a signed webhook makes us fetch the real result', async () => {
  await started();
  const { session_id, user_id } = await check();
  t.didit.set(user_id, 'Declined');
  assert.equal((await webhook({ session_id, status: 'Approved' })).status, 200);
  assert.equal((await check()).status, 'Declined');
});

test('unsigned or old webhooks are refused', async () => {
  await started();
  const { session_id, user_id } = await check();
  t.didit.set(user_id, 'Approved');
  assert.equal((await webhook({ session_id }, { secret: 'wrong' })).status, 401);
  assert.equal((await webhook({ session_id }, { age: 3600 })).status, 401);
  assert.equal((await check()).status, 'Not Started');
});

test('each account gets three finished ID checks', async () => {
  const cookie = await started();
  const id = (await check()).user_id;
  for (let i = 0; i < 2; i++) {
    t.didit.set(id, 'Declined');
    await t.get('/buyer/id-return', cookie);
    assert.equal((await t.post('/buyer/id-check', {}, { cookie })).status, 303);
  }
  t.didit.set(id, 'Declined');
  await t.get('/buyer/id-return', cookie);
  assert.equal((await t.post('/buyer/id-check', {}, { cookie })).status, 429);
  assert.equal(t.didit.sessions.size, 3);
});

test('the admin sees the name on the ID', async () => {
  const a = await applicant();
  await confirmEmail(a.cookie);
  await passId(a.cookie, 'Approved', 'BEATRICE OTHERNAME');
  await t.post('/buyer/submit', {}, { cookie: a.cookie });
  const { cookie } = await admin();
  assert.ok((await (await t.get('/admin', cookie)).text()).includes('BEATRICE OTHERNAME'));
});

test('an admin moves a reader through vetting from the admin page', async () => {
  const sample = 'a'.repeat(150);
  const applicant = await join(t, 'viewer', 'ren@example.com');
  await t.post('/reader/apply', { name: 'Ren Reader', experience: 'Six years.', languages: 'English', 'genre:Drama': 'yes', sample_one: sample, sample_two: sample }, { cookie: applicant.cookie });
  const { cookie } = await admin();
  assert.ok((await (await t.get('/admin', cookie)).text()).includes('Send test read'));
  assert.equal((await t.post(`/admin/readers/${await userId('ren@example.com')}`, { action: 'test' }, { cookie })).status, 303);
  assert.equal(t.mail.at(-1).subject, 'Your test read is ready');
});
