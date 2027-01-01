import { html, raw } from 'hono/html';

const CSS = `
*{box-sizing:border-box}
body{margin:0;background:#F5F5F2;color:#172333;font:16px/1.5 Inter,system-ui,sans-serif}
main,header,footer{max-width:480px;margin:0 auto;padding:14px 20px}
header{padding-bottom:0}
h1{font:700 30px/1.1 'Space Grotesk',Inter,sans-serif;margin:8px 0 12px}
a{color:#172333}
.brand{font-weight:700;font-size:15px;text-decoration:none;white-space:nowrap}
.top{display:flex;align-items:center;gap:10px}
nav{display:flex;flex-wrap:wrap;gap:14px;align-items:center;white-space:nowrap;overflow-x:auto;min-height:44px;margin-top:4px}
nav form{margin-left:auto}
nav button.plain{padding:0}
.by{display:inline-block;background:#172333;color:#70BED0;border-radius:6px;padding:2px 7px;font-size:11px}
label.choice{display:flex;gap:10px;background:#fff;border:1.5px solid #DDDDD8;border-radius:12px;padding:12px;margin:8px 0}
label.choice:has(:checked){border-color:#172333}
fieldset{border:1.5px solid #DDDDD8;border-radius:12px}
fieldset .tick{margin:8px 0}
label.tick{display:flex;gap:10px;margin:14px 0}
input[type=email]{width:100%;height:48px;border:1.5px solid #8A90A6;border-radius:10px;padding:0 12px;font:inherit}
button,.btn{display:block;width:100%;min-height:50px;border:0;border-radius:12px;background:#F2A900;color:#172333;font:600 16px Inter,system-ui,sans-serif;cursor:pointer;margin-top:12px}
label{display:block;margin:10px 0}
input:not([type=checkbox],[type=radio]),select,textarea{display:block;width:100%;min-height:48px;border:1.5px solid #8A90A6;border-radius:10px;padding:8px 12px;font:inherit;background:#fff;color:#172333}
label .note{display:block}
.teaser{width:100%;aspect-ratio:16/9;border:0;border-radius:14px}
.pre{white-space:pre-line}
h2{font-size:18px;margin:4px 0}
summary{min-height:44px;cursor:pointer}
.btn{text-align:center;padding:13px;text-decoration:none}
button.plain{width:auto;min-height:44px;margin:0;background:transparent;text-decoration:underline}
.card{background:#fff;border-radius:14px;padding:14px;margin:12px 0}
.note{color:#4A5068;font-size:14px}
.msg{background:#fff;border:1px solid #DDDDD8;border-radius:12px;padding:10px 12px;margin:8px 32px 8px 0}
.msg.mine{margin:8px 0 8px 32px;border-color:#F2A900}
#call{height:75vh}
input[type=datetime-local]{width:100%;box-sizing:border-box}
.sheet{background:#fff;margin:10px 0}
.sheet canvas{display:block;width:100%;pointer-events:none;user-select:none}
@media print{body{display:none}}
`;

export function layout(title, body, { user, turnstile, description } = {}) {
  return html`<!doctype html>
<html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title} · Open Story Market</title>
<link rel="icon" href="/icon.png">
${description ? html`<meta name="description" content="${description}"><meta property="og:title" content="${title}"><meta property="og:description" content="${description}"><meta property="og:site_name" content="Open Story Market">` : ''}
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;600;700&family=Space+Grotesk:wght@700&display=swap">
<style>${raw(CSS)}</style>
${turnstile ? raw('<script src="https://challenges.cloudflare.com/turnstile/v0/api.js" async defer></script>') : ''}
</head><body>
<header>
  <div class="top"><a href="/" tabindex="-1" aria-hidden="true"><img src="/mark.png" alt="" width="64"></a>
  <div><a class="brand" href="/">Open Story Market</a><br><span class="by">by Orcupie Studios</span></div></div>
  <nav><a href="/discover">Discover</a>
  <a href="/most-wanted">Most Wanted</a>
  ${user?.roles.some((r) => r === 'writer' || r === 'buyer') ? html`<a href="/deals">Deals</a>` : ''}
  ${user
    ? html`<a href="/account">Account</a><form method="post" action="/logout"><button class="plain">Sign out</button></form>`
    : html`<a href="/signin">Sign in</a>`}</nav>
</header>
<main>${body}</main>
<footer class="note"><a href="/terms">Terms</a> · <a href="/privacy">Privacy</a></footer>
</body></html>`;
}

const widget = (siteKey) => html`<div class="cf-turnstile" data-sitekey="${siteKey}"></div>`;

const ROLE_CHOICES = [
  ['writer', 'I write stories', 'Post stories and meet buyers'],
  ['buyer', 'I make films or buy rights', 'Needs verification: ID, work email, proof of work'],
  ['viewer', 'I want to watch and vote', 'Email check only'],
];

export const signupPage = (siteKey, error) => html`
<h1>Join free. What brings you here?</h1>
<p class="note">You can add more roles later.</p>
${error ? html`<p class="card" role="alert">${error}</p>` : ''}
<form method="post" action="/signup">
  ${ROLE_CHOICES.map(([id, label, note], i) => html`
  <label class="choice"><input type="radio" name="role" value="${id}" ${i === 0 ? 'checked' : ''}>
    <span><strong>${label}</strong><br><span class="note">${note}</span></span></label>`)}
  <label for="email">Email</label>
  <input id="email" type="email" name="email" required maxlength="254" autocomplete="email">
  <label class="tick"><input type="checkbox" name="adult" value="yes" required> I am 18 or older and accept the <a href="/terms" target="_blank">terms</a> and <a href="/privacy" target="_blank">privacy notice</a></label>
  ${widget(siteKey)}
  <button>Create my account</button>
</form>`;

export const signinPage = (siteKey, error) => html`
<h1>Sign in</h1>
<p class="note">We will email you a sign-in link.</p>
${error ? html`<p class="card" role="alert">${error}</p>` : ''}
<form method="post" action="/signin">
  <label for="email">Email</label>
  <input id="email" type="email" name="email" required maxlength="254" autocomplete="email">
  ${widget(siteKey)}
  <button>Email me a link</button>
</form>
<p>New here? <a href="/signup">Create an account</a></p>`;

export const checkEmailPage = (devLink, privateTest) => html`
<h1>Check your email</h1>
<p>If that address can sign in, a link is on its way. It works once, for 15 minutes.</p>
${privateTest ? html`<p class="note">This is a private test. Only invited emails get a link.</p>` : ''}
${devLink ? html`<p class="card">Test mode: <a href="${devLink}">open your sign-in link</a></p>` : ''}`;

export const confirmPage = (token) => html`
<h1>Finish signing in</h1>
<form method="post" action="/auth/verify">
  <input type="hidden" name="token" value="${token}">
  <button>Continue</button>
</form>`;

export const message = (title, text) => html`<h1>${title}</h1><p>${text}</p><p><a href="/">Back to home</a></p>`;

export const accountPage = (user) => html`
<h1>Your account</h1>
<p class="note">${user.email} · <a href="/account/delete">Delete account</a></p>
<p class="card"><a href="/event">Annual event, December 2027</a></p>
<p class="card"><a href="/guides">Writing guides</a></p>
<p class="card"><a href="/viewer">Stories you backed or follow</a></p>
<p class="card"><a href="/insights">What is wanted, by genre</a></p>
<p class="card"><a href="/readers">Vetted readers</a></p>
<p class="card"><a href="/orders">My report orders</a></p>
<p class="card"><a href="/gigs">Writer gigs</a></p>
${user.roles.includes('writer') ? html`<p class="card"><a href="/polish">AI feedback on your work</a></p>` : ''}
<p class="card"><a href="/reader">Read scripts for pay</a></p>
${user.roles.filter((r) => r !== 'viewer').map((r) => html`<p class="card"><a href="/${r}">Open ${r} area</a></p>`)}
${ROLE_CHOICES.filter(([id]) => !user.roles.includes(id)).map(([id, label, note]) => html`<form method="post" action="/account/roles" class="card">
  <strong>${label}</strong><br><span class="note">${note}</span><input type="hidden" name="role" value="${id}"><button class="plain">Add this role</button></form>`)}`;
