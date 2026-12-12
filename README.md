# Social Wall weekly contest

The site behind the Instagram bio link: **socialwallapp.com**.

- `/` — "More coming soon" landing page
- `/wall` — this week's contest: theme, prize, countdown, the 3D wall, leaderboard, how it works, past winners
- `/wall/week-N` — any week (past weeks stay up, read-only)
- `/wall/week-N/enter` — upload (username + Instagram handle, no account)
- `/wall/winners` — hall of fame
- `/wall/rules` — official rules
- `/admin` — weeks, review photos, pick and pay winners, vote audit, reports (password)

Runs entirely on Cloudflare's free tier: a Worker (pages + API), D1 (database), R2 (photos), Turnstile (bot check).

## How the contest works

- A week runs **Monday 12:00am to Sunday 11:59pm Pacific**. Create weeks in `/admin`.
- **One photo per person per week**, enforced by Instagram handle and by device. At most 3 entries per network per week.
- Photos are shrunk in the browser (max 2048 px, iPhone HEIC converted) before upload.
- New photos **wait for your approval** (set `MODERATION = "auto"` in `wrangler.toml` to skip review).
- **Votes**: one 👍 per photo per device, tap again to take it back. The first vote from a device passes a Turnstile check; after that a signed cookie identifies the device. At most 3 votes per network count for one photo (households share an IP). The admin vote audit shows where a photo's votes came from and can remove a network's votes.
- When the week closes, voting and uploads stop. In `/admin` → the week, **Confirm winner** (top-voted first) and **Mark prize paid**. The winner shows on the week page and in `/wall/winners`.
- Winners claim by DMing your Instagram from the handle they entered.

## First-time setup

```sh
npm install
npx wrangler login          # opens Cloudflare in your browser
npm run setup               # creates the database + bucket, deploys, sets secrets
```

Then fill in `[vars]` in `wrangler.toml` (your Instagram handle, the legal name that runs the contest, a contact email) and `npm run deploy` again.

### Turnstile (bot check) — do this before sharing the link

1. Cloudflare dashboard → **Turnstile** → **Add widget**. Domain: `socialwallapp.com`. Mode: **Managed**.
2. Put the **site key** in `wrangler.toml` → `TURNSTILE_SITE_KEY`.
3. `npx wrangler secret put TURNSTILE_SECRET` and paste the **secret key**.
4. `npm run deploy`.

Without it, uploads and votes still work but nothing stops a script from voting.

## Everyday

```sh
npm run deploy              # build the wall, apply new migrations, deploy
npx wrangler tail           # live logs
```

## Local development

```sh
cp .dev.vars.example .dev.vars
npm run db:migrate:local
npm run dev                 # http://127.0.0.1:8787  (admin password: see .dev.vars)
npm test                    # in another terminal: end-to-end checks (wipes the LOCAL database)
```

`npm test` needs Playwright (`npx playwright install chromium` once).

## Code

- `src/` — the Worker: `pages.ts` (public pages), `api.ts` (wall data, uploads, votes, reports, photos), `admin.ts`, `data.ts`, `lib.ts`
- `public/` — CSS, page scripts, icons; `public/wall.js` is built from `wall-src/`
- `wall-src/` — the 3D wall (adapted from the CloverKit Social Wall storefront bundle; based on edoardolunardi/infinite-canvas, MIT — see `wall-src/LICENSE-infinite-canvas`). Adds votes in the viewer, @handles, and the drop shadow around the wall (`data-shadow`).
- `migrations/` — D1 schema
