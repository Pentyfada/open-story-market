import { html, raw } from 'hono/html';
import { DATES, MAX_ENTRIES, PASSES, canJoinNow } from './event.js';
import { utc } from './bookings.js';

const day = (s) => new Date(s * 1000).toISOString().slice(0, 10);
const errorCard = (e) => (e ? html`<p class="card" role="alert">${e}</p>` : '');

export const home = ({ user, closesAt, isOpen, selected, results, entries, stories, hasPass, isJudge, canBuy, mode, error }) => html`
<h1>Annual event</h1>
<p><strong>${DATES}</strong>, online. Discover projects, meet the people, then follow up.</p>
${errorCard(error)}
<p class="card">${isOpen ? html`Submissions are free and close on <strong>${day(closesAt)}</strong>.` : 'Submissions are closed.'}
<span class="note">Judges read without names. Live pitches are for collaborators and buyers, not investors.</span></p>
${isJudge ? html`<a class="btn" href="/judge">Judge entries</a>` : ''}
${results ? html`<h2>Selected projects</h2>
${selected.length === 0 ? html`<p class="card">None yet.</p>` : ''}
${selected.map((e) => html`<div class="card">${e.story_id ? html`<a href="/stories/${e.story_id}"><strong>${e.title}</strong></a>` : html`<strong>${e.title}</strong>`}
  <div class="note">${e.format} · ${e.genre}${e.award ? ` · ${e.award}` : ''}</div>${e.logline ? html`<div>${e.logline}</div>` : ''}
  ${e.pitch_at ? html`<div class="note">Live pitch: ${utc(e.pitch_at)}</div>` : ''}
  ${user && canJoinNow(e.pitch_at) && (hasPass || e.writer_id === user.id) ? html`<form method="post" action="/event/pitch/${e.n}"><button>Join the pitch</button></form>` : ''}</div>`)}
<p class="note">Buyers: open a project and request access to arrange a meeting.</p>` : ''}
${!user ? html`<a class="btn" href="/signup">Join free</a>` : html`
${user.roles.includes('writer') ? html`<h2>Your entries</h2>
${entries.map((e) => html`<div class="card"><strong>${e.title}</strong> <span class="note">Entry ${e.n}</span>
  ${isOpen && e.status === 'submitted' ? html`<form method="post" action="/event/withdraw/${e.n}"><button class="plain">Withdraw</button></form>` : ''}</div>`)}
${isOpen && entries.length < MAX_ENTRIES ? (stories.length === 0 ? html`<p class="card">Add a story first.</p>` : html`
<form method="post" action="/event/submit">
  <label>Story<select name="story">${stories.map((s) => html`<option value="${s.id}">${s.title}</option>`)}</select></label>
  <label class="tick"><input type="checkbox" name="name_removed" value="yes" required> My name and contacts are not in the script, and I have the rights to it</label>
  <button>Submit to the event</button>
</form><p class="note">Up to ${MAX_ENTRIES} entries. You need a logline, synopsis and PDF script.</p>`) : ''}` : ''}
<h2>Passes</h2>
${hasPass ? html`<p class="card">You have a pass.</p>` : html`
<p class="note">A pass lets you join the live pitches. Invited judges and key producers attend free.</p>
${canBuy ? html`${mode === 'live' ? '' : html`<p class="note">Test payment: no real money is taken.</p>`}
${Object.entries(PASSES).map(([kind, p]) => html`<form method="post" action="/event/pass"><input type="hidden" name="kind" value="${kind}"><button class="plain">${p.name}: $${p.cents / 100}</button></form>`)}`
    : html`<p class="note">Attendee $10, buyer $50. Not on sale yet.</p>`}`}`}`;

export const toCheckout = (link, cents) => html`
<h1>Pay $${cents / 100}</h1>
<p class="note">You will pay on Flutterwave's page and come back here.</p>
<p class="card"><a href="${link}">Continue to Flutterwave</a></p>
<p><a href="/event">Back</a></p>`;

export const judgeAgree = () => html`
<h1>Judge entries</h1>
<p>Entries are private. Do not copy or share them, or make anything from them. Do not score work you know or have a stake in.</p>
<form method="post" action="/judge/agree"><label class="tick"><input type="checkbox" name="agreed" value="yes" required> I agree</label><button>Start judging</button></form>`;

export const judgeList = (entries, error) => html`
<p><a href="/event">Back to the event</a></p>
<h1>Judge entries</h1>
<p class="note">${entries.filter((e) => e.score).length} of ${entries.length} scored.</p>
${errorCard(error)}
${entries.map((e) => html`<div class="card"><strong>Entry ${e.n}</strong> <span class="note">${e.format} · ${e.genre}</span>
  <p>${e.logline}</p><details><summary>Synopsis</summary><p class="pre">${e.synopsis}</p></details>
  <p><a href="/judge/${e.n}/script">Read the script</a></p>
  <form method="post" action="/judge/${e.n}">
    <label>Score, 1 to 10<input type="number" name="score" min="1" max="10" required value="${e.score ?? ''}"></label>
    <label>Note for the organisers (optional)<textarea name="note" rows="2" maxlength="500">${e.note ?? ''}</textarea></label>
    <button class="plain">Save score</button></form></div>`)}`;

export const judgeViewer = (n) => html`
<p><a href="/judge">Back to entries</a></p>
<h1>Entry ${n}</h1>
<p class="note">View only. Your email is on every page. <span id="status">Opening…</span></p>
<div id="pages" data-src="/judge/${n}/script.pdf"></div>
${raw('<script type="module" src="/viewer.js"></script>')}`;

export const admin = (data, error) => html`
<p><a href="/admin">Back to Admin</a></p>
<h1>Event</h1>
${errorCard(error)}
<h2>Judges (${data.judges.length})</h2>
${data.judges.map((j) => html`<div class="card">${j.email} <span class="note">${j.agreed_at ? 'Agreed' : 'Not started'}</span>
  <form method="post" action="/admin/event"><input type="hidden" name="id" value="${j.user_id}"><button class="plain" name="action" value="unjudge">Remove, with their scores</button></form></div>`)}
<form method="post" action="/admin/event"><label>Email of a member<input type="email" name="email" required></label>
  <button name="action" value="judge">Make them a judge</button> <button class="plain" name="action" value="invite">Give a free pass</button></form>
<h2>Entries (${data.entries.length})</h2>
${data.entries.map((e) => html`<div class="card"><strong>${e.n}. ${e.title}</strong><div class="note">${e.email ?? ''} · average ${e.average ?? '–'} from ${e.scored} judges</div>
  ${e.notes ? html`<p class="note">${e.notes}</p>` : ''}
  <details ${e.status === 'selected' ? 'open' : ''}><summary>${e.status === 'selected' ? 'Selected' : 'Choose'}</summary>
  <form method="post" action="/admin/event"><input type="hidden" name="id" value="${e.n}">
    <label class="tick"><input type="checkbox" name="selected" value="yes" ${e.status === 'selected' ? 'checked' : ''}> Selected</label>
    <label>Award (optional)<input name="award" maxlength="80" value="${e.award}"></label>
    <label>Pitch time, in UTC<input type="datetime-local" name="pitch_at" value="${e.pitch_at ? new Date(e.pitch_at * 1000).toISOString().slice(0, 16) : ''}"></label>
    <button name="action" value="entry">Save</button></form></details></div>`)}
${data.published ? html`<p class="card">The results are public.</p>` : html`<form method="post" action="/admin/event" class="card">
  <label class="tick"><input type="checkbox" name="sure" value="yes" required> Publish selected projects and awards, and email the writers</label>
  <button name="action" value="publish">Publish results</button></form>`}`;
