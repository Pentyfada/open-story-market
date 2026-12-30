// Free checks first, then a 30-day pass. No automatic renewal. Paying never changes any ranking.
import { now } from './auth.js';
import * as payments from './payments.js';
import * as ai from './ai.js';

export const PRICE_CENTS = 500;
export const DAYS = 30;
export const FREE = { full: 1, short: 3 }; // once per account
export const PASS = { full: 10, short: 50 };
const DAILY_LIMIT = 300; // all users together, to cap the AI bill; AI_DAILY_LIMIT overrides

export const open = (env) => Boolean(env.ANTHROPIC_API_KEY);

// Failed checks, and ones abandoned mid-way, do not use up the allowance.
const COUNTS = "(status = 'done' OR (status = 'running' AND at > unixepoch() - 600))";
const used = async (db, userId, scope, passId) => (await db.prepare(
  `SELECT COUNT(*) AS n FROM ai_checks WHERE user_id = ? AND scope = ? AND pass_id IS ? AND ${COUNTS}`
).bind(userId, scope, passId).first()).n;
const passes = async (db, userId) => (await db.prepare(
  "SELECT * FROM premium_passes WHERE user_id = ? AND status = 'active' AND ends_at > ? ORDER BY ends_at"
).bind(userId, now()).all()).results;

export async function allowance(db, userId) {
  const free = {}, paid = { full: 0, short: 0 };
  for (const scope of ['full', 'short']) free[scope] = Math.max(0, FREE[scope] - (await used(db, userId, scope, null)));
  const list = await passes(db, userId);
  for (const p of list) for (const scope of ['full', 'short']) paid[scope] += Math.max(0, PASS[scope] - (await used(db, userId, scope, p.id)));
  return { free, paid, until: list.at(-1)?.ends_at ?? null };
}

/** Takes one check from the free ones, then from the pass ending soonest. One statement, so two clicks cannot take more. */
async function reserve(env, userId, story, kind) {
  const { scope } = ai.KINDS[kind];
  const sources = [[null, FREE[scope]], ...(await passes(env.DB, userId)).map((p) => [p.id, PASS[scope]])];
  for (const [passId, limit] of sources) {
    const row = await env.DB.prepare(`INSERT INTO ai_checks (id, user_id, story_id, title, kind, scope, pass_id, status, at)
      SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, 'running', ?8
      WHERE (SELECT COUNT(*) FROM ai_checks WHERE user_id = ?2 AND scope = ?6 AND pass_id IS ?7 AND ${COUNTS}) < ?9
        AND (SELECT COUNT(*) FROM ai_checks WHERE at > ?8 - 86400) < ?10 RETURNING id`)
      .bind(crypto.randomUUID(), userId, story.id, story.title, kind, scope, passId, now(), limit, Number(env.AI_DAILY_LIMIT) || DAILY_LIMIT).first();
    if (row) return row.id;
  }
  return null;
}

/** Returns { id } or { error }. */
export async function check(env, user, story, kind) {
  const spec = ai.KINDS[kind];
  if (!spec) return { error: 'Choose what to check.' };
  if (story?.owner_id !== user.id) return { error: 'Choose one of your stories.' };
  let work;
  if (spec.text) {
    work = spec.text(story).trim();
    if (!work) return { error: `Add a ${kind === 'genre' ? 'logline or synopsis' : kind} to this story first.` };
  } else {
    const file = story.script_name?.toLowerCase().endsWith('.pdf') && (await env.FILES.get(story.script_key));
    if (!file) return { error: 'Upload the script as a PDF first.' };
    let read;
    try { read = await ai.scriptText(await file.arrayBuffer()); }
    catch (e) { console.error(e.message); return { error: 'This PDF is protected or damaged.' }; }
    if (read.error) return read;
    work = read.text;
  }
  const id = await reserve(env, user.id, story, kind);
  if (!id) return { error: 'You have no checks of this kind left, or the service is busy today.' };
  try {
    const result = await ai.feedback(env, kind, story, work);
    await env.DB.prepare("UPDATE ai_checks SET status = 'done', result = ? WHERE id = ?").bind(result, id).run();
  } catch (e) {
    console.error(e.message);
    await env.DB.prepare("UPDATE ai_checks SET status = 'failed' WHERE id = ?").bind(id).run();
    return { error: 'The check did not work, and was not counted. Please try again.' };
  }
  return { id };
}

export const history = async (db, userId) => (await db.prepare(
  "SELECT id, title, kind, at FROM ai_checks WHERE user_id = ? AND status = 'done' ORDER BY at DESC LIMIT 30"
).bind(userId).all()).results;
export const result = (db, id, userId) => db.prepare("SELECT * FROM ai_checks WHERE id = ? AND user_id = ? AND status = 'done'").bind(id, userId).first();

export const pass = (db, id) => db.prepare('SELECT * FROM premium_passes WHERE id = ?').bind(id).first();
export async function newPass(db, userId) {
  const id = `pre-${crypto.randomUUID()}`;
  await db.prepare("INSERT INTO premium_passes (id, user_id, status, price_cents, created_at) VALUES (?, ?, 'awaiting_payment', ?, ?)").bind(id, userId, PRICE_CENTS, now()).run();
  return pass(db, id);
}
export async function activate(db, id, txId = null) {
  return Boolean(await db.prepare("UPDATE premium_passes SET status = 'active', ends_at = ?, flw_tx_id = ? WHERE id = ? AND status = 'awaiting_payment' RETURNING id")
    .bind(now() + DAYS * 86400, txId, id).first());
}

/** A payment Flutterwave has confirmed. One that cannot be used is sent back. */
export async function confirmPayment(env, id, tx) {
  const row = await pass(env.DB, id);
  if (!row) return false;
  const cents = Math.round(Number(tx.amount) * 100);
  if (tx.currency === 'USD' && cents >= row.price_cents && (await activate(env.DB, id, String(tx.id)))) return true;
  if ((await pass(env.DB, id)).flw_tx_id === String(tx.id)) return true;
  if (tx.currency === 'USD') await payments.refund(env, id, String(tx.id), cents);
  return false;
}
