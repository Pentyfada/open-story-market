# Open Story Market

- `app/`  the platform (Cloudflare Worker, D1 database, R2 file storage)
- `site/` the public website (static pages)

Stages 1 and 2 of the build plan: sign-up, sign-in by emailed link, roles, bot check,
story editor, locked script upload, publishing, story pages, Discover and teaser videos.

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
7. `npm run deploy`
8. In `site/public/index.html` set the app address, then run `npx wrangler deploy` inside `site/`

Never set `DEV_SHOW_LINK` online. Never commit `.dev.vars`.

## Making yourself admin
Sign up first, then:

    npx wrangler d1 execute osm --remote --command "INSERT INTO user_roles SELECT id, 'admin' FROM users WHERE email = 'you@example.com'"

## For the developer to check
- Sign-in link: single use, 15 minutes, only hashes stored, limited to 3 per address per 15 minutes.
- There is no per-visitor rate limit beyond Turnstile; consider a Cloudflare rate limiting rule.
- Expired tokens and sessions are not yet cleaned up (add with the Cron reminders in stage 4).
- Admin has no second factor yet (stage 3). Do not add real staff data before then.
- Terms of use and privacy policy are not written yet; the sign-up box refers to terms.
- Stories: `visibleStory` in `app/src/stories.js` decides who sees what. Scripts are only served to their owner.
- Uploads are checked by size, extension and first bytes, but not scanned for malware. Decide on scanning before stage 4 lets buyers read them.
- Nobody is a verified buyer until stage 3 fills `buyer_verifications`.
- No takedown or hide control for disputed stories yet (stage 7). Do not open to the public before then.
- Deleting a user would remove their database rows but not their files in R2; handle this when account deletion is built.
- Restore: D1 Time Travel (`npx wrangler d1 time-travel`). Practise it before launch.
