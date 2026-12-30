// Tells the people who run the site that something needs them. Set ALERT_EMAIL to switch it on.
import { now } from './auth.js';
import { sendEmail } from './mail.js';

/** At most one email an hour for each kind, so a fault cannot flood the inbox. Never throws. */
export async function alertStaff(env, kind, subject, text) {
  try {
    if (!env.ALERT_EMAIL) return;
    const due = await env.DB.prepare('INSERT INTO alerts (kind, at) VALUES (?1, ?2) ON CONFLICT(kind) DO UPDATE SET at = ?2 WHERE at <= ?2 - 3600 RETURNING kind')
      .bind(kind, now()).first();
    if (due) await sendEmail(env, env.ALERT_EMAIL, `OSM alert: ${subject}`, text);
  } catch (e) {
    console.error(e.message);
  }
}
