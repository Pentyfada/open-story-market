import { Hono } from 'hono';
import { getCookie, setCookie, deleteCookie } from 'hono/cookie';
import * as auth from './auth.js';
import * as pages from './pages.js';
import { sendSignInLink } from './mail.js';
import { audienceRoutes } from './audience-routes.js';
import { myStoriesBackedOrFollowed, interest } from './audience.js';
import { backedPage } from './audience-pages.js';
import { eventRoutes } from './event-routes.js';
import { safetyRoutes } from './safety-routes.js';
import { alertStaff } from './alerts.js';
import * as guides from './guide-pages.js';
import { premiumRoutes } from './premium-routes.js';
import { gigRoutes } from './gig-routes.js';
import { orderRoutes } from './order-routes.js';
import { readerRoutes } from './reader-routes.js';
import { dealRoutes } from './deal-routes.js';
import { storyRoutes } from './story-routes.js';
import { verificationRoutes } from './verification-routes.js';
import { listOwn } from './stories.js';
import { myStories } from './story-pages.js';

const COOKIE = 'osm_session';
const app = new Hono();

// Private test: while PRIVATE_TEST is set, only the emails in TESTERS (a secret, separated by commas) can get in.
// An empty list lets nobody in.
const isTester = (env, email) => !env.PRIVATE_TEST
  || String(env.TESTERS ?? '').toLowerCase().split(/[\s,;]+/).filter(Boolean).includes(email);
const OPEN_IN_TEST = new Set(['/signin', '/signup', '/auth/verify', '/logout', '/terms', '/privacy', '/webhooks/didit', '/webhooks/flutterwave']);

const isLocal = (url) => ['localhost', '127.0.0.1'].includes(new URL(url).hostname);
const render = (c, title, body, opts = {}, status = 200) =>
  c.html(pages.layout(title, body, { user: c.get('user'), ...opts }), status);

app.use('*', async (c, next) => {
  // Refuse form posts sent from other websites.
  if (c.req.method === 'POST' && !['/webhooks/didit', '/webhooks/flutterwave'].includes(c.req.path) && c.req.header('origin') !== new URL(c.req.url).origin) {
    return c.text('Request refused', 403);
  }
  const user = await auth.userForSession(c.env.DB, getCookie(c, COOKIE));
  c.set('user', user && isTester(c.env, user.email) ? user : null);
  if (c.env.PRIVATE_TEST && !c.get('user') && !OPEN_IN_TEST.has(c.req.path)) return c.redirect('/signin');
  await next();
  if (c.res.status === 101) return; // chat connection: its headers cannot be changed
  // The video page sets its own, wider rule.
  if (!c.res.headers.has('Content-Security-Policy')) c.header('Content-Security-Policy',
    "default-src 'self'; style-src 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; script-src 'self' https://challenges.cloudflare.com; worker-src 'self'; frame-src https://challenges.cloudflare.com https://www.youtube-nocookie.com https://player.vimeo.com; form-action 'self' https://verify.didit.me; frame-ancestors 'none'; base-uri 'none'");
  c.header('X-Content-Type-Options', 'nosniff');
  if (c.env.PRIVATE_TEST) c.header('X-Robots-Tag', 'noindex');
  // Must not be 'no-referrer': browsers then send 'Origin: null' on our own forms, which the check above refuses.
  c.header('Referrer-Policy', 'same-origin');
  c.header('Cache-Control', 'no-store');
});

app.get('/', (c) => c.redirect(c.get('user') ? '/account' : '/signup'));

const form = {
  signup: (c, error, status) => render(c, 'Join', pages.signupPage(c.env.TURNSTILE_SITE_KEY, error), { turnstile: true }, status),
  signin: (c, error, status) => render(c, 'Sign in', pages.signinPage(c.env.TURNSTILE_SITE_KEY, error), { turnstile: true }, status),
};
// A shared story brings people back to it after they join. Only our own story addresses are accepted.
const NEXT = 'osm_next';
const STORY_PATH = /^\/stories\/[0-9a-f-]{36}$/;
app.get('/signup', (c) => {
  const next = c.req.query('next');
  if (next && STORY_PATH.test(next)) setCookie(c, NEXT, next, { httpOnly: true, secure: !isLocal(c.req.url), sameSite: 'Lax', path: '/', maxAge: 3600 });
  return form.signup(c);
});
app.get('/signin', (c) => form.signin(c));

async function requestLink(c, kind) {
  const body = await c.req.parseBody();
  const email = auth.cleanEmail(body.email);
  const role = kind === 'signup' ? body.role : null;
  if (!email) return form[kind](c, 'Enter a valid email address.', 400);
  if (kind === 'signup' && !['writer', 'buyer', 'viewer'].includes(role)) return form[kind](c, 'Choose a role.', 400);
  if (kind === 'signup' && body.adult !== 'yes') return form[kind](c, 'You must be 18 or older.', 400);
  if (!(await auth.passedBotCheck(c.env, body['cf-turnstile-response'], c.req.header('cf-connecting-ip')))) {
    return form[kind](c, 'The bot check did not pass. Try again.', 400);
  }

  // The reply is the same whether or not the address has an account.
  const known = await c.env.DB.prepare('SELECT 1 FROM users WHERE email = ?').bind(email).first();
  let devLink;
  if (isTester(c.env, email) && (kind === 'signup' || known)) {
    const token = await auth.createLoginToken(c.env.DB, email, role);
    if (token) {
      const link = `${new URL(c.req.url).origin}/auth/verify?token=${token}`;
      if (c.env.DEV_SHOW_LINK === '1' && isLocal(c.req.url)) devLink = link;
      else {
        try { await sendSignInLink(c.env, email, link); }
        catch (e) {
          console.error(e.message);
          return render(c, 'Problem', pages.message('We could not send the email', 'Please try again shortly.'), {}, 503);
        }
      }
    }
  }
  return render(c, 'Check your email', pages.checkEmailPage(devLink, Boolean(c.env.PRIVATE_TEST)));
}
app.post('/signup', (c) => requestLink(c, 'signup'));
app.post('/signin', (c) => requestLink(c, 'signin'));

// Opening the link only shows a button, so email scanners cannot use it up.
app.get('/auth/verify', (c) => render(c, 'Finish signing in', pages.confirmPage(c.req.query('token') ?? '')));

app.post('/auth/verify', async (c) => {
  const { token } = await c.req.parseBody();
  const session = token && (await auth.consumeLoginToken(c.env.DB, String(token)));
  if (!session) return render(c, 'Link expired', pages.message('That link no longer works', 'Ask for a new one from the sign-in page.'), {}, 400);
  setCookie(c, COOKIE, session, {
    httpOnly: true, secure: !isLocal(c.req.url), sameSite: 'Lax', path: '/', maxAge: auth.SESSION_DAYS * 86400,
  });
  const next = getCookie(c, NEXT);
  if (next) deleteCookie(c, NEXT, { path: '/' });
  return c.redirect(next && STORY_PATH.test(next) ? next : '/account', 303);
});

app.post('/logout', async (c) => {
  await auth.endSession(c.env.DB, getCookie(c, COOKIE));
  deleteCookie(c, COOKIE, { path: '/' });
  return c.redirect('/signin', 303);
});

app.get('/account', (c) => {
  const user = c.get('user');
  return user ? render(c, 'Account', pages.accountPage(user)) : c.redirect('/signin');
});
app.post('/account/roles', async (c) => {
  const user = c.get('user');
  if (!user) return c.redirect('/signin');
  // Staff roles are never given here.
  const { role } = await c.req.parseBody();
  if (['writer', 'buyer', 'viewer'].includes(role)) await c.env.DB.prepare('INSERT OR IGNORE INTO user_roles (user_id, role) VALUES (?, ?)').bind(user.id, role).run();
  return c.redirect('/account', 303);
});

app.get('/guides', (c) => render(c, 'Writing guides', guides.index()));
app.get('/guides/:id', (c) => {
  const g = Object.hasOwn(guides.GUIDES, c.req.param('id')) && guides.GUIDES[c.req.param('id')];
  return g ? render(c, `${g.name} guide`, guides.guide(g)) : c.notFound();
});

safetyRoutes(app, render, { cookieName: COOKIE });
storyRoutes(app, render);
audienceRoutes(app, render);
readerRoutes(app, render);
orderRoutes(app, render);
gigRoutes(app, render);
premiumRoutes(app, render);
eventRoutes(app, render);
dealRoutes(app, render);
verificationRoutes(app, render, { cookieName: COOKIE, isLocal });

for (const role of ['writer', 'viewer']) {
  app.get(`/${role}`, async (c) => {
    const user = c.get('user');
    if (!user) return c.redirect('/signin');
    if (role === 'viewer') return render(c, 'Watch and vote', backedPage(await myStoriesBackedOrFollowed(c.env.DB, user.id)));
    if (!user.roles.includes(role)) return render(c, 'Not allowed', pages.message('This area is not for your account', 'Sign in with an account that has access.'), {}, 403);
    return render(c, 'My stories', myStories(await listOwn(c.env.DB, user.id), await interest(c.env.DB, user.id)));
  });
}

app.onError(async (e, c) => {
  if (e.getResponse) return e.getResponse();
  console.error(e.stack ?? e.message);
  // The path only: query strings can hold sign-in tokens.
  await alertStaff(c.env, 'error', 'the site hit an error', `${c.req.method} ${new URL(c.req.url).pathname}\n${e.message}\n\nMore in the Cloudflare logs.`);
  return c.text('Something went wrong. Please try again.', 500);
});

export default app;
