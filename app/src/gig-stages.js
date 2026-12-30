// Staged payment for an agreed gig: the client pays for a stage, the writer delivers it, the client approves.
import { now } from './auth.js';
import { sendEmail } from './mail.js';
import * as payments from './payments.js';
import * as payouts from './payouts.js';

export const MARGIN = 0.15;
export const STAGES = [['Outline', 0.3], ['First draft', 0.3], ['Final', 0.4]];

/** The commitment fee is part of the price, so the client's stages share what is left. */
export function plan(gig) {
  const due = gig.budget_cents - gig.fee_cents;
  const writer = Math.floor(gig.budget_cents * (1 - MARGIN));
  let paid = 0, earned = 0;
  return STAGES.map(([name, share], i) => {
    const last = i === STAGES.length - 1;
    const price_cents = last ? due - paid : Math.round(due * share);
    const writer_cents = last ? writer - earned : Math.floor(writer * share);
    paid += price_cents; earned += writer_cents;
    return { n: i + 1, name, price_cents, writer_cents };
  });
}

export const create = (db, gig) => db.batch(plan(gig).map((s) => db.prepare(
  "INSERT OR IGNORE INTO gig_stages (id, gig_id, n, name, price_cents, writer_cents, status) VALUES (?, ?, ?, ?, ?, ?, 'awaiting_payment')"
).bind(`stg-${crypto.randomUUID()}`, gig.id, s.n, s.name, s.price_cents, s.writer_cents)));

export const list = async (db, gigId) => (await db.prepare('SELECT * FROM gig_stages WHERE gig_id = ? ORDER BY n').bind(gigId).all()).results;
export const get = (db, id) => db.prepare('SELECT * FROM gig_stages WHERE id = ?').bind(id).first();
/** The one stage that can move: the first not yet approved. */
export const current = (stages) => stages.find((s) => s.status !== 'approved') ?? null;
export const completed = (stages) => stages.length > 0 && !current(stages);

async function notify(env, userId, gig, what, origin) {
  const user = await env.DB.prepare('SELECT email FROM users WHERE id = ?').bind(userId).first();
  try { await sendEmail(env, user.email, what, `${what} on Open Story Market.\n\nOpen the gig: ${origin}/gigs/${gig.id}`); }
  catch (e) { console.error(e.message); }
}

async function move(db, stage, from, set, ...values) {
  return Boolean(await db.prepare(`UPDATE gig_stages SET ${set} WHERE id = ? AND status = ? RETURNING id`).bind(...values, stage.id, from).first());
}

export async function fund(env, gig, stage, origin, txId = null) {
  if (gig.status !== 'active' || current(await list(env.DB, gig.id))?.id !== stage.id) return false;
  const done = await move(env.DB, stage, 'awaiting_payment', "status = 'funded', paid_at = ?, flw_tx_id = ?", now(), txId);
  if (done) await notify(env, gig.writer_id, gig, `The ${stage.name.toLowerCase()} stage is paid. You can start`, origin);
  return done;
}

/** A payment Flutterwave has confirmed. One that cannot be used is sent back. */
export async function confirmPayment(env, id, tx, origin) {
  const stage = await get(env.DB, id);
  if (!stage) return false;
  const gig = await env.DB.prepare('SELECT * FROM gigs WHERE id = ?').bind(stage.gig_id).first();
  const cents = Math.round(Number(tx.amount) * 100);
  if (tx.currency === 'USD' && cents >= stage.price_cents && (await fund(env, gig, stage, origin, String(tx.id)))) return true;
  if ((await get(env.DB, id)).flw_tx_id === String(tx.id)) return true;
  if (tx.currency === 'USD') await payments.refund(env, id, String(tx.id), cents);
  return false;
}

export async function submit(env, gig, stage, script, origin) {
  if (!['funded', 'submitted'].includes(stage.status)) return false;
  const key = `gigs/${crypto.randomUUID()}`;
  await env.FILES.put(key, script.bytes);
  if (!(await move(env.DB, stage, stage.status, "status = 'submitted', file_key = ?, file_name = ?, note = ''", key, script.name))) {
    await env.FILES.delete(key);
    return false;
  }
  if (stage.file_key) await env.FILES.delete(stage.file_key);
  await notify(env, gig.client_id, gig, `The ${stage.name.toLowerCase()} is ready for you`, origin);
  return true;
}

export async function askChanges(env, gig, stage, note, origin) {
  if (!note) return 'Say what needs changing.';
  if (!(await move(env.DB, stage, 'submitted', "status = 'funded', note = ?", note))) return false;
  await notify(env, gig.writer_id, gig, 'The client asked for changes', origin);
  return true;
}

export async function approve(env, gig, stage, origin) {
  if (!(await move(env.DB, stage, 'submitted', "status = 'approved', approved_at = ?", now()))) return false;
  await notify(env, gig.writer_id, gig, `The ${stage.name.toLowerCase()} was approved`, origin);
  return true;
}

export async function report(db, gig, text) {
  if (gig.status !== 'active') return false;
  if (!text) return 'Describe the problem.';
  await db.prepare('UPDATE gigs SET problem = ? WHERE id = ?').bind(text, gig.id).run();
  return true;
}

export async function rate(db, gig, score) {
  const stars = Number(score);
  if (!completed(await list(db, gig.id))) return false;
  if (!(Number.isInteger(stars) && stars >= 1 && stars <= 5)) return 'Rate from 1 to 5.';
  await db.prepare('UPDATE gigs SET rating = ? WHERE id = ?').bind(stars, gig.id).run();
  return true;
}

export const problems = async (env) => {
  const { results } = await env.DB.prepare("SELECT * FROM gigs WHERE problem <> '' AND status = 'active' ORDER BY created_at LIMIT 50").all();
  return Promise.all(results.map(async (g) => ({ ...g, stages: await list(env.DB, g.id) })));
};

/** Staff settle a problem: release or refund the stage in hand, or end the gig, or clear the report. */
export async function settle(env, adminId, gigId, action, origin) {
  const gig = await env.DB.prepare("SELECT * FROM gigs WHERE id = ? AND problem <> '' AND status = 'active'").bind(gigId).first();
  if (!gig || [gig.client_id, gig.writer_id].includes(adminId)) return 'That cannot be decided.';
  const stage = current(await list(env.DB, gig.id));
  if (action === 'release') {
    if (!stage || !(await approve(env, gig, stage, origin))) return 'There is no delivered work to release.';
  } else if (action === 'end') {
    // Refund a paid stage that was not approved, then close the gig.
    if (stage && ['funded', 'submitted'].includes(stage.status) && (await move(env.DB, stage, stage.status, "status = 'refunded'")) && stage.flw_tx_id) {
      await payments.refund(env, stage.id, stage.flw_tx_id, stage.price_cents);
    }
    await env.DB.prepare("UPDATE gigs SET status = 'cancelled' WHERE id = ?").bind(gig.id).run();
    await notify(env, gig.client_id, gig, 'Our team ended the gig', origin);
    await notify(env, gig.writer_id, gig, 'Our team ended the gig', origin);
  } else if (action !== 'clear') return 'Unknown action.';
  await env.DB.prepare("UPDATE gigs SET problem = '' WHERE id = ?").bind(gig.id).run();
  await env.DB.prepare('INSERT INTO audit_log (actor_id, action, subject_id, note, at) VALUES (?, ?, ?, ?, ?)').bind(adminId, `gig:${action}`, gig.id, gig.problem.slice(0, 500), now()).run();
  return null;
}

/** Approved stages whose writer has not been paid. A reported problem holds them back. */
export async function owed(env) {
  const { results } = await env.DB.prepare(
    `SELECT s.id, s.name, s.writer_cents, g.writer_id, g.format, p.name AS writer_name FROM gig_stages s
     JOIN gigs g ON g.id = s.gig_id JOIN gig_profiles p ON p.user_id = g.writer_id
     WHERE s.status = 'approved' AND s.paid_out_at IS NULL AND g.problem = '' ORDER BY s.approved_at LIMIT 100`
  ).all();
  return Promise.all(results.map(async (s) => ({
    id: s.id, title: `${s.format} gig, ${s.name.toLowerCase()}`, reader_name: s.writer_name, reader_cents: s.writer_cents,
    account: await payouts.account(env, s.writer_id), action: 'paid_stage',
  })));
}
