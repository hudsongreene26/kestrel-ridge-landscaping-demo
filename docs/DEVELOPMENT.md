> **Note for readers:** this is the original developer README from the private working repository, kept for
> reference. `CLAUDE.md` (the working project brief) and paths under `../brief/` (project prompts, Figma exports
> and QA screenshots) are private and not part of this public copy; the design decisions are summarized in
> [`DESIGN.md`](DESIGN.md). Cloudflare resource ids are replaced with placeholders, `npm run check:sync` needs the
> private brief, and the QA scripts write to `../brief/qa` unless `QA_DIR` is set.

# Kestrel Ridge Landscaping (P3), portfolio demo

A fictional business built by NorthStar Digital Solutions as a portfolio demo. Astro (static output) plus a small Cloudflare Worker for `/api/*`. Every page is `noindex, nofollow`.

Project brief: `CLAUDE.md` (a copy of the brief in the private brief folder; keep the two identical). Design source: Figma file `B30HSgLOu2gwoOZPmZrEre`.

## Run locally

Node 22+ (uses the built-in `fetch` and `WebSocket` in the QA scripts).

```
npm install
npm run dev            # Astro dev server, http://localhost:4321 (pages only, no /api)
npm run worker:dev     # build, then Wrangler local dev: static assets + Worker, http://127.0.0.1:8787
```

With `worker:dev` running:

```
npm run qa:api         # /api/quote rejects JSON (400), /api/projects is the 501 stub, 404/405, noindex on pages, API and assets
npm run qa:capture     # screenshots at 390x844 (mobile emulation), 768, 1440 into the brief folder's qa/
npm run qa:contrast    # WCAG ratios for every color pair used in Figma
npm run qa:home        # Home: captures (incl. JS off, reduced motion), CLS/LCP, link check, keyboard order
npm run qa:season      # Season switcher: network, crossfade frames, four states, CLS across a cycle, ?season=, keyboard
npm run qa:gallery     # Gallery: states, 35 filter combinations, URL state, CLS while filtering, keyboard, lightbox, JS off
npm run qa:quote       # Quote form: 80+ pass/fail checks, mocked 200/422/429/500/timeout, keyboard, a11y tree, captures, CLS
```

On its own (after `npm run build`; starts its own Wrangler on port 8789 with a throwaway D1/R2 state and salt):

```
npm run qa:worker      # POST /api/quote: 49 checks (validation, photos, honeypot, 429, 403/405/413/400, cleanup, real form, logs)
npm run qa:notify      # Prompt 07: 30 checks (email templates, escaping, headers, demo preview, photo links, retry, adapters, panel UI, logs)
```

`qa:notify` starts two local Wranglers: the real config on 8791 (demo) and a temporary config on 8792 whose entry is the
test-only `scripts/lib/qa-live-worker.js` (mode "live" and a test owner address passed in; `site.config.js` stays demo).

Local `worker:dev` needs a `.dev.vars` with `IP_HASH_SALT=<any random string>` (see `.dev.vars.example`); without it every real quote submit answers 500 by design (the Worker never counts or stores raw IPs).

Each QA run writes its own JSON report, named with the run's date and time (`qa-home-2026-12-01_19-06-12.json`), so earlier runs are kept. PNG captures keep fixed names and always show the latest state.

```
```

No deploy commands are run by Claude Code. The user creates the D1 database and R2 bucket and deploys (see `PLACEHOLDERS.md`).

## Structure

| Path | What |
|---|---|
| `site.config.js` | Demo mode, module flags, owner email placeholder, `defaultSeason` (one line), the four seasons, upload limits |
| `src/data/` | `site.js` (business facts), `images.js` (imagery table), `projects.json` (gallery stubs, all "(sample)"), `faq.json` |
| `src/styles/tokens.css` | Tokens from the Figma variables and text styles |
| `src/styles/global.css` | Fonts (self-hosted WOFF2), reset, text style classes, helpers |
| `src/components/` | Button, Chip, SeasonChip, Field, Textarea, Checkbox, Alert, PhotoUpload, SectionHeading, DemoBanner, Photo, ProgressBar, Skeleton, Logo, Header, Footer, StickyCallBar |
| `src/scripts/gallery.js` | Gallery filters, URL state, empty state, lightbox and the demo loading switch (Prompt 04), about 1.7 KB gzipped |
| `src/scripts/season-switcher.js` | Hero season switcher (Prompt 03), about 1 KB gzipped, inlined by Astro as a module script |
| `src/components/sections/` | Home sections (Prompt 02; Hero and SeasonCard get the switcher in Prompt 03): Hero, SeasonCard, Stats, Services, Process, Projects, About, Reviews, Faq, QuoteSection, Hours |
| `src/pages/` | `index.astro` (Home), `privacy.astro` (demo wording), `scaffold-check.astro` (token and component showcase) |
| `src/worker/` | `index.js` entry -> `app.js` (routes `/api/*`, hourly `scheduled` cleanup and notification retry), `routes/quote.js` (Prompt 06), `routes/photo.js` (private photo links, Prompt 07), `routes/projects.js` (501 stub), `lib/` (respond, log, mode, validate, uploads, rate-limit, store, turnstile, messages, notify, photo-links, email-adapter) |
| `migrations/` | D1 SQL; `0001_placeholder.sql` only |
| `public/_headers` | `X-Robots-Tag: noindex, nofollow` and security headers for static responses |
| `scripts/` | `capture-qa.mjs`, `qa-home.mjs`, `qa-season.mjs`, `qa-gallery.mjs`, `lib/stamp.mjs`, `check-api-stubs.mjs`, `contrast-report.mjs`, `lib/cdp.mjs` |

## Token mapping (Figma to CSS)

All 32 Figma variables map 1:1 (`color/bg/page` becomes `--color-bg-page`): 18 colors, 10 spacing (`--spacing-xs` 4 to `--spacing-6xl` 128), 4 radius (`sm` 12, `md` 24, `lg` 32, `pill` 999). All 12 text styles map to `--type-*` properties and `.t-*` classes (Figma letter spacing is in percent, so 8% becomes `0.08em`). Nothing was left unmapped.

Not Figma variables (read from frames, kept as tokens): `--shadow-float` (hero season card 4:32), `--shadow-callbar` (8:207). Derived, not in Figma: `--page-gutter`, `--page-max`, `--focus-ring`, `--control-min`.

## Season config

`site.config.js` → `defaultSeason: "winter"`. Change that one line when the calendar turns. Each season has a label, a dot color token, a photo key, "Right now in <season>" copy, a service list, a CTA label and quote chips. Winter copy is verbatim from Figma. The Spring, Summer and Fall "right now" lines (Prompt 03) are written in the Winter line's voice and length from the brief's six services, Quote-form chips and limits moved to `src/config/quote.config.json` in Prompt 05.

## Season switcher (Prompt 03)

- Server HTML is the complete default-season state. Without JavaScript the chips are links to `#services` and only the Winter photo exists.
- The script turns the chips into `aria-pressed` buttons, clones the other three photos in from `<template>`s on idle or on the first chip hover/focus, and swaps the eyebrow, text and CTA label (live region `aria-live="polite"`).
- Motion is CSS only, in `Hero.astro`: 400 ms opacity crossfade, plus a 1.2 s scale from 1.04 to 1.0. With `prefers-reduced-motion` the swap is instant.
- Zero layout shift: the card text sits over an invisible sizer with all four lines.
- The season goes to `?season=` (replaceState), `<body data-season>` and a `season:change` event on `document`; the quote form reads both (Prompt 05) and pre-selects its season until a service has been chosen. A valid `?season=` on load selects that season. It's one way: the quote card never changes the hero.

## Known design flags

- **Process band contrast (Figma 6:130), resolved:** Figma uses `#A8C9BF` on green for the eyebrow (14px) and step text (16px), 4.37:1. User decision 2026-12-01: use white (7.79:1) instead. `SectionHeading` tone `green` already does this; the Process prompt applies it to the step text too.
- **Upload hint copy (Figma 9:163)** said "JPG or PNG, up to 5 photos, 5 MB each". The brief rules: "JPG, PNG or WebP, up to 5 photos, 8 MB each." (from `site.config.js`).
- **Error alert (9:181)** is a mist box with a gray field border, not red. It is kept as designed; the red is on the fields.

## Project gallery (Prompt 04)

- **Filters:** two chip rows, season and service (AND), as `aria-pressed` buttons, with a count line in a polite live region ("2 Winter sample projects").
- **URL:** the filters are stored in `?gs=<season>&gv=<service slug>` via replaceState, separate from the hero's `?season=`. Service slugs are in `src/data/site.js` (`snow`, `lawn`, `beds`, `patios`, `walls`, `cleanup`), and invalid values are ignored. The hero season never filters the gallery.
- **Projects:** seven samples (Prompt 04b added lawn care and retaining walls, so every service filter has at least one). Seasons: Spring 1, Summer 3, Fall 2, Winter 2.
- **Layout:** with nothing filtered, the masonry uses the `column` / `size` set in `projects.json` (since Prompt 04b: A tall + tall, B short + mid + short, C short + short + CTA, about 1032 / 1064 / 1064 px at 1440; the Figma frame had five tiles). Filtered, tiles go shortest-column-first and the "Your yard next." tile stays last. Filters restored from a shared link keep the grid's full height until the first filter click, so loading the page shifts nothing.
- **Empty state:** "No <season> <service> projects yet", with "Clear filters" then "Get a free quote". Focus moves to its heading.
- **Lightbox:** a native `<dialog>`. Arrow keys and Previous/Next move through the projects currently shown. Escape, a backdrop click and Close all close it and return focus to the tile. The page behind doesn't scroll. The larger image size loads only when the dialog opens.
- **Demo-only loading state:** open `/?demo=loading` to see the skeleton (Figma 9:244) for 1.5 s before the grid. It never shows in normal use.
- **JavaScript off:** the filter rows, count line and tile buttons stay `hidden`, and all seven tiles plus the CTA tile show.
- `/api/projects` is still the 501 stub.

## Quote form (Prompt 05)

- `src/components/sections/QuoteSection.astro` holds every step and state as panels stacked in one grid cell, so the card keeps the height of its tallest panel and changing steps moves nothing (CLS 0). Inactive panels are `visibility: hidden` + `inert`.
- `src/scripts/quote.js` loads only when the section is within 800px of the viewport, or on first focus / tap inside it (first screen ships a 1.3 KB gzipped loader; the form script is about 5 KB gzipped).
- Options, limits and every validation message: `src/config/quote.config.json` (plain JSON, imported by the form and the Worker, so they cannot drift). `site.config.js` `uploads` reads from it.
- Answers live in memory and the form controls only (no storage, no URL). Photos are sent with the final submit.
- Responses: 200 success, 422 field errors, 429 rate limited; anything else, a network failure, bad JSON or the 15 s timeout shows the server-error state with every answer kept.
- Demo preview states (demo mode only, never linked, never submit): `/?demo=submitting`, `/?demo=server-error`, `/?demo=rate-limited`, `/?demo=success`.

## Quote endpoint (Prompt 06)

`POST /api/quote` in the single Worker. Order: same-origin check (403) -> multipart only (400) -> `Content-Length` over 42 MB (413, before reading) -> salted IP hash -> rate limit (429 + `Retry-After`) -> parse -> honeypot -> Turnstile hook (off until prompt 08) -> validation (422 with every error) -> store -> notifications (Prompt 07) -> 200.

- **Validation:** `src/worker/lib/validate.js` and `lib/uploads.js` (photo type from the first bytes, never the name or declared type). Services must belong to the chosen season. Lengths count code points (an emoji is one).
- **Storage:** `lib/store.js`. Photos go to R2 as `quotes/<uuid>/<n>.<ext>` first, then the lead and photo rows in one D1 batch; any failure deletes the uploaded objects. Reference `KR-` + random 4 digits (5 after clashes). Schema: `migrations/0001_quote.sql`.
- **Rate limit:** 5 per hour, 20 per day per visitor, counted in D1 from saved leads by salted SHA-256 of the IP (`IP_HASH_SALT` secret). The Workers Rate Limiting binding only has 10 s / 60 s windows, so it is not used. Hashes are cleared after 23 hours (hourly cron), so the daily window effectively covers 23 hours.
- **Expiry:** hourly Cron Trigger (`17 * * * *`) runs `cleanupExpired(env, now)`: expired leads (7 days demo, 365 live, `site.config.js limits`) and their R2 objects, then old IP hashes.
- **Logs:** `lib/log.js` writes only event, status, code, reference, photo count and timing.
- **Mode:** `site.config.js` `mode` only (the `SITE_MODE` var was removed so there is one switch).

## Notifications and demo preview (Prompt 07)

- **Messages:** `src/worker/lib/messages.js` composes the owner notification and the customer acknowledgment from one stored lead (subject, from, to, reply-to, plain text, HTML). Visitor text is escaped by the `html` tagged template, headers are single lines, the subject is cut to 150 whole characters, addresses are checked and never repaired. Labels come from `src/lib/quote-labels.js`, shared with the success card. Panel copy and the `?demo=success` sample: `src/data/quote-preview.js`.
- **Demo:** the 200 carries `preview: { owner, customer }` (`{ from, to, subject, lines[] }`), the lead is stored with `notify_status` `preview` in the same D1 batch, nothing is sent. The panel (`src/scripts/quote-preview.js` + `src/styles/quote-preview.css`, loaded with the form module) renders it below the card with `createElement`/`textContent`; "Start over" removes it.
- **Live:** `lib/notify.js` `deliverLead` runs after the response (`ctx.waitUntil`): owner email, then the customer acknowledgment if the owner email went out (`notify.sendCustomerIfOwnerFails`). Result in `notify_status` / `notify_attempts` / `notify_error` (migration `0002_notify.sql`). The hourly cron also runs `retryFailedNotifications(env, now)`: up to 3 attempts, then `notify_giveup` is logged.
- **Adapters:** `lib/email-adapter.js`. With a `send_email` binding named `EMAIL` the Cloudflare adapter sends through `env.EMAIL.send(...)`; without one (the deployed state today) every live delivery records `failed` / `not_configured` and is logged with `console.error`.
- **Photo links:** `GET|HEAD /api/photo/<token>`, HMAC-SHA256 with `PHOTO_LINK_SECRET`, 7 days live (24 h demo wording). Every failure is the same plain 404. Links expire; the owner replies and asks for a resend (an owner admin page is a later option).
- **Before live:** set `notify.liveOwnerEmail` and `notify.linkOrigin` in `site.config.js`, onboard a sender domain to Cloudflare Email Service and add the binding (see PLACEHOLDERS.md).

