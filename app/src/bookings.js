import { now } from './auth.js';

export const get = (db, dealId) => db.prepare('SELECT * FROM bookings WHERE deal_id = ?').bind(dealId).first();
export const utc = (at) => new Date(at * 1000).toISOString().slice(0, 16).replace('T', ' ') + ' UTC';

/** `local` is what the date box gives (no time zone). `offset` is minutes behind UTC, from the browser. */
export function readTime(local, offset) {
  if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(local)) return null;
  const minutes = Number(offset) || 0;
  if (Math.abs(minutes) > 14 * 60) return null;
  const at = Math.floor(Date.parse(`${local}Z`) / 1000) + minutes * 60;
  return at > now() && at < now() + 366 * 86400 ? at : null;
}

export async function propose(db, deal, userId, at) {
  await db.batch([
    db.prepare('INSERT OR REPLACE INTO bookings (deal_id, at, proposed_by) VALUES (?, ?, ?)').bind(deal.id, at, userId),
    db.prepare('UPDATE deals SET updated_at = ?, reminders = 0 WHERE id = ?').bind(now(), deal.id),
  ]);
}

/** Only the other side can confirm, and only the time they saw. */
export async function confirm(db, deal, userId, at) {
  return Boolean(await db.prepare('UPDATE bookings SET confirmed = 1 WHERE deal_id = ? AND at = ? AND proposed_by <> ? AND confirmed = 0 RETURNING deal_id')
    .bind(deal.id, at, userId).first());
}

export const cancel = (db, deal) => db.prepare('DELETE FROM bookings WHERE deal_id = ?').bind(deal.id).run();
