// The annual virtual event: free submissions, judging without names, selection, awards, passes and live pitches.
import { now } from './auth.js';
import { sendEmail } from './mail.js';
import * as payments from './payments.js';
import * as video from './video.js';
import { isVerifiedBuyer } from './stories.js';

export const CLOSES = Date.UTC(2027, 7, 31, 23, 59, 59) / 1000;
export const DATES = '9–11 December 2027';
export const MAX_ENTRIES = 3; // for each writer
export const PASSES = { attendee: { name: 'Attendee pass', cents: 1000 }, buyer: { name: 'Buyer pass', cents: 5000 } };

export const closes = (env) => Number(env.EVENT_CLOSES) || CLOSES;
export const open = (env) => now() <= closes(env);
const one = (db, sql, ...v) => db.prepare(sql).bind(...v).first();
const all = async (db, sql, ...v) => (await db.prepare(sql).bind(...v).all()).results;

export const mine = (db, userId) => all(db, "SELECT * FROM event_entries WHERE writer_id = ? AND status <> 'withdrawn' ORDER BY n", userId);

/** Keeps a copy of the story as it was, so judges all read the same thing. */
export async function submit(env, user, story, nameRemoved) {
  if (!open(env)) return 'Submissions are closed.';
  if (story?.owner_id !== user.id || story.taken_down) return 'Choose one of your stories.';
  if (!story.logline || !story.synopsis) return 'Add a logline and synopsis to the story first.';
  if (!story.script_name?.toLowerCase().endsWith('.pdf')) return 'Upload the script as a PDF first.';
  if (!nameRemoved) return 'Confirm that your name is not in the script.';
  const file = await env.FILES.get(story.script_key);
  if (!file) return 'Upload the script again.';
  const key = `event/${crypto.randomUUID()}`;
  await env.FILES.put(key, await file.arrayBuffer());
  const done = await one(env.DB, `INSERT INTO event_entries (writer_id, story_id, title, format, genre, logline, synopsis, script_key, at)
    SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9
    WHERE (SELECT COUNT(*) FROM event_entries WHERE writer_id = ?1 AND status <> 'withdrawn') < ?10
      AND NOT EXISTS (SELECT 1 FROM event_entries WHERE story_id = ?2 AND status <> 'withdrawn') RETURNING n`,
    user.id, story.id, story.title, story.format, story.genre, story.logline, story.synopsis, key, now(), MAX_ENTRIES);
  if (done) return null;
  await env.FILES.delete(key);
  return `That story is already entered, or you have ${MAX_ENTRIES} entries.`;
}

export async function withdraw(env, userId, n) {
  if (!open(env)) return;
  const row = await one(env.DB, "UPDATE event_entries SET status = 'withdrawn' WHERE n = ? AND writer_id = ? AND status = 'submitted' RETURNING script_key", n, userId);
  if (row) await env.FILES.delete(row.script_key);
}

// Judging. A judge never sees the title or the writer, and never their own entry.
export const judge = (db, userId) => one(db, 'SELECT * FROM judges WHERE user_id = ?', userId);
export const agree = (db, userId) => db.prepare('UPDATE judges SET agreed_at = COALESCE(agreed_at, ?) WHERE user_id = ?').bind(now(), userId).run();
export const toJudge = (db, userId) => all(db, `SELECT e.n, e.format, e.genre, e.logline, e.synopsis, s.score, s.note FROM event_entries e
  LEFT JOIN scores s ON s.entry_n = e.n AND s.judge_id = ?1 WHERE e.status <> 'withdrawn' AND e.writer_id <> ?1 ORDER BY e.n`, userId);
export const judged = (db, userId, n) => one(db, "SELECT n, script_key FROM event_entries WHERE n = ? AND status <> 'withdrawn' AND writer_id <> ?", n, userId);
export async function score(db, userId, n, value, note) {
  if (!Number.isInteger(value) || value < 1 || value > 10) return 'Give a score from 1 to 10.';
  if (!(await judged(db, userId, n))) return 'You cannot score that entry.';
  await db.prepare('INSERT INTO scores (entry_n, judge_id, score, note) VALUES (?1, ?2, ?3, ?4) ON CONFLICT(entry_n, judge_id) DO UPDATE SET score = ?3, note = ?4')
    .bind(n, userId, value, note.slice(0, 500)).run();
  return null;
}

// Staff
export const published = async (db) => Boolean(await one(db, "SELECT 1 FROM event_state WHERE key = 'results'"));
export const forStaff = async (db) => ({
  published: await published(db),
  judges: await all(db, 'SELECT j.user_id, j.agreed_at, u.email FROM judges j JOIN users u ON u.id = j.user_id ORDER BY u.email'),
  entries: await all(db, `SELECT e.*, u.email, ROUND(AVG(s.score), 1) AS average, COUNT(s.score) AS scored, GROUP_CONCAT(NULLIF(s.note, ''), ' | ') AS notes
    FROM event_entries e LEFT JOIN users u ON u.id = e.writer_id LEFT JOIN scores s ON s.entry_n = e.n
    WHERE e.status <> 'withdrawn' GROUP BY e.n ORDER BY average DESC, e.n LIMIT 500`),
});

const userByEmail = (db, email) => one(db, 'SELECT id FROM users WHERE email = ?', email.trim().toLowerCase());

/** action: judge, unjudge, invite, entry, publish. Returns an error message, or null. */
export async function manage(env, adminId, body, origin) {
  const db = env.DB;
  const action = String(body.action);
  const note = (subject, text = '') => db.prepare('INSERT INTO audit_log (actor_id, action, subject_id, note, at) VALUES (?, ?, ?, ?, ?)').bind(adminId, `event ${action}`, subject, text, now()).run();
  if (action === 'judge' || action === 'invite') {
    const person = await userByEmail(db, String(body.email ?? ''));
    if (!person) return 'No account has that email. Ask them to join first.';
    if (action === 'judge') await db.prepare('INSERT OR IGNORE INTO judges (user_id) VALUES (?)').bind(person.id).run();
    // Judges and invited producers attend free.
    if (!(await hasPass(db, person.id))) await db.prepare("INSERT INTO event_passes (id, user_id, kind, status, price_cents, at) VALUES (?, ?, 'invited', 'active', 0, ?)").bind(`evt-${crypto.randomUUID()}`, person.id, now()).run();
    await note(person.id);
  } else if (action === 'unjudge') {
    await db.prepare('DELETE FROM judges WHERE user_id = ?').bind(String(body.id)).run();
    await db.prepare('DELETE FROM scores WHERE judge_id = ?').bind(String(body.id)).run();
    await note(String(body.id));
  } else if (action === 'entry') {
    const when = String(body.pitch_at ?? '').trim();
    // Entered in UTC.
    const pitchAt = when ? Date.parse(`${when}Z`) / 1000 : null;
    if (when && !Number.isFinite(pitchAt)) return 'Check the pitch time.';
    const done = await one(db, "UPDATE event_entries SET status = ?, award = ?, pitch_at = ? WHERE n = ? AND status <> 'withdrawn' RETURNING n",
      body.selected === 'yes' ? 'selected' : 'submitted', String(body.award ?? '').trim().slice(0, 80), pitchAt, Number(body.id));
    if (!done) return 'Entry not found.';
    await note(String(done.n), `${body.selected === 'yes' ? 'selected' : 'not selected'} ${String(body.award ?? '')}`);
  } else if (action === 'publish') {
    if (body.sure !== 'yes') return 'Tick the box to publish the results.';
    const first = await one(db, "INSERT OR IGNORE INTO event_state (key, at) VALUES ('results', ?) RETURNING key", now());
    if (!first) return 'The results are already public.';
    await note('results');
    const chosen = await all(db, "SELECT e.title, e.award, u.email FROM event_entries e JOIN users u ON u.id = e.writer_id WHERE e.status = 'selected'");
    for (const e of chosen) {
      try {
        await sendEmail(env, e.email, 'Your story was selected', `"${e.title}" was selected for the Open Story Market annual event, ${DATES}.${e.award ? `\nAward: ${e.award}` : ''}\n\nPublish your story so buyers can request a meeting: ${origin}/event`);
      } catch (err) { console.error(err.message); }
    }
  } else return 'Unknown action.';
  return null;
}

/** The selected projects, public once staff publish them. A link is given only to stories the writer has published. */
export const selected = (db) => all(db, `SELECT e.n, e.format, e.genre, e.award, e.pitch_at, e.writer_id,
    COALESCE(s.title, 'Selected project') AS title, CASE WHEN s.published_at IS NOT NULL THEN s.id END AS story_id,
    CASE WHEN s.published_at IS NOT NULL AND s.logline_public = 1 THEN s.logline ELSE '' END AS logline
  FROM event_entries e LEFT JOIN stories s ON s.id = e.story_id AND s.published_at IS NOT NULL
  WHERE e.status = 'selected' ORDER BY e.pitch_at, e.n`);

// Passes
export const hasPass = async (db, userId) => Boolean(await one(db, "SELECT 1 FROM event_passes WHERE user_id = ? AND status = 'active'", userId));
export const pass = (db, id) => one(db, 'SELECT * FROM event_passes WHERE id = ?', id);
export async function newPass(db, user, kind) {
  if (!Object.hasOwn(PASSES, kind)) return { error: 'Choose a pass.' };
  if (kind === 'buyer' && !(await isVerifiedBuyer(db, user))) return { error: 'The buyer pass is for verified buyers.' };
  if (await hasPass(db, user.id)) return { error: 'You already have a pass.' };
  const id = `evt-${crypto.randomUUID()}`;
  await db.prepare("INSERT INTO event_passes (id, user_id, kind, status, price_cents, at) VALUES (?, ?, ?, 'awaiting_payment', ?, ?)").bind(id, user.id, kind, PASSES[kind].cents, now()).run();
  return { pass: await pass(db, id) };
}
export async function activate(db, id, txId = null) {
  return Boolean(await one(db, `UPDATE event_passes SET status = 'active', flw_tx_id = ?1 WHERE id = ?2 AND status = 'awaiting_payment'
    AND NOT EXISTS (SELECT 1 FROM event_passes p WHERE p.user_id = event_passes.user_id AND p.status = 'active') RETURNING id`, txId, id));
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

// Live pitches
export const canJoinNow = (pitchAt, t = now()) => Boolean(pitchAt) && t >= pitchAt - 900 && t <= pitchAt + 3600;
/** Returns a video token, or null if this person may not be in this pitch now. */
export async function pitchToken(env, user, n) {
  const db = env.DB;
  const entry = await one(db, "SELECT * FROM event_entries WHERE n = ? AND status = 'selected'", n);
  if (!entry || !(await published(db)) || !canJoinNow(entry.pitch_at)) return null;
  if (entry.writer_id !== user.id && !(await hasPass(db, user.id))) return null;
  const room = () => one(db, 'SELECT meeting_id FROM event_rooms WHERE entry_n = ?', n);
  let found = await room();
  if (!found) {
    const meeting = await video.call(env, 'POST', '/meetings', { title: `Event pitch ${n}` });
    await db.prepare('INSERT OR IGNORE INTO event_rooms (entry_n, meeting_id) VALUES (?, ?)').bind(n, meeting.id).run();
    found = await room();
  }
  const base = `/meetings/${found.meeting_id}/participants`;
  const known = await one(db, 'SELECT participant_id FROM event_room_people WHERE entry_n = ? AND user_id = ?', n, user.id);
  if (known) return (await video.call(env, 'POST', `${base}/${known.participant_id}/token`)).token;
  const person = await video.call(env, 'POST', base, { name: user.email.split('@')[0], custom_participant_id: user.id, preset_name: env.RTK_PRESET });
  await db.prepare('INSERT OR REPLACE INTO event_room_people (entry_n, user_id, participant_id) VALUES (?, ?, ?)').bind(n, user.id, person.id).run();
  return person.token;
}
