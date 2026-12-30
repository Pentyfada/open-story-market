import { now } from './auth.js';
import { tell } from './notify.js';

export const WAIT = 7 * 86400;
export const MAX_REMINDERS = 3; // then we stop, until something moves

// Who has the next step. Reminders never advise on price or terms.
const due = (d) => {
  if (d.stage === 'requested') return [[d.writer_id, 'A request is waiting for your answer']];
  if (d.stage === 'accepted') return [[d.buyer_id, 'The NDA is waiting for your signature']];
  if (d.stage === 'reviewing') return [[d.buyer_id, 'Ask to meet, or pass, when you are ready']];
  const both = { meeting: 'Confirm once your meeting has happened', terms: 'Your discussion is still open', offer: 'Mark the offer agreed, or close the room' }[d.stage];
  return [['writer', d.writer_id], ['buyer', d.buyer_id]].filter(([side]) => !d[`${side}_ok`]).map(([, id]) => [id, both]);
};

/** Run once a day. Sends a reminder for each deal that has not moved for seven days. */
export async function sendReminders(env, time = now()) {
  const { results } = await env.DB.prepare(
    `SELECT d.*, s.title FROM deals d JOIN stories s ON s.id = d.story_id
     WHERE d.stage IN ('requested','accepted','reviewing','meeting','terms','offer')
       AND d.updated_at <= ?1 AND d.reminded_at <= ?1 AND d.reminders < ?2 ORDER BY d.updated_at LIMIT 100`
  ).bind(time - WAIT, MAX_REMINDERS).all();
  let sent = 0;
  for (const deal of results) {
    let ok = false;
    for (const [userId, what] of due(deal)) {
      if (await tell(env, userId, deal, what, env.APP_URL)) { ok = true; sent++; }
    }
    // Only a reminder that went out counts.
    if (ok) await env.DB.prepare('UPDATE deals SET reminders = reminders + 1, reminded_at = ? WHERE id = ?').bind(time, deal.id).run();
  }
  return sent;
}
