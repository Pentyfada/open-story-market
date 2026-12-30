import { now, randomToken, sha256, cleanEmail, TOKEN_MINUTES } from './auth.js';

export const PROOF_TYPES = ['Film or TV credit', 'Company website', 'Industry membership'];
const FREE_MAIL = new Set(['gmail.com', 'googlemail.com', 'yahoo.com', 'yahoo.co.uk', 'ymail.com', 'outlook.com', 'hotmail.com', 'live.com', 'msn.com', 'icloud.com', 'me.com', 'aol.com', 'proton.me', 'protonmail.com', 'gmx.com', 'mail.com', 'zoho.com', 'yandex.com']);
const LIMITS = { full_name: 100, company: 120, country: 60, registration_number: 60, proof_details: 500, project_plan: 2000, reference_name: 100, reference_contact: 200 };

export const getApplication = (db, userId) => db.prepare('SELECT * FROM buyer_applications WHERE user_id = ?').bind(userId).first();
export const editable = (application) => !application || ['draft', 'declined'].includes(application.status);

/** Returns { values } or { error }. */
export function readApplication(body) {
  const values = {};
  for (const [field, max] of Object.entries(LIMITS)) {
    values[field] = String(body[field] ?? '').trim();
    if (values[field].length > max) return { error: `One answer is too long (${field.replace('_', ' ')}, limit ${max}).` };
  }
  if (!values.full_name || !values.country) return { error: 'Enter your full name and country.' };
  const rawEmail = String(body.work_email ?? '').trim();
  values.work_email = rawEmail ? cleanEmail(rawEmail) : '';
  if (values.work_email === null) return { error: 'Enter a valid work email.' };
  if (values.work_email && FREE_MAIL.has(values.work_email.split('@')[1])) {
    return { error: 'Use an email on your company’s own domain, or give a company registration number instead.' };
  }
  values.proof_type = PROOF_TYPES.includes(body.proof_type) ? body.proof_type : '';
  return { values };
}

export async function saveDraft(db, userId, existing, values) {
  const sameEmail = existing && existing.work_email === values.work_email;
  const cols = Object.keys(values);
  await db.prepare(
    `INSERT INTO buyer_applications (user_id, status, updated_at, ${cols.join(', ')}) VALUES (?, 'draft', ?, ${cols.map(() => '?').join(', ')})
     ON CONFLICT(user_id) DO UPDATE SET status = 'draft', updated_at = excluded.updated_at, ${cols.map((c) => `${c} = excluded.${c}`).join(', ')}`
  ).bind(userId, now(), ...cols.map((c) => values[c])).run();
  // A changed work email has to be confirmed again.
  if (existing && !sameEmail) {
    await db.prepare('UPDATE buyer_applications SET work_email_confirmed_at = NULL, work_email_token_hash = NULL WHERE user_id = ?').bind(userId).run();
  }
}

/** What still stops this application from being sent for review. */
export function missing(a) {
  if (!a) return ['your details'];
  const gaps = [];
  if (!a.work_email_confirmed_at && !a.registration_number) gaps.push('a confirmed work email or a company registration number');
  const hasProof = a.proof_type && a.proof_details;
  const newProducer = a.project_plan && a.reference_name && a.reference_contact;
  if (!hasProof && !newProducer) gaps.push('one proof of work, or a project plan and a reference');
  return gaps;
}

/** Returns a confirmation token, or null if asked too often. */
export async function workEmailToken(db, application) {
  const t = now();
  const fresh = t - application.mails_since > TOKEN_MINUTES * 60;
  const sent = fresh ? 0 : application.mails_sent;
  if (sent >= 3) return null;
  const token = randomToken();
  await db.prepare('UPDATE buyer_applications SET work_email_token_hash = ?, work_email_token_expires = ?, mails_sent = ?, mails_since = ? WHERE user_id = ?')
    .bind(await sha256(token), t + 86400, sent + 1, fresh ? t : application.mails_since, application.user_id).run();
  return token;
}

export async function confirmWorkEmail(db, token) {
  const t = now();
  return Boolean(await db.prepare(
    `UPDATE buyer_applications SET work_email_confirmed_at = ?, work_email_token_hash = NULL
     WHERE work_email_token_hash = ? AND work_email_token_expires > ? AND status IN ('draft','declined') RETURNING user_id`
  ).bind(t, await sha256(token), t).first());
}

export async function submit(db, userId) {
  await db.prepare("UPDATE buyer_applications SET status = 'pending', decision_note = '', updated_at = ? WHERE user_id = ? AND status = 'draft'")
    .bind(now(), userId).run();
}

export const pending = async (db) => (await db.prepare(
  `SELECT a.*, u.email AS account_email, i.status AS id_status, i.name_on_id FROM buyer_applications a JOIN users u ON u.id = a.user_id
   LEFT JOIN id_checks i ON i.user_id = a.user_id WHERE a.status = 'pending' ORDER BY a.updated_at LIMIT 50`
).all()).results;

export const verified = async (db) => (await db.prepare(
  `SELECT a.user_id, a.full_name, a.company, i.status AS id_status FROM buyer_verifications v JOIN buyer_applications a ON a.user_id = v.user_id
   LEFT JOIN id_checks i ON i.user_id = v.user_id ORDER BY a.full_name LIMIT 200`
).all()).results;

const log = (db, actor, action, subject, note) =>
  db.prepare('INSERT INTO audit_log (actor_id, action, subject_id, note, at) VALUES (?, ?, ?, ?, ?)').bind(actor, action, subject, note, now());

/** action: approve, decline or revoke. Returns false if the application was not in a state for it. */
export async function decide(db, adminId, userId, action, note) {
  const from = action === 'revoke' ? 'approved' : 'pending';
  const to = action === 'approve' ? 'approved' : 'declined';
  if (adminId === userId) return false; // nobody reviews their own application
  const changed = await db.prepare('UPDATE buyer_applications SET status = ?, decision_note = ?, updated_at = ? WHERE user_id = ? AND status = ? RETURNING user_id')
    .bind(to, note, now(), userId, from).first();
  if (!changed) return false;
  await db.batch([
    action === 'approve'
      ? db.prepare('INSERT OR REPLACE INTO buyer_verifications (user_id, verified_at) VALUES (?, ?)').bind(userId, now())
      : db.prepare('DELETE FROM buyer_verifications WHERE user_id = ?').bind(userId),
    log(db, adminId, `buyer:${action}`, userId, note),
  ]);
  return true;
}
