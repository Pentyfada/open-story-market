import { deleteCookie } from 'hono/cookie';
import * as safety from './safety.js';
import * as views from './safety-pages.js';
import * as legal from './legal-pages.js';
import { getStory, visibleStory } from './stories.js';
import { message } from './pages.js';

export function safetyRoutes(app, render, { cookieName }) {
  app.get('/terms', (c) => render(c, 'Terms of use', legal.terms(c.env.CONTACT_EMAIL)));
  app.get('/privacy', (c) => render(c, 'Privacy', legal.privacy(c.env.CONTACT_EMAIL)));

  app.post('/stories/:id/report', async (c) => {
    const user = c.get('user');
    if (!user) return c.redirect('/signin');
    const story = await getStory(c.env.DB, c.req.param('id'));
    if (!visibleStory(story, user, false)?.published_at) return render(c, 'Not found', message('Story not found', 'It may have been removed.'), {}, 404);
    const body = await c.req.parseBody();
    const error = await safety.report(c.env, user, story, String(body.reason ?? ''), String(body.details ?? '').trim(), new URL(c.req.url).origin);
    return error ? render(c, 'Report', message('Not sent', error), {}, 400)
      : render(c, 'Report sent', message('Report sent', 'Our team will look at it.'));
  });

  app.get('/account/delete', async (c) => {
    const user = c.get('user');
    return user ? render(c, 'Delete account', views.deletePage(await safety.blockers(c.env.DB, user))) : c.redirect('/signin');
  });
  app.post('/account/delete', async (c) => {
    const user = c.get('user');
    if (!user) return c.redirect('/signin');
    const { sure } = await c.req.parseBody();
    if (sure !== 'yes' || !(await safety.deleteAccount(c.env, user))) {
      return render(c, 'Delete account', views.deletePage(await safety.blockers(c.env.DB, user)), {}, 400);
    }
    deleteCookie(c, cookieName, { path: '/' });
    c.set('user', null);
    return render(c, 'Account deleted', message('Your account is deleted', 'Thank you for trying Open Story Market.'));
  });
}
