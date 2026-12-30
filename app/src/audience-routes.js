import * as audience from './audience.js';
import * as views from './audience-pages.js';
import { getStory, visibleStory } from './stories.js';
import { message } from './pages.js';

export function audienceRoutes(app, render) {
  const notFound = (c) => render(c, 'Not found', message('Not found', 'It may have been removed.'), {}, 404);

  const contest = async (c, error, status = 200) => {
    const user = c.get('user');
    const genre = c.req.query('genre') ?? '';
    await audience.closeMonth(c.env.DB);
    return render(c, 'Most Wanted', views.contestPage({
      list: await audience.board(c.env.DB, genre), genre, user, error,
      picks: user ? await audience.myPicks(c.env.DB, user.id) : new Set(),
      last: await audience.lastWinner(c.env.DB),
    }), { description: 'Vote for the stories you want to see made.' }, status);
  };
  app.get('/most-wanted', (c) => contest(c));
  app.get('/most-wanted/winner/:month', async (c) => {
    const w = await audience.winner(c.env.DB, c.req.param('month'));
    return w ? render(c, w.title, views.winnerPage(w), { description: w.logline_public ? w.logline : 'A Most Wanted winner.' }) : notFound(c);
  });

  // Voting and following: any signed-in person, on a published story.
  const act = (name, run) => app.post(`/stories/:id/${name}`, async (c) => {
    const user = c.get('user');
    if (!user) return c.redirect('/signup');
    const story = await getStory(c.env.DB, c.req.param('id'));
    // Removing your own vote or follow works even if the story has since been hidden.
    if (!name.startsWith('un') && !visibleStory(story, user, false)?.published_at) return notFound(c);
    const error = await run(c.env.DB, user.id, story, c.req.param('id'));
    if (typeof error === 'string') return contest(c, error, 400);
    return c.redirect(story?.published_at ? `/stories/${story.id}` : '/most-wanted', 303);
  });
  act('vote', (db, userId, story) => audience.vote(db, userId, story));
  act('unvote', (db, userId, story, id) => audience.unvote(db, userId, id));
  act('follow', (db, userId, story) => audience.follow(db, userId, story));
  act('unfollow', (db, userId, story, id) => audience.unfollow(db, userId, id));

  app.get('/insights', async (c) => c.get('user')
    ? render(c, 'What is wanted', views.demandPage(await audience.demand(c.env.DB)))
    : c.redirect('/signin'));
}
