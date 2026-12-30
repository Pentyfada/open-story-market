import { getCookie } from 'hono/cookie';
import { bodyLimit } from 'hono/body-limit';
import * as idc from './idcheck.js';
import { html } from 'hono/html';
import * as event from './event.js';
import { admin as eventAdmin } from './event-pages.js';
import * as safety from './safety.js';
import { reportAdmin, reported } from './safety-pages.js';
import * as audience from './audience.js';
import * as orders from './orders.js';
import { orderAdmin, moneyAdmin } from './order-pages.js';
import * as gigs from './gigs.js';
import { gigAdmin, problemAdmin } from './gig-pages.js';
import * as stages from './gig-stages.js';
import * as payouts from './payouts.js';
import * as readers from './readers.js';
import { readerAdmin } from './reader-pages.js';
import * as v from './verification.js';
import * as views from './verification-pages.js';
import * as totp from './totp.js';
import { sha256, now } from './auth.js';
import { sendEmail } from './mail.js';
import { message } from './pages.js';

const MFA_HOURS = 8;
const MAX_TRIES = 5;

export function verificationRoutes(app, render, { cookieName, isLocal }) {
  const denied = (c) => render(c, 'Not allowed', message('This area is not for your account', 'Sign in with an account that has access.'), {}, 403);
  const needRole = (role) => async (c, next) => {
    const user = c.get('user');
    if (!user) return c.redirect('/signin');
    if (!user.roles.includes(role)) return denied(c);
    await next();
  };

  // Buyer
  app.use('/buyer', needRole('buyer'));
  app.use('/buyer/*', needRole('buyer'));
  const show = async (c, extra = {}, status = 200) => {
    const id = c.get('user').id;
    const check = await idc.getCheck(c.env.DB, id);
    return render(c, 'Projects', views.buyerPage(await v.getApplication(c.env.DB, id), { ...extra, check, idAvailable: idc.configured(c.env) }), {}, status);
  };

  app.get('/buyer', (c) => show(c));
  app.post('/buyer/application', async (c) => {
    const user = c.get('user');
    const existing = await v.getApplication(c.env.DB, user.id);
    if (!v.editable(existing)) return show(c, {}, 409);
    const form = v.readApplication(await c.req.parseBody());
    if (form.error) return show(c, { error: form.error }, 400);
    await v.saveDraft(c.env.DB, user.id, existing, form.values);
    return c.redirect('/buyer', 303);
  });
  app.post('/buyer/work-email', async (c) => {
    const a = await v.getApplication(c.env.DB, c.get('user').id);
    if (!a?.work_email || !v.editable(a)) return show(c, { error: 'Save a work email first.' }, 400);
    const token = await v.workEmailToken(c.env.DB, a);
    if (!token) return show(c, { error: 'Too many emails. Wait 15 minutes and try again.' }, 429);
    const link = `${new URL(c.req.url).origin}/verify-work-email?token=${token}`;
    if (c.env.DEV_SHOW_LINK === '1' && isLocal(c.req.url)) return show(c, { devLink: link });
    try {
      await sendEmail(c.env, a.work_email, 'Confirm your work email', `Open this link to confirm your work email for Open Story Market. It works for 24 hours.\n\n${link}\n\nIf you did not ask for it, ignore this email.`);
    } catch (e) {
      console.error(e.message);
      return show(c, { error: 'We could not send the email. Please try again shortly.' }, 503);
    }
    return show(c, { notice: 'Confirmation link sent to your work email.' });
  });
  app.post('/buyer/id-check', async (c) => {
    const user = c.get('user');
    const a = await v.getApplication(c.env.DB, user.id);
    // The other details come first, so that paid checks are not spent on empty applications.
    if (!a || !v.editable(a) || v.missing(a).length) return show(c, { error: 'Complete your other details first.' }, 400);
    if (!idc.configured(c.env)) return show(c, { error: 'The ID check is not available yet.' }, 503);
    if (!idc.canStart(await idc.getCheck(c.env.DB, user.id))) return show(c, { error: 'No more ID checks can be started on this account.' }, 429);
    try {
      return c.redirect(await idc.start(c.env, user.id, `${new URL(c.req.url).origin}/buyer/id-return`), 303);
    } catch (e) {
      console.error(e.message);
      return show(c, { error: 'We could not start the ID check. Please try again shortly.' }, 503);
    }
  });
  app.get('/buyer/id-return', async (c) => {
    const check = await idc.getCheck(c.env.DB, c.get('user').id);
    if (check && idc.configured(c.env)) {
      try { await idc.refresh(c.env, check); }
      catch (e) { console.error(e.message); return show(c, { error: 'We could not read your ID result yet. It will update shortly.' }, 503); }
    }
    return c.redirect('/buyer', 303);
  });
  app.post('/webhooks/didit', bodyLimit({ maxSize: 2 * 1024 * 1024 }), async (c) => {
    const raw = await c.req.arrayBuffer();
    if (!(await idc.signed(c.env.DIDIT_WEBHOOK_SECRET, raw, c.req.header('x-signature'), c.req.header('x-timestamp')))) return c.text('Bad signature', 401);
    let sessionId;
    try { sessionId = JSON.parse(new TextDecoder().decode(raw)).session_id; } catch { return c.text('Bad message', 400); }
    const check = typeof sessionId === 'string' && (await c.env.DB.prepare('SELECT * FROM id_checks WHERE session_id = ?').bind(sessionId).first());
    if (!check) return c.text('Ignored');
    try { await idc.refresh(c.env, check); }
    catch (e) { console.error(e.message); return c.text('Try again', 503); }
    return c.text('OK');
  });
  app.post('/buyer/submit', async (c) => {
    const user = c.get('user');
    const a = await v.getApplication(c.env.DB, user.id);
    if (a?.status !== 'draft' || v.missing(a).length || !idc.readyForReview(await idc.getCheck(c.env.DB, user.id))) return show(c, { error: 'Your application is not complete yet.' }, 400);
    await v.submit(c.env.DB, user.id);
    return c.redirect('/buyer', 303);
  });

  app.get('/verify-work-email', (c) => render(c, 'Confirm work email', views.confirmWorkPage(c.req.query('token') ?? '')));
  app.post('/verify-work-email', async (c) => {
    const { token } = await c.req.parseBody();
    const ok = token && (await v.confirmWorkEmail(c.env.DB, String(token)));
    return ok
      ? render(c, 'Confirmed', message('Work email confirmed', 'Return to your Projects page to send your application.'))
      : render(c, 'Link expired', message('That link no longer works', 'Ask for a new one from your Projects page.'), {}, 400);
  });

  // Admin: needs the admin role AND a fresh authenticator code.
  app.use('/admin', needRole('admin'));
  app.use('/admin/*', needRole('admin'));

  const sessionHash = (c) => sha256(getCookie(c, cookieName));
  const hasCode = async (c) => Boolean(await c.env.DB.prepare('SELECT 1 FROM sessions WHERE token_hash = ? AND mfa_at > ?')
    .bind(await sessionHash(c), now() - MFA_HOURS * 3600).first());
  const factor = (c) => c.env.DB.prepare('SELECT * FROM admin_mfa WHERE user_id = ?').bind(c.get('user').id).first();

  async function mfaForm(c, error, status = 200) {
    if (!c.env.MFA_KEY) return render(c, 'Not set up', message('Admin is locked', 'The MFA_KEY secret is not set.'), {}, 503);
    let row = await factor(c);
    if (!row) {
      const secret = crypto.getRandomValues(new Uint8Array(20));
      await c.env.DB.prepare('INSERT INTO admin_mfa (user_id, secret_enc) VALUES (?, ?)').bind(c.get('user').id, await totp.seal(c.env.MFA_KEY, secret)).run();
      row = await factor(c);
    }
    // The key is shown only until the first correct code.
    const secret = row.confirmed_at ? null : totp.base32(await totp.open(c.env.MFA_KEY, row.secret_enc));
    return render(c, 'Two-factor sign-in', views.mfaPage({ secret, account: c.get('user').email, error }), {}, status);
  }

  app.post('/admin/mfa', async (c) => {
    const row = c.env.MFA_KEY && (await factor(c));
    if (!row) return mfaForm(c);
    const t = now();
    const fresh = t - row.tries_since > 15 * 60;
    if (!fresh && row.tries >= MAX_TRIES) return mfaForm(c, 'Too many tries. Wait 15 minutes.', 429);
    await c.env.DB.prepare('UPDATE admin_mfa SET tries = ?, tries_since = ? WHERE user_id = ?')
      .bind(fresh ? 1 : row.tries + 1, fresh ? t : row.tries_since, row.user_id).run();
    const { code } = await c.req.parseBody();
    const step = await totp.matchStep(await totp.open(c.env.MFA_KEY, row.secret_enc), String(code ?? ''), row.last_step);
    if (step === null) return mfaForm(c, 'That code did not match.', 400);
    await c.env.DB.batch([
      c.env.DB.prepare('UPDATE admin_mfa SET last_step = ?, tries = 0, confirmed_at = COALESCE(confirmed_at, ?) WHERE user_id = ?').bind(step, t, row.user_id),
      c.env.DB.prepare('UPDATE sessions SET mfa_at = ? WHERE token_hash = ?').bind(t, await sessionHash(c)),
    ]);
    return c.redirect('/admin', 303);
  });

  const adminView = async (c, error, status = 200) =>
    render(c, 'Admin', views.adminPage(await v.pending(c.env.DB), await v.verified(c.env.DB), error, await audience.entered(c.env.DB), readerAdmin(await readers.forReview(c.env.DB)), html`${reportAdmin(await safety.openReports(c.env.DB), await safety.takenDown(c.env.DB))}${orderAdmin(await orders.forStaff(c.env.DB))}${moneyAdmin([...await payouts.owed(c.env), ...await stages.owed(c.env)], await payouts.failedRefunds(c.env.DB))}${gigAdmin(await gigs.feesToDecide(c.env.DB))}${problemAdmin(await stages.problems(c.env))}`), {}, status);

  app.get('/admin', async (c) => ((await hasCode(c)) ? adminView(c) : mfaForm(c)));
  const reportedStory = (c) => c.env.DB.prepare('SELECT s.*, r.id AS report_id FROM reports r JOIN stories s ON s.id = r.story_id WHERE r.id = ?').bind(c.req.param('id')).first();
  app.get('/admin/reports/:id', async (c) => {
    if (!(await hasCode(c))) return mfaForm(c, 'Enter your code again.', 401);
    const story = await reportedStory(c);
    return story ? render(c, story.title, reported(story)) : adminView(c, 'Story not found.', 404);
  });
  app.get('/admin/reports/:id/script', async (c) => {
    if (!(await hasCode(c))) return mfaForm(c, 'Enter your code again.', 401);
    const story = await reportedStory(c);
    const file = story?.script_key && (await c.env.FILES.get(story.script_key));
    if (!file) return adminView(c, 'No script.', 404);
    await c.env.DB.prepare('INSERT INTO audit_log (actor_id, action, subject_id, note, at) VALUES (?, ?, ?, ?, ?)')
      .bind(c.get('user').id, 'script opened for report', story.id, c.req.param('id'), now()).run();
    return c.body(file.body, 200, { 'content-type': 'application/octet-stream', 'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(story.script_name)}` });
  });
  for (const [path, fixed] of [['/admin/reports/:id', null], ['/admin/restore/:id', 'restore']]) {
    app.post(path, async (c) => {
      if (!(await hasCode(c))) return mfaForm(c, 'Enter your code again.', 401);
      const body = await c.req.parseBody();
      const error = await safety.decide(c.env, c.get('user').id, fixed ?? (body.action === 'restore' ? '' : String(body.action)), c.req.param('id'), String(body.note ?? '').trim().slice(0, 300));
      return error ? adminView(c, error, 400) : c.redirect('/admin', 303);
    });
  }
  const eventView = async (c, error, status = 200) => render(c, 'Event admin', eventAdmin(await event.forStaff(c.env.DB), error), {}, status);
  app.get('/admin/event', async (c) => ((await hasCode(c)) ? eventView(c) : mfaForm(c)));
  app.post('/admin/event', async (c) => {
    if (!(await hasCode(c))) return mfaForm(c, 'Enter your code again.', 401);
    const error = await event.manage(c.env, c.get('user').id, await c.req.parseBody(), new URL(c.req.url).origin);
    return error ? eventView(c, error, 400) : c.redirect('/admin/event', 303);
  });
  app.post('/admin/readers/:id', async (c) => {
    if (!(await hasCode(c))) return mfaForm(c, 'Enter your code again.', 401);
    const body = await c.req.parseBody();
    const error = await readers.decide(c.env, c.get('user').id, c.req.param('id'), String(body.action), {
      note: String(body.note ?? '').trim().slice(0, 300),
      scores: [0, 1, 2, 3].map((i) => Number(body[`score${i}`])),
    }, new URL(c.req.url).origin);
    return error ? adminView(c, error, 400) : c.redirect('/admin', 303);
  });
  app.post('/admin/orders/:id', async (c) => {
    if (!(await hasCode(c))) return mfaForm(c, 'Enter your code again.', 401);
    const body = await c.req.parseBody();
    const error = await orders.check(c.env, c.get('user').id, c.req.param('id'), String(body.action), String(body.note ?? '').trim().slice(0, 500), new URL(c.req.url).origin);
    return error ? adminView(c, error, 400) : c.redirect('/admin', 303);
  });
  app.post('/admin/money', async (c) => {
    if (!(await hasCode(c))) return mfaForm(c, 'Enter your code again.', 401);
    const body = await c.req.parseBody();
    const error = await payouts.record(c.env, c.get('user').id, String(body.action), String(body.id ?? ''), String(body.ref ?? '').trim().slice(0, 100));
    return error ? adminView(c, error, 400) : c.redirect('/admin', 303);
  });
  app.post('/admin/gigs/:id', async (c) => {
    if (!(await hasCode(c))) return mfaForm(c, 'Enter your code again.', 401);
    const error = await gigs.decideFee(c.env, c.get('user').id, c.req.param('id'), String((await c.req.parseBody()).action));
    return error ? adminView(c, error, 400) : c.redirect('/admin', 303);
  });
  app.post('/admin/gig-problems/:id', async (c) => {
    if (!(await hasCode(c))) return mfaForm(c, 'Enter your code again.', 401);
    const error = await stages.settle(c.env, c.get('user').id, c.req.param('id'), String((await c.req.parseBody()).action), new URL(c.req.url).origin);
    return error ? adminView(c, error, 400) : c.redirect('/admin', 303);
  });
  app.post('/admin/contest/:id', async (c) => {
    if (!(await hasCode(c))) return mfaForm(c, 'Enter your code again.', 401);
    const { action, note = '' } = await c.req.parseBody();
    if (!['remove', 'restore'].includes(action) || !String(note).trim()) return adminView(c, 'Give a reason.', 400);
    const done = await audience.setRemoved(c.env.DB, c.get('user').id, c.req.param('id'), action === 'remove', String(note).trim().slice(0, 300));
    return done ? c.redirect('/admin', 303) : adminView(c, 'Story not found.', 404);
  });
  app.post('/admin/buyers/:id', async (c) => {
    if (!(await hasCode(c))) return mfaForm(c, 'Enter your code again.', 401);
    const { action, note = '' } = await c.req.parseBody();
    if (!['approve', 'decline', 'revoke'].includes(action)) return adminView(c, 'Unknown action.', 400);
    if (action === 'approve' && (await idc.getCheck(c.env.DB, c.req.param('id')))?.status !== 'Approved') return adminView(c, 'Their ID check has not passed.', 400);
    if (action !== 'approve' && !String(note).trim()) return adminView(c, 'Give a reason.', 400);
    const done = await v.decide(c.env.DB, c.get('user').id, c.req.param('id'), action, String(note).trim().slice(0, 300));
    return done ? c.redirect('/admin', 303) : adminView(c, 'That application could not be changed.', 409);
  });
}
