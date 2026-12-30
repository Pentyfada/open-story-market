import { html } from 'hono/html';
import { FORMATS, GENRES } from './stories.js';
import { reportForm } from './safety-pages.js';
import { audienceSection, writerAudience } from './audience-pages.js';

const EMBED = {
  youtube: (id) => `https://www.youtube-nocookie.com/embed/${id}`,
  vimeo: (id) => `https://player.vimeo.com/video/${id}`,
};
export const teaserLink = (s) => s?.teaser_provider === 'youtube' ? `https://youtu.be/${s.teaser_id}`
  : s?.teaser_provider === 'vimeo' ? `https://vimeo.com/${s.teaser_id}` : '';

const options = (list, selected) => list.map((v) => html`<option ${v === selected ? 'selected' : ''}>${v}</option>`);
const meta = (s) => [s.format, s.genre, s.language, s.country].filter(Boolean).join(' · ');

const counts = (i) => i ? html`<div class="note">${i.follows} follows · ${i.votes} votes this month · ${i.requests} requests in 30 days</div>` : '';

export const myStories = (stories, interest = []) => html`
<h1>My stories</h1>
${stories.length === 0 ? html`<p class="card">No stories yet. A title, format and genre are enough to start a draft.</p>` : ''}
${stories.map((s) => html`<div class="card"><a href="/stories/${s.id}"><strong>${s.title}</strong></a>
  <div class="note">${s.published_at ? 'Published' : 'Draft'} · ${s.format} · ${s.genre}${s.script_key ? ' · Script locked' : ''}</div>${s.published_at ? counts(interest.find((i) => i.id === s.id)) : ''}</div>`)}
<a class="btn" href="/writer/stories/new">Add a story</a>`;

export const editor = (s, error) => html`
<p><a href="/writer">Back to My stories</a></p>
<h1>${s?.id ? 'Edit story' : 'Add a story'}</h1>
${error ? html`<p class="card" role="alert">${error}</p>` : ''}
<p class="note">Need help? <a href="/guides" target="_blank" rel="noopener">Free writing guides</a> open in a new tab.</p>
<form method="post" action="${s?.id ? `/writer/stories/${s.id}` : '/writer/stories'}" enctype="multipart/form-data">
  <label>Title<input name="title" required maxlength="120" value="${s?.title ?? ''}"></label>
  <label>Format<select name="format">${options(FORMATS, s?.format)}</select></label>
  <label>Genre<select name="genre">${options(GENRES, s?.genre)}</select></label>
  <label>Writing language<input name="language" maxlength="40" value="${s?.language ?? ''}"></label>
  <label>Country<input name="country" maxlength="60" value="${s?.country ?? ''}"></label>
  <label>Logline<span class="note">Who, wants what, and what is in the way?</span><textarea name="logline" rows="3" maxlength="300">${s?.logline ?? ''}</textarea></label>
  <label class="tick"><input type="checkbox" name="logline_public" value="yes" ${s?.logline_public ? 'checked' : ''}> Show my logline to the public</label>
  <label>Synopsis<span class="note">Only verified buyers can read this.</span><textarea name="synopsis" rows="6" maxlength="3000">${s?.synopsis ?? ''}</textarea></label>
  <label>Teaser link (optional)<input type="url" name="teaser" placeholder="YouTube or Vimeo" value="${s?.teaser ?? teaserLink(s)}"></label>
  <label>Budget estimate (optional)<input name="budget" maxlength="80" value="${s?.budget ?? ''}"></label>
  <label>Team (optional)<input name="team" maxlength="300" value="${s?.team ?? ''}"></label>
  <label>Script or manuscript (stays locked)<span class="note">PDF or Word, up to 10 MB.${s?.script_name ? ` Current file: ${s.script_name}` : ''}</span><input type="file" name="script" accept=".pdf,.docx"></label>
  <button>Save</button>
</form>`;

const ownerTools = (s, script, error) => html`
<div class="card">
  <strong>${s.published_at ? 'Published' : 'Draft: only you can see this'}</strong>
  ${s.takenDown ? html`<p role="alert">This story was taken down. Check your email for the reason.</p>` : ''}
  ${error ? html`<p role="alert">${error}</p>` : ''}
  <p><a href="/writer/stories/${s.id}/edit">Edit</a> · <a href="/writer/stories/${s.id}/numbers">Numbers</a>${script ? html` · <a href="/writer/stories/${s.id}/script">Download my script</a>` : ''}</p>
  ${s.published_at
    ? html`<form method="post" action="/writer/stories/${s.id}/unpublish"><button class="plain">Unpublish</button></form>`
    : html`<form method="post" action="/writer/stories/${s.id}/publish">
        <label class="tick"><input type="checkbox" name="rights" value="yes" required> I own this story or have the rights to it</label>
        <button>Publish</button></form>`}
  <details><summary>Delete this story</summary>
    <form method="post" action="/writer/stories/${s.id}/delete"><button class="plain">Yes, delete it and its script for good</button></form></details>
</div>`;

const accessSection = (s, { deal }) => deal
  ? html`<a class="btn" href="/deals/${deal.id}">Open deal room</a>`
  : html`<form method="post" action="/stories/${s.id}/request">
  <label>Message to the writer (optional)<textarea name="message" rows="3" maxlength="500"></textarea></label>
  <button>Request access</button></form>`;

export const storyPage = (s, { script, error, access, audience } = {}) => html`
<p><a href="/discover">Back to Discover</a></p>
${s.owner ? ownerTools(s, script, error) : ''}
${s.owner && audience ? writerAudience(s, audience) : ''}
${s.teaser_provider ? html`<iframe class="teaser" src="${EMBED[s.teaser_provider](s.teaser_id)}" title="Teaser for ${s.title}" referrerpolicy="strict-origin-when-cross-origin" allow="encrypted-media; picture-in-picture; fullscreen" allowfullscreen></iframe>` : ''}
<h1>${s.title}</h1>
<p class="note">${meta(s)}</p>
${s.logline ? html`<p>${s.logline}</p>` : ''}
${audience ? audienceSection(s, audience) : ''}
${s.synopsis !== undefined
  ? html`<div class="card"><h2>Synopsis</h2><p class="pre">${s.synopsis || 'Not added yet.'}</p>
      ${s.budget ? html`<p><strong>Budget:</strong> ${s.budget}</p>` : ''}${s.team ? html`<p><strong>Team:</strong> ${s.team}</p>` : ''}</div>`
  : html`<div class="card"><strong>For verified buyers</strong><p class="note">Synopsis, budget estimate and team.</p></div>`}
${access ? accessSection(s, access) : ''}
<p class="note">The writer keeps all rights.</p>
${audience?.user && !s.owner ? reportForm(s.id) : ''}`;

export const discover = (stories, filters, choices) => html`
<h1>Discover</h1>
<form method="get" action="/discover">
  <label>Genre<select name="genre"><option value="">All genres</option>${options(GENRES, filters.genre)}</select></label>
  <details ${filters.format || filters.language || filters.country ? 'open' : ''}><summary>More filters</summary>
    <label>Format<select name="format"><option value="">All formats</option>${options(FORMATS, filters.format)}</select></label>
    <label>Language<select name="language"><option value="">All languages</option>${options(choices.language, filters.language)}</select></label>
    <label>Country<select name="country"><option value="">All countries</option>${options(choices.country, filters.country)}</select></label>
  </details>
  <button>Show stories</button>
</form>
${stories.length === 0 ? html`<p class="card">No stories match yet.</p>` : ''}
${stories.map((s) => html`<div class="card"><a href="/stories/${s.id}"><strong>${s.title}</strong></a>
  <div class="note">${meta(s)}</div>${s.logline ? html`<div>${s.logline}</div>` : ''}</div>`)}`;
