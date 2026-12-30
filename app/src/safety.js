// Reports about stories, taking a story down, and deleting an account.
import { now } from './auth.js';
import { sendEmail } from './mail.js';
import { alertStaff } from './alerts.js';

export const REASONS = ['It copies my work or someone else’s', 'It shows private details about a person', 'Hateful, sexual or violent content', 'Scam or spam', 'Something else'];

export async function report(env, user, story, reason, details, origin) {
  if (!REASONS.includes(reason)) return 'Choose a reason.';
  if (!details) return 'Say what is wrong.';
  const done = await env.DB.prepare(`INSERT INTO reports (id, story_id, user_id, reason, details, status, at)
    SELECT ?1, ?2, ?3, ?4, ?5, 'open', ?6 WHERE NOT EXISTS (SELECT 1 FROM reports WHERE story_id = ?2 AND user_id = ?3 AND status = 'open') RETURNING id`)
    .bind(crypto.randomUUID(), story.id, user.id, reason, details.slice(0, 1000), now()).first();
  if (done) await alertStaff(env, 'report', 'a story was reported', `A story was reported. Review it at ${origin}/admin`);
  return null;
}

export const openReports = async (db) => (await db.prepare(
  `SELECT r.*, s.title, u.email AS reporter FROM reports r JOIN stories s ON s.id = r.story_id LEFT JOIN users u ON u.id = r.user_id
   WHERE r.status = 'open' ORDER BY r.at LIMIT 100`).all()).results;
export const takenDown = async (db) => (await db.prepare('SELECT id, title FROM stories WHERE taken_down = 1 ORDER BY title LIMIT 100').all()).results;

/** 'remove' or 'dismiss' a report, or 'restore' a story. The writer is told why. Returns an error message, or null. */
export async function decide(env, adminId, action, id, note) {
  const db = env.DB;
  let storyId = id;
  if (action !== 'restore') {
    const row = await db.prepare("SELECT story_id FROM reports WHERE id = ? AND status = 'open'").bind(id).first();
    if (!row || !['remove', 'dismiss'].includes(action)) return 'That report is already dealt with.';
    storyId = row.story_id;
  }
  if (action !== 'dismiss' && !note) return 'Give a reason. The writer will see it.';
  const story = await db.prepare('SELECT s.title, u.email FROM stories s JOIN users u ON u.id = s.owner_id WHERE s.id = ?').bind(storyId).first();
  if (!story) return 'Story not found.';
  const audit = db.prepare('INSERT INTO audit_log (actor_id, action, subject_id, note, at) VALUES (?, ?, ?, ?, ?)').bind(adminId, `story ${action}`, storyId, note, now());
  if (action === 'dismiss') await db.batch([db.prepare("UPDATE reports SET status = 'dismissed' WHERE id = ?").bind(id), audit]);
  if (action === 'remove') await db.batch([
    db.prepare('UPDATE stories SET taken_down = 1, published_at = NULL WHERE id = ?').bind(storyId),
    db.prepare("UPDATE reports SET status = 'removed' WHERE story_id = ? AND status = 'open'").bind(storyId), audit]);
  if (action === 'restore') await db.batch([db.prepare('UPDATE stories SET taken_down = 0 WHERE id = ?').bind(storyId), audit]);
  if (action !== 'dismiss') {
    const text = action === 'remove'
      ? `Your story "${story.title}" was taken down.\n\nReason: ${note}\n\nReply to ${env.CONTACT_EMAIL || 'us'} if you think this is wrong.`
      : `Your story "${story.title}" was restored. You can publish it again.\n\n${note}`;
    try { await sendEmail(env, story.email, 'About your story on Open Story Market', text); }
    catch (e) { console.error(e.message); }
  }
  return null;
}

/** Why an account cannot be deleted yet: work or money still in progress. */
export async function blockers(db, user) {
  const has = async (sql) => Boolean(await db.prepare(sql).bind(user.id).first());
  const list = [];
  if (user.roles.includes('admin')) list.push('Staff accounts are removed by another administrator.');
  if (await has("SELECT 1 FROM orders WHERE (writer_id = ?1 OR reader_id = ?1) AND status IN ('paid','conflict','accepted','submitted')")) list.push('A report order is still open.');
  if (await has("SELECT 1 FROM orders WHERE reader_id = ?1 AND status = 'delivered' AND paid_out_at IS NULL")) list.push('We still owe you for a report.');
  if (await has(`SELECT 1 FROM gigs g WHERE (g.client_id = ?1 OR g.writer_id = ?1) AND (g.fee_review = 1 OR g.status IN ('matching','invited','accepted')
    OR (g.status = 'active' AND (SELECT COUNT(*) FROM gig_stages s WHERE s.gig_id = g.id AND s.status = 'approved') < 3))`)) list.push('A writer gig is still open.');
  if (await has("SELECT 1 FROM gig_stages s JOIN gigs g ON g.id = s.gig_id WHERE g.writer_id = ?1 AND s.status = 'approved' AND s.paid_out_at IS NULL")) list.push('We still owe you for a gig.');
  return list;
}

/** Removes the account, its stories and files. Payment records and signed agreements are kept. */
export async function deleteAccount(env, user) {
  const db = env.DB;
  if ((await blockers(db, user)).length) return false;
  const { results } = await db.prepare(`SELECT script_key AS k FROM stories WHERE owner_id = ?1 AND script_key IS NOT NULL
    UNION SELECT script_key FROM orders WHERE writer_id = ?1 AND script_key IS NOT NULL
    UNION SELECT script_key FROM event_entries WHERE writer_id = ?1 AND status <> 'withdrawn'
    UNION SELECT s.file_key FROM gig_stages s JOIN gigs g ON g.id = s.gig_id WHERE g.client_id = ?1 AND s.file_key IS NOT NULL`).bind(user.id).all();
  await db.batch([
    "UPDATE orders SET title = 'Deleted', logline = '', synopsis = '', report = NULL, script_key = NULL, rating_comment = '', complaint = '', status = CASE status WHEN 'awaiting_payment' THEN 'cancelled' ELSE status END WHERE writer_id = ?1",
    "UPDATE gigs SET pitch = '', details = '', status = CASE status WHEN 'awaiting_fee' THEN 'cancelled' ELSE status END WHERE client_id = ?1",
    'DELETE FROM gig_profiles WHERE user_id = ?1',
    'DELETE FROM ai_checks WHERE user_id = ?1',
    'DELETE FROM scores WHERE judge_id = ?1 OR entry_n IN (SELECT n FROM event_entries WHERE writer_id = ?1)',
    'DELETE FROM event_entries WHERE writer_id = ?1',
    'DELETE FROM login_tokens WHERE email = (SELECT email FROM users WHERE id = ?1)',
    'DELETE FROM users WHERE id = ?1',
  ].map((sql) => db.prepare(sql).bind(user.id)));
  // After the records, so that a failure above leaves nothing half gone.
  if (results.length) await env.FILES.delete(results.map((r) => r.k));
  return true;
}
