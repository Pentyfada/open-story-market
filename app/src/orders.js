import { PDFDocument } from 'pdf-lib';
import { now } from './auth.js';
import { sendEmail } from './mail.js';
import { readReport } from './report-template.js';
import * as payments from './payments.js';
import * as gigs from './gigs.js';
import * as stages from './gig-stages.js';
import * as premium from './premium.js';
import * as event from './event.js';

export const TYPES = {
  quick: { name: 'Quick notes', covers: 'Logline, synopsis and first 10 pages', cents: 1500, days: 5, maxPages: null },
  short: { name: 'Short work', covers: 'Short film or treatment, up to 40 pages', cents: 3000, days: 7, maxPages: 40 },
  full: { name: 'Full report', covers: 'Feature or pilot, up to 130 pages', cents: 6000, days: 10, maxPages: 130 },
};
export const money = (cents) => `$${(cents / 100).toFixed(2).replace(/\.00$/, '')}`;
// Without payment settings nobody can order.
export const open = (env) => payments.mode(env) !== null;

export const get = (db, id) => db.prepare(
  'SELECT o.*, COALESCE(r.name, \'Former reader\') AS reader_name, r.slug AS reader_slug, r.status AS reader_status FROM orders o LEFT JOIN readers r ON r.user_id = o.reader_id WHERE o.id = ?'
).bind(id).first();
export const listFor = async (db, writerId) => (await db.prepare(
  'SELECT o.*, COALESCE(r.name, \'Former reader\') AS reader_name FROM orders o LEFT JOIN readers r ON r.user_id = o.reader_id WHERE writer_id = ? ORDER BY created_at DESC'
).bind(writerId).all()).results;
export const jobs = async (db, readerId) => (await db.prepare(
  "SELECT * FROM orders WHERE reader_id = ? AND status <> 'awaiting_payment' ORDER BY created_at DESC LIMIT 100"
).bind(readerId).all()).results;
export const forStaff = async (db) => (await db.prepare(
  `SELECT o.*, r.name AS reader_name FROM orders o JOIN readers r ON r.user_id = o.reader_id
   WHERE o.status = 'submitted' OR o.complaint <> '' ORDER BY created_at LIMIT 100`
).all()).results;

/** Shown only once three writers have rated, so one score cannot define a reader. */
export async function rating(db, slug) {
  const row = await db.prepare(
    'SELECT AVG(rating) AS average, COUNT(DISTINCT writer_id) AS count FROM orders WHERE reader_id = (SELECT user_id FROM readers WHERE slug = ?) AND rating IS NOT NULL'
  ).bind(slug).first();
  return row.count >= 3 ? { average: row.average.toFixed(1), count: row.count } : null;
}

async function notify(env, userId, order, what, origin) {
  const user = await env.DB.prepare('SELECT email FROM users WHERE id = ?').bind(userId).first();
  try { await sendEmail(env, user.email, `${what}: ${order.title}`, `${what} on Open Story Market, for "${order.title}".\n\nOpen the order: ${origin}/orders/${order.id}`); }
  catch (e) { console.error(e.message); }
}

const dropScript = async (env, order) => { if (order.script_key) await env.FILES.delete(order.script_key); };

/** Takes a copy of the script, so later edits to the story do not change what was ordered. */
export async function create(env, writer, story, reader, type, ownLink) {
  const kind = TYPES[type];
  if (!kind) return { error: 'Choose a report type.' };
  if (!story || story.owner_id !== writer.id) return { error: 'Choose one of your stories.' };
  if (!reader || reader.status !== 'active') return { error: 'That reader is not taking orders.' };
  if (reader.user_id === writer.id) return { error: 'You cannot order from yourself.' };
  if (!story.logline || !story.synopsis) return { error: 'Add a logline and synopsis to the story first.' };
  const file = story.script_name?.toLowerCase().endsWith('.pdf') && (await env.FILES.get(story.script_key));
  if (!file) return { error: 'Upload the script as a PDF first. Readers cannot view Word files.' };
  let bytes = await file.arrayBuffer();
  let pages;
  try {
    const doc = await PDFDocument.load(bytes);
    pages = doc.getPageCount();
    if (type === 'quick' && pages > 10) {
      const first = await PDFDocument.create();
      for (const page of await first.copyPages(doc, [...Array(10).keys()])) first.addPage(page);
      bytes = await first.save();
    }
  } catch {
    return { error: 'This PDF is protected or damaged. Upload an unprotected PDF.' };
  }
  if (kind.maxPages && pages > kind.maxPages) return { error: `${kind.name} covers up to ${kind.maxPages} pages. Your script has ${pages}.` };
  const id = crypto.randomUUID();
  const key = `orders/${id}`;
  await env.FILES.put(key, bytes);
  const share = ownLink ? 80 : 70;
  await env.DB.prepare(`INSERT INTO orders (id, writer_id, reader_id, story_id, title, format, genre, logline, synopsis, type, pages, price_cents, reader_cents, script_key, status, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'awaiting_payment', ?)`)
    .bind(id, writer.id, reader.user_id, story.id, story.title, story.format, story.genre, story.logline, story.synopsis, type, pages, kind.cents, (kind.cents * share) / 100, key, now()).run();
  return { id };
}

// Every move names the status it starts from, so a repeated or late click changes nothing.
async function move(db, order, from, set, ...values) {
  return Boolean(await db.prepare(`UPDATE orders SET ${set} WHERE id = ? AND status = ? RETURNING id`).bind(...values, order.id, from).first());
}

export async function pay(env, order, origin, txId = null) {
  if (!open(env) || order.reader_status !== 'active') return false;
  const done = await move(env.DB, order, 'awaiting_payment', "status = 'paid', paid_at = ?, flw_tx_id = ?", now(), txId);
  if (done) await notify(env, order.reader_id, order, 'New report order', origin);
  return done;
}

/**
 * Records a payment Flutterwave confirms. A payment that cannot be used (the order was cancelled,
 * or was paid already) is sent back.
 */
export async function confirmPayment(env, txId, origin) {
  const tx = await payments.verify(env, txId);
  const id = String(tx.tx_ref ?? '').split('.')[0];
  if (tx.status !== 'successful') return false;
  if (id.startsWith('evt-')) return event.confirmPayment(env, id, tx);
  if (id.startsWith('pre-')) return premium.confirmPayment(env, id, tx);
  if (id.startsWith('stg-')) return stages.confirmPayment(env, id, tx, origin);
  if (id.startsWith('gig-')) return gigs.confirmPayment(env, id, tx, origin);
  const order = await get(env.DB, id);
  if (!order) return false;
  const cents = Math.round(Number(tx.amount) * 100);
  const full = tx.currency === 'USD' && cents >= order.price_cents;
  if (full && (await pay(env, order, origin, String(tx.id)))) return true;
  const latest = await get(env.DB, id);
  if (latest.flw_tx_id === String(tx.id)) return true;
  // Another currency or a short amount needs a person to look: refunds here are in dollars.
  if (tx.currency === 'USD') await payments.refund(env, id, String(tx.id), cents);
  return false;
}

const giveBack = async (env, order) => {
  if (order.flw_tx_id) await payments.refund(env, order.id, order.flw_tx_id, order.price_cents);
};

const startWork = (order) => now() + TYPES[order.type].days * 86400;

export async function accept(env, order, conflicts, origin) {
  if (order.reader_status !== 'active') return false;
  const done = conflicts
    ? await move(env.DB, order, 'paid', "status = 'conflict', conflicts = ?", conflicts)
    : await move(env.DB, order, 'paid', "status = 'accepted', due_at = ?", startWork(order));
  if (done) await notify(env, order.writer_id, order, conflicts ? 'Your reader declared a possible conflict' : 'Your reader accepted', origin);
  return done;
}

export async function goAhead(env, order, origin) {
  const done = await move(env.DB, order, 'conflict', "status = 'accepted', due_at = ?", startWork(order));
  if (done) await notify(env, order.reader_id, order, 'The writer asked you to go ahead', origin);
  return done;
}

export async function decline(env, order, origin) {
  const done = await move(env.DB, order, 'paid', "status = 'declined'");
  if (done) { await giveBack(env, order); await dropScript(env, order); await notify(env, order.writer_id, order, 'Your reader declined the order', origin); }
  return done;
}

/** A writer may cancel before work starts, or after it if the report is late or the reader is paused. */
export const mayCancel = (order) => ['awaiting_payment', 'paid', 'conflict'].includes(order.status)
  || (order.status === 'accepted' && (order.due_at < now() || order.reader_status !== 'active'));

export async function cancel(env, order, origin) {
  if (!mayCancel(order) || !(await move(env.DB, order, order.status, "status = 'cancelled'"))) return false;
  await giveBack(env, order);
  await dropScript(env, order);
  if (order.paid_at) await notify(env, order.reader_id, order, 'An order was cancelled', origin);
  return true;
}

export const mayRead = (order, userId) => order.reader_id === userId && order.status === 'accepted' && order.reader_status === 'active';

export async function submit(env, order, body) {
  const { report, error } = readReport(body, order.type);
  if (error) return error;
  return (await move(env.DB, order, 'accepted', "status = 'submitted', report = ?, staff_note = ''", JSON.stringify(report))) ? null : 'This order is not waiting for a report.';
}

/** Staff quality check: deliver the report, or send it back to the reader with a note. */
export async function check(env, adminId, id, action, note, origin) {
  const order = await get(env.DB, id);
  if (!order) return 'No such order.';
  if ([order.reader_id, order.writer_id].includes(adminId)) return 'You cannot check your own order.';
  if (action === 'deliver') {
    if (!(await move(env.DB, order, 'submitted', "status = 'delivered', delivered_at = ?", now()))) return 'There is no report to deliver.';
    await dropScript(env, order);
    await notify(env, order.writer_id, order, 'Your report is ready', origin);
    await notify(env, order.reader_id, order, 'Your report was delivered', origin);
  } else if (action === 'return') {
    if (!note) return 'Say what needs changing.';
    if (!(await move(env.DB, order, 'submitted', "status = 'accepted', staff_note = ?, due_at = MAX(due_at, ?)", note, now() + 2 * 86400))) return 'There is no report to return.';
    await notify(env, order.reader_id, order, 'Your report needs changes', origin);
  } else return 'Unknown action.';
  await env.DB.prepare('INSERT INTO audit_log (actor_id, action, subject_id, note, at) VALUES (?, ?, ?, ?, ?)').bind(adminId, `order:${action}`, order.id, note, now()).run();
  return null;
}

export async function feedback(db, order, { rating: score, comment, complaint }) {
  if (order.status !== 'delivered') return 'You can rate a report once it is delivered.';
  const stars = score ? Number(score) : null;
  if (stars !== null && !(Number.isInteger(stars) && stars >= 1 && stars <= 5)) return 'Rate from 1 to 5.';
  if (stars === null && !complaint) return 'Choose a rating or describe the problem.';
  await db.prepare("UPDATE orders SET rating = COALESCE(?, rating), rating_comment = ?, complaint = CASE WHEN ? = '' THEN complaint ELSE ? END WHERE id = ?")
    .bind(stars, comment, complaint, complaint, order.id).run();
  return null;
}
