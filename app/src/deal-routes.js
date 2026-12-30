import * as deals from './deals.js';
import { tell } from './notify.js';
import * as bookings from './bookings.js';
import * as video from './video.js';
import { isVerifiedBuyer } from './stories.js';
import * as views from './deal-pages.js';
import { getStory } from './stories.js';
import { stamp } from './stamp.js';
import { message } from './pages.js';

// The video screen talks to Cloudflare's video servers and loads its pictures and sounds from them.
const RTK = 'https://*.realtime.cloudflare.com';
export const VIDEO_CSP = `default-src 'self'; script-src 'self'; worker-src 'self' blob:; style-src 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com data:; img-src 'self' data: blob: ${RTK}; media-src 'self' data: blob: ${RTK}; connect-src 'self' ${RTK} wss://*.realtime.cloudflare.com; form-action 'self'; frame-ancestors 'none'; base-uri 'none'`;

export function dealRoutes(app, render) {
  const notFound = (c) => render(c, 'Not found', message('Not found', 'This deal room is not available to you.'), {}, 404);
  const signedIn = async (c, next) => (c.get('user') ? next() : c.redirect('/signin'));
  app.use('/deals', signedIn);
  app.use('/deals/*', signedIn);
  const load = (c) => deals.getFor(c.env.DB, c.req.param('id'), c.get('user').id);
  const back = (c, deal) => c.redirect(`/deals/${deal.id}`, 303);
  const origin = (c) => new URL(c.req.url).origin;
  const other = (c, deal) => (c.get('user').id === deal.writer_id ? deal.buyer_id : deal.writer_id);
  // A buyer whose verification was removed can no longer act or read the chat.
  const allowed = async (c, deal) => deal.writer_id === c.get('user').id || isVerifiedBuyer(c.env.DB, c.get('user'));
  const poke = async (c, deal) => {
    try { await c.env.CHAT?.get(c.env.CHAT.idFromName(deal.id)).fetch('https://chat/new', { method: 'POST' }); }
    catch (e) { console.error(e.message); }
  };

  const page = async (c, deal, error, status = 200) => render(c, deal.title, views.dealPage(deal, {
    booking: await bookings.get(c.env.DB, deal.id),
    videoReady: video.configured(c.env),
    messages: deals.hasChat(deal) && (await deals.signature(c.env.DB, deal.id)) && (await allowed(c, deal)) ? await deals.messages(c.env.DB, deal.id) : null,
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
    if (result.error) return render(c, 'Not sent', message('Request not sent', result.error), {}, 403);
    if (result.created) {
      const deal = await deals.getFor(c.env.DB, result.id, user.id);
      await tell(c.env, deal.writer_id, deal, 'New access request', origin(c));
    }
    return c.redirect(`/deals/${result.id}`, 303);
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
    if (deal.stage === 'requested') await tell(c.env, deal.buyer_id, deal, 'Your request was accepted', origin(c));
    return back(c, deal);
  });
  app.post('/deals/:id/decline', async (c) => {
    const deal = await load(c);
    if (deal?.writer_id !== c.get('user').id) return notFound(c);
    await deals.decline(c.env.DB, deal);
    if (deal.stage === 'requested') await tell(c.env, deal.buyer_id, deal, 'Your request was declined', origin(c));
    return back(c, deal);
  });
  app.post('/deals/:id/sign', async (c) => {
    const deal = await load(c);
    if (deal?.buyer_id !== c.get('user').id) return notFound(c);
    const body = await c.req.parseBody();
    const error = await deals.sign(c.env.DB, deal, String(body.signed_name ?? ''), body.agreed === 'yes');
    if (error) return page(c, deal, error, 400);
    await tell(c.env, deal.writer_id, deal, 'The NDA was signed', origin(c));
    return back(c, deal);
  });
  app.post('/deals/:id/close', async (c) => {
    const deal = await load(c);
    if (!deal) return notFound(c);
    await deals.close(c.env.DB, deal, c.get('user').id);
    if (deals.isOpen(deal)) {
      await tell(c.env, other(c, deal), deal, 'A deal room was closed', origin(c));
      await poke(c, deal);
      await bookings.cancel(c.env.DB, deal);
      await video.removeEveryone(c.env, deal.id);
    }
    return back(c, deal);
  });

  app.post('/deals/:id/step', async (c) => {
    const deal = await load(c);
    if (!deal || !(await allowed(c, deal))) return notFound(c);
    const step = String((await c.req.parseBody()).step ?? '');
    const moved = await deals.advance(c.env.DB, deal, c.get('user').id, step);
    const now = await load(c);
    const confirmed = !moved && (now.writer_ok !== deal.writer_ok || now.buyer_ok !== deal.buyer_ok);
    if (moved) await tell(c.env, other(c, deal), deal, 'A deal moved to a new stage', origin(c));
    else if (confirmed) await tell(c.env, other(c, deal), deal, 'Your confirmation is needed', origin(c));
    return back(c, deal);
  });

  app.get('/deals/:id/messages', async (c) => {
    const deal = await load(c);
    if (!deal || !deals.hasChat(deal) || !(await allowed(c, deal)) || !(await deals.signature(c.env.DB, deal.id))) return notFound(c);
    return c.html(views.messageList(await deals.messages(c.env.DB, deal.id), c.get('user').id));
  });
  app.post('/deals/:id/messages', async (c) => {
    const deal = await load(c);
    if (!deal || !(await allowed(c, deal))) return notFound(c);
    const { body = '' } = await c.req.parseBody();
    const result = await deals.post(c.env.DB, deal, c.get('user').id, String(body));
    if (result.error) return page(c, deal, result.error, 400);
    await poke(c, deal);
    if (result.notify) await tell(c.env, other(c, deal), deal, 'New message', origin(c));
    return back(c, deal);
  });
  app.get('/deals/:id/live', async (c) => {
    // Another website must not be able to open this connection with our cookie.
    if (c.req.header('upgrade') !== 'websocket' || c.req.header('origin') !== origin(c)) return c.text('Request refused', 403);
    const deal = await load(c);
    if (!deal || !deals.canPost(deal) || !(await allowed(c, deal))) return notFound(c);
    return c.env.CHAT.get(c.env.CHAT.idFromName(deal.id)).fetch(c.req.raw);
  });

  // Booking and video open with the chat: after the NDA, while the room is open.
  const talking = async (c) => {
    const deal = await load(c);
    return deal && deals.canPost(deal) && (await allowed(c, deal)) && (await deals.signature(c.env.DB, deal.id)) ? deal : null;
  };
  app.post('/deals/:id/booking', async (c) => {
    const deal = await talking(c);
    if (!deal) return notFound(c);
    const { time = '', offset = 0 } = await c.req.parseBody();
    const at = bookings.readTime(String(time), offset);
    if (!at) return page(c, deal, 'Choose a time in the future, within a year.', 400);
    await bookings.propose(c.env.DB, deal, c.get('user').id, at);
    await tell(c.env, other(c, deal), deal, `Meeting proposed for ${bookings.utc(at)}`, origin(c));
    return back(c, deal);
  });
  app.post('/deals/:id/booking/confirm', async (c) => {
    const deal = await talking(c);
    if (!deal) return notFound(c);
    const at = Number((await c.req.parseBody()).at);
    if (!(await bookings.confirm(c.env.DB, deal, c.get('user').id, at))) return page(c, deal, 'That time has changed. Look again.', 409);
    await tell(c.env, other(c, deal), deal, `Meeting confirmed for ${bookings.utc(at)}`, origin(c));
    return back(c, deal);
  });
  app.post('/deals/:id/booking/cancel', async (c) => {
    const deal = await talking(c);
    if (!deal) return notFound(c);
    if (await bookings.get(c.env.DB, deal.id)) {
      await bookings.cancel(c.env.DB, deal);
      await tell(c.env, other(c, deal), deal, 'The meeting time was cancelled', origin(c));
    }
    return back(c, deal);
  });
  app.post('/deals/:id/call', async (c) => {
    const deal = await talking(c);
    if (!deal) return notFound(c);
    if (!video.configured(c.env)) return page(c, deal, 'Video is not set up yet.', 503);
    const user = c.get('user');
    let token;
    try {
      token = await video.joinToken(c.env, deal, user.id, user.id === deal.writer_id ? deal.writer_name : deal.buyer_name);
    } catch (e) {
      console.error(e.message);
      return page(c, deal, 'We could not open the video room. Please try again shortly.', 503);
    }
    c.header('Content-Security-Policy', VIDEO_CSP);
    return render(c, deal.title, views.callPage(deal, token));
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
