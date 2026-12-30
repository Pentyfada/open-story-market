import { html, raw } from 'hono/html';
import { isOpen } from './deals.js';

const when = (t) => new Date(t * 1000).toISOString().slice(0, 16).replace('T', ' ') + ' UTC';
const LABELS = { requested: 'Waiting for the writer', accepted: 'Waiting for the NDA', reviewing: 'Reviewing', declined: 'Declined', closed: 'Closed' };
const STEPS = { requested: 1, accepted: 2, reviewing: 3 };
const label = (d) => (STEPS[d.stage] ? `Stage ${STEPS[d.stage]} of 7 · ${LABELS[d.stage]}` : LABELS[d.stage]);
const isPdf = (d) => d.script_name?.toLowerCase().endsWith('.pdf');
const who = (d) => [d.buyer_name, d.company, d.buyer_country].filter(Boolean).join(' · ');

export const dealList = (deals, userId) => html`
<h1>Deal rooms</h1>
${deals.length === 0 ? html`<p class="card">No requests yet.</p>` : ''}
${deals.map((d) => html`<div class="card"><a href="/deals/${d.id}"><strong>${d.title}</strong></a>
  <div class="note">${d.writer_id === userId ? who(d) : 'Your request'}</div><div class="note">${label(d)}</div></div>`)}`;

export const dealPage = (d, { userId, signed, views, agreement, error }) => {
  const writer = d.writer_id === userId;
  return html`
<p><a href="/deals">Back to Deal rooms</a></p>
<h1>${d.title}</h1>
<p class="note">${writer ? who(d) : d.writer_name ? `You and ${d.writer_name}` : 'Your request'}${signed ? ' · NDA signed' : ''}</p>
<p class="card"><strong>${label(d)}</strong></p>
${error ? html`<p class="card" role="alert">${error}</p>` : ''}
${d.message ? html`<div class="card"><strong>${writer ? 'Their message' : 'Your message'}</strong><p class="pre">${d.message}</p></div>` : ''}

${d.stage === 'requested' && writer ? html`
<form method="post" action="/deals/${d.id}/accept">
  <label>Your name, as it will appear on the NDA<input name="writer_name" required minlength="2" maxlength="100"></label>
  <button>Accept request</button></form>
<form method="post" action="/deals/${d.id}/decline"><button class="plain">Decline</button></form>` : ''}

${d.stage === 'accepted' && writer ? html`<p>The buyer now has to sign the NDA.</p>` : ''}
${d.stage === 'accepted' && !writer ? html`
<div class="card"><p class="pre">${agreement}</p></div>
<form method="post" action="/deals/${d.id}/sign">
  <label>Type your full name to sign<input name="signed_name" required maxlength="100"></label>
  <label class="tick"><input type="checkbox" name="agreed" value="yes" required> I agree to this non-disclosure agreement</label>
  <button>Sign</button></form>` : ''}

${d.stage === 'reviewing' ? html`<div class="card"><h2>Full script</h2>
  <p class="note">View only · watermarked · views logged</p>
  ${!d.script_key ? html`<p>No script has been uploaded yet.</p>`
    : !isPdf(d) ? html`<p>${writer ? 'Your script is a Word file. Upload a PDF so the buyer can read it.' : 'This script is not a PDF yet, so it cannot be shown. The writer needs to upload one.'}</p>`
    : writer ? html`<p>The buyer can read it here.</p>`
    : html`<a class="btn" href="/deals/${d.id}/script">Open</a>`}</div>` : ''}

${signed ? html`<details><summary>Read the signed NDA</summary><div class="card"><p class="pre">${signed.agreement}</p><p class="note">Signed by ${signed.signed_name}, ${when(signed.signed_at)}</p></div></details>` : ''}
${writer && signed ? html`<div class="card"><h2>Views (${views.length})</h2>${views.length === 0 ? html`<p class="note">Not opened yet.</p>` : views.map((v) => html`<div class="note">${when(v.at)}</div>`)}</div>` : ''}

${isOpen(d) ? html`<details><summary>Close this deal room</summary><p class="note">This ends script access and cannot be reopened.</p>
  <form method="post" action="/deals/${d.id}/close"><button class="plain">Yes, close it</button></form></details>` : ''}`;
};

export const viewerPage = (d) => html`
<p><a href="/deals/${d.id}">Back to the deal room</a></p>
<h1>${d.title}</h1>
<p class="note">View only. Your name is on every page and this view is logged. <span id="status">Opening…</span></p>
<div id="pages" data-src="/deals/${d.id}/script.pdf"></div>
${raw('<script type="module" src="/viewer.js"></script>')}`;
