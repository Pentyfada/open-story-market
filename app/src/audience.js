// Following, voting, the monthly Most Wanted contest, story updates and combined demand figures.
import { now } from './auth.js';
import { sendEmail } from './mail.js';
import { GENRES } from './stories.js';

export const PICKS = 3;
export const UPDATE_GAP = 7 * 86400;
export const MAX_UPDATE = 500;
export const SMALL = 5; // request and meeting figures below this are not shown, so no buyer can be picked out

export const monthOf = (t = now()) => new Date(t * 1000).toISOString().slice(0, 7);
export const monthName = (m) => new Date(`${m}-01T00:00:00Z`).toLocaleString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
export function closesIn(t = now()) {
  const d = new Date(t * 1000);
  const left = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1) / 1000 - t;
  return `${Math.floor(left / 86400)}d ${Math.floor(left / 3600) % 24}h ${Math.floor(left / 60) % 60}m`;
}

// A story competes while it is published, shows its logline, was not removed and has not won before.
const ELIGIBLE = `s.contest_entered_at IS NOT NULL AND s.contest_removed = 0 AND s.published_at IS NOT NULL
  AND s.logline_public = 1 AND s.id NOT IN (SELECT story_id FROM winners)`;
export const eligible = async (db, storyId) => Boolean(await db.prepare(`SELECT 1 FROM stories s WHERE s.id = ? AND ${ELIGIBLE}`).bind(storyId).first());

/** Returns an error message, or null. Entering needs a published story with a public logline. */
export async function enter(db, story) {
  if (!story.published_at || !story.logline_public || !story.logline) return 'Publish the story and show its logline to the public first.';
  if (story.contest_removed) return 'This story was removed from the contest by our staff.';
  await db.prepare('UPDATE stories SET contest_entered_at = COALESCE(contest_entered_at, ?) WHERE id = ?').bind(now(), story.id).run();
  return null;
}
export const withdraw = (db, story) => db.prepare('UPDATE stories SET contest_entered_at = NULL WHERE id = ?').bind(story.id).run();

/** Fixes last month's winner, once. Most votes wins; a tie goes to whoever reached that number first. */
export async function closeMonth(db, t = now()) {
  const d = new Date(t * 1000);
  const month = monthOf(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1) / 1000 - 1);
  if (await db.prepare('SELECT 1 FROM winners WHERE month = ?').bind(month).first()) return;
  const top = await db.prepare(
    `SELECT v.story_id, COUNT(*) AS n, MAX(v.at) AS reached FROM votes v JOIN stories s ON s.id = v.story_id
     WHERE v.month = ? AND ${ELIGIBLE} GROUP BY v.story_id ORDER BY n DESC, reached ASC, s.contest_entered_at ASC LIMIT 1`
  ).bind(month).first();
  await db.prepare('INSERT OR IGNORE INTO winners (month, story_id, votes) VALUES (?, ?, ?)').bind(month, top?.story_id ?? '', top?.n ?? 0).run();
}

export async function board(db, genre, month = monthOf()) {
  const args = [month];
  if (genre) args.push(genre);
  return (await db.prepare(
    `SELECT s.id, s.title, s.genre, s.logline, s.owner_id, COUNT(v.user_id) AS n, MAX(v.at) AS reached FROM stories s
     LEFT JOIN votes v ON v.story_id = s.id AND v.month = ? WHERE ${ELIGIBLE} ${genre ? 'AND s.genre = ?' : ''}
     GROUP BY s.id ORDER BY n DESC, reached ASC, s.contest_entered_at ASC LIMIT 50`
  ).bind(...args).all()).results;
}

// Only shown while the winning story is still public.
export const winner = (db, month) => db.prepare(
  `SELECT w.month, s.id, s.title, s.genre, s.logline, s.logline_public FROM winners w JOIN stories s ON s.id = w.story_id
   WHERE w.month = ? AND s.published_at IS NOT NULL AND s.contest_removed = 0`).bind(month).first();
export const lastWinner = async (db) => {
  const row = await db.prepare("SELECT month FROM winners WHERE story_id <> '' ORDER BY month DESC LIMIT 1").first();
  return row ? winner(db, row.month) : null;
};

export const myPicks = async (db, userId, month = monthOf()) =>
  new Set((await db.prepare('SELECT story_id FROM votes WHERE user_id = ? AND month = ?').bind(userId, month).all()).results.map((r) => r.story_id));

/** Returns an error message, or null. */
export async function vote(db, userId, story) {
  if (!story || !(await eligible(db, story.id))) return 'This story is not in the contest.';
  if (story.owner_id === userId) return 'You cannot vote for your own story.';
  const month = monthOf();
  // One statement, so two quick taps cannot get round the limit.
  await db.prepare(`INSERT OR IGNORE INTO votes (user_id, story_id, month, at) SELECT ?1, ?2, ?3, ?4
     WHERE (SELECT COUNT(*) FROM votes WHERE user_id = ?1 AND month = ?3) < ?5`).bind(userId, story.id, month, now(), PICKS).run();
  return (await myPicks(db, userId, month)).has(story.id) ? null : `You have used your ${PICKS} picks this month. Remove one to choose another.`;
}
export const unvote = (db, userId, storyId) => db.prepare('DELETE FROM votes WHERE user_id = ? AND story_id = ? AND month = ?').bind(userId, storyId, monthOf()).run();

export const follow = (db, userId, story) => db.prepare('INSERT OR IGNORE INTO follows (user_id, story_id, at) VALUES (?, ?, ?)').bind(userId, story.id, now()).run();
export const unfollow = (db, userId, storyId) => db.prepare('DELETE FROM follows WHERE user_id = ? AND story_id = ?').bind(userId, storyId).run();

/** What one person has done with one story. */
export async function mine(db, userId, storyId) {
  const row = await db.prepare(`SELECT
      EXISTS (SELECT 1 FROM follows WHERE user_id = ?1 AND story_id = ?2) AS following,
      EXISTS (SELECT 1 FROM votes WHERE user_id = ?1 AND story_id = ?2 AND month = ?3) AS voted,
      EXISTS (SELECT 1 FROM votes WHERE user_id = ?1 AND story_id = ?2) AS backed`).bind(userId, storyId, monthOf()).first();
  return { following: Boolean(row.following), voted: Boolean(row.voted), backed: Boolean(row.backed) };
}

export async function myStoriesBackedOrFollowed(db, userId) {
  return (await db.prepare(`SELECT s.id, s.title, s.genre,
      EXISTS (SELECT 1 FROM votes v WHERE v.user_id = ?1 AND v.story_id = s.id) AS backed,
      EXISTS (SELECT 1 FROM follows f WHERE f.user_id = ?1 AND f.story_id = s.id) AS following
    FROM stories s WHERE s.published_at IS NOT NULL AND (backed OR following) ORDER BY s.title LIMIT 100`).bind(userId).all()).results;
}

export const updates = async (db, storyId) =>
  (await db.prepare('SELECT body, at FROM story_updates WHERE story_id = ? ORDER BY id DESC LIMIT 10').bind(storyId).all()).results;

/** A short public note from the writer. At most one a week, so followers are not flooded. */
export async function postUpdate(db, story, text) {
  const body = text.trim();
  if (!story.published_at) return 'Publish the story before posting updates.';
  if (!body || body.length > MAX_UPDATE) return `Write up to ${MAX_UPDATE} characters.`;
  const t = now();
  const added = await db.prepare(`INSERT INTO story_updates (story_id, body, at) SELECT ?1, ?2, ?3
    WHERE NOT EXISTS (SELECT 1 FROM story_updates WHERE story_id = ?1 AND at > ?4) RETURNING id`).bind(story.id, body, t, t - UPDATE_GAP).first();
  if (!added) return 'You can post one update a week.';
  await db.prepare('INSERT OR IGNORE INTO outbox (update_id, user_id) SELECT ?, user_id FROM follows WHERE story_id = ?').bind(added.id, story.id).run();
  return null;
}

/** Part of the daily run. Sends waiting update emails to people who still follow. */
export async function sendUpdates(env, limit = 200) {
  const { results } = await env.DB.prepare(`SELECT o.update_id, o.user_id, u.email, s.id AS story_id, s.title,
      s.published_at, EXISTS (SELECT 1 FROM follows f WHERE f.user_id = o.user_id AND f.story_id = s.id) AS following
    FROM outbox o JOIN story_updates su ON su.id = o.update_id JOIN stories s ON s.id = su.story_id JOIN users u ON u.id = o.user_id
    ORDER BY o.update_id LIMIT ?`).bind(limit).all();
  let sent = 0;
  for (const r of results) {
    if (r.following && r.published_at) {
      try {
        await sendEmail(env, r.email, `News about ${r.title}`, `The writer of "${r.title}" posted an update.\n\nRead it: ${env.APP_URL}/stories/${r.story_id}\n\nTo stop these emails, open that page and tap "Following".`);
        sent++;
      } catch (e) {
        console.error(e.message);
        continue; // stays in the outbox for the next run
      }
    }
    await env.DB.prepare('DELETE FROM outbox WHERE update_id = ? AND user_id = ?').bind(r.update_id, r.user_id).run();
  }
  return sent;
}

export async function countSearch(db, genre) {
  if (!GENRES.includes(genre)) return;
  await db.prepare('INSERT INTO search_counts (day, genre, n) VALUES (?, ?, 1) ON CONFLICT(day, genre) DO UPDATE SET n = n + 1')
    .bind(new Date().toISOString().slice(0, 10), genre).run();
}

/** A writer's own stories: what interest each one has. Counts only, never names. */
export async function interest(db, ownerId) {
  const since = now() - 30 * 86400;
  return (await db.prepare(`SELECT s.id,
      (SELECT COUNT(*) FROM follows f WHERE f.story_id = s.id) AS follows,
      (SELECT COUNT(*) FROM votes v WHERE v.story_id = s.id AND v.month = ?2) AS votes,
      (SELECT COUNT(*) FROM deals d WHERE d.story_id = s.id AND d.created_at > ?3) AS requests
    FROM stories s WHERE s.owner_id = ?1`).bind(ownerId, monthOf(), since).all()).results;
}

/** Combined demand by genre over the last 30 days. */
export async function demand(db) {
  const since = now() - 30 * 86400;
  const day = new Date(since * 1000).toISOString().slice(0, 10);
  const group = async (sql, ...args) => Object.fromEntries((await db.prepare(sql).bind(...args).all()).results.map((r) => [r.genre, r.n]));
  const byStory = (table, when) => group(`SELECT s.genre, COUNT(*) AS n FROM ${table} x JOIN stories s ON s.id = x.story_id WHERE ${when} > ? GROUP BY s.genre`, since);
  const [searches, votes, follows, requests, meetings] = await Promise.all([
    group('SELECT genre, SUM(n) AS n FROM search_counts WHERE day >= ? GROUP BY genre', day),
    byStory('votes', 'x.at'), byStory('follows', 'x.at'), byStory('deals', 'x.created_at'),
    group(`SELECT s.genre, COUNT(*) AS n FROM deals x JOIN stories s ON s.id = x.story_id
      WHERE x.stage IN ('meeting','terms','offer','agreed') AND x.updated_at > ? GROUP BY s.genre`, since),
  ]);
  const few = (n = 0) => (n > 0 && n < SMALL ? `under ${SMALL}` : n);
  return GENRES.map((genre) => ({
    genre, searches: searches[genre] ?? 0, votes: votes[genre] ?? 0, follows: follows[genre] ?? 0,
    requests: few(requests[genre]), meetings: few(meetings[genre]),
    weight: (searches[genre] ?? 0) + (votes[genre] ?? 0) + (follows[genre] ?? 0) + (requests[genre] ?? 0) + (meetings[genre] ?? 0),
  })).filter((g) => g.weight > 0).sort((a, b) => b.weight - a.weight);
}

export async function entered(db) {
  return (await db.prepare(`SELECT s.id, s.title, s.contest_removed,
      (SELECT COUNT(*) FROM votes v WHERE v.story_id = s.id AND v.month = ?) AS n
    FROM stories s WHERE s.contest_entered_at IS NOT NULL ORDER BY s.contest_removed, n DESC LIMIT 100`).bind(monthOf()).all()).results;
}
/** Staff control. Removing also takes away this month's votes for the story. */
export async function setRemoved(db, adminId, storyId, removed, note) {
  const found = await db.prepare('UPDATE stories SET contest_removed = ? WHERE id = ? RETURNING id').bind(removed ? 1 : 0, storyId).first();
  if (!found) return false;
  if (removed) await db.prepare('DELETE FROM votes WHERE story_id = ? AND month = ?').bind(storyId, monthOf()).run();
  await db.prepare('INSERT INTO audit_log (actor_id, action, subject_id, note, at) VALUES (?, ?, ?, ?, ?)')
    .bind(adminId, removed ? 'contest:remove' : 'contest:restore', storyId, note, now()).run();
  return true;
}
