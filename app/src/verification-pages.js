import { html } from 'hono/html';
import { PROOF_TYPES, editable, missing } from './verification.js';
import { readyForReview, canStart } from './idcheck.js';

const idSection = (check, available) => {
  if (check?.status === 'Approved') return html`<p class="card"><strong>ID check passed.</strong></p>`;
  if (check?.status === 'In Review') return html`<p class="card"><strong>Your ID is being checked by hand.</strong> You can still send your application.</p>`;
  if (!available) return html`<p class="card">The ID check is not available yet. Your details are saved.</p>`;
  const failed = check?.status === 'Declined' ? html`<p class="card" role="alert">Your ID check did not pass.</p>` : '';
  if (!canStart(check)) return html`${failed}<p class="note">No more ID checks can be started on this account.</p>`;
  return html`${failed}<p class="note">Didit, an outside service, will check your ID and a selfie. We keep only the result and the name on your ID.</p>
  <form method="post" action="/buyer/id-check"><button>Check my ID</button></form>`;
};

const field = (a, name, label, max, extra = '') => html`<label>${label}${extra ? html`<span class="note">${extra}</span>` : ''}<input name="${name}" maxlength="${max}" value="${a?.[name] ?? ''}"></label>`;

export function buyerPage(a, { error, notice, devLink, check, idAvailable } = {}) {
  if (a?.status === 'approved') return html`<h1>Projects</h1><p class="card"><strong>You are a verified buyer.</strong> You can now read synopses on published stories.</p><a class="btn" href="/discover">Find stories</a>`;
  if (a?.status === 'pending') return html`<h1>Projects</h1><p class="card"><strong>Your application is being reviewed.</strong> Check back here for the decision.</p>`;
  const gaps = missing(a);
  return html`
<h1>Get verified</h1>
<p class="note">Writers trust that buyers are who they say. Verification is needed to read synopses and ask for access.</p>
${a?.status === 'declined' ? html`<p class="card" role="alert"><strong>Not approved.</strong> ${a.decision_note} You can change your details and apply again.</p>` : ''}
${error ? html`<p class="card" role="alert">${error}</p>` : ''}
${notice ? html`<p class="card">${notice}</p>` : ''}
${devLink ? html`<p class="card">Test mode: <a href="${devLink}">confirm the work email</a></p>` : ''}
<form method="post" action="/buyer/application">
  ${field(a, 'full_name', 'Full name, as on your ID', 100)}
  ${field(a, 'country', 'Country', 60)}
  ${field(a, 'company', 'Company (if any)', 120)}
  ${field(a, 'work_email', 'Work email', 254, a?.work_email_confirmed_at ? 'Confirmed' : 'On your company’s own domain')}
  ${field(a, 'registration_number', 'Or company registration number', 60)}
  <h2>One proof of work</h2>
  <label>Type<select name="proof_type"><option value="">Choose one</option>${PROOF_TYPES.map((p) => html`<option ${a?.proof_type === p ? 'selected' : ''}>${p}</option>`)}</select></label>
  <label>Link or details<textarea name="proof_details" rows="3" maxlength="500">${a?.proof_details ?? ''}</textarea></label>
  <details ${a?.project_plan ? 'open' : ''}><summary>New producer without credits?</summary>
    <label>Short project plan<textarea name="project_plan" rows="4" maxlength="2000">${a?.project_plan ?? ''}</textarea></label>
    ${field(a, 'reference_name', 'Reference: name', 100)}
    ${field(a, 'reference_contact', 'Reference: email or phone', 200)}
  </details>
  <button>Save</button>
</form>
${a && editable(a) && a.work_email && !a.work_email_confirmed_at ? html`<form method="post" action="/buyer/work-email"><button class="plain">Email me a confirmation link</button></form>` : ''}
${a && editable(a) && !gaps.length ? idSection(check, idAvailable) : ''}
${a?.status === 'draft' && gaps.length ? html`<p class="note">Still needed: ${gaps.join('; ')}. The ID check comes after that.</p>` : ''}
${a?.status === 'draft' && !gaps.length && readyForReview(check) ? html`<form method="post" action="/buyer/submit"><button>Send for review</button></form>` : ''}`;
}

export const confirmWorkPage = (token) => html`<h1>Confirm your work email</h1>
<form method="post" action="/verify-work-email"><input type="hidden" name="token" value="${token}"><button>Confirm</button></form>`;

export const mfaPage = ({ secret, account, error }) => html`
<h1>${secret ? 'Set up two-factor sign-in' : 'Enter your code'}</h1>
${secret ? html`<div class="card"><p>Add this key to an authenticator app, then enter the 6-digit code it shows.</p>
  <p style="word-break:break-all"><strong>${secret}</strong></p>
  <p><a href="otpauth://totp/Open%20Story%20Market:${encodeURIComponent(account)}?secret=${secret}&issuer=Open%20Story%20Market">Open in authenticator app</a></p></div>` : ''}
${error ? html`<p class="card" role="alert">${error}</p>` : ''}
<form method="post" action="/admin/mfa"><label>6-digit code<input name="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" maxlength="6" required></label><button>Continue</button></form>`;

const line = (label, value) => value ? html`<p><strong>${label}:</strong> <span class="pre">${value}</span></p>` : '';

const contestSection = (list) => html`<h2>Most Wanted entries (${list.length})</h2>
${list.map((s) => html`<div class="card"><a href="/stories/${s.id}"><strong>${s.title}</strong></a> <span class="note">${s.contest_removed ? 'Removed' : `${s.n} votes this month`}</span>
  <details><summary>${s.contest_removed ? 'Restore' : 'Remove from contest'}</summary><form method="post" action="/admin/contest/${s.id}">
    <label>Reason<input name="note" maxlength="300" required></label><button name="action" value="${s.contest_removed ? 'restore' : 'remove'}">Confirm</button></form></details></div>`)}`;

export const adminPage = (pending, verified, error, entries = [], readerList = '', orderList = '') => html`
<h1>Admin</h1>
<p class="card"><a href="/admin/event">Annual event: judges, entries and results</a></p>
${error ? html`<p class="card" role="alert">${error}</p>` : ''}
<h2>Buyers waiting for review (${pending.length})</h2>
${pending.length === 0 ? html`<p class="card">Nobody is waiting.</p>` : ''}
${pending.map((a) => html`<div class="card">
  <strong>${a.full_name}</strong><div class="note">${a.account_email} · ${a.country}</div>
  ${line('Company', a.company)}
  ${line(a.work_email_confirmed_at ? 'Work email (confirmed)' : 'Work email (NOT confirmed)', a.work_email)}
  ${line('Registration number (check it)', a.registration_number)}
  ${line(a.proof_type || 'Proof', a.proof_details)}
  ${line('Project plan', a.project_plan)}
  ${line('Reference (contact them)', a.reference_name && `${a.reference_name}, ${a.reference_contact}`)}
  <form method="post" action="/admin/buyers/${a.user_id}">
    ${line('ID check', a.id_status ?? 'Not done')}
    ${line('Name on ID (compare with the name above)', a.name_on_id)}
    <label>Note to applicant (needed to decline)<input name="note" maxlength="300"></label>
    <button name="action" value="approve">Approve</button>
    <button name="action" value="decline" class="plain">Decline</button>
  </form></div>`)}
<h2>Verified buyers (${verified.length})</h2>
${verified.map((v) => html`<div class="card"><strong>${v.full_name}</strong> <span class="note">${v.company}</span>
  ${v.id_status !== 'Approved' ? html`<p role="alert"><strong>ID check now: ${v.id_status ?? 'Not done'}.</strong> Review this buyer.</p>` : ''}
  <details><summary>Remove verification</summary><form method="post" action="/admin/buyers/${v.user_id}">
    <label>Reason<input name="note" maxlength="300" required></label><button name="action" value="revoke">Remove</button></form></details></div>`)}
${readerList}
${orderList}
${contestSection(entries)}`;
