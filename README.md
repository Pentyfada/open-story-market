# Open Story Market

- `app/`  the platform (Cloudflare Worker, D1 database, R2 file storage)
- `site/` the public website (static pages)

Stages 1 to 5, parts 1 to 3 of stage 6, writer gigs parts 1 and 2, and AI feedback, of the build plan: sign-up, sign-in by emailed link, roles, bot check,
story editor, locked script upload, publishing, story pages, Discover, teaser videos,
buyer verification with staff review, two-factor sign-in for admin, access requests, NDA signing, a watermarked view-only script viewer
view logs, live chat, all seven deal stages, email notices and reminders, meeting booking and video rooms, following, the monthly Most Wanted contest, early supporter badges,
sharing, story updates, demand figures, reader applications, test reads and public reader profiles.

## Run on your own computer
    cd app
    npm install
    cp .dev.vars.example .dev.vars
    npm run dev      # then open http://localhost:8787
    npm test

## Put it online (once)
1. `npx wrangler login`
2. `npx wrangler d1 create osm`, then copy the database id into `app/wrangler.jsonc`
3. `npx wrangler r2 bucket create osm-files` (leave it private)
4. Create a Turnstile widget in the Cloudflare dashboard; put the site key in `wrangler.jsonc`
5. `npx wrangler secret put TURNSTILE_SECRET`
6. Create a Resend account, verify your domain, set `MAIL_FROM`, then `npx wrangler secret put RESEND_API_KEY`
7. `npx wrangler secret put MFA_KEY` (a long random value; changing it locks admins out of their authenticator)
8. `npm run deploy`
9. Public site: put the D1 database ID in `site/wrangler.jsonc`, then run `npx wrangler deploy` inside `site/`. It has a waiting list (`site/worker.js`; add `?src=name` to ad links to see which ad brought people). When the app is online, point the `#join` buttons in `site/public/index.html` at it.

**Private test:** while `PRIVATE_TEST` is `"1"` in `wrangler.jsonc`, only emails in the `TESTERS` secret (comma separated) can sign up, sign in or open any page except sign-in and the legal pages. An empty list lets nobody in. Set it to `""` to open to the public.

With Cloudflare Workers Builds: root directory `/app`, deploy command `npm run deploy` (it also updates the database).

Never set `DEV_SHOW_LINK` online. Never commit `.dev.vars`.

## Making yourself admin
Sign up first, then:

    npx wrangler d1 execute osm --remote --command "INSERT INTO user_roles SELECT id, 'admin' FROM users WHERE email = 'you@example.com'"

## For the developer to check
- Sign-in link: single use, 15 minutes, only hashes stored, limited to 3 per address per 15 minutes.
- There is no per-visitor rate limit beyond Turnstile; consider a Cloudflare rate limiting rule.
- Expired tokens and sessions are not yet cleaned up (add with the Cron reminders in stage 4).
- Admin needs an authenticator code, valid 8 hours. Whoever signs in first after being made admin enrols the app, so enrol straight away.
- A lost authenticator is reset by deleting the person's row in `admin_mfa`.
- Terms of use and privacy policy are not written yet; the sign-up box refers to terms.
- Stories: `visibleStory` in `app/src/stories.js` decides who sees what. Scripts are only served to their owner.
- Uploads are checked by size, extension and first bytes, but not scanned for malware. Decide on scanning before stage 4 lets buyers read them.
- ID check is by Didit (`src/idcheck.js`). We store the result and the name on the ID, not photos or numbers. Staff can approve only a passed check, and must compare the names. It has only been tested against a stand-in: run it with a Didit sandbox key before launch. Check the name appears on the admin page.
- Three ID checks per account. To allow more, delete the person's row in `id_checks`.
- A lawyer should confirm consent and data protection for the ID check, and set how long Didit keeps data (console setting).
- Approvals and removals are recorded in `audit_log`. Applicants are not emailed about decisions yet.
- No takedown or hide control for disputed stories yet (stage 7). Do not open to the public before then.
- Deleting a user would remove their database rows but not their files in R2; handle this when account deletion is built.
- Restore: D1 Time Travel (`npx wrangler d1 time-travel`). Practise it before launch.

## Connect the ID check (Didit)

1. Create a Didit account, then a workflow with ID document, liveness and face match.
2. Put the workflow ID in `DIDIT_WORKFLOW_ID` in `app/wrangler.jsonc`.
3. `npx wrangler secret put DIDIT_API_KEY`
4. In Didit, add a webhook to `https://app.your-domain/webhooks/didit` for status updates, then `npx wrangler secret put DIDIT_WEBHOOK_SECRET` with its secret.
5. If Cloudflare's firewall blocks the webhook, allow Didit's address (see their webhook page).

Never put these keys in the code or in a chat.

## Deal room: before real users

- The NDA in `app/src/nda.js` is a placeholder. A lawyer must replace it and change the version.
- View-only deters copying but cannot stop it: readers can take screenshots, and a skilled user can save the watermarked file.
- Only PDF scripts can be read in a deal room. Word files are stored but not shown.
- Watermarking a large script needs more processing time than the free Workers plan allows. Use the paid plan.
- Reminders run daily at 08:00 UTC, after seven days without movement, at most three per quiet spell, 100 deals a run.
- Set `APP_URL` in `app/wrangler.jsonc` to the app's address: reminder emails link to it.
- Emails hold the story title and a link, never messages or script text.
- There is no way yet to switch emails off. Add one before launch.
- Starting a new story linked to an agreed adaptation is not built.
- The video screen has only been tested against a stand-in service. Before launch, hold a real call on two phones and check the browser console for blocked addresses (`VIDEO_CSP` in `app/src/deal-routes.js`).
- Meetings are not recorded. Closing a room removes both people from its video room; it may not end a call already in progress.
- `npm audit` reports a moderate `uuid` advisory inside `@cloudflare/realtimekit`; check for a newer version before launch.

## Set up video meetings

1. In the Cloudflare dashboard, create a RealtimeKit app. Put your account ID and the app ID in `app/wrangler.jsonc`.
2. Check the preset name matches `RTK_PRESET`. The preset should not allow recording.
3. Create an API token with Realtime permission only, then `npx wrangler secret put RTK_API_TOKEN`.

Cloudflare's pricing page (checked 30 December 2026): 10,000 audio/video participant minutes a month included, then $0.002 a minute.

## Most Wanted: things to know

- Months run on UTC. The winner is fixed by the first visit or daily run of the next month. Ties go to the story that reached the total first. A story wins only once.
- One account, three picks. Accounts are only email-checked, so someone with several addresses can vote more than once. Watch for bursts of new accounts before announcing a winner.
- Admin can remove an entry, which also removes this month's votes for it.
- Contest rules must come from a lawyer before launch.
- Update emails go out with the daily run, 200 at a time.
- The public site does not yet show the countdown or featured teasers.

## Readers: things to know

- The reader agreement (`app/src/reader-agreement.js`) is a placeholder for a lawyer to replace.
- The test script (`app/src/test-script.js`) is the same for everyone. Change it if answers start to circulate.
- Staff judge the samples and test read. Profiles refuse emails, phone numbers and links, but staff should still check the wording.
- `PAYMENTS=simulated` opens ordering and takes no money; never set it on the live site.
- Writers pay Orcupie through Flutterwave. Refunds are sent automatically. Readers are paid **by hand** from the Flutterwave dashboard after delivery, and staff record it under `/admin`.
- An order keeps its own copy of the script (only the first 10 pages for quick notes) and deletes it on delivery, decline or cancellation.
- Watermarked viewing discourages copying but cannot stop screenshots.

## Setting up Flutterwave (test mode first)

1. In the Flutterwave dashboard (test mode), copy the secret key (`FLWSECK_TEST-...`). This code uses the v3 API.
2. Under Settings > Webhooks, set the address to `https://<your app>/webhooks/flutterwave` and choose a long random secret hash.
3. `wrangler secret put FLW_SECRET_KEY`, `FLW_SECRET_HASH` (the same hash) and `PAYOUT_KEY` (long random value; changing it makes saved bank details unreadable).
4. Set `PAYMENTS` to `test` in `wrangler.jsonc`, deploy, and place an order with a Flutterwave test card.

Ask Flutterwave before going live: that your account can collect US dollars, and which countries you can pay readers in.

Automatic payouts are not built: Flutterwave only accepts transfer requests from fixed, whitelisted IP addresses, which Workers do not have by default. It would need a small relay with a fixed address.

A lawyer should check holding reader money between payment and payout.

## Writer gigs

- Brief, $10 commitment fee, automatic top three, both signatures, then three stages: outline 30%, first draft 30%, final 40%. The client pays before each stage; the writer is paid by hand after approval. Margin 15% (`app/src/gig-stages.js`).
- Gigs will not open with `PAYMENTS=live` while the agreement version still says `draft`.
- Nothing approves a stage automatically. If a client goes quiet, the writer reports a problem and staff decide under `/admin`.
- Delivered files are not scanned for malware.
- The writing agreement (`app/src/gig-agreement.js`) is a placeholder with the main terms still to be drafted by a lawyer.
- California: both sides confirm they are not there, and requests Cloudflare places in California are refused. Neither is proof. A lawyer should confirm this is enough.
- The fee is refunded automatically when no writer matches. If the client cancels after paying, staff decide under `/admin`.

## AI feedback

- `wrangler secret put ANTHROPIC_API_KEY` switches it on. Model: `claude-haiku-5-5` (`app/src/ai.js`). Set a monthly spend limit in the Anthropic console too.
- Free once per account: 1 script check and 3 small ones. A pass is $5 for 30 days: 10 and 50. No auto-renewal. Limits are in `app/src/premium.js`.
- PDF text only is sent; scanned PDFs cannot be checked. Not yet tried against the real AI: read some feedback on sample scripts, and check it does not rewrite lines.
- Terms and privacy wording must say that text is sent to Anthropic when the writer asks.

## Story analytics

- `/writer/stories/:id/numbers`, for writers with an active pass. Counts only, no names.

## Launch safety

- `/terms` and `/privacy` are drafts for a lawyer (`app/src/legal-pages.js`). Set `CONTACT_EMAIL`.
- Signed-in people can report a published story. Staff take down, dismiss or restore under `/admin`. A taken-down story cannot be published and its script cannot be viewed in deal rooms.
- `ALERT_EMAIL` gets an email for reports, site errors and a failed daily job, at most one an hour for each.
- Account deletion is refused while work or money is open. Payment records, signatures, view logs and work delivered to a client are kept.

## Annual event (stage 8)

- `/event`. Free entry until 31 August 2027, 3 entries for each writer. Dates and prices are in `app/src/event.js`.
- Staff at `/admin/event`: add judges (existing members), give free passes, select, give awards, set pitch times (UTC), publish results.
- Judges see no title or writer name. The writer confirms their name is not in the script; nothing checks it.
- Passes: attendee $10, buyer $50 (verified buyers). Invited people and judges are free.
- Each live pitch has its own video room, open to the writer and pass holders from 15 minutes before to 1 hour after. Judges get a free pass. Check the RealtimeKit preset and its pricing for a large audience before the event; not yet tried live.
