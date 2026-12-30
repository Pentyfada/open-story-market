export const TOKEN_MINUTES = 15;
export const SESSION_DAYS = 30;
const MAX_LINKS_PER_WINDOW = 3;

export const now = () => Math.floor(Date.now() / 1000);

export function randomToken() {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

/** Only hashes are stored, so a leaked database does not give anyone a working link or session. */
export async function sha256(text) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

export function cleanEmail(value) {
  const email = String(value ?? '').trim().toLowerCase();
  return email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : null;
}

export async function passedBotCheck(env, token, ip) {
  if (!env.TURNSTILE_SECRET || !token) return false;
  const body = new FormData();
  body.set('secret', env.TURNSTILE_SECRET);
  body.set('response', token);
  if (ip) body.set('remoteip', ip);
  try {
    const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', { method: 'POST', body });
    return (await res.json()).success === true;
  } catch {
    return false;
  }
}

/** Returns a new token, or null if this address has asked too often. */
export async function createLoginToken(db, email, role) {
  const t = now();
  const { n } = await db.prepare('SELECT COUNT(*) AS n FROM login_tokens WHERE email = ? AND created_at > ?')
    .bind(email, t - TOKEN_MINUTES * 60).first();
  if (n >= MAX_LINKS_PER_WINDOW) return null;
  const token = randomToken();
  await db.prepare('INSERT INTO login_tokens (token_hash, email, role, expires_at, created_at) VALUES (?, ?, ?, ?, ?)')
    .bind(await sha256(token), email, role, t + TOKEN_MINUTES * 60, t).run();
  return token;
}

/** Uses a link once. A role is applied only when the account is first created. */
export async function consumeLoginToken(db, token) {
  const t = now();
  const row = await db.prepare(
    'UPDATE login_tokens SET used_at = ? WHERE token_hash = ? AND used_at IS NULL AND expires_at > ? RETURNING email, role'
  ).bind(t, await sha256(token), t).first();
  if (!row) return null;

  let user = await db.prepare('SELECT id FROM users WHERE email = ?').bind(row.email).first();
  if (!user) {
    if (!row.role) return null; // a sign-in link never creates an account
    user = { id: crypto.randomUUID() };
    await db.batch([
      db.prepare('INSERT INTO users (id, email, adult_confirmed_at, created_at) VALUES (?, ?, ?, ?)').bind(user.id, row.email, t, t),
      db.prepare('INSERT INTO user_roles (user_id, role) VALUES (?, ?)').bind(user.id, row.role),
    ]);
  }
  const session = randomToken();
  await db.prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)')
    .bind(await sha256(session), user.id, t + SESSION_DAYS * 86400).run();
  return session;
}

export async function userForSession(db, session) {
  if (!session) return null;
  const user = await db.prepare(
    'SELECT u.id, u.email FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires_at > ?'
  ).bind(await sha256(session), now()).first();
  if (!user) return null;
  const { results } = await db.prepare('SELECT role FROM user_roles WHERE user_id = ? ORDER BY role').bind(user.id).all();
  return { ...user, roles: results.map((r) => r.role) };
}

export async function endSession(db, session) {
  if (session) await db.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(await sha256(session)).run();
}
