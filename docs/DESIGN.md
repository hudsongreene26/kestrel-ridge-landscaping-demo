# Design notes: Kestrel Ridge Landscaping

How the site was designed, and the rules the build follows. Kestrel Ridge is a fictional business. Everything here was
designed and approved in Figma before any code was written.

## Concept

**The neighbors who keep your yard right all four seasons, from the first spring cleanup to the first snow.**

- **Feel:** fresh, tidy, dependable. *Not* fussy, luxury-estate or clip-art leafy.
- **Winter first:** winter is the default season and snow and ice management is the first service listed. Most local
  landscapers earn their winter income from snow work, and the site launched in late fall. The default season is one
  config value.
- **Structure:** research on landscaping sites suggested organizing services by season instead of one flat list. That
  made the season the first thing a visitor picks.

## Direction "Fresh Local Modern"

### Color

| Role | Hex | Use |
|---|---|---|
| Page | `#FFFFFF` | background |
| Ink | `#16221F` | text, dark band |
| Green (primary) | `#1F5C4D` | buttons, process band |
| Yellow (accent) | `#F2B544` | fills with ink text, season dot |
| Mist | `#EAF0EE` | neutral cards, alternate bands |
| Muted | `#53625D` | secondary text |
| Gold text | `#8A5A00` | small accent text on light backgrounds |
| Field border | `#6F817B` | form inputs (at least 3:1, per WCAG 1.4.11) |

Every pair was computed with a script: ink on white 16.4:1, white on green 7.8:1, ink on yellow 8.9:1, muted on white
6.4:1, gold on white 5.9:1.

**Rules**

- Yellow is never text on white (1.8:1). It's a fill with ink text, or text on ink.
- Yellow on green (4.25:1) is allowed only for very large numerals.
- The process band's small text was changed to white (7.8:1) after the first build measured the designed color at
  4.37:1.

### Type

- **Outfit Bold** for display (sentence case, tight leading) and **Work Sans** for body text and labels.
- **Scale:** 14, 16, 18, 24, 32, 48, 64, 88. Body text is 16 px on desktop and 18 px on phones.

### Shape and layout

- **Shape:** a 24 px radius on photos and cards, pill buttons and chips, no outlines on cards, and one soft shadow,
  used only on the floating hero card.
- **Layout:** an inset, oversized rounded hero photo (not full bleed) with a floating card, color-block bands (green,
  mist, ink) with rounded top corners, a masonry gallery, big numerals, and a sticky call pill on phones.

### The memorable thing

**Pick a season, and the whole site shifts to what your yard needs now.**

## Motion signature: the season switcher

Four pill chips (Spring, Summer, Fall, Winter) control the hero:

- **The photo crossfades** in 400 ms (opacity only), with a slow 1.2 s scale-in.
- **The yellow dot moves** to the selected season.
- **The highlighted services change.** For example, Winter shows plowing, ice and salt, shoveling and seasonal
  contracts.
- **The quote form's season is pre-selected** to match.

**Rules**

- **Layout shift stays 0** across a full cycle, because the card text swaps inside a reserved height.
- **Other seasons' photos load late:** only when the browser is idle or on the first chip hover or focus.
- **Shareable:** the selected season is in the URL (`?season=`).
- **Fallbacks:** with JavaScript off, the Winter photo shows and nothing is hidden. With reduced motion, the swaps are
  instant.

## Modules

- **Quote request, built around the season:**
  1. What you need, with service choices that depend on the season (for winter: one-time plow, seasonal contract,
     walkway shoveling, ice management).
  2. Yard details and up to 5 photos.
  3. Contact details and consent.

  Designed states: validation, submitting, server error, rate-limited, success, and the demo email preview.
- **Project gallery:** a masonry grid with season and service filters that combine. The filter state is kept in the
  URL. There's an empty state, a loading skeleton, and a lightbox.

## Imagery

- **AI-generated stand-ins (Figma AI),** labeled "Sample image (AI-generated)". No people, and no signage or text in
  the images.
- **Season photos:** the plan was one yard shown in four seasons. After review, the season photos were regenerated as
  four different houses for variety, so the hero crossfades between properties rather than showing one yard changing.
- **Gallery photos:** two were added later so every service filter has at least one project. One generated image was
  thrown out because a mower brand name was readable in it.

## Honesty rules (it's a demo)

- **The business is fictional.** The footer says so on every page, and forms carry a demo banner.
- **What's left out:** no invented reviews, licenses, awards, years in business or prices. Any numbers are labeled
  sample figures, and "Licensed and insured (demo)" is the only credential line.

## Process and quality gates

Each design was scored on a 10-item checklist (0–2 per item, and any zero fails):

- **Gate 1, direction card:** 9/10. "Distinct personality" scored 1, because green, white and rounded is the most
  common landscaping look. The season switcher and yellow accents have to carry the difference.
- **Gate 2, Figma frames:** 17/20. Review feedback was that the page structure was too close to Alder & Ash's, which
  led to a stricter variety rule for the next site (Larkfield).
