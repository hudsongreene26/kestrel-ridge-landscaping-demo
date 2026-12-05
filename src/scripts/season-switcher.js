// Hero season switcher (Prompt 03, motion notes Figma 9:247). Progressive enhancement of the server-rendered
// default-season hero: without this script the page is the complete Winter state with chips as links to #services.
// - Chips become <button aria-pressed>; Enter and Space work natively; focus stays on the pressed chip.
// - The other season photos are cloned in from inert <template>s on idle or on the first chip hover/focus.
// - Swap: photo crossfade 400 ms (opacity) + scale 1.04 to 1.0 over 1.2 s (transform), both in CSS; instant under
//   prefers-reduced-motion. Card eyebrow, text and CTA label swap inside reserved space (layout shift 0).
// - The season goes to ?season= (replaceState), <body data-season> and a "season:change" event; the quote
//   form (src/scripts/quote.js) reads both to pre-select its season (one way only).
const card = document.querySelector("[data-season-card]");
const stage = document.querySelector("[data-season-photos]");

if (card && stage) {
  const copy = JSON.parse(card.dataset.seasons);
  const reduce = matchMedia("(prefers-reduced-motion: reduce)");
  const $ = (sel) => card.querySelector(sel);
  const label = $("[data-season-label]");
  const text = $("[data-season-text]");
  const cta = $("[data-season-cta]");
  const nav = $("[data-season-chips]");
  let current = card.dataset.season;
  let token = 0;

  const hydrate = () => {
    for (const t of stage.querySelectorAll("template[data-season-photo]")) t.replaceWith(t.content.cloneNode(true));
  };

  const swapPhoto = async (season, animate) => {
    const next = stage.querySelector(`.hero__season[data-season="${season}"]`);
    const img = next && next.querySelector("img");
    if (!img) return;
    const mine = ++token;
    img.loading = "eager";
    if (!img.complete) await img.decode().catch(() => {});
    if (mine !== token) return; // a later pick won
    if (!animate) stage.classList.add("is-instant");
    void next.offsetWidth; // commit the hidden starting state before fading in
    for (const layer of stage.querySelectorAll(".hero__season")) {
      const on = layer === next;
      layer.classList.toggle("is-active", on);
      layer.classList.remove("is-entering");
      on ? layer.removeAttribute("aria-hidden") : layer.setAttribute("aria-hidden", "true");
    }
    if (animate) next.classList.add("is-entering");
    else requestAnimationFrame(() => requestAnimationFrame(() => stage.classList.remove("is-instant")));
  };

  const select = (season, byUser) => {
    if (!copy[season] || season === current) return;
    current = season;
    hydrate();
    for (const chip of chips) chip.setAttribute("aria-pressed", String(chip.dataset.season === season));
    const c = copy[season];
    label.textContent = c.label;
    text.textContent = c.rightNow;
    cta.textContent = c.cta;
    card.dataset.season = document.body.dataset.season = season;
    if (byUser) {
      const url = new URL(location.href);
      url.searchParams.set("season", season);
      history.replaceState(history.state, "", url);
    }
    swapPhoto(season, byUser && !reduce.matches);
    document.dispatchEvent(new CustomEvent("season:change", { detail: { season } }));
  };

  // Links -> toggle buttons (same classes and scoped-style attributes, so the Chip component styles them).
  const chips = [...nav.querySelectorAll("a[data-season]")].map((a) => {
    const b = document.createElement("button");
    for (const { name, value } of a.attributes) if (name !== "href" && name !== "aria-current") b.setAttribute(name, value);
    b.type = "button";
    b.classList.remove("is-selected");
    b.setAttribute("aria-pressed", String(a.dataset.season === current));
    b.append(...a.childNodes);
    b.addEventListener("click", () => select(b.dataset.season, true));
    a.replaceWith(b);
    return b;
  });
  nav.setAttribute("role", "group");

  // Preload the other photos: on idle after load, or as soon as someone reaches for a chip.
  nav.addEventListener("pointerover", hydrate, { once: true });
  nav.addEventListener("focusin", hydrate, { once: true });
  const idle = () => (window.requestIdleCallback || setTimeout)(hydrate, { timeout: 3000 });
  document.readyState === "complete" ? idle() : addEventListener("load", idle, { once: true });

  // A valid ?season= selects that season on load (instant, no fade); anything else is ignored.
  select(new URLSearchParams(location.search).get("season"), false);
}
