import { now } from './auth.js';
import { FORMATS, GENRES } from './stories.js';
import { CONTACT } from './readers.js';
import { sendEmail } from './mail.js';
import * as payments from './payments.js';
import * as stages from './gig-stages.js';
import { gigAgreement, GIG_VERSION } from './gig-agreement.js';

export const FEE_CENTS = 1000; // a starting guess to test
// Real money waits until a lawyer's agreement has replaced the draft.
export const open = (env) => ['simulated', 'test'].includes(payments.mode(env)) || (payments.mode(env) === 'live' && !GIG_VERSION.startsWith('draft'));
// Not offered where the client or writer is in California. Each side also confirms this.
export const inCalifornia = (cf) => cf?.country === 'US' && cf?.regionCode === 'CA';

const text = (body, key) => String(body[key] ?? '').trim();
const picked = (body, prefix, all) => all.filter((x) => body[`${prefix}:${x}`] === 'yes').join(', ');

export function readProfile(body) {
  const v = {
    name: text(body, 'name'), bio: text(body, 'bio'), languages: text(body, 'languages'),
    formats: picked(body, 'format', FORMATS), genres: picked(body, 'genre', GENRES),
    min_budget_cents: Math.round(Number(body.min_budget) * 100), min_days: Number(body.min_days), available: body.available === 'yes' ? 1 : 0,
  };
  if (v.name.length < 2 || v.name.length > 80) return { error: 'Enter your name.' };
  if (!v.bio || v.bio.length > 500) return { error: 'Describe your writing in up to 500 characters.' };
  if (!v.languages || v.languages.length > 100) return { error: 'Which languages do you write in?' };
  if (!v.formats || !v.genres) return { error: 'Choose at least one format and one genre.' };
  if (!(v.min_budget_cents >= 1000 && v.min_budget_cents <= 10_000_000)) return { error: 'Enter your lowest budget, from $10.' };
  if (!(Number.isInteger(v.min_days) && v.min_days >= 1 && v.min_days <= 365)) return { error: 'Enter the shortest deadline you accept, in days.' };
  if ([v.name, v.bio, v.languages].some((s) => CONTACT.test(s))) return { error: 'Leave out email addresses, phone numbers and links.' };
  if (body.not_california !== 'yes') return { error: 'Gigs are not offered to people in California.' };
  return { values: v };
}

export async function saveProfile(db, userId, v) {
  const cols = Object.keys(v);
  await db.prepare(`INSERT INTO gig_profiles (user_id, updated_at, ${cols.join(', ')}) VALUES (?, ?, ${cols.map(() => '?').join(', ')})
    ON CONFLICT(user_id) DO UPDATE SET updated_at = excluded.updated_at, ${cols.map((c) => `${c} = excluded.${c}`).join(', ')}`)
    .bind(userId, now(), ...cols.map((c) => v[c])).run();
}
export const profile = (db, userId) => db.prepare('SELECT * FROM gig_profiles WHERE user_id = ?').bind(userId).first();

export function readBrief(body) {
  const v = {
    format: text(body, 'format'), genre: text(body, 'genre'), language: text(body, 'language'), pitch: text(body, 'pitch'), details: text(body, 'details'),
    budget_cents: Math.round(Number(body.budget) * 100), deadline: Math.floor(Date.parse(`${text(body, 'deadline')}T23:59:59Z`) / 1000),
  };
  if (!FORMATS.includes(v.format) || !GENRES.includes(v.genre)) return { error: 'Choose a format and genre.' };
  if (!v.language || v.language.length > 40) return { error: 'Which language should it be written in?' };
  if (!v.pitch || v.pitch.length > 400) return { error: 'Describe your idea in up to 400 characters.' };
  if (v.details.length > 5000) return { error: 'The full details are too long.' };
  if (!(v.budget_cents >= 2000 && v.budget_cents <= 10_000_000)) return { error: 'Enter a budget of at least $20.' };
  if (!(v.deadline > now() + 86400 && v.deadline < now() + 2 * 365 * 86400)) return { error: 'Choose a deadline between tomorrow and two years from now.' };
  if (CONTACT.test(v.pitch) || CONTACT.test(v.details)) return { error: 'Leave out email addresses, phone numbers and links.' };
  if (body.not_california !== 'yes') return { error: 'Gigs are not offered to people in California.' };
  return { values: v };
}

export async function create(db, clientId, v) {
  const id = `gig-${crypto.randomUUID()}`;
  await db.prepare(`INSERT INTO gigs (id, client_id, format, genre, language, pitch, details, budget_cents, deadline, fee_cents, status, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'awaiting_fee', ?)`)
    .bind(id, clientId, v.format, v.genre, v.language, v.pitch, v.details, v.budget_cents, v.deadline, FEE_CENTS, now()).run();
  return id;
}

export const get = (db, id) => db.prepare('SELECT g.*, p.name AS writer_name FROM gigs g LEFT JOIN gig_profiles p ON p.user_id = g.writer_id WHERE g.id = ?').bind(id).first();
export const listFor = async (db, userId) => (await db.prepare(
  "SELECT * FROM gigs WHERE client_id = ?1 OR (writer_id = ?1 AND status IN ('invited','accepted','active')) ORDER BY created_at DESC LIMIT 100"
).bind(userId).all()).results;
export const feesToDecide = async (db) => (await db.prepare('SELECT * FROM gigs WHERE fee_review = 1 ORDER BY created_at LIMIT 100').all()).results;

const has = (list, item) => list.toLowerCase().split(',').map((s) => s.trim()).includes(item.toLowerCase());

/**
 * The top three. Format, language, budget and deadline must fit; a genre match ranks higher,
 * then the writer with fewest gigs in hand. Nothing anyone pays for changes the order.
 */
export async function matches(db, gig) {
  const { results } = await db.prepare(
    `SELECT p.*, (SELECT COUNT(*) FROM gigs x WHERE x.writer_id = p.user_id AND x.status IN ('accepted','active')
       AND NOT (EXISTS (SELECT 1 FROM gig_stages s WHERE s.gig_id = x.id) AND NOT EXISTS (SELECT 1 FROM gig_stages s WHERE s.gig_id = x.id AND s.status <> 'approved'))) AS busy,
       (SELECT CASE WHEN COUNT(DISTINCT x.client_id) >= 3 THEN AVG(x.rating) ELSE 4 END FROM gigs x WHERE x.writer_id = p.user_id AND x.rating IS NOT NULL) AS score
     FROM gig_profiles p JOIN user_roles r ON r.user_id = p.user_id AND r.role = 'writer'
     WHERE p.available = 1 AND p.user_id <> ? AND p.min_budget_cents <= ? AND p.min_days <= ?
       AND p.user_id NOT IN (SELECT writer_id FROM gig_declines WHERE gig_id = ?)`
  ).bind(gig.client_id, gig.budget_cents, Math.floor((gig.deadline - now()) / 86400), gig.id).all();
  return results
    .filter((p) => has(p.formats, gig.format) && has(p.languages, gig.language))
    .sort((a, b) => has(b.genres, gig.genre) - has(a.genres, gig.genre) || b.score - a.score || a.busy - b.busy || a.updated_at - b.updated_at)
    .slice(0, 3);
}

async function notify(env, userId, gig, what, origin) {
  const user = await env.DB.prepare('SELECT email FROM users WHERE id = ?').bind(userId).first();
  try { await sendEmail(env, user.email, what, `${what} on Open Story Market.\n\nOpen the gig: ${origin}/gigs/${gig.id}`); }
  catch (e) { console.error(e.message); }
}

async function move(db, gig, from, set, ...values) {
  return Boolean(await db.prepare(`UPDATE gigs SET ${set} WHERE id = ? AND status = ? RETURNING id`).bind(...values, gig.id, from).first());
}

const refundFee = async (env, gig) => {
  if (gig.flw_tx_id) await payments.refund(env, gig.id, gig.flw_tx_id, gig.fee_cents);
};

/** With nobody left to offer, the fee goes back. */
async function endIfNoMatch(env, id, origin) {
  const gig = await get(env.DB, id);
  if (gig.status !== 'matching' || (await matches(env.DB, gig)).length) return;
  if (!(await move(env.DB, gig, 'matching', "status = 'no_match'"))) return;
  await refundFee(env, gig);
  await notify(env, gig.client_id, gig, 'We found no writer for your brief, so your fee will be refunded', origin);
}

export async function payFee(env, gig, origin, txId = null) {
  if (!open(env) || !(await move(env.DB, gig, 'awaiting_fee', "status = 'matching', paid_at = ?, flw_tx_id = ?", now(), txId))) return false;
  await endIfNoMatch(env, gig.id, origin);
  return true;
}

/** A payment Flutterwave has confirmed. One that cannot be used is sent back. */
export async function confirmPayment(env, id, tx, origin) {
  const gig = await get(env.DB, id);
  if (!gig) return false;
  const cents = Math.round(Number(tx.amount) * 100);
  if (tx.currency === 'USD' && cents >= gig.fee_cents && (await payFee(env, gig, origin, String(tx.id)))) return true;
  if ((await get(env.DB, id)).flw_tx_id === String(tx.id)) return true;
  if (tx.currency === 'USD') await payments.refund(env, id, String(tx.id), cents);
  return false;
}

export async function invite(env, gig, writerId, origin) {
  if (!(await matches(env.DB, gig)).some((p) => p.user_id === writerId)) return false;
  const done = await move(env.DB, gig, 'matching', "status = 'invited', writer_id = ?", writerId);
  if (done) await notify(env, writerId, gig, 'You have been matched with a writing job', origin);
  return done;
}

export async function withdrawInvite(env, gig) {
  return move(env.DB, gig, 'invited', "status = 'matching', writer_id = NULL");
}

export async function decline(env, gig, origin) {
  if (!(await move(env.DB, gig, 'invited', "status = 'matching', writer_id = NULL"))) return false;
  await env.DB.prepare('INSERT OR IGNORE INTO gig_declines (gig_id, writer_id) VALUES (?, ?)').bind(gig.id, gig.writer_id).run();
  await notify(env, gig.client_id, gig, 'The writer declined. Choose another', origin);
  await endIfNoMatch(env, gig.id, origin);
  return true;
}

/** The writer signs first, to accept; the client signs second. Returns an error message, or null. */
export async function sign(env, gig, userId, name, agreed, origin) {
  const [from, to] = userId === gig.writer_id ? ['invited', 'accepted'] : ['accepted', 'active'];
  if (gig.status !== from) return 'There is nothing to sign now.';
  if (!agreed) return 'Tick the box to agree.';
  if (name.length < 2 || name.length > 80) return 'Type your full name.';
  if (!(await move(env.DB, gig, from, 'status = ?', to))) return 'There is nothing to sign now.';
  await env.DB.prepare('INSERT OR REPLACE INTO gig_signatures (gig_id, user_id, signed_name, version, agreement, signed_at) VALUES (?, ?, ?, ?, ?, ?)')
    .bind(gig.id, userId, name, GIG_VERSION, gigAgreement(gig), now()).run();
  if (to === 'active') await stages.create(env.DB, gig);
  if (to === 'accepted') await notify(env, gig.client_id, gig, 'Your writer accepted. Sign to share your idea', origin);
  else await notify(env, gig.writer_id, gig, 'Both have signed. You can now read the full idea', origin);
  return null;
}

/**
 * The fee is returned when we find no match. What happens if the client walks away is for a lawyer to set,
 * so a paid fee is left for staff to decide.
 */
export async function cancel(env, gig) {
  if (!['awaiting_fee', 'matching', 'invited', 'accepted'].includes(gig.status)) return false;
  return move(env.DB, gig, gig.status, "status = 'cancelled', fee_review = ?", gig.paid_at ? 1 : 0);
}

export async function decideFee(env, adminId, id, action) {
  const gig = await get(env.DB, id);
  if (!gig?.fee_review || !['refund', 'keep'].includes(action) || gig.client_id === adminId) return 'That cannot be decided.';
  const claimed = await env.DB.prepare('UPDATE gigs SET fee_review = 0 WHERE id = ? AND fee_review = 1 RETURNING id').bind(id).first();
  if (claimed && action === 'refund') await refundFee(env, gig);
  await env.DB.prepare('INSERT INTO audit_log (actor_id, action, subject_id, note, at) VALUES (?, ?, ?, ?, ?)').bind(adminId, `gig-fee:${action}`, id, '', now()).run();
  return null;
}
