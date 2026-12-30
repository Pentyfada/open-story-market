import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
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
  await t.post('/buyer/submit', {}, { cookie: a.cookie });
  return a;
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

test('approval needs the ID box, and removal takes access away', async () => {
  await pendingApplicant();
  const { cookie } = await admin();
  assert.equal((await decide(cookie, { action: 'approve' })).status, 400);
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
