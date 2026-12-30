import * as premium from './premium.js';
import * as views from './premium-pages.js';
import * as payments from './payments.js';
import * as orders from './orders.js';
import { getStory, listOwn } from './stories.js';
import { message } from './pages.js';

export function premiumRoutes(app, render) {
  const notFound = (c) => render(c, 'Not found', message('Not found', 'This page is not available to you.'), {}, 404);
  const gate = async (c, next) => {
    if (!c.get('user')) return c.redirect('/signin');
    if (!premium.open(c.env)) return render(c, 'AI feedback', message('AI feedback', 'AI feedback is not switched on yet.'), {}, 404);
    return next();
  };
  app.use('/polish', gate);
  app.use('/polish/*', gate);
  const me = (c) => c.get('user').id;
  const origin = (c) => new URL(c.req.url).origin;
  const home = async (c, error, status = 200) => render(c, 'AI feedback', views.home({
    stories: await listOwn(c.env.DB, me(c)), left: await premium.allowance(c.env.DB, me(c)), checks: await premium.history(c.env.DB, me(c)),
    mode: payments.mode(c.env), canBuy: payments.mode(c.env) !== null, error,
  }), {}, status);

  app.get('/polish', (c) => home(c));
  app.post('/polish', async (c) => {
    const body = await c.req.parseBody();
    if (body.consent !== 'yes') return home(c, 'Tick the box to send your text for checking.', 400);
    const done = await premium.check(c.env, c.get('user'), await getStory(c.env.DB, String(body.story ?? '')), String(body.kind ?? ''));
    return done.error ? home(c, done.error, 400) : c.redirect(`/polish/checks/${done.id}`, 303);
  });
  app.get('/polish/checks/:id', async (c) => {
    const row = await premium.result(c.env.DB, c.req.param('id'), me(c));
    return row ? render(c, row.title, views.result(row)) : notFound(c);
  });

  app.post('/polish/buy', async (c) => {
    const mode = payments.mode(c.env);
    if (!mode) return home(c, 'Passes are not on sale yet.', 409);
    const pass = await premium.newPass(c.env.DB, me(c));
    if (mode === 'simulated') {
      await premium.activate(c.env.DB, pass.id);
      return c.redirect('/polish', 303);
    }
    try {
      const link = await payments.checkout(c.env, pass, c.get('user').email, origin(c), { back: `/polish/passes/${pass.id}/paid`, description: '30-day AI feedback pass' });
      return render(c, 'Payment', views.toCheckout(link));
    } catch (e) {
      console.error(e.message);
      return home(c, 'We could not start the payment. Please try again shortly.', 503);
    }
  });
  app.get('/polish/passes/:id/paid', async (c) => {
    const pass = await premium.pass(c.env.DB, c.req.param('id'));
    if (pass?.user_id !== me(c)) return notFound(c);
    const txId = c.req.query('transaction_id');
    if (txId && /^\d+$/.test(txId) && payments.mode(c.env)) {
      try { await orders.confirmPayment(c.env, txId, origin(c)); }
      catch (e) { console.error(e.message); }
    }
    return c.redirect('/polish', 303);
  });
}
