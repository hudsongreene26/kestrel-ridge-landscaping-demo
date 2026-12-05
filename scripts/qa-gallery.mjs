// Gallery QA (Prompt 04), with the site running (`npm run worker:dev`). Real device emulation via CDP.
//   1. Captures at 390 and 1440: default, Winter filter, empty state (Spring + Patios), ?demo=loading, lightbox open.
//   2. Counts: every season x service combination (5 x 7), expected (from projects.json) vs shown tiles and count line.
//   3. URL state: ?gs / ?gv after filter changes, a shared link restoring filters, invalid values ignored, hero
//      ?season= untouched and not filtering.
//   4. CLS: load (also with ?gs=winter restored) and while filtering with trusted (CDP) clicks, at 390 and 1440. Every
//      layout-shift entry is listed with its sources and whether it is inside the gallery; LCP on load.
//   5. Keyboard: filters, empty-state focus, Clear filters, tile -> dialog, arrows, Escape, focus return; live text.
//   6. Lightbox: larger source only on open, page scroll locked, backdrop click closes, arrow wrap.
//   7. JS off at 390 and 1440 (filters hidden, no buttons, every tile, CTA tile at 1440) and a reduced-motion run.
//   8. Prompt 04b (seven projects): captures at 390 / 768 / 1440 of default, ?gs=summer, Retaining walls and an empty
//      combination; column balance and tile crops; lightbox of each new tile; arrowing through all, Summer and Walls.
// Output: PNGs + qa-gallery-<run stamp>.json in the brief folder's qa/. Exit code 1 on any failed check.
import { writeFileSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { launch, sleep } from "./lib/cdp.mjs";
import { runStamp } from "./lib/stamp.mjs";

const BASE = process.env.BASE_URL ?? "http://127.0.0.1:8787";
const OUT = process.env.QA_DIR ?? "../brief/qa";
const TAG = runStamp();
mkdirSync(OUT, { recursive: true });

const projects = JSON.parse(readFileSync(new URL("../src/data/projects.json", import.meta.url), "utf8")).projects;
const { site } = await import("../src/data/site.js");
const SEASONS = ["", "spring", "summer", "fall", "winter"];
const SERVICES = ["", ...site.services.map((s) => s.slug)];
const svcId = Object.fromEntries(site.services.map((s) => [s.slug, s.id]));
// DOM and lightbox order: column A, then B, then C (projects.json is kept in that order).
const byColumn = ["a", "b", "c"].flatMap((c) => projects.filter((p) => p.column === c));

const VP = { 390: { w: 390, h: 844, mobile: true }, 768: { w: 768, h: 1024, mobile: false }, 1440: { w: 1440, h: 900, mobile: false } };
const report = { captures: [], counts: [], url: [], layout: [], keyboard: [], live: [], lightbox: {}, jsOff: [], reducedMotion: {}, p04b: { captures: [], balance: [], crops: [], lightbox: [], arrows: [] } };
const fail = (why) => (report.failures ??= []).push(why);
const check = (ok, why) => { if (!ok) fail(why); return ok; };

const cdp = await launch({ port: 9345 });
const { send, evaluate, viewport, load, screenshot } = cdp;
const save = (file, b64) => { writeFileSync(join(OUT, file), Buffer.from(b64, "base64")); return file; };
// Lazy tiles decode when scrolled into view; give them a moment so captures never show empty placeholders.
const shot = async (file) => { await sleep(700); return save(file, await screenshot()); };
const scrollTo = (sel, offset = 24) => evaluate(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); scrollTo({ top: e.getBoundingClientRect().top + scrollY - ${offset}, behavior: "instant" }); return true; })()`);
const pick = (attr, v) => evaluate(`document.querySelector('[data-gallery-filters] [${attr}="${v}"]').click(); true`);
const gstate = () => evaluate(`(() => ({
  visible: [...document.querySelectorAll("[data-tile]")].filter((t) => !t.hidden).map((t) => t.dataset.tile),
  count: document.querySelector("[data-gallery-count]").textContent.trim(),
  countHiddenVisually: document.querySelector("[data-gallery-count]").classList.contains("visually-hidden"),
  empty: !document.querySelector("[data-gallery-empty]").hidden,
  emptyTitle: document.querySelector("[data-gallery-empty-title]").textContent.trim(),
  pressed: [...document.querySelectorAll("[data-gallery-filters] [aria-pressed=true]")].map((c) => c.textContent.trim()),
  cta: !!document.querySelector("[data-tile-cta]") && document.querySelector("[data-tile-cta]").isConnected,
  url: location.search }))()`);
// Trusted click (counts as user input for layout-shift hadRecentInput, like a real tap).
const realClick = async (sel) => {
  const r = await evaluate(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); e.scrollIntoView({ block: "center", behavior: "instant" }); const b = e.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; })()`);
  await sleep(80);
  for (const type of ["mousePressed", "mouseReleased"]) await send("Input.dispatchMouseEvent", { type, x: r.x, y: r.y, button: "left", clickCount: 1 });
};
const key = async (k, code, vk, mods = 0) => {
  await send("Input.dispatchKeyEvent", { type: "keyDown", key: k, code, windowsVirtualKeyCode: vk, modifiers: mods, text: k == " " ? " " : k == "Enter" ? "\r" : undefined });
  await send("Input.dispatchKeyEvent", { type: "keyUp", key: k, code, windowsVirtualKeyCode: vk, modifiers: mods });
  await sleep(120);
};
const active = () => evaluate(`(() => { const a = document.activeElement; if (!a || a === document.body) return "(body)";
  const n = (a.getAttribute("aria-label") || a.textContent || "").trim().replace(/\\s+/g, " ").slice(0, 46);
  return a.tagName.toLowerCase() + " '" + n + "'" + (a.getAttribute("aria-pressed") ? " pressed=" + a.getAttribute("aria-pressed") : "") + (a.matches(":focus-visible") ? " [ring]" : ""); })()`);
const liveText = () => evaluate(`document.querySelector("[data-gallery-count]").textContent.trim()`);

try {
  await send("Network.enable");

  // 1. Captures
  for (const w of [390, 1440]) {
    await viewport(VP[w]);
    await load(BASE + "/", { allImages: true });
    await scrollTo("#projects");
    report.captures.push({ width: w, state: "default", file: await shot(`gallery-${w}-default.png`) });
    await pick("data-gs", "winter");
    await sleep(400);
    await scrollTo("#projects");
    report.captures.push({ width: w, state: "Winter", ...(await gstate()), file: await shot(`gallery-${w}-winter.png`) });
    await pick("data-gs", "spring");
    await pick("data-gv", "patios");
    await sleep(400);
    await scrollTo("#projects");
    report.captures.push({ width: w, state: "Spring + Patios (empty)", ...(await gstate()), file: await shot(`gallery-${w}-empty.png`) });
    await load(BASE + "/?demo=loading");
    await scrollTo("#projects");
    await sleep(200);
    const loading = await evaluate(`({ busy: document.querySelector("[data-gallery]").getAttribute("aria-busy"), skeleton: !document.querySelector("[data-gallery-skeleton]").hidden, count: document.querySelector("[data-gallery-count]").textContent })`);
    report.captures.push({ width: w, state: "?demo=loading (t ~0.3 s)", ...loading, file: await shot(`gallery-${w}-loading.png`) });
    await sleep(1700);
    const after = await evaluate(`({ busy: document.querySelector("[data-gallery]").getAttribute("aria-busy"), skeleton: !document.querySelector("[data-gallery-skeleton]").hidden, count: document.querySelector("[data-gallery-count]").textContent })`);
    check(loading.skeleton && !after.skeleton && after.count == `${projects.length} sample projects`, `${w}: loading demo`);
    report.captures.push({ width: w, state: "?demo=loading (t ~2 s)", ...after });
    await load(BASE + "/", { allImages: true });
    await evaluate(`document.querySelector('[data-tile="summer-patio"] [data-tile-open]').click(); true`);
    await evaluate(`new Promise((r) => { const i = document.querySelector("[data-lightbox-media] img"); i.complete ? r(true) : (i.onload = i.onerror = () => r(true)); })`);
    await sleep(300);
    report.captures.push({ width: w, state: "lightbox (Summer patio)", file: await shot(`gallery-${w}-lightbox.png`) });
  }

  // 2. Counts for every combination
  await viewport(VP[1440]);
  await load(BASE + "/");
  for (const gs of SEASONS) for (const gv of SERVICES) {
    await pick("data-gs", gs);
    await pick("data-gv", gv);
    const st = await gstate();
    const expected = projects.filter((p) => (!gs || p.seasons.includes(gs)) && (!gv || p.service == svcId[gv])).map((p) => p.id);
    const ok = check(st.visible.join() == expected.join() && st.count.startsWith(String(expected.length)) && st.empty == !expected.length,
      `count ${gs || "all"}/${gv || "all"}: expected ${expected.length}, shown ${st.visible.length}, "${st.count}"`);
    report.counts.push({ season: gs || "all", service: gv || "all", expected: expected.length, shown: st.visible.length, countLine: st.count, empty: st.empty, ok });
  }

  // 3. URL state
  await load(BASE + "/?season=summer");
  await pick("data-gs", "winter");
  report.url.push({ step: "hero ?season=summer, then gallery Winter", ...(await gstate()) });
  await pick("data-gv", "snow");
  report.url.push({ step: "+ Snow and ice", ...(await gstate()) });
  await pick("data-gs", "");
  report.url.push({ step: "All seasons", ...(await gstate()) });
  await pick("data-gv", "");
  report.url.push({ step: "All services", ...(await gstate()) });
  check(report.url.at(-1).url == "?season=summer" && report.url[1].url == "?season=summer&gs=winter&gv=snow", "URL steps");
  for (const q of ["?gs=winter&gv=snow", "?gs=fall", "?gs=bogus&gv=nope", "?gv=patios", "?season=winter"]) {
    await load(BASE + "/" + q);
    const st = await gstate();
    report.url.push({ step: `shared link ${q}`, ...st });
  }
  check(report.url.find((u) => u.step.includes("?gs=winter&gv=snow")).visible.length == 2, "shared link winter+snow");
  check(report.url.find((u) => u.step.includes("bogus")).visible.length == projects.length, "invalid values ignored");
  check(report.url.find((u) => u.step.includes("?season=winter")).visible.length == projects.length, "hero season does not filter");

  // 4. CLS and LCP (cold: cache off, so each width picks its own hero source)
  await send("Network.setCacheDisabled", { cacheDisabled: true });
  const { identifier } = await send("Page.addScriptToEvaluateOnNewDocument", {
    source: `window.__cls = 0; window.__shifts = []; window.__lcp = null;
      new PerformanceObserver((l) => { for (const e of l.getEntries()) { const src = (e.sources || []).map((s) => s.node ? ((s.node.closest && s.node.closest("[data-gallery], [data-gallery-filters], [data-gallery-count]") ? "IN gallery: " : "outside: ") + (s.node.className || s.node.nodeName)).slice(0, 80) : "?");
        window.__shifts.push({ value: Math.round(e.value * 10000) / 10000, hadRecentInput: e.hadRecentInput, sources: src }); if (!e.hadRecentInput) window.__cls += e.value; } }).observe({ type: "layout-shift", buffered: true });
      new PerformanceObserver((l) => { const e = l.getEntries().at(-1); window.__lcp = { time: Math.round(e.startTime), el: e.element ? (e.element.tagName + " " + (e.element.currentSrc || "")).split("/").pop().slice(0, 80) : null }; }).observe({ type: "largest-contentful-paint", buffered: true });`,
  });
  const scrollAll = `(async () => { for (let y = 0; y < document.documentElement.scrollHeight; y += 500) { scrollTo({ top: y, behavior: "instant" }); await new Promise(r => setTimeout(r, 60)); } return true; })()`;
  for (const w of [390, 1440]) {
    await viewport(VP[w]);
    for (const q of ["", "?gs=winter&gv=snow"]) {
      await load(BASE + "/" + q);
      await sleep(1200);
      await evaluate(scrollAll);
      await sleep(400);
      const r = await evaluate(`({ cls: Math.round(window.__cls * 10000) / 10000, shifts: window.__shifts, lcp: window.__lcp, galleryMinHeight: document.querySelector("[data-masonry]").style.minHeight })`);
      check(r.cls == 0, `${w} load ${q}: CLS ${r.cls}`);
      report.layout.push({ width: w, phase: `load ${q || "(no filter)"} + scroll`, ...r });
    }
    await load(BASE + "/");
    await sleep(1200);
    for (const sel of ['[data-gs="winter"]', '[data-gv="snow"]', '[data-gv="patios"]', "[data-gallery-clear]", '[data-gs="summer"]', '[data-gs=""]']) {
      await realClick(sel.startsWith("[data-gallery-clear]") ? sel : `[data-gallery-filters] ${sel}`);
      await sleep(700);
    }
    const r = await evaluate(`({ cls: Math.round(window.__cls * 10000) / 10000, shifts: window.__shifts })`);
    const outsideNoInput = r.shifts.filter((s) => !s.hadRecentInput && s.sources.some((x) => x.startsWith("outside")));
    check(r.cls == 0 && !outsideNoInput.length, `${w} filtering: CLS ${r.cls}`);
    report.layout.push({ width: w, phase: "filtering with trusted clicks: Winter, +Snow, +Patios (empty), Clear, Summer, All", ...r });
  }
  await send("Page.removeScriptToEvaluateOnNewDocument", { identifier });
  await send("Network.setCacheDisabled", { cacheDisabled: false });

  // 5. Keyboard and live region
  await viewport(VP[1440]);
  await load(BASE + "/");
  await evaluate(`document.querySelector("#projects-title").setAttribute("tabindex", "-1"); document.querySelector("#projects-title").focus(); true`);
  const kb = async (label, k, code, vk, mods) => {
    await key(k, code, vk, mods);
    report.keyboard.push({ key: label, focus: await active(), live: await liveText() });
  };
  await kb("Tab", "Tab", "Tab", 9);                 // All seasons
  for (let i = 0; i < 4; i++) await kb("Tab", "Tab", "Tab", 9); // Spring, Summer, Fall, Winter
  await kb("Enter (Winter)", "Enter", "Enter", 13);
  await kb("Tab", "Tab", "Tab", 9);                 // All services
  await kb("Tab", "Tab", "Tab", 9);                 // Snow and ice
  await kb("Space (Snow and ice)", " ", "Space", 32);
  await kb("Tab", "Tab", "Tab", 9);                 // Lawn care
  await kb("Tab", "Tab", "Tab", 9);                 // Garden beds
  await kb("Tab", "Tab", "Tab", 9);                 // Patios
  await kb("Enter (Patios -> empty)", "Enter", "Enter", 13);
  check(report.keyboard.at(-1).focus.startsWith("h3"), "empty state heading gets focus");
  await kb("Tab", "Tab", "Tab", 9);                 // Clear filters
  check(report.keyboard.at(-1).focus.includes("Clear filters"), "Clear filters first in tab order");
  await kb("Tab", "Tab", "Tab", 9);
  check(report.keyboard.at(-1).focus.includes("Get a free quote"), "quote button second");
  await kb("Shift+Tab", "Tab", "Tab", 9, 8);
  await kb("Enter (Clear filters)", "Enter", "Enter", 13);
  check(report.keyboard.at(-1).focus.includes("All seasons"), "focus to All seasons after Clear");
  await evaluate(`document.querySelector('[data-tile="winter-walkway"] [data-tile-open]').focus(); true`);
  report.keyboard.push({ key: "(focus first tile)", focus: await active() });
  await kb("Enter (open)", "Enter", "Enter", 13);
  const dlgInfo = () => evaluate(`({ open: document.querySelector("[data-lightbox]").open, pos: document.querySelector("[data-lightbox-pos]").textContent, caption: document.querySelector("[data-lightbox-caption]").textContent })`);
  report.keyboard.at(-1).dialog = await dlgInfo();
  await kb("ArrowRight", "ArrowRight", "ArrowRight", 39);
  report.keyboard.at(-1).dialog = await dlgInfo();
  await kb("ArrowRight", "ArrowRight", "ArrowRight", 39);
  report.keyboard.at(-1).dialog = await dlgInfo();
  await kb("ArrowLeft", "ArrowLeft", "ArrowLeft", 37);
  report.keyboard.at(-1).dialog = await dlgInfo();
  for (let i = 0; i < 5; i++) await kb("Tab (inside dialog)", "Tab", "Tab", 9);
  await kb("Escape", "Escape", "Escape", 27);
  report.keyboard.at(-1).dialog = await dlgInfo();
  check(!report.keyboard.at(-1).dialog.open && report.keyboard.at(-1).focus.includes(byColumn[1].caption.slice(0, 24)), "Escape closes, focus returns to the shown project's tile");

  for (const [gs, gv] of [["", ""], ["winter", ""], ["winter", "snow"], ["summer", "patios"], ["spring", "patios"], ["", "lawn"]]) {
    await pick("data-gs", gs);
    await pick("data-gv", gv);
    report.live.push({ season: gs || "all", service: gv || "all", live: await liveText() });
  }

  // 6. Lightbox details
  await load(BASE + "/");
  await scrollTo("#projects");
  await sleep(1500);
  const bigBefore = await evaluate(`performance.getEntriesByType("resource").map((e) => e.name.split("/").pop()).filter((n) => /kestrel-(patio|driveway)/.test(n))`);
  await evaluate(`document.querySelector('[data-tile="winter-driveway"] [data-tile-open]').click(); true`);
  await evaluate(`new Promise((r) => { const i = document.querySelector("[data-lightbox-media] img"); i.complete ? r(true) : (i.onload = i.onerror = () => r(true)); })`);
  const lb = await evaluate(`(() => { const i = document.querySelector("[data-lightbox-media] img"); const y = scrollY; scrollBy(0, 400);
    return { currentSrc: i.currentSrc.split("/").pop(), naturalWidth: i.naturalWidth, objectFit: getComputedStyle(i).objectFit, scrollLocked: scrollY === y,
      htmlOverflow: getComputedStyle(document.documentElement).overflow, modal: document.querySelector("[data-lightbox]").matches(":modal"),
      animation: getComputedStyle(document.querySelector("[data-lightbox]")).animationName + " " + getComputedStyle(document.querySelector("[data-lightbox]")).animationDuration,
      tileImgBefore: document.querySelector('[data-tile="winter-driveway"] img').currentSrc.split("/").pop() }; })()`);
  const bigAfter = await evaluate(`performance.getEntriesByType("resource").map((e) => e.name.split("/").pop()).filter((n) => /kestrel-(patio|driveway)/.test(n))`);
  // Backdrop click: the top-left corner of the viewport is outside the dialog box.
  for (const type of ["mousePressed", "mouseReleased"]) await send("Input.dispatchMouseEvent", { type, x: 4, y: 4, button: "left", clickCount: 1 });
  await sleep(200);
  const afterBackdrop = await evaluate(`({ open: document.querySelector("[data-lightbox]").open, focus: document.activeElement.getAttribute("aria-label") })`);
  report.lightbox = { requestsBeforeOpen: bigBefore, requestsAfterOpen: bigAfter.filter((n) => !bigBefore.includes(n)), ...lb, afterBackdropClick: afterBackdrop };
  check(lb.naturalWidth > 860 && lb.scrollLocked && lb.modal && !afterBackdrop.open, "lightbox source/scroll lock/backdrop");

  // 8. Prompt 04b: seven projects
  const P = report.p04b;
  const sectionShot = async (file) => {
    await sleep(700);
    const clip = await evaluate(`(() => { const r = document.querySelector("#projects").getBoundingClientRect(); return { x: 0, y: Math.floor(r.top + scrollY), width: document.documentElement.clientWidth, height: Math.ceil(r.height) }; })()`);
    return save(file, (await send("Page.captureScreenshot", { format: "png", captureBeyondViewport: true, clip: { ...clip, scale: 1 } })).data);
  };
  const geometry = () => evaluate(`(() => {
    const shown = [...document.querySelectorAll("[data-tile], [data-tile-cta]")].filter((t) => !t.hidden && t.offsetHeight);
    const top = document.querySelector("[data-masonry]").getBoundingClientRect().top;
    const cols = {};
    for (const t of shown) { const b = t.getBoundingClientRect(); const k = Math.round(b.left); (cols[k] ??= []).push({ id: t.dataset.tile || "cta", h: Math.round(b.height), bottom: Math.round(b.bottom - top) }); }
    const bottoms = Object.values(cols).map((c) => Math.max(...c.map((x) => x.bottom)));
    const crops = [...document.querySelectorAll("[data-tile]")].filter((t) => !t.hidden).map((t) => { const i = t.querySelector("img"); const b = t.getBoundingClientRect();
      const box = b.width / b.height, img = i.naturalWidth / i.naturalHeight;
      return { id: t.dataset.tile, size: t.dataset.size, box: Math.round(b.width) + "x" + Math.round(b.height), boxAspect: +box.toFixed(2), imageAspect: +img.toFixed(2),
        objectFit: getComputedStyle(i).objectFit, objectPosition: getComputedStyle(i).objectPosition,
        shownWidthPct: Math.round(100 * Math.min(1, box / img)), shownHeightPct: Math.round(100 * Math.min(1, img / box)) }; });
    return { columns: Object.values(cols).map((c) => c.map((x) => x.id + " " + x.h).join(" + ")), bottoms, spread: Math.max(...bottoms) - Math.min(...bottoms), crops };
  })()`);
  const nSummer = projects.filter((p) => p.seasons.includes("summer")).length;   // prompt 04b said 3; the data has 2
  const states = [["default", ""], ["summer", "?gs=summer"], ["walls", "?gv=walls"], ["empty-winter-lawn", "?gs=winter&gv=lawn"]];
  for (const w of [390, 768, 1440]) {
    await viewport(VP[w]);
    for (const [name, q] of states) {
      await load(BASE + "/" + q, { allImages: true });
      await scrollTo("#projects");
      const st = await gstate();
      const g = await geometry();
      const file = await sectionShot(`gallery-${w}-04b-${name}.png`);
      P.captures.push({ width: w, state: name, query: q, shown: st.visible.length, count: st.count, empty: st.empty, emptyTitle: st.empty ? st.emptyTitle : undefined, file });
      if (name === "default") {
        P.balance.push({ width: w, columns: g.columns, bottoms: g.bottoms, spread: g.spread });
        if (w === 1440 || w === 390) P.crops.push({ width: w, tiles: g.crops });
        check(st.visible.length === projects.length && st.count === `${projects.length} sample projects`, `04b ${w}: all ${projects.length} shown`);
        check(g.spread <= (w >= 1200 ? 40 : 300), `04b ${w}: columns balanced (spread ${g.spread} px)`);
      }
      if (name === "summer") check(st.visible.length === nSummer, `04b ${w}: ?gs=summer shows ${nSummer} (from the data)`);
      if (name === "walls") check(st.visible.join() === "fall-wall", `04b ${w}: Retaining walls shows the wall`);
      if (name === "empty-winter-lawn") check(st.empty && st.visible.length === 0 && st.emptyTitle === "No winter lawn care projects yet", `04b ${w}: Winter + Lawn care empty state`);
    }
  }
  // The new tiles are cropped no harder than the existing five at the same width (cover, centred), and on desktop
  // they show at least 80% of each side of the photo. Subjects are checked by eye in the captures.
  const NEW = ["summer-lawn", "fall-wall"];
  for (const c of P.crops) {
    const old = c.tiles.filter((x) => !NEW.includes(x.id));
    const minW = Math.min(...old.map((x) => x.shownWidthPct)), minH = Math.min(...old.map((x) => x.shownHeightPct));
    for (const t of c.tiles.filter((x) => NEW.includes(x.id))) {
      check(t.objectFit === "cover" && t.shownWidthPct >= minW && t.shownHeightPct >= minH && (c.width < 1200 || (t.shownWidthPct >= 80 && t.shownHeightPct >= 80)),
        `04b crop ${c.width} ${t.id}: ${t.shownWidthPct}% x ${t.shownHeightPct}% (existing tiles at least ${minW}% x ${minH}%)`);
    }
  }
  // Lightbox of each new tile, then arrowing through everything shown (no filter, Summer, Retaining walls).
  await viewport(VP[1440]);
  const openTile = async (id) => {
    await evaluate(`document.querySelector('[data-tile="${id}"] [data-tile-open]').click(); true`);
    await evaluate(`new Promise((r) => { const i = document.querySelector("[data-lightbox-media] img"); i.complete ? r(true) : (i.onload = i.onerror = () => r(true)); })`);
    await sleep(300);
    return evaluate(`({ pos: document.querySelector("[data-lightbox-pos]").textContent, caption: document.querySelector("[data-lightbox-caption]").textContent,
      tags: [...document.querySelectorAll(".lightbox__tag")].map((t) => t.textContent.trim()), alt: document.querySelector("[data-lightbox-media] img").alt,
      img: document.querySelector("[data-lightbox-media] img").currentSrc.split("/").pop(), prevHidden: document.querySelector("[data-lightbox-prev]").hidden })`);
  };
  for (const id of ["summer-lawn", "fall-wall"]) {
    await load(BASE + "/", { allImages: true });
    const info = await openTile(id);
    const p = projects.find((x) => x.id === id);
    P.lightbox.push({ id, ...info, file: await shot(`gallery-1440-04b-lightbox-${id}.png`) });
    check(info.caption === p.caption && info.alt === p.alt && /sample/.test(info.caption), `04b lightbox ${id}`);
  }
  for (const [q, n] of [["", projects.length], ["?gs=summer", nSummer], ["?gv=walls", 1]]) {
    await load(BASE + "/" + q);
    const first = byColumn.find((p) => (!q.includes("gs=") || p.seasons.includes("summer")) && (!q.includes("gv=") || p.service === "retaining-walls"));
    const seen = [(await openTile(first.id))];
    for (let i = 0; i < n; i++) { await key("ArrowRight", "ArrowRight", 39); seen.push(await evaluate(`({ pos: document.querySelector("[data-lightbox-pos]").textContent, caption: document.querySelector("[data-lightbox-caption]").textContent })`)); }
    await key("Escape", "Escape", 27);
    const caps = seen.map((s) => s.caption);
    const unique = new Set(caps.slice(0, n));
    P.arrows.push({ filter: q || "(none)", expected: n, steps: seen.map((s) => `${s.pos}: ${s.caption}`), prevNextHidden: seen[0].prevHidden });
    check(unique.size === n && caps[n] === caps[0] && seen[0].pos === `Project 1 of ${n}` && (n > 1 || seen[0].prevHidden), `04b arrows ${q || "no filter"}: ${unique.size}/${n}, wraps`);
  }

  // 7. JS off + reduced motion
  await send("Emulation.setScriptExecutionDisabled", { value: true });
  for (const w of [390, 1440]) {
    await viewport(VP[w]);
    const loaded = cdp.once("Page.loadEventFired");
    await send("Page.navigate", { url: BASE + "/" });
    await loaded;
    await sleep(1200);
    const st = await evaluate(`(() => { const vis = (e) => !!(e.offsetWidth || e.offsetHeight);
      return { tilesShown: [...document.querySelectorAll("[data-tile]")].filter(vis).length, ctaTileShown: vis(document.querySelector("[data-tile-cta]")),
        filtersShown: vis(document.querySelector("[data-gallery-filters]")), countShown: vis(document.querySelector("[data-gallery-count]")),
        visibleButtons: [...document.querySelectorAll("#projects button")].filter(vis).length, htmlClass: document.documentElement.className }; })()`);
    await scrollTo("#projects");
    check(st.tilesShown == projects.length && (w < 1200 || st.ctaTileShown) && !st.filtersShown && !st.visibleButtons, `JS off ${w}`);
    report.jsOff.push({ width: w, ...st, file: await shot(`gallery-${w}-js-off.png`) });
  }
  await send("Emulation.setScriptExecutionDisabled", { value: false });
  await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
  await viewport(VP[1440]);
  await load(BASE + "/");
  await pick("data-gs", "winter");
  await pick("data-gs", "");
  const rmTiles = await evaluate(`[...document.querySelectorAll("[data-tile]")].map((t) => getComputedStyle(t).animationName).join(",")`);
  await evaluate(`document.querySelector('[data-tile="fall-cleanup"] [data-tile-open]').click(); true`);
  report.reducedMotion = { tileAnimations: rmTiles, dialogAnimation: await evaluate(`getComputedStyle(document.querySelector("[data-lightbox]")).animationName`), file: await shot("gallery-1440-reduced-motion-lightbox.png") };
  check(report.reducedMotion.dialogAnimation == "none" && !/tile-in/.test(rmTiles), "reduced motion");
  await send("Emulation.setEmulatedMedia", { features: [] });
} finally {
  report.failures ??= [];
  writeFileSync(join(OUT, `qa-gallery-${TAG}.json`), JSON.stringify(report, null, 2));
  cdp.close();
}

for (const c of report.captures) console.log(`capture ${c.width} ${c.state}${c.count ? ` -> "${c.count}"` : ""}${c.emptyTitle && c.empty ? ` / "${c.emptyTitle}"` : ""} ${c.file ?? ""}`);
console.log("\nCounts (season x service: expected / shown / count line):");
for (const c of report.counts) console.log(`  ${c.ok ? "ok  " : "FAIL"} ${c.season.padEnd(7)} ${c.service.padEnd(8)} ${c.expected} / ${c.shown}  "${c.countLine}"`);
console.log("\nURL:");
for (const u of report.url) console.log(`  ${u.step.padEnd(42)} -> url '${u.url}'  shown ${u.visible.length}  pressed [${u.pressed.join(", ")}]`);
console.log("\nLayout:");
for (const l of report.layout) console.log(`  ${l.width} ${l.phase}: CLS ${l.cls}${l.lcp ? `, LCP ${l.lcp.time} ms (${l.lcp.el})` : ""}${l.galleryMinHeight ? `, gallery min-height ${l.galleryMinHeight}` : ""}; shift entries ${l.shifts.length} (with recent input ${l.shifts.filter((s) => s.hadRecentInput).length})`);
console.log("\nKeyboard:");
for (const k of report.keyboard) console.log(`  ${k.key.padEnd(26)} focus ${k.focus}${k.dialog ? `  dialog ${k.dialog.open ? "open" : "closed"} "${k.dialog.pos}" ${k.dialog.caption}` : ""}`);
console.log("\nLive region text:");
for (const l of report.live) console.log(`  ${l.season}/${l.service}: "${l.live}"`);
console.log("\nLightbox:", JSON.stringify(report.lightbox));
console.log("JS off:", JSON.stringify(report.jsOff.map(({ file, ...r }) => r)));
console.log("Reduced motion:", JSON.stringify(report.reducedMotion));
console.log("\n04b captures:");
for (const c of report.p04b.captures) console.log(`  ${c.width} ${c.state.padEnd(18)} shown ${c.shown}  "${c.count}"${c.empty ? ` / "${c.emptyTitle}"` : ""}  ${c.file}`);
console.log("04b column balance (default):");
for (const b of report.p04b.balance) console.log(`  ${b.width}: bottoms ${b.bottoms.join(" / ")} (spread ${b.spread} px)  ${b.columns.join("  |  ")}`);
console.log("04b crops (tile box vs photo):");
for (const c of report.p04b.crops) for (const t of c.tiles) console.log(`  ${c.width} ${t.id.padEnd(16)} ${t.size.padEnd(5)} box ${t.box} (${t.boxAspect}) photo ${t.imageAspect} -> shows ${t.shownWidthPct}% wide x ${t.shownHeightPct}% high, ${t.objectFit} ${t.objectPosition}`);
console.log("04b lightbox:", JSON.stringify(report.p04b.lightbox.map(({ alt, ...r }) => r)));
for (const a2 of report.p04b.arrows) console.log(`04b arrows ${a2.filter}: ${a2.steps.join(" -> ")}`);
console.log(report.failures.length ? "\nFAILURES:\n  " + report.failures.join("\n  ") : "\nAll checks passed.");
process.exitCode = report.failures.length ? 1 : 0;
