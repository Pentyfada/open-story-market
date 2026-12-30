import { html } from 'hono/html';
import { GENRES } from './stories.js';
import { AREAS, PARTS, VERDICTS } from './report-template.js';
import { TEST_SCRIPT } from './test-script.js';
import { readerAgreement } from './reader-agreement.js';
import { SCORES, canApply } from './readers.js';
import { jobList } from './order-pages.js';
import { shareButton } from './audience-pages.js';

const card = (r) => html`<div class="card"><a href="/readers/${r.slug}"><strong>${r.name}</strong></a> <span class="by">Vetted reader</span>
  <div class="note">${r.genres} · ${r.languages}</div></div>`;

export const directory = (list, genre) => html`
<h1>Vetted readers</h1>
<p class="note">A report is an opinion to help you improve your work. It promises no deal and gives no advantage on the platform.</p>
<form method="get" action="/readers"><label>Genre<select name="genre"><option value="">All genres</option>${GENRES.map((g) => html`<option ${g === genre ? 'selected' : ''}>${g}</option>`)}</select></label><button class="plain">Show</button></form>
${list.length === 0 ? html`<p class="card">No vetted readers yet.</p>` : list.map(card)}
<p><a href="/reader">Do you read scripts? Apply to be a reader</a></p>`;

export const profile = (r, { open, rating } = {}) => html`
<p><a href="/readers">All readers</a></p>
<h1>${r.name}</h1><p><span class="by">Vetted reader</span></p>
<p class="note">${r.genres} · ${r.languages}</p><p class="pre">${r.experience}</p>
${rating ? html`<p><strong>${rating.average} out of 5</strong> <span class="note">from ${rating.count} writers</span></p>` : ''}
${open ? html`<p class="card"><a href="/orders/new?reader=${r.slug}">Order a report</a></p>` : html`<p class="card">Report ordering opens soon.</p>`}
${shareButton(`/readers/${r.slug}?ref=link`, `${r.name}, vetted script reader`)}`;

const applyForm = (v, error) => html`
<h1>Apply to be a reader</h1>
<p class="note">You will be a paid, independent reader. Apply with two samples of past notes or writing. Passing a test read comes next.</p>
${error ? html`<p class="card" role="alert">${error}</p>` : ''}
<form method="post" action="/reader/apply">
  <label>Your name<span class="note">Shown publicly once you are approved.</span><input name="name" required maxlength="80" value="${v?.name ?? ''}"></label>
  <label>Experience<span class="note">Public. No contact details or links.</span><textarea name="experience" rows="4" maxlength="800" required>${v?.experience ?? ''}</textarea></label>
  <label>Languages you read in<input name="languages" required maxlength="100" value="${v?.languages ?? ''}"></label>
  <fieldset><legend>Genres</legend>${GENRES.map((g) => html`<label class="tick"><input type="checkbox" name="genre:${g}" value="yes" ${v?.[`genre:${g}`] === 'yes' ? 'checked' : ''}> ${g}</label>`)}</fieldset>
  <label>Sample 1<span class="note">Private. Staff only.</span><textarea name="sample_one" rows="6" maxlength="5000" required>${v?.sample_one ?? ''}</textarea></label>
  <label>Sample 2<textarea name="sample_two" rows="6" maxlength="5000" required>${v?.sample_two ?? ''}</textarea></label>
  <button>Send application</button>
</form>`;

const testForm = (v, error) => html`
<h1>Your test read</h1>
<p class="note">Read the sample, then report on it as you would for a paying writer. Write it yourself, without outside AI tools. Comment on the work, not the writer, and do not rewrite it.</p>
<div class="card"><p class="pre">${TEST_SCRIPT}</p></div>
${error ? html`<p class="card" role="alert">${error}</p>` : ''}
<form method="post" action="/reader/test">
  <label>Conflicts of interest (leave blank if none)<input name="conflicts" maxlength="300" value="${v?.conflicts ?? ''}"></label>
  ${PARTS.map(([key, label, hint, max]) => html`<label>${label}<span class="note">${hint}</span><textarea name="${key}" rows="4" maxlength="${max}" required>${v?.[key] ?? ''}</textarea></label>`)}
  ${AREAS.map((area, i) => html`<div class="card"><label>${area}: score<select name="score${i}" required><option value="">1 to 5</option>${[1, 2, 3, 4, 5].map((n) => html`<option ${v?.[`score${i}`] === String(n) ? 'selected' : ''}>${n}</option>`)}</select></label>
    <label>Comment<input name="comment${i}" maxlength="300" required value="${v?.[`comment${i}`] ?? ''}"></label></div>`)}
  <label>Verdict<select name="verdict" required><option value="">Choose one</option>${VERDICTS.map((x) => html`<option ${v?.verdict === x ? 'selected' : ''}>${x}</option>`)}</select></label>
  <button>Submit test read</button>
</form>`;

export const payoutForm = ({ account }, error, action = '/reader/payout', when = 'each report is delivered', before = 'you accept a job') => html`<div class="card"><h2>Where we pay you</h2>
${error ? html`<p role="alert">${error}</p>` : ''}
<p class="note">${account ? `Saved: ${account.bank}, account ending ${account.number.slice(-4)}.` : `Add your bank details before ${before}.`} We pay after ${when}.</p>
<details><summary>${account ? 'Change bank details' : 'Add bank details'}</summary><form method="post" action="${action}">
  <label>Bank<input name="bank" maxlength="100" required></label><label>Country of the bank<input name="country" maxlength="60" required></label>
  <label>Account number<input name="number" maxlength="40" required autocomplete="off"></label><label>Name on the account<input name="name" maxlength="100" required></label>
  <button>Save</button></form></details></div>`;

export const readerHome = (reader, { error, values, jobs = [], payout } = {}) => {
  if (canApply(reader)) return html`${reader ? html`<p class="card" role="alert"><strong>Not approved.</strong> ${reader.decision_note} You can apply again.</p>` : ''}${applyForm(values ?? reader, error)}`;
  if (reader.status === 'test') return testForm(values, error);
  if (reader.status === 'offered') return html`<h1>One step left</h1>
    <div class="card"><p class="pre">${readerAgreement(reader.name)}</p></div>
    ${error ? html`<p class="card" role="alert">${error}</p>` : ''}
    <form method="post" action="/reader/sign"><label>Type your name to sign<input name="signed_name" required maxlength="80"></label>
    <label class="tick"><input type="checkbox" name="agreed" value="yes" required> I agree to this agreement</label><button>Sign and join</button></form>`;
  const text = { applied: 'Your application is being reviewed.', submitted: 'Your test read is being scored.', active: 'You are a vetted reader.', suspended: `Your profile is paused. ${reader.decision_note}` }[reader.status];
  return html`<h1>Reading</h1><p class="card"><strong>${text}</strong></p>
    ${reader.status === 'active' ? html`<p>Your booking link is your public profile:</p><p><a href="/readers/${reader.slug}">View my profile</a></p>${shareButton(`/readers/${reader.slug}?ref=link`, `${reader.name}, vetted script reader`)}
    <p class="note">Writers who arrive by the Share button's link count as your own clients.</p>` : ''}
    ${payout && ['active', 'suspended'].includes(reader.status) ? payoutForm(payout, error) : ''}
    ${jobList(jobs)}`;
};

const testAnswers = (json) => {
  const r = JSON.parse(json);
  return html`<details><summary>Read their test report</summary>
  ${r.conflicts ? html`<p><strong>Conflicts:</strong> ${r.conflicts}</p>` : ''}
  ${PARTS.map(([key, label]) => html`<p><strong>${label}</strong></p><p class="pre">${r[key]}</p>`)}
  ${AREAS.map((a, i) => html`<p><strong>${a}: ${r.scores[i].score}/5</strong> ${r.scores[i].comment}</p>`)}
  <p><strong>Verdict:</strong> ${r.verdict}</p></details>`;
};
const act = (r, action, label, extra = '', cls = '') => html`<form method="post" action="/admin/readers/${r.user_id}">${extra}<button name="action" value="${action}" class="${cls}">${label}</button></form>`;
const reason = html`<label>Reason<input name="note" maxlength="300" required></label>`;

export const readerAdmin = (list) => html`<h2>Readers (${list.length})</h2>
${list.map((r) => html`<div class="card"><strong>${r.name}</strong> <span class="note">${r.status} · ${r.email}</span>
  <div class="note">${r.genres} · ${r.languages}</div>
  ${r.status === 'applied' ? html`<p class="pre">${r.experience}</p><details><summary>Read their samples</summary><p class="pre">${r.sample_one}</p><hr><p class="pre">${r.sample_two}</p></details>${act(r, 'test', 'Send test read')}` : ''}
  ${r.status === 'submitted' ? html`<p class="note">Test read returned in ${Math.ceil((r.test_done_at - r.test_sent_at) / 86400)} day(s).</p>${testAnswers(r.test_report)}
    ${act(r, 'offer', 'Pass', SCORES.map((s, i) => html`<label>${s}<select name="score${i}" required><option value="">1 to 5</option><option>1</option><option>2</option><option>3</option><option>4</option><option>5</option></select></label>`))}` : ''}
  ${['applied', 'test', 'submitted', 'offered'].includes(r.status) ? html`<details><summary>Decline</summary>${act(r, 'decline', 'Decline', reason)}</details>` : ''}
  ${r.status === 'active' ? html`<details><summary>Pause profile</summary>${act(r, 'suspend', 'Pause', reason)}</details>` : ''}
  ${r.status === 'suspended' ? act(r, 'restore', 'Restore') : ''}
</div>`)}`;
