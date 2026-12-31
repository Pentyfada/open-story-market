// The waiting list. Pages in public/ are served directly; only the sign-up form reaches this code.
// Read the list in the Cloudflare D1 console: SELECT email, role, source, created_at FROM waitlist ORDER BY created_at DESC;
const ROLES = ['writer', 'producer', 'viewer', 'other'];
const DAILY_LIMIT = 1000; // stops a flood from filling the database

const TABLE = `CREATE TABLE IF NOT EXISTS waitlist (
  email TEXT PRIMARY KEY, role TEXT NOT NULL, source TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL DEFAULT (datetime('now')))`;

const back = (url, page) => Response.redirect(new URL(page, url).href, 303);

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method !== 'POST' || url.pathname !== '/join') return new Response('Not found', { status: 404 });
    const origin = request.headers.get('origin');
    if (origin && origin !== url.origin) return new Response('Not allowed', { status: 403 });
    if (Number(request.headers.get('content-length')) > 4000) return new Response('Too large', { status: 413 });

    let form;
    try { form = await request.formData(); } catch { return back(url, '/sorry'); }
    // A hidden field that people leave empty and simple bots fill in.
    if (form.get('website')) return back(url, '/thanks');
    const email = String(form.get('email') ?? '').trim().toLowerCase();
    const role = String(form.get('role') ?? '');
    const source = String(form.get('source') ?? '').replace(/[^\w-]/g, '').slice(0, 40);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254 || !ROLES.includes(role) || form.get('consent') !== 'yes') {
      return back(url, '/sorry');
    }
    try {
      await env.DB.prepare(TABLE).run();
      await env.DB.prepare(`INSERT INTO waitlist (email, role, source) SELECT ?1, ?2, ?3
        WHERE (SELECT COUNT(*) FROM waitlist WHERE created_at > datetime('now', '-1 day')) < ?4
        ON CONFLICT(email) DO NOTHING`).bind(email, role, source, DAILY_LIMIT).run();
    } catch (e) {
      console.error(e.message);
      return back(url, '/sorry');
    }
    return back(url, '/thanks');
  },
};
