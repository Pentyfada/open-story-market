import * as event from './event.js';
import * as views from './event-pages.js';
import * as payments from './payments.js';
import * as orders from './orders.js';
import * as video from './video.js';
import { callPage } from './deal-pages.js';
import { VIDEO_CSP } from './deal-routes.js';
import { getStory, listOwn } from './stories.js';
import { stamp } from './stamp.js';
import { message } from './pages.js';

export function eventRoutes(app, render) {
  const notFound = (c) => render(c, 'Not found', message('Not found', 'This page is not available to you.'), {}, 404);
  const me = (c) => c.get('user')?.id;
  const origin = (c) => new URL(c.req.url).origin;
  const home = async (c, error, status = 200) => {
    const db = c.env.DB;
    const user = c.get('user');
    const results = await event.published(db);
    return render(c, 'Annual event', views.home({
      user, closesAt: event.closes(c.env), isOpen: event.open(c.env), results, selected: results ? await event.selected(db) : [],
      entries: user ? await event.mine(db, user.id) : [], stories: user ? await listOwn(db, user.id) : [],
      hasPass: user ? await event.hasPass(db, user.id) : false, isJudge: user ? Boolean(await event.judge(db, user.id)) : false,
      mode: payments.mode(c.env), canBuy: payments.mode(c.env) !== null, error,
    }), {}, status);
  };
  app.get('/event', (c) => home(c));

  const signedIn = async (c, next) => (c.get('user') ? next() : c.redirect('/signin'));
  app.use('/event/*', signedIn);
  app.post('/event/submit', async (c) => {
    const body = await c.req.parseBody();
    const error = await event.submit(c.env, c.get('user'), await getStory(c.env.DB, String(body.story ?? '')), body.name_removed === 'yes');
    return error ? home(c, error, 400) : c.redirect('/event', 303);
  });
  app.post('/event/withdraw/:n', async (c) => {
    await event.withdraw(c.env, me(c), Number(c.req.param('n')));
    return c.redirect('/event', 303);
  });

  app.post('/event/pass', async (c) => {
    const mode = payments.mode(c.env);
    if (!mode) return home(c, 'Passes are not on sale yet.', 409);
    const made = await event.newPass(c.env.DB, c.get('user'), String((await c.req.parseBody()).kind));
    if (made.error) return home(c, made.error, 400);
    if (mode === 'simulated') {
      await event.activate(c.env.DB, made.pass.id);
      return c.redirect('/event', 303);
    }
    try {
      const link = await payments.checkout(c.env, made.pass, c.get('user').email, origin(c), { back: `/event/passes/${made.pass.id}/paid`, description: 'Annual event pass' });
      return render(c, 'Payment', views.toCheckout(link, made.pass.price_cents));
    } catch (e) {
      console.error(e.message);
      return home(c, 'We could not start the payment. Please try again shortly.', 503);
    }
  });
  app.get('/event/passes/:id/paid', async (c) => {
    if ((await event.pass(c.env.DB, c.req.param('id')))?.user_id !== me(c)) return notFound(c);
    const txId = c.req.query('transaction_id');
    if (txId && /^\d+$/.test(txId) && payments.mode(c.env)) {
      try { await orders.confirmPayment(c.env, txId, origin(c)); }
      catch (e) { console.error(e.message); }
    }
    return c.redirect('/event', 303);
  });

  app.post('/event/pitch/:n', async (c) => {
    if (!video.configured(c.env)) return home(c, 'Video is not set up yet.', 503);
    let token;
    try { token = await event.pitchToken(c.env, c.get('user'), Number(c.req.param('n'))); }
    catch (e) { console.error(e.message); return home(c, 'We could not open the video room. Please try again.', 503); }
    if (!token) return notFound(c);
    c.header('Content-Security-Policy', VIDEO_CSP);
    return render(c, 'Live pitch', callPage({ id: null, title: 'Live pitch' }, token, '/event'));
  });

  // Judges only.
  const judging = async (c, next) => {
    if (!me(c)) return c.redirect('/signin');
    const row = await event.judge(c.env.DB, me(c));
    if (!row) return notFound(c);
    if (!row.agreed_at && c.req.path !== '/judge/agree') return c.req.path === '/judge' ? render(c, 'Judge', views.judgeAgree()) : c.redirect('/judge');
    return next();
  };
  app.use('/judge', judging);
  app.use('/judge/*', judging);
  app.get('/judge', async (c) => render(c, 'Judge', views.judgeList(await event.toJudge(c.env.DB, me(c)))));
  app.post('/judge/agree', async (c) => {
    if ((await c.req.parseBody()).agreed === 'yes') await event.agree(c.env.DB, me(c));
    return c.redirect('/judge', 303);
  });
  app.post('/judge/:n', async (c) => {
    const body = await c.req.parseBody();
    const error = await event.score(c.env.DB, me(c), Number(c.req.param('n')), Number(body.score), String(body.note ?? '').trim());
    return error ? render(c, 'Judge', views.judgeList(await event.toJudge(c.env.DB, me(c)), error), {}, 400) : c.redirect('/judge', 303);
  });
  app.get('/judge/:n/script', async (c) => {
    const entry = await event.judged(c.env.DB, me(c), Number(c.req.param('n')));
    return entry ? render(c, `Entry ${entry.n}`, views.judgeViewer(entry.n)) : notFound(c);
  });
  app.get('/judge/:n/script.pdf', async (c) => {
    // The header is only sent by our viewer, so opening this address directly shows nothing.
    if (c.req.header('x-osm-viewer') !== '1') return notFound(c);
    const entry = await event.judged(c.env.DB, me(c), Number(c.req.param('n')));
    const file = entry && (await c.env.FILES.get(entry.script_key));
    if (!file) return notFound(c);
    try {
      const bytes = await stamp(await file.arrayBuffer(), `Judge copy · ${c.get('user').email}`);
      return c.body(bytes, 200, { 'content-type': 'application/pdf' });
    } catch (e) {
      console.error(e.message);
      return notFound(c);
    }
  });
}
