// WCAG 2.x contrast ratio, plus the color pairs the Figma components and frames actually use.
// Shared by src/pages/scaffold-check.astro and scripts/contrast-report.mjs.

const channel = (c) => {
  const s = c / 255;
  return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
};
export function luminance(hex) {
  const h = hex.replace("#", "");
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}
export function contrast(a, b) {
  const [l1, l2] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (l1 + 0.05) / (l2 + 0.05);
}

export const colors = {
  "bg-page": "#ffffff",
  "bg-mist": "#eaf0ee",
  "bg-ink": "#16221f",
  "bg-green": "#1f5c4d",
  "accent-yellow": "#f2b544",
  "text-primary": "#16221f",
  "text-muted": "#53625d",
  "text-on-dark": "#ffffff",
  "text-on-dark-muted": "#a8c9bf",
  "text-gold": "#8a5a00",
  "border-field": "#6f817b",
  "border-subtle": "#d5e0db",
  "status-error": "#b3261e",
  "status-success": "#1f7a4a",
  "season-spring": "#6fa84a",
  "season-summer": "#f2b544",
  "season-fall": "#c8742a",
  "season-winter": "#5b8fb9",
  "hover-yellow (assumed, not Figma)": "#e0a030",
};

/**
 * Pairs used in Figma (node in brackets). kind: "text" needs 4.5 (3.0 if large, 24px+ or 18.66px bold),
 * "ui" needs 3.0 (borders, focus, dots that carry meaning), "decor" has no minimum (not the only cue).
 */
export const pairs = [
  { fg: "text-primary", bg: "bg-page", use: "Body and headings on white", kind: "text" },
  { fg: "text-muted", bg: "bg-page", use: "Intro, notes, hours lines (6:318)", kind: "text" },
  { fg: "text-muted", bg: "bg-mist", use: "Hours cards, empty-state text (9:240)", kind: "text" },
  { fg: "text-primary", bg: "bg-mist", use: "Alerts, demo preview panel (9:205)", kind: "text" },
  { fg: "text-gold", bg: "bg-page", use: "Eyebrows on white (6:150)", kind: "text" },
  { fg: "text-gold", bg: "bg-mist", use: "Preview panel eyebrows (9:206)", kind: "text" },
  { fg: "text-on-dark", bg: "bg-green", use: "Primary button label (3:2)", kind: "text" },
  { fg: "text-primary", bg: "accent-yellow", use: "Yellow button, demo banner, CTA tile (3:6, 6:267, 6:192)", kind: "text" },
  { fg: "text-on-dark", bg: "bg-ink", use: "Selected chip, sample badge, footer wordmark (3:18, 4:30)", kind: "text" },
  { fg: "text-on-dark-muted", bg: "bg-ink", use: "Footer links and demo line (6:337, 6:344)", kind: "text" },
  { fg: "accent-yellow", bg: "bg-ink", use: "Footer phone number (6:343)", kind: "text" },
  { fg: "text-on-dark", bg: "bg-green", use: "Process band headings, eyebrow and step text (6:132-6:138). Eyebrow and step text were A8C9BF (4.37:1) in Figma; white by user decision 2026-12-01", kind: "text" },
  { fg: "accent-yellow", bg: "bg-green", use: "Process numerals 88px (6:136): large text, allowed", kind: "text", largeOnly: true },
  { fg: "accent-yellow", bg: "bg-green", use: "Yellow on green: large text 24px+ only (brief limit)", kind: "text", largeOnly: true },
  { fg: "bg-green", bg: "bg-page", use: "Outline button border, links, FAQ marker (3:10, 6:240)", kind: "text" },
  { fg: "bg-green", bg: "bg-mist", use: "Progress done segment on mist (6:270)", kind: "ui" },
  { fg: "status-error", bg: "bg-page", use: "Field error text and border (3:34)", kind: "text" },
  { fg: "status-success", bg: "bg-page", use: "Success text (token; not used in a frame yet)", kind: "text" },
  { fg: "border-field", bg: "bg-page", use: "Field and chip borders (3:24, 3:15)", kind: "ui" },
  { fg: "border-field", bg: "bg-mist", use: "Error alert border on mist (9:181)", kind: "ui" },
  { fg: "border-subtle", bg: "bg-page", use: "FAQ dividers (6:237)", kind: "decor" },
  { fg: "accent-yellow", bg: "bg-page", use: "Yellow as text on white: NEVER (brief limit)", kind: "text", never: true },
  { fg: "text-primary", bg: "hover-yellow (assumed, not Figma)", use: "Yellow button hover (assumed)", kind: "text" },
  { fg: "season-spring", bg: "bg-page", use: "Season dot on white chip (decor; label carries meaning)", kind: "decor" },
  { fg: "season-summer", bg: "bg-page", use: "Season dot on white chip", kind: "decor" },
  { fg: "season-fall", bg: "bg-page", use: "Season dot on white chip", kind: "decor" },
  { fg: "season-winter", bg: "bg-page", use: "Season dot on white chip", kind: "decor" },
  { fg: "season-winter", bg: "bg-ink", use: "Season dot on selected (ink) chip", kind: "decor" },
];

export function evaluatePairs() {
  return pairs.map((p) => {
    const ratio = contrast(colors[p.fg], colors[p.bg]);
    const need = p.kind === "text" ? (p.largeOnly ? 3 : 4.5) : p.kind === "ui" ? 3 : 0;
    let verdict = ratio >= need ? "pass" : "FAIL";
    if (p.never) verdict = "never use";
    else if (p.largeOnly) verdict = ratio >= 3 ? "large text only" : "FAIL";
    else if (p.kind === "decor") verdict = "decorative";
    const bodyFlag = p.kind === "text" && !p.never && !p.largeOnly && ratio < 4.5;
    return { ...p, fgHex: colors[p.fg], bgHex: colors[p.bg], ratio: Math.round(ratio * 100) / 100, need, verdict, bodyFlag };
  });
}
