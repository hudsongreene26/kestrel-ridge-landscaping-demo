// Project gallery (Prompt 04; Figma 6:147, 8:54, 17:197, 9:229). Progressive enhancement of the static grid:
// - Season and service chip rows (AND), aria-pressed buttons, a polite live count line.
// - ?gs=<season>&gv=<service slug> via replaceState (separate from the hero's ?season=); invalid values ignored.
//   The hero season never filters the gallery (no data-season / season:change here, on purpose).
// - Masonry re-flow: all shown = the Figma column layout; filtered = shortest-column-first; CTA tile always last.
//   With filters restored from the URL the grid keeps its full height until the first user filter action.
// - Empty state (focus to its heading), native <dialog> lightbox (arrow keys, focus return, larger source on open),
//   and the demo-only ?demo=loading skeleton (1.5 s).
const g = document.querySelector("[data-gallery]");

if (g) {
  const $ = (s, r = g) => r.querySelector(s);
  const $$ = (s, r = g) => [...r.querySelectorAll(s)];
  const L = JSON.parse(g.dataset.labels);
  const section = g.closest("section");
  const filters = $("[data-gallery-filters]", section);
  const count = $("[data-gallery-count]", section);
  const masonry = $("[data-masonry]");
  const cols = $$(".masonry__col");
  const tiles = $$("[data-tile]");
  const cta = $("[data-tile-cta]");
  const empty = $("[data-gallery-empty]");
  const emptyTitle = $("[data-gallery-empty-title]");
  const chips = $$("[data-gs], [data-gv]", filters);
  const reduce = matchMedia("(prefers-reduced-motion: reduce)");
  const home = new Map([...tiles, cta].map((t) => [t, t.parentElement]));
  const weight = { tall: 5, mid: 4, short: 3 };
  const params = new URLSearchParams(location.search);
  const f = { gs: "", gv: "" };
  for (const k in f) {
    const v = params.get(k);
    if (v && v in (k == "gs" ? L.seasons : L.services)) f[k] = v;
  }

  const apply = (byUser) => {
    const svc = f.gv && L.services[f.gv].id;
    const shown = tiles.filter((t) => (!f.gs || t.dataset.seasons.split(" ").includes(f.gs)) && (!svc || t.dataset.service == svc));
    for (const c of chips) {
      const k = "gs" in c.dataset ? "gs" : "gv";
      c.setAttribute("aria-pressed", String(c.dataset[k] == f[k]));
    }
    for (const t of tiles) {
      const on = shown.includes(t);
      t.classList.remove("is-in");
      if (on && t.hidden && byUser && !reduce.matches) void t.offsetWidth, t.classList.add("is-in");
      t.hidden = !on;
    }
    if (shown.length == tiles.length) for (const el of home.keys()) home.get(el).append(el);
    else {
      const h = [0, 0, 0];
      for (const el of [...shown, cta]) {
        const i = h.indexOf(Math.min(...h));
        cols[i].append(el);
        h[i] += weight[el.dataset.size] || 4;
      }
    }
    for (const c of cols) c.hidden = !c.querySelector(":scope > :not([hidden])");

    const n = shown.length;
    const what = [L.seasons[f.gs], f.gv && L.services[f.gv].noun].filter(Boolean).join(" ");
    empty.hidden = n > 0;
    emptyTitle.textContent = `No ${what.toLowerCase()} projects yet`.replace("  ", " ");
    count.classList.toggle("visually-hidden", !n);
    count.textContent = n
      ? `${n} ${what && what + " "}sample project${n == 1 ? "" : "s"}`
      : `0 ${what} sample projects. ${emptyTitle.textContent}.`;
    if (byUser) {
      const u = new URL(location.href);
      for (const k in f) f[k] ? u.searchParams.set(k, f[k]) : u.searchParams.delete(k);
      history.replaceState(history.state, "", u);
      if (!n) emptyTitle.focus();
    }
  };

  const userApply = () => {
    masonry.style.minHeight = "";
    apply(true);
  };
  filters.addEventListener("click", (e) => {
    const c = e.target.closest("[data-gs], [data-gv]");
    if (!c) return;
    const k = "gs" in c.dataset ? "gs" : "gv";
    f[k] = c.dataset[k];
    userApply();
  });
  $("[data-gallery-clear]").addEventListener("click", () => {
    f.gs = f.gv = "";
    userApply();
    chips[0].focus();
  });

  // Lightbox
  const dlg = $("[data-lightbox]", section);
  const part = (n) => $(`[data-lightbox-${n}]`, dlg);
  const [media, caption, full, seasonTag, serviceTag, pos, prev, next] =
    ["media", "caption", "full", "season", "service", "pos", "prev", "next"].map(part);
  let cur, back = true;
  const visible = () => tiles.filter((t) => !t.hidden);
  const show = (t) => {
    cur = t;
    const list = visible();
    const pic = t.querySelector("picture").cloneNode(true);
    for (const s of pic.querySelectorAll("source, img")) s.setAttribute("sizes", "(min-width: 1124px) 1036px, calc(100vw - 56px)");
    pic.querySelector("img").loading = "eager";
    media.replaceChildren(pic);
    caption.textContent = t.dataset.caption;
    full.textContent = t.dataset.captionFull;
    const s = t.dataset.season;
    seasonTag.style.setProperty("--chip-dot", `var(--color-season-${s})`);
    seasonTag.lastChild.textContent = L.seasons[s];
    serviceTag.textContent = Object.values(L.services).find((v) => v.id == t.dataset.service).title;
    pos.textContent = `Project ${list.indexOf(t) + 1} of ${list.length}`;
    prev.hidden = next.hidden = list.length < 2;
  };
  const step = (d) => {
    const list = visible();
    show(list[(list.indexOf(cur) + d + list.length) % list.length]);
  };
  for (const t of tiles) {
    const b = $("[data-tile-open]", t);
    b.hidden = false;
    b.addEventListener("click", () => {
      show(t);
      dlg.showModal();
    });
  }
  dlg.addEventListener("keydown", (e) => {
    if (e.key == "ArrowLeft" || e.key == "ArrowRight") e.preventDefault(), step(e.key == "ArrowLeft" ? -1 : 1);
  });
  dlg.addEventListener("click", (e) => e.target == dlg && dlg.close());
  dlg.addEventListener("close", () => {
    if (back) $("[data-tile-open]", cur).focus();
    back = true;
  });
  part("close").addEventListener("click", () => dlg.close());
  part("quote").addEventListener("click", () => ((back = false), dlg.close()));
  prev.addEventListener("click", () => step(-1));
  next.addEventListener("click", () => step(1));

  // Reveal the controls, restore URL filters without shrinking the page, then the demo-only loading skeleton.
  for (const c of chips) c.classList.remove("is-selected");
  filters.hidden = count.hidden = false;
  if (f.gs || f.gv) masonry.style.minHeight = masonry.offsetHeight + "px";
  apply(false);
  if (params.get("demo") == "loading") {
    const sk = $("[data-gallery-skeleton]");
    g.classList.add("is-loading");
    g.setAttribute("aria-busy", "true");
    sk.hidden = false;
    count.textContent = "Loading sample projects";
    setTimeout(() => {
      g.classList.remove("is-loading");
      g.removeAttribute("aria-busy");
      sk.hidden = true;
      apply(false);
    }, 1500);
  }
}
