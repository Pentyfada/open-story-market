import { now } from './auth.js';
import { seal, open } from './totp.js';
import { sendEmail } from './mail.js';

const FIELDS = { bank: 100, country: 60, number: 40, name: 100 };

export function readAccount(body) {
  const values = {};
  for (const [key, max] of Object.entries(FIELDS)) {
    values[key] = String(body[key] ?? '').trim();
    if (!values[key] || values[key].length > max) return { error: 'Fill in all the bank details.' };
  }
  values.number = values.number.replace(/\s/g, '');
  if (!/^[A-Za-z0-9-]{6,34}$/.test(values.number)) return { error: 'Check the account number.' };
  return { values };
}

export async function save(env, user, values) {
  const sealed = await seal(env.PAYOUT_KEY, new TextEncoder().encode(JSON.stringify(values)));
  await env.DB.prepare('INSERT INTO payout_accounts (user_id, sealed, updated_at) VALUES (?1, ?2, ?3) ON CONFLICT(user_id) DO UPDATE SET sealed = ?2, updated_at = ?3')
    .bind(user.id, sealed, now()).run();
  // So that a change someone else made does not go unnoticed.
  try { await sendEmail(env, user.email, 'Your payout details were saved', 'The bank details on your reader account were saved just now. If this was not you, contact us straight away.'); }
  catch (e) { console.error(e.message); }
}

export async function account(env, userId) {
  const row = await env.DB.prepare('SELECT sealed, updated_at FROM payout_accounts WHERE user_id = ?').bind(userId).first();
  if (!row || !env.PAYOUT_KEY) return null;
  try { return { ...JSON.parse(new TextDecoder().decode(await open(env.PAYOUT_KEY, row.sealed))), updated_at: row.updated_at }; }
  catch (e) { console.error('Could not read payout details:', e.message); return null; }
}

/** Delivered reports whose reader has not been paid, with where to pay them. */
export async function owed(env) {
  const { results } = await env.DB.prepare(
    `SELECT o.id, o.title, o.reader_id, o.reader_cents, o.complaint, r.name AS reader_name FROM orders o JOIN readers r ON r.user_id = o.reader_id
     WHERE o.status = 'delivered' AND o.paid_out_at IS NULL ORDER BY o.delivered_at LIMIT 100`
  ).all();
  return Promise.all(results.map(async (o) => ({ ...o, account: await account(env, o.reader_id) })));
}

export const failedRefunds = async (db) => (await db.prepare(
  "SELECT f.*, COALESCE(o.title, CASE WHEN f.order_id LIKE 'pre-%' THEN 'AI pass' WHEN f.order_id LIKE 'evt-%' THEN 'Event pass' ELSE 'Writer gig' END) AS title FROM refunds f LEFT JOIN orders o ON o.id = f.order_id WHERE f.status IN ('failed','sending') ORDER BY f.at LIMIT 100"
).all()).results;

/** Staff record what they did in Flutterwave. Returns an error message, or null. */
export async function record(env, adminId, action, id, ref) {
  if (!ref) return 'Enter the Flutterwave reference.';
  let done;
  if (action === 'paid_out') {
    done = await env.DB.prepare(
      "UPDATE orders SET paid_out_at = ?, payout_ref = ? WHERE id = ? AND status = 'delivered' AND paid_out_at IS NULL AND reader_id <> ? AND writer_id <> ? RETURNING id"
    ).bind(now(), ref, id, adminId, adminId).first();
  } else if (action === 'paid_stage') {
    done = await env.DB.prepare(
      `UPDATE gig_stages SET paid_out_at = ?, payout_ref = ? WHERE id = ? AND status = 'approved' AND paid_out_at IS NULL
         AND gig_id IN (SELECT id FROM gigs WHERE problem = '' AND writer_id <> ? AND client_id <> ?) RETURNING id`
    ).bind(now(), ref, id, adminId, adminId).first();
  } else if (action === 'refunded') {
    done = await env.DB.prepare("UPDATE refunds SET status = 'done' WHERE tx_id = ? AND status IN ('failed','sending') RETURNING tx_id").bind(id).first();
  }
  if (!done) return 'That cannot be recorded.';
  await env.DB.prepare('INSERT INTO audit_log (actor_id, action, subject_id, note, at) VALUES (?, ?, ?, ?, ?)').bind(adminId, `money:${action}`, id, ref, now()).run();
  return null;
}
