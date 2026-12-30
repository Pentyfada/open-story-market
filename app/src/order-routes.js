import { getCookie } from 'hono/cookie';
import * as orders from './orders.js';
import * as views from './order-pages.js';
import * as readers from './readers.js';
import { getStory, listOwn } from './stories.js';
import { stamp } from './stamp.js';
import { message } from './pages.js';

export function orderRoutes(app, render) {
  const notFound = (c) => render(c, 'Not found', message('Not found', 'This order is not available to you.'), {}, 404);
  const signedIn = async (c, next) => (c.get('user') ? next() : c.redirect('/signin'));
  app.use('/orders', signedIn);
  app.use('/orders/*', signedIn);
  const origin = (c) => new URL(c.req.url).origin;
  const me = (c) => c.get('user').id;
  const readerBySlug = (db, slug) => db.prepare('SELECT * FROM readers WHERE slug = ?').bind(slug).first();

  const form = async (c, reader, error, status = 200) => render(c, 'Order a report',
    views.newOrder(reader, (await listOwn(c.env.DB, me(c))).filter((s) => s.script_key), error), {}, status);

  app.get('/orders/new', async (c) => {
    const reader = await readerBySlug(c.env.DB, c.req.query('reader') ?? '');
    return orders.open(c.env) && reader?.status === 'active' ? form(c, reader) : notFound(c);
  });
  app.get('/orders', async (c) => render(c, 'My report orders', views.orderList(await orders.listFor(c.env.DB, me(c)))));
  app.post('/orders', async (c) => {
    const body = await c.req.parseBody();
    const reader = await readerBySlug(c.env.DB, String(body.reader ?? ''));
    if (!orders.open(c.env) || !reader) return notFound(c);
    if (body.opinion !== 'yes') return form(c, reader, 'Tick the box to continue.', 400);
    const result = await orders.create(c.env, c.get('user'), await getStory(c.env.DB, String(body.story ?? '')), reader,
      String(body.type ?? ''), getCookie(c, 'osm_ref') === reader.slug);
    return result.error ? form(c, reader, result.error, 400) : c.redirect(`/orders/${result.id}`, 303);
  });

  // Only the writer and the chosen reader can reach an order. The reader sees it once it is paid.
  const load = async (c) => {
    const order = await orders.get(c.env.DB, c.req.param('id'));
    if (order?.writer_id === me(c)) return order;
    return order?.reader_id === me(c) && order.status !== 'awaiting_payment' ? order : null;
  };
  const page = (c, order, error, status = 200, values) => render(c, order.title,
    order.writer_id === me(c) ? views.writerOrder(order, error) : views.readerOrder(order, error, values), {}, status);
  app.get('/orders/:id', async (c) => {
    const order = await load(c);
    return order ? page(c, order) : notFound(c);
  });

  /** A form action open to one side of the order. `run` returns false or a message if it cannot be done. */
  const action = (path, side, run) => app.post(`/orders/:id/${path}`, async (c) => {
    const order = await load(c);
    if (!order || order[`${side}_id`] !== me(c)) return notFound(c);
    const body = await c.req.parseBody();
    const result = await run(c, order, body);
    if (result === true || result === null) return c.redirect(`/orders/${order.id}`, 303);
    return page(c, await orders.get(c.env.DB, order.id), result || 'That can no longer be done.', result ? 400 : 409, body);
  });

  action('pay', 'writer', (c, o) => orders.pay(c.env, o, origin(c)));
  action('cancel', 'writer', (c, o) => orders.cancel(c.env, o, origin(c)));
  action('continue', 'writer', (c, o) => orders.goAhead(c.env, o, origin(c)));
  action('feedback', 'writer', (c, o, body) => orders.feedback(c.env.DB, o, {
    rating: String(body.rating ?? ''), comment: String(body.comment ?? '').trim().slice(0, 300), complaint: String(body.complaint ?? '').trim().slice(0, 1000),
  }));
  action('accept', 'reader', (c, o, body) => orders.accept(c.env, o, String(body.conflicts ?? '').trim().slice(0, 300), origin(c)));
  action('decline', 'reader', (c, o) => orders.decline(c.env, o, origin(c)));
  action('report', 'reader', (c, o, body) => orders.submit(c.env, o, body));

  app.get('/orders/:id/script', async (c) => {
    const order = await load(c);
    return order && orders.mayRead(order, me(c)) ? render(c, order.title, views.orderViewer(order)) : notFound(c);
  });
  app.get('/orders/:id/script.pdf', async (c) => {
    const order = await load(c);
    // The header is only sent by our viewer, so opening this address directly shows nothing.
    if (c.req.header('x-osm-viewer') !== '1' || !order || !orders.mayRead(order, me(c))) return notFound(c);
    const file = await c.env.FILES.get(order.script_key);
    if (!file) return notFound(c);
    let bytes;
    try {
      bytes = await stamp(await file.arrayBuffer(), `${order.reader_name} | ${c.get('user').email} | ${new Date().toISOString().slice(0, 10)}`);
    } catch (e) {
      console.error('Could not watermark:', e.message);
      return c.text('This file cannot be shown. Please contact our team.', 422);
    }
    await c.env.DB.prepare('UPDATE orders SET first_read_at = COALESCE(first_read_at, unixepoch()) WHERE id = ?').bind(order.id).run();
    return c.body(bytes, 200, { 'content-type': 'application/pdf', 'content-disposition': 'inline', 'cache-control': 'no-store' });
  });
}
