import { html, raw } from 'hono/html';
import { GENRES } from './stories.js';
import { PICKS, SMALL, monthName, closesIn } from './audience.js';

const VIEWER_MESSAGE = "Tired of the kinds of films being made? Now the power is in your hands: vote for the stories you want to see.";
const HONEST = 'Free to vote: three picks a month, one per story. A vote shows producers what you want; it does not guarantee a film.';

export const shareButton = (path, title) => html`<button type="button" class="share" data-url="${path}" data-title="${title}">Share</button>
${raw('<script type="module" src="/share.js"></script>')}`;
const action = (path, text, cls = '') => html`<form method="post" action="${path}"><button class="${cls}">${text}</button></form>`;

export const contestPage = ({ list, genre, picks, user, last, error }) => html`
<h1>Most Wanted</h1>
<p>${VIEWER_MESSAGE}</p>
<div class="card"><div class="note">This month closes in</div><strong>${closesIn()}</strong>
  <div class="note">${user ? `${PICKS - picks.size} of ${PICKS} picks left` : 'Join free to vote'}</div></div>
${error ? html`<p class="card" role="alert">${error}</p>` : ''}
${last ? html`<div class="card"><div class="note">Winner, ${monthName(last.month)}</div><a href="/most-wanted/winner/${last.month}"><strong>${last.title}</strong></a></div>` : ''}
<form method="get" action="/most-wanted"><label>Leaderboard<select name="genre"><option value="">All genres</option>${GENRES.map((g) => html`<option ${g === genre ? 'selected' : ''}>${g}</option>`)}</select></label><button class="plain">Show</button></form>
${list.length === 0 ? html`<p class="card">No stories are in the contest yet.</p>` : ''}
${list.map((s, i) => html`<div class="card"><strong>${i + 1}. <a href="/stories/${s.id}">${s.title}</a></strong>
  <div class="note">${s.genre}</div><div>${s.logline}</div>
  ${!user ? html`<a class="btn" href="/signup?next=/stories/${s.id}">Vote</a>`
    : s.owner_id === user.id ? html`<p class="note">Your story</p>`
    : picks.has(s.id) ? action(`/stories/${s.id}/unvote`, 'Picked · tap to remove', 'plain') : action(`/stories/${s.id}/vote`, 'Vote')}</div>`)}
<p class="note">${HONEST}</p>
${shareButton('/most-wanted', 'Most Wanted stories on Open Story Market')}
<p><a href="/writer">Writer? Enter your story</a></p>`;

export const winnerPage = (w) => html`
<p><a href="/most-wanted">Most Wanted</a></p>
<p class="note">Most Wanted winner, ${monthName(w.month)}</p>
<h1>${w.title}</h1><p class="note">${w.genre}</p>
${w.logline_public ? html`<p>${w.logline}</p>` : ''}
<a class="btn" href="/stories/${w.id}">See the story</a>
${shareButton(`/most-wanted/winner/${w.month}`, `${w.title} was voted Most Wanted`)}`;

export const audienceSection = (s, { user, mine, inContest, updates }) => html`
${!s.owner && s.published_at ? html`<div class="card">
  ${mine?.backed ? html`<p><strong>I backed it first</strong> <span class="note">Early supporter badge</span></p>` : ''}
  ${!user ? html`<a class="btn" href="/signup?next=/stories/${s.id}">${inContest ? 'Join to vote or follow' : 'Join to follow'}</a>` : html`
    ${inContest ? (mine.voted ? action(`/stories/${s.id}/unvote`, 'Voted · tap to remove', 'plain') : action(`/stories/${s.id}/vote`, 'Vote')) : ''}
    ${mine.following ? action(`/stories/${s.id}/unfollow`, 'Following · tap to stop', 'plain') : action(`/stories/${s.id}/follow`, 'Follow')}`}
  ${inContest ? html`<p class="note">${HONEST}</p>` : ''}
</div>` : ''}
${updates.length ? html`<div class="card"><h2>Updates from the writer</h2>${updates.map((u) => html`<p class="pre">${u.body}</p><div class="note">${new Date(u.at * 1000).toISOString().slice(0, 10)}</div>`)}</div>` : ''}
${s.published_at ? shareButton(`/stories/${s.id}`, s.title) : ''}`;

export const writerAudience = (s, { entered, removed }) => s.published_at ? html`<div class="card"><h2>Audience</h2>
  ${removed ? html`<p>Our staff removed this story from Most Wanted.</p>`
    : entered ? html`<p>Entered in Most Wanted.</p>${action(`/writer/stories/${s.id}/withdraw`, 'Withdraw from the contest', 'plain')}`
    : action(`/writer/stories/${s.id}/enter`, 'Enter Most Wanted')}
  <form method="post" action="/writer/stories/${s.id}/updates"><label>Update for followers<span class="note">Public. One a week. Never include private deal details.</span><textarea name="body" rows="3" maxlength="500" required></textarea></label><button>Post update</button></form>
</div>` : '';

export const backedPage = (list) => html`<h1>Watch and vote</h1>
<a class="btn" href="/most-wanted">Vote in Most Wanted</a>
${list.length === 0 ? html`<p class="card">Stories you vote for or follow appear here.</p>` : ''}
${list.map((s) => html`<div class="card"><a href="/stories/${s.id}"><strong>${s.title}</strong></a><div class="note">${[s.genre, s.backed ? 'I backed it first' : '', s.following ? 'Following' : ''].filter(Boolean).join(' · ')}</div></div>`)}`;

export const demandPage = (rows) => html`<h1>What is wanted</h1>
<p class="note">Combined figures for the last 30 days. No person or company is ever shown, and small request and meeting numbers show as “under ${SMALL}”.</p>
${rows.length === 0 ? html`<p class="card">Not enough activity yet.</p>` : ''}
${rows.map((r) => html`<div class="card"><strong>${r.genre}</strong><div class="note">${r.searches} searches · ${r.votes} votes · ${r.follows} follows</div><div class="note">Access requests: ${r.requests} · Meetings: ${r.meetings}</div></div>`)}`;
