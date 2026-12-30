import { html, raw } from 'hono/html';
import { isOpen, hasChat, canPost, MAX_MESSAGE } from './deals.js';
import { utc } from './bookings.js';

const when = (t) => new Date(t * 1000).toISOString().slice(0, 16).replace('T', ' ') + ' UTC';
const LABELS = { requested: 'Waiting for the writer', accepted: 'Waiting for the NDA', reviewing: 'Reviewing', meeting: 'Meeting', terms: 'Discussing terms', offer: 'Offer made', agreed: 'Agreed', declined: 'Declined', closed: 'Closed' };
const STEPS = { requested: 1, accepted: 2, reviewing: 3, meeting: 4, terms: 5, offer: 6, agreed: 7 };
const label = (d) => (STEPS[d.stage] ? `Stage ${STEPS[d.stage]} of 7 · ${LABELS[d.stage]}` : LABELS[d.stage]);
const isPdf = (d) => d.script_name?.toLowerCase().endsWith('.pdf');
const who = (d) => [d.buyer_name, d.company, d.buyer_country].filter(Boolean).join(' · ');

const move = (d, step, text) => html`<form method="post" action="/deals/${d.id}/step"><input type="hidden" name="step" value="${step}"><button>${text}</button></form>`;
const confirm = (d, writer, step, text) => (writer ? d.writer_ok : d.buyer_ok)
  ? html`<p class="card">You have confirmed. Waiting for the other side.</p>`
  : html`${(writer ? d.buyer_ok : d.writer_ok) ? html`<p>The other side has confirmed.</p>` : ''}${move(d, step, text)}`;
const nextStep = (d, writer) => {
  if (d.stage === 'reviewing') return writer ? html`<p>Next: the buyer asks to meet, or passes.</p>` : html`${move(d, 'meet', 'Ask to meet')}
    <form method="post" action="/deals/${d.id}/close"><button class="plain">Pass and close</button></form>`;
  if (d.stage === 'meeting') return html`<p>Arrange a time in the chat. When you have met, you both confirm it.</p>${confirm(d, writer, 'met', 'We have met')}`;
  if (d.stage === 'terms') return html`<p class="note">Terms are agreed between you. We do not negotiate or hold money.</p>${move(d, 'offer', 'An offer has been made')}`;
  if (d.stage === 'offer') return html`<p class="note">Agreeing here records progress. It is not a contract: put terms in writing, with legal advice.</p>${confirm(d, writer, 'agreed', 'Mark as agreed')}`;
  return '';
};

export const messageList = (messages, userId) => messages.length === 0
  ? html`<p class="note">No messages yet.</p>`
  : html`${messages.map((m) => html`<div class="msg${m.sender_id === userId ? ' mine' : ''}"><div class="pre">${m.body}</div><div class="note">${when(m.at)}</div></div>`)}`;

const chat = (d, userId, messages) => html`<h2>Chat</h2>
<div id="chat" data-src="/deals/${d.id}/messages" data-live="/deals/${d.id}/live">${messageList(messages, userId)}</div>
${canPost(d) ? html`<form id="send" method="post" action="/deals/${d.id}/messages">
  <label>Message<textarea name="body" rows="3" maxlength="${MAX_MESSAGE}" required></textarea></label><button>Send</button></form>
${raw('<script type="module" src="/chat.js"></script>')}` : ''}`;

const at = (t) => html`<time datetime="${new Date(t * 1000).toISOString()}">${utc(t)}</time>`;
const meeting = (d, userId, booking, videoReady) => {
  const post = (path, text, cls = '') => html`<form method="post" action="/deals/${d.id}/${path}">${booking ? html`<input type="hidden" name="at" value="${booking.at}">` : ''}<button class="${cls}">${text}</button></form>`;
  return html`<div class="card"><h2>Video meeting</h2>
  ${booking ? html`<p><strong>${booking.confirmed ? 'Booked' : booking.proposed_by === userId ? 'You proposed' : 'They proposed'}:</strong> ${at(booking.at)}</p>
    ${!booking.confirmed && booking.proposed_by !== userId ? post('booking/confirm', 'Confirm this time') : ''}
    ${post('booking/cancel', 'Cancel this time', 'plain')}` : ''}
  <details><summary>${booking ? 'Propose another time' : 'Book a video meeting'}</summary>
    <form id="book" method="post" action="/deals/${d.id}/booking">
      <label>Date and time, in <span id="zone">UTC</span><input type="datetime-local" name="time" required></label>
      <input type="hidden" name="offset" value="0"><button>Propose</button></form></details>
  ${videoReady
    ? html`<form method="post" action="/deals/${d.id}/call"><button>Join video room</button></form><p class="note">Meetings are not recorded. Do not record one without the other side's agreement.</p>`
    : html`<p class="note">Video is not set up yet.</p>`}
  </div>
  ${raw('<script type="module" src="/times.js"></script>')}`;
};

export const callPage = (d, token, back) => html`
<p><a href="${back ?? `/deals/${d.id}`}">${back ? 'Back' : 'Back to the deal room'}</a></p>
<h1>${d.title}</h1>
<p class="note" id="status">Opening the video room…</p>
<div id="call" data-token="${token}"></div>
${raw('<script src="/vendor/rtk-core.js"></script><script src="/vendor/rtk-ui.js"></script><script type="module" src="/call.js"></script>')}`;

export const dealList = (deals, userId) => html`
<h1>Deal rooms</h1>
${deals.length === 0 ? html`<p class="card">No requests yet.</p>` : ''}
${deals.map((d) => html`<div class="card"><a href="/deals/${d.id}"><strong>${d.title}</strong></a>
  <div class="note">${d.writer_id === userId ? who(d) : 'Your request'}</div><div class="note">${label(d)}</div></div>`)}`;

export const dealPage = (d, { userId, signed, views, agreement, error, messages, booking, videoReady }) => {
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

${signed && hasChat(d) && d.stage !== 'closed' ? html`${nextStep(d, writer)}<div class="card"><h2>Full script</h2>
  <p class="note">View only · watermarked · views logged</p>
  ${!d.script_key ? html`<p>No script has been uploaded yet.</p>`
    : !isPdf(d) ? html`<p>${writer ? 'Your script is a Word file. Upload a PDF so the buyer can read it.' : 'This script is not a PDF yet, so it cannot be shown. The writer needs to upload one.'}</p>`
    : writer ? html`<p>The buyer can read it here.</p>`
    : html`<a class="btn" href="/deals/${d.id}/script">Open</a>`}</div>` : ''}

${messages && canPost(d) ? meeting(d, userId, booking, videoReady) : ''}
${messages ? chat(d, userId, messages) : ''}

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
