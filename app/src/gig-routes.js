import * as gigs from './gigs.js';
import * as views from './gig-pages.js';
import * as payments from './payments.js';
import * as orders from './orders.js';
import { message } from './pages.js';

export function gigRoutes(app, render) {
  const notFound = (c) => render(c, 'Not found', message('Not found', 'This page is not available to you.'), {}, 404);
  const closed = (c) => render(c, 'Writer gigs', message('Writer gigs', 'Writer gigs are not open yet.'), {}, 404);
  const california = (c) => render(c, 'Writer gigs', message('Writer gigs', 'Writer gigs are not offered in California yet.'), {}, 403);
  const gate = async (c, next) => {
    if (!c.get('user')) return c.redirect('/signin');
    if (!gigs.open(c.env)) return closed(c);
    if (gigs.inCalifornia(c.req.raw.cf)) return california(c);
    return next();
  };
  app.use('/gigs', gate);
  app.use('/gigs/*', gate);
  const me = (c) => c.get('user').id;
  const origin = (c) => new URL(c.req.url).origin;
  const isWriter = (c) => c.get('user').roles.includes('writer');

  app.get('/gigs', async (c) => render(c, 'Writer gigs', views.list(await gigs.listFor(c.env.DB, me(c)), me(c))));
  app.get('/gigs/new', (c) => render(c, 'Find a writer', views.briefForm(null, null, gigs.FEE_CENTS)));
  app.post('/gigs', async (c) => {
    const body = await c.req.parseBody();
    const { values, error } = gigs.readBrief(body);
    if (error) return render(c, 'Find a writer', views.briefForm(body, error, gigs.FEE_CENTS), {}, 400);
    return c.redirect(`/gigs/${await gigs.create(c.env.DB, me(c), values)}`, 303);
  });

  const needWriter = (c) => render(c, 'Gig profile', message('Writer accounts only', 'Only accounts that joined as a writer can take writing jobs.'), {}, 403);
  app.get('/gigs/profile', async (c) => (isWriter(c)
    ? render(c, 'Gig profile', views.profileForm(await gigs.profile(c.env.DB, me(c)), null, c.req.query('saved') === '1'))
    : needWriter(c)));
  app.post('/gigs/profile', async (c) => {
    if (!isWriter(c)) return needWriter(c);
    const body = await c.req.parseBody();
    const { values, error } = gigs.readProfile(body);
    if (error) return render(c, 'Gig profile', views.profileForm(body, error), {}, 400);
    await gigs.saveProfile(c.env.DB, me(c), values);
    return c.redirect('/gigs/profile?saved=1', 303);
  });

  // The client, and the one writer currently matched, can open a gig.
  const load = async (c) => {
    const gig = await gigs.get(c.env.DB, c.req.param('id'));
    if (gig?.client_id === me(c)) return gig;
    return gig?.writer_id === me(c) && ['invited', 'accepted', 'active'].includes(gig.status) ? gig : null;
  };
  const page = async (c, gig, error, status = 200) => {
    const client = gig.client_id === me(c);
    return render(c, 'Writer gig', views.gigPage(gig, {
      client, error, mode: payments.mode(c.env), matches: client && gig.status === 'matching' ? await gigs.matches(c.env.DB, gig) : [],
    }), {}, status);
  };
  app.get('/gigs/:id', async (c) => {
    const gig = await load(c);
    return gig ? page(c, gig) : notFound(c);
  });

  app.post('/gigs/:id/pay', async (c) => {
    const gig = await load(c);
    if (gig?.client_id !== me(c)) return notFound(c);
    if (gig.status !== 'awaiting_fee') return page(c, gig, 'That can no longer be done.', 409);
    if (payments.mode(c.env) === 'simulated') {
      await gigs.payFee(c.env, gig, origin(c));
      return c.redirect(`/gigs/${gig.id}`, 303);
    }
    try {
      const link = await payments.checkout(c.env, { id: gig.id, price_cents: gig.fee_cents }, c.get('user').email, origin(c), { back: `/gigs/${gig.id}/paid`, description: 'Commitment fee' });
      return render(c, 'Payment', views.toCheckout(gig, link));
    } catch (e) {
      console.error(e.message);
      return page(c, gig, 'We could not start the payment. Please try again shortly.', 503);
    }
  });

  app.get('/gigs/:id/paid', async (c) => {
    const gig = await load(c);
    if (gig?.client_id !== me(c)) return notFound(c);
    const txId = c.req.query('transaction_id');
    if (txId && /^\d+$/.test(txId)) {
      try { await orders.confirmPayment(c.env, txId, origin(c)); }
      catch (e) { console.error(e.message); }
    }
    return c.redirect(`/gigs/${gig.id}`, 303);
  });

  /** A form action open to one side. `run` returns false or a message if it cannot be done. */
  const action = (path, side, run) => app.post(`/gigs/:id/${path}`, async (c) => {
    const gig = await load(c);
    if (!gig || (side === 'client' ? gig.client_id !== me(c) : side === 'writer' && gig.writer_id !== me(c))) return notFound(c);
    const result = await run(c, gig, await c.req.parseBody());
    if (result === true || result === null) {
      // A writer who declines can no longer open the gig.
      return c.redirect((await load(c)) ? `/gigs/${gig.id}` : '/gigs', 303);
    }
    return page(c, await gigs.get(c.env.DB, gig.id), result || 'That can no longer be done.', result ? 400 : 409);
  });
  action('invite', 'client', (c, g, body) => gigs.invite(c.env, g, String(body.writer ?? ''), origin(c)));
  action('withdraw', 'client', (c, g) => gigs.withdrawInvite(c.env, g));
  action('cancel', 'client', (c, g) => gigs.cancel(c.env, g));
  action('decline', 'writer', (c, g) => gigs.decline(c.env, g, origin(c)));
  action('sign', 'either', (c, g, body) => gigs.sign(c.env, g, me(c), String(body.signed_name ?? '').trim(), body.agreed === 'yes', origin(c)));
}
