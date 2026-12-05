// Business facts from the brief (CLAUDE.md). All invented and labeled demo. No reviews, licenses, awards,
// years in business or prices. Change facts here, never in components.

export const site = {
  name: "Kestrel Ridge Landscaping",
  shortName: "Kestrel Ridge",
  fictional: true,
  region: "southern Minnesota",
  phone: {
    display: "(507) 555-0178",
    href: "tel:+15075550178",
    note: "555 number (fictional)",
  },
  /** Contact card in the Hours frame (6:327). The .example domain cannot receive mail. */
  email: "hello@kestrelridge.example",
  replyPromise: "Quote requests: reply in one business day (demo)",
  hours: [
    { label: "In season", text: "Mon to Sat, 7:00 AM to 6:00 PM, in season" },
    { label: "November to March", text: "Mon to Fri, 8:00 AM to 4:30 PM, November to March" },
    { label: "Storms", text: "Snow calls answered during storms", demoClaim: true },
  ],
  /** Service areas as in the Hours frame (6:321). */
  serviceAreas: ["Mankato area", "Saint Peter area", "New Ulm area", "Southern Minnesota (demo)"],
  /** Six services in the brief's order; snow and ice management first (winter emphasis, user decision 2026-12-01).
   * Gallery filter fields (Prompt 04): `slug` is the ?gv= URL value, `chip` the filter chip label (Figma 9:235 shows
   * "Patios"; the other short labels are assumed), `noun` the lower-case word used in the count line and empty state. */
  // Blurbs are verbatim from the desktop Services frame (6:85). The phone frame (7:97) shortens some; desktop wins.
  services: [
    {
      id: "snow-ice", slug: "snow", chip: "Snow and ice", noun: "snow and ice",
      title: "Snow and ice management",
      blurb: "Plowing, shoveling and salting for driveways, lots, steps and walkways. Book a one-time clear or a seasonal contract and stop watching the forecast.",
      includes: ["Plowing", "Shoveling", "Salting", "Seasonal contracts"],
      seasons: ["winter"],
      focus: "Winter focus",
    },
    { id: "lawn-care", slug: "lawn", chip: "Lawn care", noun: "lawn care", title: "Lawn care and mowing", blurb: "Weekly mowing, edging and spring and fall feeding on a schedule that fits.", includes: [], seasons: ["spring", "summer", "fall"] },
    { id: "garden-beds", slug: "beds", chip: "Garden beds", noun: "garden bed", title: "Garden beds and planting", blurb: "New beds, mulch, shrubs and perennials picked for Minnesota winters.", includes: [], seasons: ["spring", "summer"] },
    { id: "patios-walkways", slug: "patios", chip: "Patios", noun: "patio", title: "Patios and walkways", blurb: "Paver and stone patios and walks, built level and drained.", includes: [], seasons: ["spring", "summer", "fall"] },
    { id: "retaining-walls", slug: "walls", chip: "Retaining walls", noun: "retaining wall", title: "Retaining walls", blurb: "Boulder and block walls that hold the slope and look good doing it.", includes: [], seasons: ["spring", "summer", "fall"] },
    { id: "cleanup", slug: "cleanup", chip: "Cleanup", noun: "cleanup", title: "Spring and fall cleanup", blurb: "Leaves, debris and beds cleared so the yard goes into and out of winter ready.", includes: [], seasons: ["spring", "fall"] },
  ],
  credential: "Licensed and insured (demo)",
  nav: [
    { label: "Services", href: "/#services" },
    { label: "Projects", href: "/#projects" },
    { label: "About", href: "/#about" },
    { label: "FAQ", href: "/#faq" },
  ],
  footerLinks: [
    { label: "Services", href: "/#services" },
    { label: "Projects", href: "/#projects" },
    { label: "About", href: "/#about" },
    { label: "FAQ", href: "/#faq" },
    { label: "Privacy", href: "/privacy/" },
  ],
  demoLine:
    "Demo site created by NorthStar Digital Solutions. Kestrel Ridge Landscaping is a fictional business.",
  demoBanner: "Demo: nothing is sent.",
  primaryCta: { label: "Get a free quote", href: "/#quote" },
};

export default site;
