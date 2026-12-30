import { html, raw } from 'hono/html';
import { AREAS, partsFor } from './report-template.js';
import { TYPES, money, mayCancel } from './orders.js';

const day = (s) => new Date(s * 1000).toISOString().slice(0, 10);
const STATUS = {
  awaiting_payment: 'Waiting for payment', paid: 'Waiting for the reader', conflict: 'The reader declared a possible conflict',
  accepted: 'Being read', submitted: 'Being checked by our team', delivered: 'Delivered', declined: 'Declined by the reader', cancelled: 'Cancelled',
};
const button = (o, action, label, cls = '', extra = '') => html`<form method="post" action="/orders/${o.id}/${action}">${extra}<button class="${cls}">${label}</button></form>`;
const alert = (error) => (error ? html`<p class="card" role="alert">${error}</p>` : '');
const notice = html`<p class="note">A report is an opinion to help you improve your work. It promises no deal and gives no advantage on the platform.</p>`;

export const newOrder = (reader, stories, error) => html`
<p><a href="/readers/${reader.slug}">Back to ${reader.name}</a></p>
<h1>Order a reader report</h1>
${alert(error)}
${stories.length === 0 ? html`<p class="card">Add a story with a PDF script first.</p>` : html`
<form method="post" action="/orders">
  <input type="hidden" name="reader" value="${reader.slug}">
  <label>Story<select name="story" required>${stories.map((s) => html`<option value="${s.id}">${s.title}</option>`)}</select></label>
  <fieldset><legend>Report type</legend>${Object.entries(TYPES).map(([key, t]) => html`<label class="tick"><input type="radio" name="type" value="${key}" required> <span>${t.name}, ${money(t.cents)}, ${t.days} days<span class="note" style="display:block">${t.covers}</span></span></label>`)}</fieldset>
  <label class="tick"><input type="checkbox" name="opinion" value="yes" required> I accept that a report is an opinion. It promises no deal and gives no advantage on the platform.</label>
  <button>Continue to payment</button>
</form>`}`;

export const orderList = (list) => html`<h1>My report orders</h1>
${list.length === 0 ? html`<p class="card">No orders yet. <a href="/readers">Choose a reader</a></p>` : list.map((o) => html`<div class="card">
  <a href="/orders/${o.id}"><strong>${o.title}</strong></a><div class="note">${TYPES[o.type].name} · ${o.reader_name} · ${STATUS[o.status]}</div></div>`)}`;

export const jobList = (list) => (list.length === 0 ? '' : html`<h2>Jobs</h2>${list.map((o) => html`<div class="card">
  <a href="/orders/${o.id}"><strong>${o.title}</strong></a><div class="note">${TYPES[o.type].name} · ${STATUS[o.status]} · you earn ${money(o.reader_cents)}</div></div>`)}`);

export const reportView = (o) => {
  const r = JSON.parse(o.report);
  return html`<div class="card"><p class="note">${o.title} · ${o.format} · ${o.genre} · ${o.type === 'quick' ? Math.min(o.pages, 10) : o.pages} pages read · ${o.reader_name}</p>
  <p class="note">Conflicts declared: ${o.conflicts || 'none'}${r.conflicts ? `; ${r.conflicts}` : ''}</p>
  ${partsFor(o.type).map(([key, label]) => html`<p><strong>${label}</strong></p><p class="pre">${r[key]}</p>`)}
  ${r.scores.map((s, i) => html`<p><strong>${AREAS[i]}: ${s.score}/5</strong> ${s.comment}</p>`)}
  ${r.verdict ? html`<p><strong>Verdict:</strong> ${r.verdict}</p><p class="note">One reader's opinion. It does not affect ranking or access to buyers.</p>` : ''}</div>`;
};

const reportForm = (o, v) => html`
<form method="post" action="/orders/${o.id}/report">
  <p class="note">Write it yourself, without outside AI tools. Comment on the work, not the writer, and do not rewrite it.</p>
  ${partsFor(o.type).map(([key, label, hint, max]) => html`<label>${label}<span class="note">${hint}</span><textarea name="${key}" rows="4" maxlength="${max}" required>${v?.[key] ?? ''}</textarea></label>`)}
  ${o.type === 'quick' ? '' : html`${AREAS.map((area, i) => html`<div class="card"><label>${area}: score<select name="score${i}" required><option value="">1 to 5</option>${[1, 2, 3, 4, 5].map((n) => html`<option ${v?.[`score${i}`] === String(n) ? 'selected' : ''}>${n}</option>`)}</select></label>
    <label>Comment<input name="comment${i}" maxlength="300" required value="${v?.[`comment${i}`] ?? ''}"></label></div>`)}
  <label>Verdict<select name="verdict" required><option value="">Choose one</option>${['Ready for buyers', 'Nearly ready', 'Needs more work'].map((x) => html`<option ${v?.verdict === x ? 'selected' : ''}>${x}</option>`)}</select></label>`}
  <button>Submit report</button>
</form>`;

export const toCheckout = (o, link) => html`
<h1>Pay ${money(o.price_cents)}</h1>
<p class="note">You will pay on Flutterwave's page and come back here. We never see your card or bank details.</p>
<p class="card"><a href="${link}">Continue to Flutterwave</a></p>
<p><a href="/orders/${o.id}">Back to the order</a></p>`;

export const writerOrder = (o, error, mode) => html`
<p><a href="/orders">My report orders</a></p>
<h1>${o.title}</h1>
<p class="note">${TYPES[o.type].name} · ${money(o.price_cents)} · <a href="/readers/${o.reader_slug}">${o.reader_name}</a></p>
<p class="card"><strong>${STATUS[o.status]}</strong>${o.status === 'accepted' ? ` · due ${day(o.due_at)}` : ''}</p>
${alert(error)}
${o.status === 'awaiting_payment' ? html`${notice}${mode === 'live' ? '' : html`<p class="note">Test payment: no money is taken.</p>`}${button(o, 'pay', `Pay ${money(o.price_cents)}`)}` : ''}
${o.status === 'conflict' ? html`<p class="card pre">${o.conflicts}</p>${button(o, 'continue', 'Go ahead with this reader')}` : ''}
${['declined', 'cancelled'].includes(o.status) && o.paid_at ? html`<p class="note">Your payment will be refunded.</p>` : ''}
${o.status === 'delivered' ? html`${reportView(o)}
  <form method="post" action="/orders/${o.id}/feedback">
    <label>Rate this report<select name="rating"><option value="">1 to 5</option>${[1, 2, 3, 4, 5].map((n) => html`<option ${o.rating === n ? 'selected' : ''}>${n}</option>`)}</select></label>
    <label>Comment (seen by our team)<input name="comment" maxlength="300" value="${o.rating_comment}"></label>
    <label>Problem with the report or reader?<textarea name="complaint" rows="3" maxlength="1000">${o.complaint}</textarea></label>
    <button>Send</button></form>` : ''}
${mayCancel(o) ? button(o, 'cancel', 'Cancel order', 'plain') : ''}`;

export const readerOrder = (o, error, values) => html`
<p><a href="/reader">My jobs</a></p>
<h1>${o.title}</h1>
<p class="note">${TYPES[o.type].name} · ${o.format} · ${o.genre} · you earn ${money(o.reader_cents)}</p>
<p class="card"><strong>${STATUS[o.status]}</strong>${o.status === 'accepted' ? ` · due ${day(o.due_at)}` : ''}</p>
<p class="pre">${o.logline}</p>
${alert(error)}
${o.status === 'paid' ? html`<form method="post" action="/orders/${o.id}/accept">
    <label>Conflicts of interest<span class="note">For example, you know the writer or have a similar project. Leave blank if none.</span><input name="conflicts" maxlength="300"></label>
    <button>Accept job</button></form>${button(o, 'decline', 'Decline', 'plain')}` : ''}
${o.status === 'accepted' ? html`${o.staff_note ? html`<p class="card" role="alert"><strong>Please change:</strong> ${o.staff_note}</p>` : ''}
  <p><strong>Synopsis</strong></p><p class="pre">${o.synopsis}</p>
  <p class="card"><a href="/orders/${o.id}/script">Read the script (view only)</a></p>
  ${reportForm(o, values ?? (o.report ? flat(JSON.parse(o.report)) : null))}` : ''}
${['submitted', 'delivered'].includes(o.status) ? reportView(o) : ''}`;

// Puts a returned report back into the form's field names.
const flat = (r) => Object.assign({}, r, ...r.scores.map((s, i) => ({ [`score${i}`]: String(s.score), [`comment${i}`]: s.comment })));

export const orderViewer = (o) => html`
<p><a href="/orders/${o.id}">Back to the order</a></p>
<h1>${o.title}</h1>
<p class="note">View only. Your name is on every page. <span id="status">Opening…</span></p>
<div id="pages" data-src="/orders/${o.id}/script.pdf"></div>
${raw('<script type="module" src="/viewer.js"></script>')}`;

export const moneyAdmin = (owed, refunds) => html`<h2>People to pay (${owed.length})</h2>
<p class="note">Send each payment from your Flutterwave dashboard, then record its reference here.</p>
${owed.map((o) => html`<div class="card"><strong>${o.reader_name}: ${money(o.reader_cents)}</strong> <span class="note">${o.title}</span>
  ${o.complaint ? html`<p role="alert">The writer complained. Check before paying.</p>` : ''}
  ${o.account ? html`<p class="pre">${o.account.name}\n${o.account.number}\n${o.account.bank}, ${o.account.country}</p><p class="note">Details last saved ${day(o.account.updated_at)}</p>` : html`<p class="note">No bank details yet.</p>`}
  <form method="post" action="/admin/money"><input type="hidden" name="id" value="${o.id}"><label>Flutterwave reference<input name="ref" maxlength="100" required></label><button name="action" value="${o.action ?? 'paid_out'}">Mark as paid</button></form></div>`)}
${refunds.length === 0 ? '' : html`<h2>Refunds that did not go through (${refunds.length})</h2>
${refunds.map((f) => html`<div class="card"><strong>${money(f.amount_cents)}</strong> <span class="note">${f.title} · payment ${f.tx_id}</span>
  <p class="note">Check Flutterwave first. Refund it there if it has not been sent.</p>
  <form method="post" action="/admin/money"><input type="hidden" name="id" value="${f.tx_id}"><label>Flutterwave reference<input name="ref" maxlength="100" required></label><button name="action" value="refunded">Mark as refunded</button></form></div>`)}`}`;

export const orderAdmin = (list) => html`<h2>Report orders to look at (${list.length})</h2>
${list.map((o) => html`<div class="card"><strong>${o.title}</strong> <span class="note">${TYPES[o.type].name} · ${o.reader_name} · ${STATUS[o.status]}</span>
  ${o.complaint ? html`<p role="alert"><strong>Complaint:</strong> ${o.complaint}</p>` : ''}
  ${o.status === 'submitted' ? html`<details><summary>Read the report</summary>${reportView(o)}</details>
    <form method="post" action="/admin/orders/${o.id}"><button name="action" value="deliver">Deliver to writer</button></form>
    <details><summary>Send back</summary><form method="post" action="/admin/orders/${o.id}"><label>What needs changing<input name="note" maxlength="500" required></label><button name="action" value="return" class="plain">Send back</button></form></details>` : ''}
</div>`)}`;
