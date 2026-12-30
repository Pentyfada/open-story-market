import { bodyLimit } from 'hono/body-limit';
import * as stories from './stories.js';
import { forStory } from './deals.js';
import * as analytics from './analytics.js';
import * as charts from './analytics-pages.js';
import * as premium from './premium.js';
import * as payments from './payments.js';
import * as audience from './audience.js';
import * as views from './story-pages.js';
import { message } from './pages.js';

export function storyRoutes(app, render) {
  const notFound = (c) => render(c, 'Not found', message('Story not found', 'It may have been removed or not published.'), {}, 404);
  const writer = (c) => c.get('user')?.roles.includes('writer') ? c.get('user') : null;
  const limit = bodyLimit({ maxSize: stories.MAX_SCRIPT_BYTES + 256 * 1024, onError: (c) => c.text('That file is too large. The limit is 10 MB.', 413) });

  const storyResponse = async (c, story, extra = {}, status = 200) => {
    const user = c.get('user');
    const buyer = await stories.isVerifiedBuyer(c.env.DB, user);
    const view = stories.visibleStory(story, user, buyer);
    if (!view) return notFound(c);
    if (view.owner) view.takenDown = Boolean(story.taken_down);
    if (buyer && !view.owner) extra = { ...extra, access: { deal: await forStory(c.env.DB, story.id, user.id) } };
    extra = { ...extra, audience: {
      user, updates: await audience.updates(c.env.DB, story.id),
      mine: user && await audience.mine(c.env.DB, user.id, story.id),
      inContest: await audience.eligible(c.env.DB, story.id),
      entered: Boolean(story.contest_entered_at), removed: Boolean(story.contest_removed),
    } };
    // Link previews only ever carry what the public may see.
    const description = view.published_at ? (story.logline_public ? story.logline : `${view.format} · ${view.genre}`) : undefined;
    return render(c, view.title, views.storyPage(view, { script: view.owner && story.script_key, ...extra }), { description }, status);
  };

  app.get('/discover', async (c) => {
    const filters = c.req.query();
    if (filters.genre) await audience.countSearch(c.env.DB, filters.genre);
    const user = c.get('user');
    const buyer = await stories.isVerifiedBuyer(c.env.DB, user);
    const list = (await stories.listPublished(c.env.DB, filters)).map((s) => stories.visibleStory(s, user, buyer));
    return render(c, 'Discover', views.discover(list, filters, await stories.filterChoices(c.env.DB)));
  });

  app.get('/stories/:id', async (c) => storyResponse(c, await stories.getStory(c.env.DB, c.req.param('id'))));

  // Everything under /writer/stories needs a signed-in writer.
  const gate = async (c, next) => {
    if (!c.get('user')) return c.redirect('/signin');
    if (!writer(c)) return render(c, 'Not allowed', message('This area is for writers', 'Sign in with a writer account.'), {}, 403);
    await next();
  };
  app.use('/writer/stories', gate);
  app.use('/writer/stories/*', gate);

  /** Loads a story only if it belongs to the person asking. */
  const own = async (c) => {
    const story = await stories.getStory(c.env.DB, c.req.param('id'));
    return story && story.owner_id === c.get('user').id ? story : null;
  };

  async function save(c, existing) {
    const body = await c.req.parseBody();
    const form = stories.readStoryForm(body);
    const file = form.error ? {} : await stories.readScript(body.script);
    const error = form.error || file.error;
    if (error) return render(c, 'Story editor', views.editor({ ...body, id: existing?.id, script_name: existing?.script_name, logline_public: body.logline_public === 'yes' }, error), {}, 400);
    if (existing?.published_at && !form.values.logline) return render(c, 'Story editor', views.editor({ ...body, id: existing.id }, 'A published story needs a logline.'), {}, 400);
    const id = await stories.saveStory(c.env, c.get('user').id, existing, form.values, file.script);
    return c.redirect(`/stories/${id}`, 303);
  }

  app.get('/writer/stories/new', (c) => render(c, 'Add a story', views.editor(null)));
  app.post('/writer/stories', limit, async (c) => {
    const count = (await stories.listOwn(c.env.DB, c.get('user').id)).length;
    if (count >= stories.MAX_STORIES) return render(c, 'Limit reached', message('Story limit reached', `You can keep up to ${stories.MAX_STORIES} stories.`), {}, 400);
    return save(c, null);
  });
  app.get('/writer/stories/:id/edit', async (c) => {
    const story = await own(c);
    return story ? render(c, 'Edit story', views.editor(story)) : notFound(c);
  });
  app.post('/writer/stories/:id', limit, async (c) => {
    const story = await own(c);
    return story ? save(c, story) : notFound(c);
  });
  app.post('/writer/stories/:id/publish', async (c) => {
    const story = await own(c);
    if (!story) return notFound(c);
    const { rights } = await c.req.parseBody();
    const error = rights === 'yes' ? await stories.publish(c.env.DB, story) : 'Confirm that you have the rights before publishing.';
    return error ? storyResponse(c, story, { error }, 400) : c.redirect(`/stories/${story.id}`, 303);
  });
  app.post('/writer/stories/:id/unpublish', async (c) => {
    const story = await own(c);
    if (!story) return notFound(c);
    await stories.unpublish(c.env.DB, story);
    return c.redirect(`/stories/${story.id}`, 303);
  });
  app.post('/writer/stories/:id/delete', async (c) => {
    const story = await own(c);
    if (!story) return notFound(c);
    await stories.deleteStory(c.env, story);
    return c.redirect('/writer', 303);
  });
  app.post('/writer/stories/:id/enter', async (c) => {
    const story = await own(c);
    if (!story) return notFound(c);
    const error = await audience.enter(c.env.DB, story);
    return error ? storyResponse(c, story, { error }, 400) : c.redirect(`/stories/${story.id}`, 303);
  });
  app.post('/writer/stories/:id/withdraw', async (c) => {
    const story = await own(c);
    if (!story) return notFound(c);
    await audience.withdraw(c.env.DB, story);
    return c.redirect(`/stories/${story.id}`, 303);
  });
  app.post('/writer/stories/:id/updates', async (c) => {
    const story = await own(c);
    if (!story) return notFound(c);
    const { body = '' } = await c.req.parseBody();
    const error = await audience.postUpdate(c.env.DB, story, String(body));
    return error ? storyResponse(c, story, { error }, 400) : c.redirect(`/stories/${story.id}`, 303);
  });
  app.get('/writer/stories/:id/numbers', async (c) => {
    const story = await own(c);
    if (!story) return notFound(c);
    if (!(await analytics.hasPass(c.env.DB, c.get('user').id))) {
      return render(c, 'Story analytics', charts.locked(story, premium.open(c.env) && payments.mode(c.env) !== null));
    }
    return render(c, 'Story analytics', charts.numbers(story, await analytics.storyNumbers(c.env.DB, story.id)));
  });
  // The only way to read a stored script. Buyers get a view-only copy in the deal room (stage 4).
  app.get('/writer/stories/:id/script', async (c) => {
    const story = await own(c);
    const file = story?.script_key && (await c.env.FILES.get(story.script_key));
    if (!file) return notFound(c);
    return c.body(file.body, 200, {
      'content-type': 'application/octet-stream',
      'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(story.script_name)}`,
    });
  });
}
