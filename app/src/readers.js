import { now } from './auth.js';
import { GENRES } from './stories.js';
import { sendEmail } from './mail.js';
import { readerAgreement, READER_VERSION } from './reader-agreement.js';

export const get = (db, userId) => db.prepare('SELECT * FROM readers WHERE user_id = ?').bind(userId).first();
export const canApply = (reader) => !reader || reader.status === 'declined';

// Public profiles must not be a way to take clients off the platform.
export const CONTACT = /(@|https?:|www\.|\b[a-z0-9-]+\.(com|net|org|io|co|ng|uk|me)\b|(\d[\s().+-]*){7,})/i;

/** Returns { values } or { error }. */
export function readApplication(body) {
  const text = (key) => String(body[key] ?? '').trim();
  const values = {
    name: text('name'), experience: text('experience'), languages: text('languages'),
    genres: GENRES.filter((g) => body[`genre:${g}`] === 'yes').join(', '),
    sample_one: text('sample_one'), sample_two: text('sample_two'),
  };
  if (values.name.length < 2 || values.name.length > 80) return { error: 'Enter your name.' };
  if (!values.experience || values.experience.length > 800) return { error: 'Describe your experience in up to 800 characters.' };
  if (!values.languages || values.languages.length > 100) return { error: 'Which languages can you read in?' };
  if (!values.genres) return { error: 'Choose at least one genre.' };
  if ([values.sample_one, values.sample_two].some((s) => s.length < 100 || s.length > 5000)) return { error: 'Give two samples of 100 to 5,000 characters each.' };
  if ([values.name, values.experience, values.languages].some((s) => CONTACT.test(s))) {
    return { error: 'Leave out email addresses, phone numbers and links from your public details.' };
  }
  return { values };
}

export async function apply(db, userId, v) {
  const slug = crypto.randomUUID().slice(0, 8);
  await db.prepare(`INSERT INTO readers (user_id, slug, name, experience, genres, languages, sample_one, sample_two, status, updated_at)
    VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, 'applied', ?9)
    ON CONFLICT(user_id) DO UPDATE SET name = ?3, experience = ?4, genres = ?5, languages = ?6, sample_one = ?7, sample_two = ?8,
      status = 'applied', decision_note = '', test_report = NULL, test_sent_at = NULL, test_done_at = NULL, scores = NULL, updated_at = ?9
    WHERE readers.status = 'declined'`)
    .bind(userId, slug, v.name, v.experience, v.genres, v.languages, v.sample_one, v.sample_two, now()).run();
}

export async function submitTest(db, userId, report) {
  const t = now();
  await db.prepare("UPDATE readers SET status = 'submitted', test_report = ?, test_done_at = ?, updated_at = ? WHERE user_id = ? AND status = 'test'")
    .bind(JSON.stringify(report), t, t, userId).run();
}

/** Returns an error message, or null once the reader is in the pool. */
export async function sign(db, reader, typedName, agreed) {
  if (reader?.status !== 'offered') return 'There is nothing to sign.';
  if (!agreed) return 'Tick the box to agree.';
  const same = (s) => s.trim().replace(/\s+/g, ' ').toLowerCase();
  if (same(typedName) !== same(reader.name)) return `Type your name as on your application: ${reader.name}`;
  const t = now();
  await db.batch([
    db.prepare('INSERT OR IGNORE INTO reader_agreements (user_id, version, signed_name, agreement, signed_at) VALUES (?, ?, ?, ?, ?)')
      .bind(reader.user_id, READER_VERSION, typedName.trim(), readerAgreement(reader.name), t),
    db.prepare("UPDATE readers SET status = 'active', updated_at = ? WHERE user_id = ? AND status = 'offered'").bind(t, reader.user_id),
  ]);
  return null;
}

export const SCORES = ['Accuracy', 'Usefulness', 'Respectful tone', 'Timeliness'];
const STEPS = {
  // action: [from, to, email subject]
  test: ['applied', 'test', 'Your test read is ready'],
  offer: ['submitted', 'offered', 'You passed the test read: one step left'],
  decline: [null, 'declined', 'Your reader application'],
  suspend: ['active', 'suspended', 'Your reader profile is paused'],
  restore: ['suspended', 'active', 'Your reader profile is live again'],
};

/** Staff decisions. Returns an error message, or null. */
export async function decide(env, adminId, userId, action, { note = '', scores = [] } = {}, origin) {
  if (!STEPS[action]) return 'Unknown action.';
  if (adminId === userId) return 'You cannot review your own application.';
  const [from, to, subject] = STEPS[action];
  if (['decline', 'suspend'].includes(action) && !note) return 'Give a reason.';
  if (action === 'offer' && !(scores.length === SCORES.length && scores.every((s) => s >= 1 && s <= 5))) return 'Score all four areas from 1 to 5.';
  const t = now();
  const allowed = from ? [from] : ['applied', 'test', 'submitted', 'offered'];
  const changed = await env.DB.prepare(`UPDATE readers SET status = ?, decision_note = ?, updated_at = ?,
      test_sent_at = COALESCE(?, test_sent_at), scores = COALESCE(?, scores)
    WHERE user_id = ? AND status IN (${allowed.map(() => '?').join(',')}) RETURNING user_id`)
    .bind(to, note, t, action === 'test' ? t : null, action === 'offer' ? JSON.stringify(scores) : null, userId, ...allowed).first();
  if (!changed) return 'That application is not at this step.';
  await env.DB.prepare('INSERT INTO audit_log (actor_id, action, subject_id, note, at) VALUES (?, ?, ?, ?, ?)').bind(adminId, `reader:${action}`, userId, note, t).run();
  const user = await env.DB.prepare('SELECT email FROM users WHERE id = ?').bind(userId).first();
  try { await sendEmail(env, user.email, subject, `${subject}.\n\nOpen your reader page: ${origin}/reader`); }
  catch (e) { console.error(e.message); }
  return null;
}

export const active = async (db, genre) => (await db.prepare(
  `SELECT slug, name, experience, genres, languages FROM readers WHERE status = 'active' AND (?1 = '' OR instr(', ' || genres || ',', ', ' || ?1 || ',') > 0) ORDER BY updated_at LIMIT 100`
).bind(genre).all()).results;
export const bySlug = (db, slug) => db.prepare("SELECT slug, name, experience, genres, languages FROM readers WHERE slug = ? AND status = 'active'").bind(slug).first();
export const forReview = async (db) => (await db.prepare(
  "SELECT r.*, u.email FROM readers r JOIN users u ON u.id = r.user_id WHERE r.status <> 'declined' ORDER BY CASE r.status WHEN 'applied' THEN 0 WHEN 'submitted' THEN 1 ELSE 2 END, r.updated_at LIMIT 100"
).all()).results;
