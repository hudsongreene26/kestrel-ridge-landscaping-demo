// Site configuration: demo mode, module flags, owner email placeholder and the season set.
// To change the season shown first when the calendar turns, edit `defaultSeason` (one line).
// Quote form option lists and limits live in src/config/quote.config.json (plain JSON, shared with the Worker).
import quoteConfig from "./src/config/quote.config.json" with { type: "json" };

/** @typedef {"spring" | "summer" | "fall" | "winter"} SeasonKey */

export const siteConfig = {
  /** "demo": nothing is sent; the quote form shows what the owner and customer would receive. */
  mode: "demo",

  /** Module flags. Each module can be switched off without touching page code. */
  modules: {
    quote: true,
    gallery: true,
    faq: true,
  },

  /** Owner notification address. The user provides the NorthStar test inbox later. Never a real customer address. */
  ownerEmail: "OWNER_EMAIL_PLACEHOLDER",

  /**
   * Notifications (Prompt 07). Addresses are config, never visitor input. Real delivery is switched off: the deployed
   * Worker has no `send_email` binding (wrangler.jsonc keeps it commented), so live mode records notify_status
   * 'failed' / 'not_configured' and logs it loudly (src/worker/lib/notify.js). Demo mode never sends anything.
   */
  notify: {
    ownerFrom: "Kestrel Ridge website <leads@kestrelridge.example>",
    customerFrom: "Kestrel Ridge Landscaping <hello@kestrelridge.example>",
    /** Live owner address. Placeholder: this portfolio demo does not run live. */
    liveOwnerEmail: "LIVE_OWNER_EMAIL_PLACEHOLDER",
    /** How the demo inbox (ownerEmail above) is shown in the on-page preview. The real test inbox is never shown. */
    demoInboxDisplay: "owner@kestrelridge.example (demo inbox)",
    /** Send the customer acknowledgment even when the owner email failed. */
    sendCustomerIfOwnerFails: false,
    /** The hourly job retries live 'failed' notifications until this many attempts, then gives up. */
    maxAttempts: 3,
    /** Private photo links in the owner email expire after this many hours. */
    photoLinkHours: { live: 7 * 24, demo: 24 },
    /** Origin for photo links when there is no request (the hourly retry), e.g. "https://<worker>.workers.dev".
     *  "" = the request's origin only; a retried owner email then says the links are not available. Set before live. */
    linkOrigin: "",
  },

  /** Structured data type for a later prompt (no address, rating or price). */
  schemaType: "LandscapingBusiness",

  /** @type {SeasonKey} Winter is the default (user decision 2026-12-01). Change this line when the calendar turns. */
  defaultSeason: "winter",

  /** Season order is the chip order in the Figma frames (Spring, Summer, Fall, Winter). */
  seasonOrder: /** @type {SeasonKey[]} */ (["spring", "summer", "fall", "winter"]),

  /**
   * Each season: label, dot color token (CSS custom property), photo key (src/data/images.js), the
   * "Right now in <season>" copy and service list, the hero CTA label, and the quote-form service chips.
   * Winter copy is verbatim from the Figma season card (4:47) and quote step 1 (6:290).
   * Spring, Summer and Fall `rightNow` lines (Prompt 03) are written in the Winter line's voice and length from the
   * brief's six services only (no claims, no prices); their quote chips are not in Figma and are assumed.
   * The hero season switcher reads label, rightNow and cta. Quote-form service chips per season: quote.config.json.
   */
  seasons: {
    spring: {
      label: "Spring",
      dotToken: "--color-season-spring",
      photo: "heroSpring",
      storyboardCaption: "Tender greens, beds and planting.",
      rightNow: "Spring cleanup, fresh mulch, garden beds and planting, and the first mowing.",
      services: ["Spring cleanup", "Mulch", "Garden beds", "Planting"],
      cta: "Get a spring quote",
    },
    summer: {
      label: "Summer",
      dotToken: "--color-season-summer",
      photo: "heroSummer",
      storyboardCaption: "Mowing, patios and walls.",
      rightNow: "Weekly mowing and lawn care, new patios and walkways, and retaining walls.",
      services: ["Lawn care and mowing", "Patios and walkways", "Retaining walls"],
      cta: "Get a summer quote",
    },
    fall: {
      label: "Fall",
      dotToken: "--color-season-fall",
      photo: "heroFall",
      storyboardCaption: "Leaf cleanup and winter prep.",
      rightNow: "Fall cleanup, leaf removal, winter bed prep, and seasonal snow contracts.",
      services: ["Fall cleanup", "Leaf removal", "Winter prep", "Seasonal snow contracts"],
      cta: "Get a fall quote",
    },
    winter: {
      label: "Winter",
      dotToken: "--color-season-winter",
      photo: "heroWinter",
      storyboardCaption: "Plowing, ice and salt. Shown first.",
      rightNow: "Snow plowing, ice and salt, walkway shoveling, and seasonal snow contracts.",
      services: ["Snow plowing", "Ice and salt", "Walkway shoveling", "Seasonal snow contracts"],
      cta: "Get a winter quote",
    },
  },

  /**
   * Storage and spam limits for POST /api/quote (Prompt 06). Demo leads and photos expire after 7 days, live after 365.
   * IP hashes (salted SHA-256, never the IP) are cleared from leads once older than `ipHashClearHours`: the hourly
   * cron runs at most an hour later, so a hash is kept for at most 24 hours (privacy page). The daily rate-limit
   * window therefore counts the last 23 hours.
   */
  limits: {
    demoRetentionDays: 7,
    liveRetentionDays: 365,
    rateLimitPerHour: 5,
    rateLimitPerDay: 20,
    ipHashClearHours: 23,
  },

  /** Turnstile is added in prompt 08. While false, the Worker's token check answers "not required yet". */
  turnstile: { enabled: false },

  /** Photo upload limits (brief: same as P1), from quote.config.json so the form and the Worker share one source. */
  uploads: {
    types: quoteConfig.photoTypes,
    extensions: quoteConfig.photoExtensions,
    maxBytes: quoteConfig.maxPhotoBytes,
    maxFiles: quoteConfig.maxPhotos,
  },
};

export default siteConfig;
