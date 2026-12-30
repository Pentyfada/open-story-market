import { html } from 'hono/html';
import { KINDS } from './ai.js';
import { FREE, PASS, DAYS, PRICE_CENTS } from './premium.js';

const day = (s) => new Date(s * 1000).toISOString().slice(0, 10);
const price = `$${PRICE_CENTS / 100}`;

export const home = ({ stories, left, checks, canBuy, mode, error }) => html`
<h1>AI feedback</h1>
<p class="note">Your story, your words. The AI points out what to look at. It does not write for you, and it can be wrong.</p>
<p class="card">Left to use. Script checks: <strong>${left.free.full + left.paid.full}</strong>. Small checks: <strong>${left.free.short + left.paid.short}</strong>.
${left.until ? html`<span class="note">Your pass ends ${day(left.until)}.</span>` : ''}</p>
${error ? html`<p class="card" role="alert">${error}</p>` : ''}
${stories.length === 0 ? html`<p class="card">Add a story first.</p>` : html`
<form method="post" action="/polish">
  <label>Story<select name="story" required>${stories.map((s) => html`<option value="${s.id}">${s.title}</option>`)}</select></label>
  <label>What to check<select name="kind" required>${Object.entries(KINDS).map(([id, k]) => html`<option value="${id}">${k.name}</option>`)}</select></label>
  <label class="tick"><input type="checkbox" name="consent" value="yes" required> Send this text to Anthropic, our AI provider, to be checked</label>
  <button>Check it</button>
</form>`}
<h2>30-day pass: ${price}</h2>
<p class="note">${PASS.full} script checks and ${PASS.short} small checks for ${DAYS} days. No automatic renewal. Each account first gets ${FREE.full} script check and ${FREE.short} small checks free. The pass also opens story analytics. Paying never improves your ranking.</p>
${canBuy ? html`${mode === 'live' ? '' : html`<p class="note">Test payment: no real money is taken.</p>`}<form method="post" action="/polish/buy"><button class="plain">Buy a pass for ${price}</button></form>` : html`<p class="note">Passes are not on sale yet.</p>`}
${checks.length ? html`<h2>Past checks</h2>${checks.map((c) => html`<div class="card"><a href="/polish/checks/${c.id}">${c.title}</a><div class="note">${KINDS[c.kind].name} · ${day(c.at)}</div></div>`)}` : ''}`;

export const result = (c) => html`
<p><a href="/polish">AI feedback</a></p>
<h1>${c.title}</h1>
<p class="note">${KINDS[c.kind].name} · ${day(c.at)} · Written by AI. It can be wrong; you decide what to change.</p>
<p class="card pre">${c.result}</p>`;

export const toCheckout = (link) => html`
<h1>Pay ${price}</h1>
<p class="note">You will pay on Flutterwave's page and come back here. We never see your card or bank details.</p>
<p class="card"><a href="${link}">Continue to Flutterwave</a></p>
<p><a href="/polish">Back</a></p>`;
