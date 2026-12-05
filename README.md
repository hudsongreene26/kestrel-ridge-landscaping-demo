# Kestrel Ridge Landscaping — portfolio demo site

> **Kestrel Ridge Landscaping is a fictional business.** This is a portfolio demo by NorthStar Digital Solutions. The
> phone number is a 555 number, email addresses use a `.example` domain, the reviews are labeled samples, and every
> photo is an AI-generated stand-in labeled "sample". The site runs in demo mode and never sends email.

**Status:** built and tested locally. **Not deployed yet**, so there is no live link. The quote form, the backend and
the demo email preview are done.

A one-page site for a year-round landscaping and snow-removal company. Winter is the default season, because snow
removal is what keeps a landscaper busy (and paid) in a Minnesota winter.

## What it shows

- **Season switcher:** spring, summer, fall and winter chips crossfade the hero between a photo for each season and
  swap the featured services.
  - The selected season can be shared with `?season=`.
  - Other seasons' photos load only when idle or on hover/focus.
  - Layout shift stays at 0 across a full cycle.
- **Projects gallery:** season and service filters that combine, state kept in the URL, a masonry layout, an empty
  state, and a native `<dialog>` lightbox with keyboard navigation and focus return.
- **3-step quote form:** the season is pre-selected from the hero, there are optional photo uploads (JPG/PNG/WebP), and
  the form has success, server-error, rate-limit and submitting states.
- **Quote backend:** a Cloudflare Worker (`POST /api/quote`).
  - Validates every field on the server, including that the chosen services belong to the chosen season.
  - Checks each upload's file type from its bytes, not its name.
  - Saves the lead to D1 and the photos to R2 all-or-nothing.
  - Protected by Turnstile, a honeypot field, and a limit of 5 requests per hour and 20 per day per visitor, counted
    by salted IP hash (raw IPs are never stored).
  - An hourly cleanup deletes expired leads and photos.
- **Notifications:** owner and customer email templates with header-injection and HTML escaping tests, signed private
  photo links, and retry on failure. In demo mode the emails are shown on the page instead of being sent.
- **About, sample reviews, FAQ, stats, hours and service area sections.**

## Tech stack

- [Astro](https://astro.build) (static output, no UI framework) and plain CSS with design tokens exported from Figma
- Cloudflare Workers with static assets, D1, R2, Cron Triggers and Turnstile
- Self-hosted fonts (Outfit, Work Sans; SIL OFL). No analytics, trackers or third-party fonts.
- Automated QA in Node scripts with headless Chrome (DevTools Protocol): screenshots at 390, 768 and 1440 px, CLS and
  LCP, every gallery filter combination, 80+ quote-form checks with mocked server responses, Worker API tests, and log
  checks for personal data.

## How it was built

The site was designed in Figma first. Each frame was approved before any code was written. The code was built with
AI-assisted development using Claude Code, working from a written project brief (kept private) and a
series of scoped prompts, with QA scripts checking each step. Much of the Worker (validation, storage, rate limiting,
notifications) is reused and adapted from the Alder & Ash demo. I directed the design and reviewed and approved each
stage.

The design decisions, including color roles and contrast rules, type, motion, and the quality-gate scores each design
passed, are written up in [`docs/DESIGN.md`](docs/DESIGN.md).

## About this repository

This is a **public copy** of a private working repository, published so the code can be reviewed. To keep it safe to
share:

- It contains only committed source code. Its history starts fresh, so earlier commits are not included.
- Secrets were never committed. [`.dev.vars.example`](.dev.vars.example) lists their names with empty values.
- Local machine paths are replaced with `../brief/`.
- The working project brief, project prompts, Figma exports and QA screenshots live in a private folder and are
  not included. The design decisions from the brief are in [`docs/DESIGN.md`](docs/DESIGN.md).

## Run it locally

Requires Node 22+.

```
npm install
npm run dev                 # pages only: http://localhost:4321
```

To run the site and the Worker together (local D1 and R2 simulations, nothing remote):

```
copy .dev.vars.example .dev.vars        # then set IP_HASH_SALT to any random string
npx wrangler d1 migrations apply kestrel-ridge-leads --local
npm run worker:dev          # http://127.0.0.1:8787
```

The full developer notes (season config, gallery, quote API, every QA script) are in
[`docs/DEVELOPMENT.md`](docs/DEVELOPMENT.md).

## License

No license is granted. The code is shared for viewing as part of a portfolio. Images are AI-generated stand-ins, and
the fonts are under the SIL Open Font License (see `public/fonts/`).
