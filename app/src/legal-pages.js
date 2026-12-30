// Plain-English drafts. A lawyer must check and complete them before launch.
import { html } from 'hono/html';

const draft = html`<p class="card" role="note"><strong>Draft.</strong> A lawyer has not yet checked this page.</p>`;
const contact = (email) => (email ? html`<a href="mailto:${email}">${email}</a>` : 'the contact address (not yet set)');
const section = (title, items) => html`<h2>${title}</h2><ul>${items.map((i) => html`<li>${i}</li>`)}</ul>`;

export const terms = (email) => html`
<h1>Terms of use</h1>${draft}
<p>Open Story Market is run by Orcupie Studios, registered in Nigeria.</p>
${section('Who can join', ['You must be 18 or older.', 'One person, one account. Keep your sign-in email secure.'])}
${section('Your work', ['You keep all rights to your stories.', 'Post only work you own or have the right to post.', 'You let us store it and show it as the site describes: public details to everyone, locked parts only to people you allow.'])}
${section('Deals', ['We connect people. We do not pitch, negotiate, give legal advice or hold deal money.', 'Contracts are between you. Get legal advice before you sign.', 'No deal, sale or production is promised.'])}
${section('Paid services', ['Reader reports are honest opinions, not a promise of success.', 'Writer gigs are paid in stages. A commitment fee may be kept or returned as the gig page says.', 'AI feedback can be wrong. It does not write for you.', 'Payments are handled by Flutterwave.'])}
${section('Not allowed', ['Copying or sharing anything you see in a deal room without permission.', 'Stolen work, private details about others, hateful, sexual or violent content, scams and spam.', 'Faking votes or using several accounts.'])}
${section('Reports and removal', ['Report a story from its page, or write to us.', 'We may take down content or close an account that breaks these terms, and will say why.'])}
<p>Contact: ${contact(email)}</p>`;

export const privacy = (email) => html`
<h1>Privacy</h1>${draft}
<p>Orcupie Studios decides how your data is used on Open Story Market.</p>
${section('What we keep', ['Your email, roles and what you post or send: stories, files, messages, orders and reports.', 'For buyers: your application and the result of your ID check, including the name on your ID.', 'For readers and writers we pay: bank details, stored encrypted.', 'Records of payments, signed agreements and script views.', 'Small cookies that keep you signed in and remember the page or link you came from.'])}
${section('Companies that help us', ['Cloudflare runs the site, stores files, carries video meetings and checks that visitors are human.', 'Resend sends our emails.', 'Didit checks buyers’ ID.', 'Flutterwave handles payments.', 'Anthropic gives AI feedback, only for text you choose to send.'])}
<p>These companies may process data outside your country. We do not sell your data.</p>
${section('Your choices', ['See and edit your stories at any time.', 'Delete your account from the Account page. Payment records, signed agreements, script view logs and work delivered to a paying client are kept.', 'Ask us for a copy of your data, or to correct it.'])}
<p>Contact: ${contact(email)}</p>`;
