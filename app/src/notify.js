import { sendEmail } from './mail.js';

/** Tells someone about a deal. Never includes message or script text. A failed email never stops the action. */
export async function tell(env, userId, deal, what, origin) {
  const user = await env.DB.prepare('SELECT email FROM users WHERE id = ?').bind(userId).first();
  if (!user) return false;
  try {
    await sendEmail(env, user.email, `${what}: ${deal.title}`, `${what} on Open Story Market, for "${deal.title}".\n\nOpen the deal room: ${origin}/deals/${deal.id}`);
    return true;
  } catch (e) {
    console.error(e.message);
    return false;
  }
}
