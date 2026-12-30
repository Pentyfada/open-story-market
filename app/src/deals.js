import { now } from './auth.js';
import { isVerifiedBuyer } from './stories.js';
import { agreement, NDA_VERSION } from './nda.js';

export const MAX_WAITING = 20;
const OPEN = ['requested', 'accepted', 'reviewing', 'meeting', 'terms', 'offer'];
export const isOpen = (deal) => OPEN.includes(deal.stage);
// The script and chat are available once the NDA is signed, until the room is closed.
const SIGNED = ['reviewing', 'meeting', 'terms', 'offer', 'agreed'];
export const hasChat = (deal) => SIGNED.includes(deal.stage) || deal.stage === 'closed';
export const canPost = (deal) => SIGNED.includes(deal.stage);
export const MAX_MESSAGE = 2000;
const MAX_PER_HOUR = 60;

const SELECT = `SELECT d.*, s.title, s.script_key, s.script_name, a.full_name AS buyer_name, a.company, a.country AS buyer_country
  FROM deals d JOIN stories s ON s.id = d.story_id LEFT JOIN buyer_applications a ON a.user_id = d.buyer_id`;

/** Returns the deal only to its writer or its buyer. */
export async function getFor(db, dealId, userId) {
  return db.prepare(`${SELECT} WHERE d.id = ? AND (d.writer_id = ? OR d.buyer_id = ?)`).bind(dealId, userId, userId).first();
}
export async function listFor(db, userId) {
  return (await db.prepare(`${SELECT} WHERE d.writer_id = ? OR d.buyer_id = ? ORDER BY d.updated_at DESC LIMIT 100`).bind(userId, userId).all()).results;
}
export const forStory = (db, storyId, buyerId) => db.prepare('SELECT id FROM deals WHERE story_id = ? AND buyer_id = ?').bind(storyId, buyerId).first();

/** Returns { id } or { error }. */
export async function request(db, user, story, message) {
  if (!(await isVerifiedBuyer(db, user))) return { error: 'Only verified buyers can ask for access.' };
  if (!story?.published_at || story.owner_id === user.id) return { error: 'You cannot request this story.' };
  const existing = await forStory(db, story.id, user.id);
  if (existing) return { id: existing.id };
  const { n } = await db.prepare("SELECT COUNT(*) AS n FROM deals WHERE buyer_id = ? AND stage = 'requested'").bind(user.id).first();
  if (n >= MAX_WAITING) return { error: `You already have ${MAX_WAITING} requests waiting. Wait for some answers first.` };
  const id = crypto.randomUUID();
  const t = now();
  const added = await db.prepare("INSERT OR IGNORE INTO deals (id, story_id, writer_id, buyer_id, message, stage, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 'requested', ?, ?)")
    .bind(id, story.id, story.owner_id, user.id, message, t, t).run();
  return { id: (await forStory(db, story.id, user.id)).id, created: added.meta.changes > 0 };
}

export const accept = (db, deal, writerName) => db.prepare("UPDATE deals SET stage = 'accepted', writer_name = ?, reminders = 0, updated_at = ? WHERE id = ? AND stage = 'requested'")
  .bind(writerName, now(), deal.id).run();
export const decline = (db, deal) => db.prepare("UPDATE deals SET stage = 'declined', updated_at = ? WHERE id = ? AND stage = 'requested'")
  .bind(now(), deal.id).run();
export const close = (db, deal, userId) => db.prepare("UPDATE deals SET stage = 'closed', closed_by = ?, updated_at = ? WHERE id = ? AND stage IN ('requested','accepted','reviewing','meeting','terms','offer')")
  .bind(userId, now(), deal.id).run();

export const agreementFor = (deal) => agreement({ writer: deal.writer_name, buyer: deal.buyer_name, title: deal.title });
const same = (a, b) => a.trim().replace(/\s+/g, ' ').toLowerCase() === b.trim().replace(/\s+/g, ' ').toLowerCase();

/** Returns an error message, or null once signed. */
export async function sign(db, deal, typedName, agreed) {
  if (deal.stage !== 'accepted') return 'There is nothing to sign.';
  if (!agreed) return 'Tick the box to agree.';
  if (!same(typedName, deal.buyer_name)) return `Type your name exactly as verified: ${deal.buyer_name}`;
  const t = now();
  await db.batch([
    db.prepare('INSERT OR IGNORE INTO nda_signatures (deal_id, story_id, writer_id, buyer_id, signed_name, version, agreement, signed_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .bind(deal.id, deal.story_id, deal.writer_id, deal.buyer_id, typedName.trim(), NDA_VERSION, agreementFor(deal), t),
    db.prepare("UPDATE deals SET stage = 'reviewing', reminders = 0, updated_at = ? WHERE id = ? AND stage = 'accepted'").bind(t, deal.id),
  ]);
  return null;
}

export const signature = (db, dealId) => db.prepare('SELECT * FROM nda_signatures WHERE deal_id = ?').bind(dealId).first();

/** The script opens only for this deal's buyer, who is still verified and has signed. */
export async function mayRead(db, deal, user) {
  if (deal && (await db.prepare('SELECT 1 FROM stories WHERE id = ? AND taken_down = 1').bind(deal.story_id).first())) return false;
  return Boolean(deal && deal.buyer_id === user.id && SIGNED.includes(deal.stage) && (await isVerifiedBuyer(db, user)) && (await signature(db, deal.id)));
}
export const logView = (db, deal) => db.prepare('INSERT INTO view_log (deal_id, buyer_id, file_key, at) VALUES (?, ?, ?, ?)')
  .bind(deal.id, deal.buyer_id, deal.script_key, now()).run();
export async function views(db, dealId) {
  return (await db.prepare('SELECT at FROM view_log WHERE deal_id = ? ORDER BY at DESC, id DESC LIMIT 50').bind(dealId).all()).results;
}

/**
 * Moves a deal on. 'meet': the buyer asks to meet. 'met' and 'agreed': both sides must confirm.
 * 'offer': either side records that an offer was made. Returns true if the stage changed.
 */
export async function advance(db, deal, userId, step) {
  const t = now();
  const move = async (from, to) => Boolean(await db.prepare(
    'UPDATE deals SET stage = ?, writer_ok = 0, buyer_ok = 0, reminders = 0, updated_at = ? WHERE id = ? AND stage = ? RETURNING id'
  ).bind(to, t, deal.id, from).first());
  if (step === 'meet') return userId === deal.buyer_id && move('reviewing', 'meeting');
  if (step === 'offer') return move('terms', 'offer');
  const [from, to] = step === 'met' ? ['meeting', 'terms'] : step === 'agreed' ? ['offer', 'agreed'] : [];
  if (!from) return false;
  const mine = userId === deal.writer_id ? 'writer_ok' : 'buyer_ok';
  await db.prepare(`UPDATE deals SET ${mine} = 1, reminders = 0, updated_at = ? WHERE id = ? AND stage = ?`).bind(t, deal.id, from).run();
  return Boolean(await db.prepare(
    'UPDATE deals SET stage = ?, writer_ok = 0, buyer_ok = 0 WHERE id = ? AND stage = ? AND writer_ok = 1 AND buyer_ok = 1 RETURNING id'
  ).bind(to, deal.id, from).first());
}

export async function messages(db, dealId) {
  return (await db.prepare('SELECT * FROM (SELECT * FROM messages WHERE deal_id = ? ORDER BY id DESC LIMIT 100) ORDER BY id').bind(dealId).all()).results;
}

/** Returns { error }, or { notify } saying whether to email the other side. */
export async function post(db, deal, userId, text) {
  const body = text.trim();
  if (!canPost(deal)) return { error: 'This chat is not open.' };
  if (!body || body.length > MAX_MESSAGE) return { error: `Write a message of up to ${MAX_MESSAGE} characters.` };
  const t = now();
  const recent = await db.prepare('SELECT COUNT(*) AS n FROM messages WHERE deal_id = ? AND sender_id = ? AND at > ?').bind(deal.id, userId, t - 3600).first();
  if (recent.n >= MAX_PER_HOUR) return { error: 'You are sending messages very fast. Try again later.' };
  await db.batch([
    db.prepare('INSERT INTO messages (deal_id, sender_id, body, at) VALUES (?, ?, ?, ?)').bind(deal.id, userId, body, t),
    db.prepare('UPDATE deals SET updated_at = ?, reminders = 0 WHERE id = ?').bind(t, deal.id),
  ]);
  return { notify: recent.n === 0 }; // at most one email an hour for each sender
}
