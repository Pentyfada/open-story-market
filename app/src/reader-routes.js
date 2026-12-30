import { setCookie } from 'hono/cookie';
import * as readers from './readers.js';
import * as views from './reader-pages.js';
import { readReport } from './report-template.js';
import * as orders from './orders.js';
import * as payments from './payments.js';
import * as payouts from './payouts.js';
import { message } from './pages.js';

export function readerRoutes(app, render) {
  app.get('/readers', async (c) => {
    const genre = c.req.query('genre') ?? '';
    return render(c, 'Vetted readers', views.directory(await readers.active(c.env.DB, genre), genre), { description: 'Vetted script readers.' });
  });
  app.get('/readers/:slug', async (c) => {
    const r = await readers.bySlug(c.env.DB, c.req.param('slug'));
    // Someone who arrives by the reader's own link counts as the reader's client.
    if (r && c.req.query('ref') === 'link') setCookie(c, 'osm_ref', r.slug, { path: '/', maxAge: 30 * 86400, httpOnly: true, sameSite: 'Lax', secure: new URL(c.req.url).protocol === 'https:' });
    return r
      ? render(c, r.name, views.profile(r, { open: orders.open(c.env), rating: await orders.rating(c.env.DB, r.slug) }), { description: `Vetted script reader: ${r.genres}.` })
      : render(c, 'Not found', message('Reader not found', 'This profile is not available.'), {}, 404);
  });

  const signedIn = async (c, next) => (c.get('user') ? next() : c.redirect('/signup'));
  app.use('/reader', signedIn);
  app.use('/reader/*', signedIn);
  const show = async (c, extra, status = 200) => {
    const id = c.get('user').id;
    return render(c, 'Reading', views.readerHome(await readers.get(c.env.DB, id), { ...extra, jobs: await orders.jobs(c.env.DB, id),
      payout: ['test', 'live'].includes(payments.mode(c.env)) ? { account: await payouts.account(c.env, id) } : null }), {}, status);
  };
  app.get('/reader', (c) => show(c));
  app.post('/reader/apply', async (c) => {
    const user = c.get('user');
    if (!readers.canApply(await readers.get(c.env.DB, user.id))) return show(c, {}, 409);
    const body = await c.req.parseBody();
    const form = readers.readApplication(body);
    if (form.error) return show(c, { error: form.error, values: body }, 400);
    await readers.apply(c.env.DB, user.id, form.values);
    return c.redirect('/reader', 303);
  });
  app.post('/reader/test', async (c) => {
    const user = c.get('user');
    if ((await readers.get(c.env.DB, user.id))?.status !== 'test') return show(c, {}, 409);
    const body = await c.req.parseBody();
    const { report, error } = readReport(body);
    if (error) return show(c, { error, values: body }, 400);
    await readers.submitTest(c.env.DB, user.id, report);
    return c.redirect('/reader', 303);
  });
  app.post('/reader/payout', async (c) => {
    const user = c.get('user');
    const reader = await readers.get(c.env.DB, user.id);
    if (!['active', 'suspended'].includes(reader?.status) || !c.env.PAYOUT_KEY) return show(c, {}, 409);
    const { values, error } = payouts.readAccount(await c.req.parseBody());
    if (error) return show(c, { error }, 400);
    await payouts.save(c.env, user, values);
    return c.redirect('/reader', 303);
  });
  app.post('/reader/sign', async (c) => {
    const body = await c.req.parseBody();
    const error = await readers.sign(c.env.DB, await readers.get(c.env.DB, c.get('user').id), String(body.signed_name ?? ''), body.agreed === 'yes');
    return error ? show(c, { error }, 400) : c.redirect('/reader', 303);
  });
}
