# Placeholders (P3, Kestrel Ridge Landscaping)

Everything here is a stand-in that must be replaced or confirmed before the site is shown or deployed.

## Photos (placed in Prompt 02)

The nine originals (seven from Prompt 02, two from Prompt 04b) are in the brief folder `design/exports/images/` (downloaded from Figma by the user) and copied unchanged into `src/assets/images/`. Astro builds responsive AVIF and WebP with a JPEG fallback; no original ships in `dist/`. Alt text was written after looking at each file.

### Imagery table

| Image (Figma node) | File | Source | Terms | Role on the site | Label shown |
|---|---|---|---|---|---|
| Winter 2:51 (navy colonial) | kestrel-winter.jpg | Figma AI, gemini-3.1-flash-lite-image | open item H (verify commercial-use terms) | Hero photo (default season) | "Sample image (AI-generated)" badge |
| Winter 2:51, as a project | kestrel-winter.jpg | same | same | Gallery tile "Winter · Walkway and steps" | "(sample)" in the caption |
| Spring 2:52 (brick ranch) | kestrel-spring.jpg | same | same | Gallery tile "Spring · Mulch and planting"; later the season switcher | "(sample)" |
| Summer 2:53 (craftsman with retaining wall) | kestrel-summer.jpg | same | same | Not on Home yet (season switcher prompt); not imported, so it is not in `dist/` | "Sample image (AI-generated)" when used |
| Fall 2:54 (white farmhouse) | kestrel-fall.jpg | same | same | Gallery tile "Fall · Cleanup and beds"; later the season switcher | "(sample)" |
| Driveway 6:198 | kestrel-driveway.jpg | same | same | Gallery tile "Winter · Driveway plowing" | "(sample)" |
| Patio and fire pit 6:199 | kestrel-patio.jpg | same | same | Gallery tile "Summer · Patio and fire pit" | "(sample)" |
| Tools 6:200 | kestrel-tools.jpg | same | same | About photo | none in Figma (see note) |
| Lawn care 26:95 (striped lawn, tan split-level) | kestrel-lawn.jpg | same | same | Gallery tile "Summer · Striped lawn and edged walk" (Prompt 04b) | "(sample)" |
| Retaining wall 26:96 (two-tier block wall, brick ranch) | kestrel-wall.jpg | same | same | Gallery tile "Fall · Two-tier block wall with steps" (Prompt 04b) | "(sample)" |

Notes:
- On phones the gallery captions are shortened (phone frame 8:54); a visible line under the grid says "All project photos are AI-generated samples, not real jobs." Screen readers get the full "(sample)" caption on every tile.
- **Tools photo:** a blurred person stands in the open garage doorway in the background (no face visible). The brief says "No faces." Decide: keep, crop, or regenerate.
- Each season photo is a different property (brief update 2026-12-01), so the season switcher crossfades between photos.

## Quote form (browser side only, Prompt 05)

The 3-step form works in the browser and Send posts multipart to `POST /api/quote`, which (since prompt 06) validates, stores the lead in D1 and photos in R2, and answers with a `KR-` reference. Nothing is emailed: in demo mode the response carries a preview of both emails, shown in the panel under the card (prompt 07). No Turnstile yet (prompt 08). With JavaScript off the card shows a call / email line instead of the form. Locally, `worker:dev` needs `.dev.vars` with `IP_HASH_SALT` or every submit answers 500 (see README).

## Facts and settings

| Placeholder | Where | Replace with |
|---|---|---|
| `OWNER_EMAIL_PLACEHOLDER` | `site.config.js` `ownerEmail` | The NorthStar test inbox (the user provides it) |
| D1 `database_id` `00000000-0000-0000-0000-000000000000` | `wrangler.jsonc` | The id from `npx wrangler d1 create kestrel-ridge-leads` (user runs it) |
| R2 bucket `kestrel-ridge-uploads` | `wrangler.jsonc` | Create with `npx wrangler r2 bucket create kestrel-ridge-uploads` (user runs it) |
| `send_email` binding | `wrangler.jsonc` (commented) | Left off in prompt 07 on purpose. Needs a sender domain onboarded to Cloudflare Email Service first (open decision for the user) |
| `PHOTO_LINK_SECRET` | Worker secret / `.dev.vars` | A long random string, set by the user (`npx wrangler secret put PHOTO_LINK_SECRET`). Missing: owner emails say "Photo links are not available. Reply to this email and ask." and `/api/photo/*` answers 404 |
| `LIVE_OWNER_EMAIL_PLACEHOLDER` | `site.config.js` `notify.liveOwnerEmail` | The owner's real inbox, only if the site ever runs live. While it is the placeholder, live delivery refuses it (`owner:invalid_address`) |
| `notify.linkOrigin` "" | `site.config.js` | The site's https origin, only for live mode (so retried owner emails can carry photo links) |
| `leads@kestrelridge.example`, `owner@kestrelridge.example (demo inbox)` | `site.config.js` `notify` | Stay for the demo (`.example` cannot receive mail) |
| `IP_HASH_SALT` | Worker secret / `.dev.vars` | A long random string, set by the user (`npx wrangler secret put IP_HASH_SALT`). Required: without it every quote submit answers 500 |
| `TURNSTILE_SECRET_KEY` | Worker secret / `.dev.vars` | Prompt 08. `.dev.vars.example` lists the names only |
| `hello@kestrelridge.example` | `src/data/site.js` | Stays: `.example` is a reserved domain and cannot receive mail (demo) |
| Phone (507) 555-0178 | `src/data/site.js` | Stays: 555 number (fictional) |
| Privacy page | `src/pages/privacy.astro` | Demo wording; a real owner must review it before use |
| FAQ answers 2 and 3 | `src/data/faq.json` | "Call us" until the owner's verified facts exist |
| Quote service chips per season, contact methods, limits | `src/config/quote.config.json` | Winter chips from Figma; Spring, Summer, Fall chips from Prompt 05 (user copy). Plain JSON, shared with the Worker in prompt 06 |
| Consent label "I agree to be contacted about this request. See the privacy notice." | `QuoteSection.astro` | Reused from P1 (not given in Prompt 05); confirm |
| "Choose a season." (season error) | `src/config/quote.config.json` `messages` | Assumed; the UI never lets the last season be un-pressed, so it only shows in a forced state |

## Before any public use (brief)

Re-check the business name and domain (name check 2026-12-01 had limited coverage). Verify the image generator's commercial-use terms (open item H).

## Quote endpoint: before deploying (Prompt 06; the user runs these, Claude Code never does)

1. Create the database: `npx wrangler d1 create kestrel-ridge-leads`, then paste its `database_id` into `wrangler.jsonc` (replacing the zeros).
2. Apply the schema: `npx wrangler d1 migrations apply kestrel-ridge-leads --remote`.
3. Create the bucket: `npx wrangler r2 bucket create kestrel-ridge-uploads`.
4. Set the salt secret: `npx wrangler secret put IP_HASH_SALT` and paste a long random string (for example the output of `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"`). Keep it secret; changing it later only resets the rate-limit counts.
5. Add the R2 lifecycle backstop, so photos are removed even if the cron ever stops: `npx wrangler r2 bucket lifecycle add kestrel-ridge-uploads expire-quote-photos quotes/ --expire-days 8` (8 days = the 7-day demo retention plus a day of slack; R2 removes objects within about 24 hours of expiry). **Before switching to live mode**, replace it with `--expire-days 366` or remove it, or live photos would be deleted after 8 days. Command syntax from developers.cloudflare.com/workers/wrangler/commands/r2/ (flags checked 2026-12-02; no worked example on the page).
6. Cron: nothing to run. `wrangler.jsonc` `triggers.crons` (`17 * * * *`, hourly, UTC) is applied by the next deploy. The Free plan allows 5 Cron Triggers per account; P1 already uses one and P2 may too, so check the count in the dashboard.
7. Deploy: `npm run build`, then `npx wrangler deploy`.

Site mode is `site.config.js` `mode` ("demo"); the old `SITE_MODE` var in `wrangler.jsonc` was removed.


## Notifications: before deploying (Prompt 07; the user runs these)

1. Set the photo link secret: `npx wrangler secret put PHOTO_LINK_SECRET` and paste a long random string (same `node -e` command as step 4 above).
2. Apply the new migration: `npx wrangler d1 migrations apply kestrel-ridge-leads --remote` (applies `0002_notify.sql`).

Nothing else. Real sending stays off (no `send_email` binding); see the Cloudflare email table in the Prompt 07 report.
Known limit: a photo link stops working after it expires (7 days live); the owner replies and asks for a resend.
