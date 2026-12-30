import { html } from 'hono/html';
import { FORMATS, GENRES } from './stories.js';
import { gigAgreement } from './gig-agreement.js';

const usd = (cents) => `$${cents / 100}`;
const day = (s) => new Date(s * 1000).toISOString().slice(0, 10);
const alert = (error) => (error ? html`<p class="card" role="alert">${error}</p>` : '');
const STATUS = {
  awaiting_fee: 'Waiting for the fee', matching: 'Choose a writer', invited: 'Waiting for the writer', accepted: 'Writer accepted: client to sign',
  active: 'Agreed', no_match: 'No match found', cancelled: 'Cancelled',
};
const button = (g, action, label, cls = '', extra = '') => html`<form method="post" action="/gigs/${g.id}/${action}">${extra}<button class="${cls}">${label}</button></form>`;
const california = html`<label class="tick"><input type="checkbox" name="not_california" value="yes" required> I am not located in California</label>`;

export const toCheckout = (g, link) => html`
<h1>Pay ${usd(g.fee_cents)}</h1>
<p class="note">You will pay on Flutterwave's page and come back here. We never see your card or bank details.</p>
<p class="card"><a href="${link}">Continue to Flutterwave</a></p>
<p><a href="/gigs/${g.id}">Back to your brief</a></p>`;

export const list = (gigs, userId) => html`<h1>Writer gigs</h1>
<p class="card"><a href="/gigs/new">Have an idea but don't write? Find a writer</a></p>
<p class="card"><a href="/gigs/profile">Write for others? Set up your gig profile</a></p>
${gigs.map((g) => html`<div class="card"><a href="/gigs/${g.id}"><strong>${g.format}, ${g.genre}</strong></a>
  <div class="note">${g.client_id === userId ? 'Your brief' : 'Job for you'} · ${usd(g.budget_cents)} · ${STATUS[g.status]}</div></div>`)}`;

const choose = (name, all, value) => html`<select name="${name}" required><option value="">Choose one</option>${all.map((x) => html`<option ${value === x ? 'selected' : ''}>${x}</option>`)}</select>`;

export const briefForm = (v, error, fee) => html`
<h1>Find a writer</h1>
<p class="note">Post a brief and we match you with up to three writers.</p>
${alert(error)}
<form method="post" action="/gigs">
  <label>Format${choose('format', FORMATS, v?.format)}</label>
  <label>Genre${choose('genre', GENRES, v?.genre)}</label>
  <label>Writing language<input name="language" required maxlength="40" value="${v?.language ?? 'English'}"></label>
  <label>Your idea, briefly<span class="note">Writers you choose see this. Do not give away the twist.</span><textarea name="pitch" rows="3" maxlength="400" required>${v?.pitch ?? ''}</textarea></label>
  <label>Full details<span class="note">Private until you and the writer have both signed.</span><textarea name="details" rows="6" maxlength="5000">${v?.details ?? ''}</textarea></label>
  <label>Budget (US dollars)<input name="budget" type="number" min="20" step="1" required value="${v?.budget ?? ''}"></label>
  <label>Deadline<input name="deadline" type="date" required value="${v?.deadline ?? ''}"></label>
  ${california}
  <p class="note">A ${usd(fee)} commitment fee comes off the final price. It is returned if we find no match.</p>
  <button>Continue</button>
</form>`;

export const profileForm = (p, error, saved) => {
  const on = (list, key, x) => (p?.[`${key}:${x}`] === 'yes' || list?.split(', ').includes(x) ? 'checked' : '');
  return html`<h1>Your gig profile</h1>
<p class="note">Clients matched with you see your name and description. No contact details or links.</p>
${saved ? html`<p class="card">Saved.</p>` : ''}${alert(error)}
<form method="post" action="/gigs/profile">
  <label>Your name<input name="name" required maxlength="80" value="${p?.name ?? ''}"></label>
  <label>About your writing<textarea name="bio" rows="3" maxlength="500" required>${p?.bio ?? ''}</textarea></label>
  <label>Languages you write in<span class="note">Separate with commas.</span><input name="languages" required maxlength="100" value="${p?.languages ?? 'English'}"></label>
  <fieldset><legend>Formats</legend>${FORMATS.map((x) => html`<label class="tick"><input type="checkbox" name="format:${x}" value="yes" ${on(p?.formats, 'format', x)}> ${x}</label>`)}</fieldset>
  <fieldset><legend>Genres</legend>${GENRES.map((x) => html`<label class="tick"><input type="checkbox" name="genre:${x}" value="yes" ${on(p?.genres, 'genre', x)}> ${x}</label>`)}</fieldset>
  <label>Lowest budget you accept (US dollars)<input name="min_budget" type="number" min="10" required value="${p?.min_budget ?? (p?.min_budget_cents ? p.min_budget_cents / 100 : '')}"></label>
  <label>Shortest deadline you accept (days)<input name="min_days" type="number" min="1" max="365" required value="${p?.min_days ?? ''}"></label>
  <label class="tick"><input type="checkbox" name="available" value="yes" ${!p || p.available === 1 || p.available === 'yes' ? 'checked' : ''}> I am open to new jobs</label>
  ${california}
  <button>Save</button>
</form>`;
};

const signForm = (g) => html`<div class="card"><p class="pre">${gigAgreement(g)}</p></div>
<form method="post" action="/gigs/${g.id}/sign"><label>Type your name to sign<input name="signed_name" required maxlength="80"></label>
<label class="tick"><input type="checkbox" name="agreed" value="yes" required> I agree to this agreement</label><button>Sign</button></form>`;

export const gigPage = (g, { client, matches = [], error, mode }) => html`
<p><a href="/gigs">Writer gigs</a></p>
<h1>${g.format}, ${g.genre}</h1>
<p class="note">${g.language} · ${usd(g.budget_cents)} · by ${day(g.deadline)}</p>
<p class="card"><strong>${STATUS[g.status]}</strong></p>
<p class="pre">${g.pitch}</p>
${alert(error)}
${g.details && (client || g.status === 'active') ? html`<p><strong>Full details</strong></p><p class="pre">${g.details}</p>` : ''}
${client && g.status === 'awaiting_fee' ? html`<p class="note">${mode === 'live' ? '' : 'Test payment: no real money is taken. '}The fee comes off the final price and is returned if we find no match. If you cancel after paying, our team decides whether to return it.</p>${button(g, 'pay', `Pay ${usd(g.fee_cents)} and see matches`)}` : ''}
${client && g.status === 'matching' ? html`<h2>Your matches</h2>${matches.map((p) => html`<div class="card"><strong>${p.name}</strong><div class="note">${p.genres} · ${p.languages}</div><p class="pre">${p.bio}</p>
  ${button(g, 'invite', 'Choose', '', html`<input type="hidden" name="writer" value="${p.user_id}">`)}</div>`)}` : ''}
${client && ['invited', 'accepted', 'active'].includes(g.status) ? html`<p>Writer: <strong>${g.writer_name}</strong></p>` : ''}
${client && g.status === 'invited' ? button(g, 'withdraw', 'Choose someone else', 'plain') : ''}
${!client && g.status === 'invited' ? html`<p class="note">To accept, sign the agreement. The full details open once the client signs too.</p>${signForm(g)}${button(g, 'decline', 'Decline', 'plain')}` : ''}
${client && g.status === 'accepted' ? signForm(g) : ''}
${g.status === 'active' ? html`<p class="card">Payment stages and delivery open next.</p>` : ''}
${g.status === 'no_match' && g.paid_at ? html`<p class="note">Your fee will be refunded.</p>` : ''}
${client && ['awaiting_fee', 'matching', 'invited', 'accepted'].includes(g.status) ? button(g, 'cancel', 'Cancel this brief', 'plain') : ''}`;

export const gigAdmin = (list) => (list.length === 0 ? '' : html`<h2>Gig fees to decide (${list.length})</h2>
<p class="note">The client cancelled after paying.</p>
${list.map((g) => html`<div class="card"><strong>${g.format}, ${g.genre}</strong> <span class="note">fee ${usd(g.fee_cents)}</span>
  <form method="post" action="/admin/gigs/${g.id}"><button name="action" value="refund">Refund fee</button><button name="action" value="keep" class="plain">Keep fee</button></form></div>`)}`);
