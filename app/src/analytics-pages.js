import { html } from 'hono/html';

const STAGES = { requested: 'Waiting for you', accepted: 'Waiting for the NDA', reviewing: 'Reviewing', meeting: 'Meeting', terms: 'Discussing terms', offer: 'Offer made', agreed: 'Agreed', declined: 'Declined', closed: 'Closed' };
const row = (label, n) => html`<div class="card">${label}: <strong>${n}</strong></div>`;

export const numbers = (story, data) => html`
<p><a href="/stories/${story.id}">Back to story</a></p>
<h1>Numbers: ${story.title}</h1>
${row('Followers', data.totals.follows)}
${row('New followers, last 30 days', data.totals.newFollows)}
${row('Votes, all time', data.totals.votes)}
${row('Access requests', data.totals.requests)}
${row('NDAs signed', data.totals.signed)}
${row('Script views', data.totals.views)}
${data.months.length ? html`<h2>Votes by month</h2>${data.months.map((m) => row(m.month, m.n))}` : ''}
${data.stages.length ? html`<h2>Where requests are now</h2>${data.stages.map((s) => row(STAGES[s.stage], s.n))}` : ''}`;

export const locked = (story, canBuy) => html`
<p><a href="/stories/${story.id}">Back to story</a></p>
<h1>Story analytics</h1>
<p>Follower growth, votes by month, script views and where requests stand come with the writer premium pass.</p>
${canBuy ? html`<a class="btn" href="/polish">See the pass</a>` : html`<p class="note">Passes are not on sale yet.</p>`}`;
