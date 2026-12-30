// Government ID check by Didit (https://docs.didit.me). Swap this file to use another service.
import { now } from './auth.js';

const API = 'https://verification.didit.me/v3';
const PAGE = 'https://verify.didit.me/';
const UNFINISHED = ['Not Started', 'In Progress', 'Resubmitted', 'Awaiting User'];
const STATUSES = [...UNFINISHED, 'Approved', 'Declined', 'In Review', 'Abandoned', 'Expired', 'Kyc Expired'];
export const MAX_ATTEMPTS = 3; // each finished check is charged for

export const configured = (env) => Boolean(env.DIDIT_API_KEY && env.DIDIT_WORKFLOW_ID);
export const getCheck = (db, userId) => db.prepare('SELECT * FROM id_checks WHERE user_id = ?').bind(userId).first();
/** Good enough to send the application to staff. Approval itself needs 'Approved'. */
export const readyForReview = (check) => ['Approved', 'In Review'].includes(check?.status);
export const canStart = (check) => !check || UNFINISHED.includes(check.status) ||
  (!readyForReview(check) && check.attempts < MAX_ATTEMPTS);

async function call(env, path, init = {}) {
  const res = await fetch(API + path, { ...init, headers: { 'x-api-key': env.DIDIT_API_KEY, 'content-type': 'application/json' } });
  if (!res.ok) throw new Error(`ID service answered ${res.status}`);
  return res.json();
}

/** Opens (or reopens) a check and returns the address of the ID service's page. */
export async function start(env, userId, callback) {
  const session = await call(env, '/session/', {
    method: 'POST',
    body: JSON.stringify({ workflow_id: env.DIDIT_WORKFLOW_ID, vendor_data: userId, callback }),
  });
  if (!session.session_id || !String(session.url).startsWith(PAGE)) throw new Error('ID service sent an unexpected answer');
  await env.DB.prepare(
    `INSERT INTO id_checks (user_id, session_id, status, updated_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET attempts = attempts + (session_id != excluded.session_id),
       session_id = excluded.session_id, status = excluded.status, name_on_id = '', updated_at = excluded.updated_at`
  ).bind(userId, session.session_id, STATUSES.includes(session.status) ? session.status : 'Not Started', now()).run();
  return session.url;
}

/** Asks the ID service for the real result. Nothing sent by a browser or webhook is taken as the result. */
export async function refresh(env, check) {
  const data = await call(env, `/session/${encodeURIComponent(check.session_id)}/decision/`);
  if (data.vendor_data && data.vendor_data !== check.user_id) throw new Error('ID check belongs to someone else');
  if (!STATUSES.includes(data.status)) throw new Error('ID service sent an unknown status');
  const id = data.id_verifications?.[0] ?? data.id_verification ?? {};
  const name = String(id.full_name || [id.first_name, id.last_name].filter(Boolean).join(' ')).slice(0, 150);
  await env.DB.prepare('UPDATE id_checks SET status = ?, name_on_id = ?, updated_at = ? WHERE user_id = ? AND session_id = ?')
    .bind(data.status, name, now(), check.user_id, check.session_id).run();
}

/** True if the message was signed with our webhook secret and is recent. */
export async function signed(secret, rawBody, signature, timestamp) {
  if (!secret || !/^[0-9a-f]{64}$/.test(signature ?? '') || !(Math.abs(now() - Number(timestamp)) <= 300)) return false;
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']);
  return crypto.subtle.verify('HMAC', key, Uint8Array.from(signature.match(/../g), (h) => parseInt(h, 16)), rawBody);
}
