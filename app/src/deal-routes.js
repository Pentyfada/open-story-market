import * as deals from './deals.js';
import * as views from './deal-pages.js';
import { getStory } from './stories.js';
import { stamp } from './stamp.js';
import { message } from './pages.js';

export function dealRoutes(app, render) {
  const notFound = (c) => render(c, 'Not found', message('Not found', 'This deal room is not available to you.'), {}, 404);
  const signedIn = async (c, next) => (c.get('user') ? next() : c.redirect('/signin'));
  app.use('/deals', signedIn);
  app.use('/deals/*', signedIn);
  const load = (c) => deals.getFor(c.env.DB, c.req.param('id'), c.get('user').id);
  const back = (c, deal) => c.redirect(`/deals/${deal.id}`, 303);

  const page = async (c, deal, error, status = 200) => render(c, deal.title, views.dealPage(deal, {
    userId: c.get('user').id,
    signed: await deals.signature(c.env.DB, deal.id),
    views: await deals.views(c.env.DB, deal.id),
    agreement: deals.agreementFor(deal),
    error,
  }), {}, status);

  app.post('/stories/:id/request', async (c) => {
    const user = c.get('user');
    if (!user) return c.redirect('/signin');
    const { message: note = '' } = await c.req.parseBody();
    const result = await deals.request(c.env.DB, user, await getStory(c.env.DB, c.req.param('id')), String(note).trim().slice(0, 500));
    return result.error
      ? render(c, 'Not sent', message('Request not sent', result.error), {}, 403)
      : c.redirect(`/deals/${result.id}`, 303);
  });

  app.get('/deals', async (c) => render(c, 'Deal rooms', views.dealList(await deals.listFor(c.env.DB, c.get('user').id), c.get('user').id)));
  app.get('/deals/:id', async (c) => {
    const deal = await load(c);
    return deal ? page(c, deal) : notFound(c);
  });

  app.post('/deals/:id/accept', async (c) => {
    const deal = await load(c);
    if (deal?.writer_id !== c.get('user').id) return notFound(c);
    const name = String((await c.req.parseBody()).writer_name ?? '').trim();
    if (name.length < 2 || name.length > 100) return page(c, deal, 'Enter your name.', 400);
    await deals.accept(c.env.DB, deal, name);
    return back(c, deal);
  });
  app.post('/deals/:id/decline', async (c) => {
    const deal = await load(c);
    if (deal?.writer_id !== c.get('user').id) return notFound(c);
    await deals.decline(c.env.DB, deal);
    return back(c, deal);
  });
  app.post('/deals/:id/sign', async (c) => {
    const deal = await load(c);
    if (deal?.buyer_id !== c.get('user').id) return notFound(c);
    const body = await c.req.parseBody();
    const error = await deals.sign(c.env.DB, deal, String(body.signed_name ?? ''), body.agreed === 'yes');
    return error ? page(c, deal, error, 400) : back(c, deal);
  });
  app.post('/deals/:id/close', async (c) => {
    const deal = await load(c);
    if (!deal) return notFound(c);
    await deals.close(c.env.DB, deal, c.get('user').id);
    return back(c, deal);
  });

  app.get('/deals/:id/script', async (c) => {
    const deal = await load(c);
    return (await deals.mayRead(c.env.DB, deal, c.get('user'))) ? render(c, deal.title, views.viewerPage(deal)) : notFound(c);
  });
  app.get('/deals/:id/script.pdf', async (c) => {
    const deal = await load(c);
    const user = c.get('user');
    // The header is only sent by our viewer, so opening this address directly shows nothing.
    if (c.req.header('x-osm-viewer') !== '1' || !(await deals.mayRead(c.env.DB, deal, user))) return notFound(c);
    const file = deal.script_key && deal.script_name.toLowerCase().endsWith('.pdf') && (await c.env.FILES.get(deal.script_key));
    if (!file) return notFound(c);
    let bytes;
    try {
      bytes = await stamp(await file.arrayBuffer(), `${deal.buyer_name} | ${user.email} | ${new Date().toISOString().slice(0, 10)}`);
    } catch (e) {
      console.error('Could not watermark:', e.message);
      return c.text('This file cannot be shown. The writer needs to upload an unprotected PDF.', 422);
    }
    await deals.logView(c.env.DB, deal); // logged before anything is sent
    return c.body(bytes, 200, { 'content-type': 'application/pdf', 'content-disposition': 'inline' });
  });
}
