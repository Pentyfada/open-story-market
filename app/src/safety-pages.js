import { html } from 'hono/html';
import { REASONS } from './safety.js';

export const reportForm = (storyId) => html`<details><summary>Report this story</summary>
<form method="post" action="/stories/${storyId}/report">
  <label>Reason<select name="reason">${REASONS.map((r) => html`<option>${r}</option>`)}</select></label>
  <label>What is wrong?<textarea name="details" rows="3" maxlength="1000" required></textarea></label>
  <button>Send report</button>
</form></details>`;

export const reportAdmin = (reports, removed) => html`
<h2>Reported stories (${reports.length})</h2>
${reports.map((r) => html`<div class="card"><a href="/admin/reports/${r.id}"><strong>${r.title}</strong></a>
  <div class="note">${r.reporter ?? 'Deleted account'} · ${r.reason}</div><p class="pre">${r.details}</p>
  <form method="post" action="/admin/reports/${r.id}">
    <label>Reason for the writer (needed to take down)<input name="note" maxlength="300"></label>
    <button name="action" value="remove">Take down</button> <button name="action" value="dismiss" class="plain">Dismiss</button>
  </form></div>`)}
${removed.length ? html`<h2>Taken down (${removed.length})</h2>${removed.map((s) => html`<div class="card"><strong>${s.title}</strong>
  <details><summary>Restore</summary><form method="post" action="/admin/restore/${s.id}"><label>Note to the writer<input name="note" maxlength="300" required></label><button>Restore</button></form></details></div>`)}` : ''}`;

/** What staff read before deciding. Drafts and private parts are shown to them only here. */
export const reported = (s) => html`
<p><a href="/admin">Back to Admin</a></p>
<h1>${s.title}</h1>
<p class="note">${s.format} · ${s.genre}</p>
<h2>Logline</h2><p class="card pre">${s.logline}</p>
<h2>Synopsis</h2><p class="card pre">${s.synopsis}</p>
${s.script_key ? html`<p><a href="/admin/reports/${s.report_id}/script">Download the script to check it</a> (logged)</p>` : ''}`;

export const deletePage = (blockers) => html`
<p><a href="/account">Back</a></p>
<h1>Delete account</h1>
${blockers.length
  ? html`<p class="card" role="alert">Your account cannot be deleted yet.</p><ul>${blockers.map((b) => html`<li>${b}</li>`)}</ul>`
  : html`<p>This removes your account, stories, scripts, deal rooms and messages for good. The other person in a deal loses that room too. Unused AI checks are lost.</p>
  <p class="note">Payment records, signed agreements, script view logs and work delivered to a paying client are kept.</p>
  <form method="post" action="/account/delete"><label class="tick"><input type="checkbox" name="sure" value="yes" required> I understand this cannot be undone</label><button>Delete my account</button></form>`}`;
