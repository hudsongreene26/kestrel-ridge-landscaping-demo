// Season switcher QA (Prompt 03), with the site running (`npm run worker:dev`). Real device emulation via CDP.
//   1. Network: cold load (cache off) at 390 and 1440; image requests before the load event vs after idle.
//   2. Frames: Winter -> Summer crossfade at 390 and 1440 (animations paused at fixed times, hero clip).
//   3. Stills: all four states at 390 and 1440 (first viewport).
//   4. CLS on load and across Winter, Spring, Summer, Fall, Winter (programmatic clicks, so hadRecentInput never
//      masks a shift), plus the box of every hero element before/after each switch; LCP on load.
//   5. Reduced motion: instant swap (no running animations, new photo opaque at once).
//   6. ?season=summer, ?season=bogus: pressed chip, body data-season, quote season chip (Prompt 05: aria-pressed
//      button, was a radio), active photo, URL.
//   7. Keyboard: Tab to the chips, Enter and Space, focus stays and the ring shows. Screen-reader text per state.
// Output: PNGs + qa-season-<date>.json in the brief folder's qa/. Exit code 1 on CLS > 0, a moved element, an early
// image request, or a failed state check.
import { writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { launch, sleep } from "./lib/cdp.mjs";
import { runStamp } from "./lib/stamp.mjs";

const BASE = process.env.BASE_URL ?? "http://127.0.0.1:8787";
const OUT = process.env.QA_DIR ?? "../brief/qa";
const TAG = runStamp(); // one JSON per run (Prompt 04)
mkdirSync(OUT, { recursive: true });

const VP = { 390: { w: 390, h: 844, mobile: true }, 1440: { w: 1440, h: 900, mobile: false } };
const ORDER = ["spring", "summer", "fall", "winter"];
const report = { network: [], frames: [], stills: [], layout: [], reducedMotion: {}, query: [], keyboard: [], screenReader: [] };
const fail = (why) => { report.failures = [...(report.failures ?? []), why]; };

const cdp = await launch({ port: 9343 });
const { send, evaluate, viewport, load, screenshot, on } = cdp;
const save = (file, b64) => { writeFileSync(join(OUT, file), Buffer.from(b64, "base64")); return file; };
const heroClip = async () => evaluate(`(() => { const r = document.querySelector(".hero").getBoundingClientRect(); return { x: 0, y: Math.max(0, r.top + scrollY), width: innerWidth, height: Math.min(r.height, innerHeight - Math.max(0, r.top)) }; })()`);
const click = (s) => evaluate(`document.querySelector('[data-season-chips] [data-season="${s}"]').click(); true`);
const waitActive = (s) => evaluate(`(async () => { for (let i = 0; i < 100; i++) { if (document.querySelector('.hero__season.is-active')?.dataset.season === "${s}") return true; await new Promise(r => setTimeout(r, 30)); } return false; })()`);
const state = () => evaluate(`(() => { const a = document.querySelector(".hero__season.is-active"); return {
  pressed: [...document.querySelectorAll("[data-season-chips] [aria-pressed=true]")].map((b) => b.dataset.season),
  chipTags: [...document.querySelectorAll("[data-season-chips] [data-season]")].map((b) => b.tagName.toLowerCase()).join(","),
  body: document.body.dataset.season, card: document.querySelector("[data-season-card]").dataset.season,
  radio: document.querySelector('#quote [data-q-season][aria-pressed="true"]')?.dataset.qSeason,
  activePhoto: a?.dataset.season, alt: a?.querySelector("img")?.alt,
  exposedPhotos: [...document.querySelectorAll(".hero__season")].filter((l) => l.getAttribute("aria-hidden") !== "true").length,
  liveRegion: (() => { const n = document.querySelector(".season-card__now"); return n.querySelector(".t-eyebrow").textContent.trim() + " | " + n.querySelector("[data-season-text]").textContent.trim(); })(),
  cta: document.querySelector("[data-season-cta]").textContent.trim(), url: location.search }; })()`);

// Prompt 05: the quote form script loads lazily; this triggers its loader (as a focus would) and waits for it.
const quoteReady = () => evaluate(`new Promise((r) => { document.getElementById("quote").dispatchEvent(new Event("focusin")); const t = Date.now(); const f = () => document.querySelector("[data-quote-form]")?.dataset.ready ? r(true) : Date.now() - t > 8000 ? r(false) : setTimeout(f, 40); f(); })`);

try {
  await send("Network.enable");
  await send("Network.setCacheDisabled", { cacheDisabled: true });

  // 1. Network
  for (const w of [390, 1440]) {
    await viewport(VP[w]);
    const reqs = [];
    let loaded = false;
    const t0 = Date.now();
    const off = on((m) => {
      if (m.method === "Network.requestWillBeSent" && m.params.type === "Image" && /kestrel-/.test(m.params.request.url))
        reqs.push({ file: m.params.request.url.split("/").pop(), ms: Date.now() - t0, phase: loaded ? "after load (idle)" : "before load" });
      if (m.method === "Page.loadEventFired") loaded = true;
    });
    await load(BASE + "/");
    await sleep(4000); // idle callback fires (timeout 3 s)
    off();
    // Spring and Fall are also lazy gallery tiles below the fold; either way nothing but Winter may start before load.
    const heroEarly = await evaluate(`[...performance.getEntriesByType("resource")].filter((e) => /kestrel-(spring|summer|fall)/.test(e.name)).map((e) => ({ file: e.name.split("/").pop(), start: Math.round(e.startTime) }))`);
    const loadAt = await evaluate(`Math.round(performance.getEntriesByType("navigation")[0].loadEventStart)`);
    const heroSrcs = await evaluate(`[...document.querySelectorAll(".hero__season img")].map((i) => ({ season: i.closest(".hero__season").dataset.season, src: i.currentSrc.split("/").pop() }))`);
    const preLoadOthers = heroEarly.filter((e) => e.start < loadAt);
    if (preLoadOthers.length) fail(`${w}: non-winter season image requested before load`);
    report.network.push({ width: w, loadEventAt: loadAt, imageRequests: reqs, otherSeasonResourceTimings: heroEarly, heroSrcsAfterIdle: heroSrcs });
  }

  // 2. Frames Winter -> Summer
  for (const w of [390, 1440]) {
    await viewport(VP[w]);
    await load(BASE + "/");
    await sleep(3500); // idle preload done, so the frames show the transition, not a decode wait
    const clip = await heroClip();
    const files = [];
    for (const t of [0, 100, 200, 300, 400, 700, 1200]) {
      await load(BASE + "/");
      await sleep(3500);
      await evaluate(`(async () => { document.querySelector('[data-season-chips] [data-season="summer"]').click();
        for (let i = 0; i < 100 && !document.querySelector('.hero__season[data-season="summer"].is-active'); i++) await new Promise(r => setTimeout(r, 10));
        for (const a of document.getAnimations()) { a.pause(); a.currentTime = ${t}; } return true; })()`);
      await sleep(250); // let the compositor paint the paused frame (one capture at the exact end came out blank once)
      const op = await evaluate(`getComputedStyle(document.querySelector('.hero__season[data-season="summer"]')).opacity + " / scale " + getComputedStyle(document.querySelector('.hero__season[data-season="summer"] img')).transform`);
      files.push({ t, summerOpacityAndTransform: op, file: save(`season-${w}-frame-${String(t).padStart(4, "0")}ms.png`, await screenshot({ clip })) });
    }
    report.frames.push({ width: w, files });
  }

  // 3. Stills of the four states
  for (const w of [390, 1440]) {
    await viewport(VP[w]);
    await load(BASE + "/");
    await sleep(3500);
    for (const s of ["winter", "spring", "summer", "fall"]) {
      if (s !== "winter") { await click(s); await waitActive(s); await sleep(1400); }
      report.stills.push({ width: w, season: s, file: save(`season-${w}-${s}.png`, await screenshot()) });
    }
  }

  // 4. CLS + box positions across a full cycle; LCP on load
  const { identifier } = await send("Page.addScriptToEvaluateOnNewDocument", {
    source: `window.__cls = 0; window.__shifts = []; window.__lcp = null;
      new PerformanceObserver((l) => { for (const e of l.getEntries()) { window.__shifts.push({ value: e.value, recent: e.hadRecentInput, at: Math.round(e.startTime), sources: (e.sources || []).map((s) => s.node && (s.node.className || s.node.nodeName)) }); if (!e.hadRecentInput) window.__cls += e.value; } }).observe({ type: "layout-shift", buffered: true });
      new PerformanceObserver((l) => { const e = l.getEntries().at(-1); window.__lcp = { time: Math.round(e.startTime), el: e.element ? (e.element.tagName + " " + (e.element.currentSrc || "")).slice(0, 120) : null }; }).observe({ type: "largest-contentful-paint", buffered: true });`,
  });
  const boxes = () => evaluate(`Object.fromEntries([".hero__title", ".hero__lede", ".hero__photo", ".season-card", ".season-card__title", "[data-season-chips]", ".season-card__now .t-eyebrow", ".season-card__textbox", "[data-season-cta]", "#stats, .stats", "#services"].map((s) => { const e = document.querySelector(s); if (!e) return [s, null]; const r = e.getBoundingClientRect(); return [s, [Math.round(r.left), Math.round(r.top + scrollY), Math.round(r.width), Math.round(r.height)].join(",")]; }))`);
  for (const w of [390, 1440]) {
    await viewport(VP[w]);
    await load(BASE + "/");
    await sleep(1500);
    const onLoad = await evaluate(`({ cls: Math.round(window.__cls * 10000) / 10000, lcp: window.__lcp })`);
    await sleep(2500);
    const base = await boxes();
    const steps = [];
    for (const s of ["spring", "summer", "fall", "winter"]) {
      await click(s);
      await waitActive(s);
      await sleep(1500);
      const b = await boxes();
      const moved = Object.keys(base).filter((k) => k !== "[data-season-cta]" && b[k] !== base[k]).map((k) => `${k}: ${base[k]} -> ${b[k]}`);
      // The CTA's width follows its label on tablet/desktop (left/top fixed, nothing after it in the card).
      const ctaTopLeft = (v) => v && v.split(",").slice(0, 2).join(",");
      if (ctaTopLeft(b["[data-season-cta]"]) !== ctaTopLeft(base["[data-season-cta]"])) moved.push("CTA moved");
      if (moved.length) fail(`${w} ${s}: moved ${moved.join("; ")}`);
      steps.push({ season: s, moved, cta: b["[data-season-cta]"] });
    }
    const after = await evaluate(`({ cls: Math.round(window.__cls * 10000) / 10000, shifts: window.__shifts })`);
    if (onLoad.cls > 0 || after.cls > 0) fail(`${w}: CLS ${onLoad.cls} on load, ${after.cls} after cycle`);
    report.layout.push({ width: w, clsOnLoad: onLoad.cls, clsAfterCycle: after.cls, shifts: after.shifts, lcp: onLoad.lcp, baseBoxes: base, steps });
  }
  await send("Page.removeScriptToEvaluateOnNewDocument", { identifier });

  // 5. Reduced motion
  await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
  await viewport(VP[1440]);
  await load(BASE + "/");
  await sleep(3500);
  report.reducedMotion = await evaluate(`(async () => { document.querySelector('[data-season-chips] [data-season="fall"]').click();
    for (let i = 0; i < 100 && !document.querySelector('.hero__season[data-season="fall"].is-active'); i++) await new Promise(r => setTimeout(r, 5));
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
    const l = document.querySelector('.hero__season[data-season="fall"]');
    return { runningAnimations: document.getAnimations().map((a) => a.constructor.name + " " + (a.animationName || a.transitionProperty) + " " + a.effect.getTiming().duration),
      fallOpacityTwoFramesLater: getComputedStyle(l).opacity, fallImgTransform: getComputedStyle(l.querySelector("img")).transform,
      winterOpacity: getComputedStyle(document.querySelector('.hero__season[data-season="winter"]')).opacity }; })()`);
  report.reducedMotion.file = save("season-1440-reduced-motion-fall.png", await screenshot());
  if (report.reducedMotion.fallOpacityTwoFramesLater !== "1") fail("reduced motion: fall not opaque at once");
  await send("Emulation.setEmulatedMedia", { features: [] });

  // 6. ?season=
  for (const q of ["summer", "bogus", "SUMMER", ""]) {
    for (const w of [390, 1440]) {
      await viewport(VP[w]);
      await load(BASE + "/" + (q ? `?season=${q}` : ""));
      await sleep(800);
      await quoteReady();
      const st = await state();
      const want = q === "summer" ? "summer" : "winter";
      const ok = st.pressed.join() === want && st.body === want && st.radio === want && st.activePhoto === want && st.exposedPhotos === 1;
      if (!ok) fail(`?season=${q} at ${w}: ${JSON.stringify(st)}`);
      const file = q === "summer" || q === "bogus" ? save(`season-${w}-query-${q}.png`, await screenshot()) : undefined;
      report.query.push({ query: q || "(none)", width: w, ok, ...st, file });
    }
  }
  // One-way rule: a quote season chip change leaves the hero alone.
  await load(BASE + "/");
  await quoteReady();
  report.oneWay = await evaluate(`(() => { const r = document.querySelector('#quote [data-q-season="fall"]'); r.click(); return { radio: document.querySelector('#quote [data-q-season][aria-pressed="true"]').dataset.qSeason, hero: document.querySelector("[data-season-card]").dataset.season, body: document.body.dataset.season }; })()`);
  if (report.oneWay.hero !== "winter" || report.oneWay.radio !== "fall") fail("quote season chip changed the hero (or did not select)");

  // 7. Keyboard + screen-reader text
  await viewport(VP[1440]);
  await load(BASE + "/");
  await evaluate(`document.querySelector("#season-card-title").setAttribute("tabindex", "-1"); document.querySelector("#season-card-title").focus(); true`);
  const key = async (k, code, vk) => {
    await send("Input.dispatchKeyEvent", { type: "keyDown", key: k, code, windowsVirtualKeyCode: vk, text: k === " " ? " " : k === "Enter" ? "\r" : undefined });
    await send("Input.dispatchKeyEvent", { type: "keyUp", key: k, code, windowsVirtualKeyCode: vk });
  };
  const focusInfo = () => evaluate(`(() => { const a = document.activeElement; const cs = getComputedStyle(a); return { tag: a.tagName.toLowerCase(), season: a.dataset.season, pressed: a.getAttribute("aria-pressed"), focusVisible: a.matches(":focus-visible"), outline: cs.outlineStyle + " " + cs.outlineWidth + " " + cs.outlineColor }; })()`);
  for (const [k, code, vk, label] of [["Tab", "Tab", 9, "Tab"], ["Enter", "Enter", 13, "Enter"], ["Tab", "Tab", 9, "Tab"], [" ", "Space", 32, "Space"], ["Tab", "Tab", 9, "Tab"], ["Enter", "Enter", 13, "Enter"], ["Tab", "Tab", 9, "Tab"], [" ", "Space", 32, "Space"]]) {
    await key(k, code, vk);
    await sleep(label === "Tab" ? 50 : 700);
    report.keyboard.push({ key: label, ...(await focusInfo()), state: (await state()).pressed.join() });
  }
  const lastKb = report.keyboard.at(-1);
  if (!(lastKb.tag === "button" && lastKb.season === "winter" && lastKb.pressed === "true" && lastKb.focusVisible)) fail("keyboard pass");

  await load(BASE + "/");
  await sleep(3500);
  for (const s of ["winter", "spring", "summer", "fall"]) {
    if (s !== "winter") { await click(s); await waitActive(s); await sleep(300); }
    const st = await state();
    report.screenReader.push({ season: s, alt: st.alt, liveRegion: st.liveRegion, cta: st.cta, exposedPhotos: st.exposedPhotos, chipTags: st.chipTags });
  }
} finally {
  writeFileSync(join(OUT, `qa-season-${TAG}.json`), JSON.stringify(report, null, 2));
  cdp.close();
}

for (const n of report.network) {
  console.log(`Network ${n.width} (load event at ${n.loadEventAt} ms):`);
  for (const r of n.imageRequests) console.log(`  ${String(r.ms).padStart(5)} ms  ${r.phase.padEnd(17)} ${r.file}`);
}
for (const l of report.layout) console.log(`${l.width}: CLS on load ${l.clsOnLoad}, after full cycle ${l.clsAfterCycle}, shift entries ${l.shifts.length}; LCP ${l.lcp?.time} ms (${l.lcp?.el}); moved: ${l.steps.map((s) => s.moved.length).join("/")}`);
console.log("Frames:", report.frames.map((f) => `${f.width}: ` + f.files.map((x) => `${x.t}ms ${x.summerOpacityAndTransform}`).join(" | ")).join("\n  "));
console.log("Reduced motion:", JSON.stringify(report.reducedMotion));
for (const q of report.query) console.log(`?season=${q.query} @${q.width}: ${q.ok ? "ok" : "FAIL"} pressed ${q.pressed} body ${q.body} radio ${q.radio} photo ${q.activePhoto} url '${q.url}'`);
console.log("One way:", JSON.stringify(report.oneWay));
for (const k of report.keyboard) console.log(`  ${k.key.padEnd(6)} -> ${k.tag} ${k.season} pressed=${k.pressed} focus-visible=${k.focusVisible} (${k.outline}) selected=${k.state}`);
for (const s of report.screenReader) console.log(`SR ${s.season}: alt "${s.alt}" | live "${s.liveRegion}" | CTA "${s.cta}" | exposed photos ${s.exposedPhotos} | chips ${s.chipTags}`);
console.log(report.failures ? "FAILURES:\n  " + report.failures.join("\n  ") : "All checks passed.");
process.exitCode = report.failures ? 1 : 0;
