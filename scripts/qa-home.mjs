// Home QA (Prompt 02, season switcher checks added in Prompt 03), with the site running (`npm run worker:dev`). Real device emulation via CDP.
//   1. Full-page + first-viewport captures of / at 390, 768, 1440; scrollWidth vs innerWidth.
//   2. JavaScript-off captures at 390 and 1440; reduced-motion capture at 1440.
//   3. CLS (layout-shift entries, buffered) and LCP (element + time) at 390 and 1440, cold load, cache disabled.
//   4. Link check: every <a href> on / and /privacy/ (in-page anchors must hit an id; internal paths must be 200).
//   5. Keyboard pass: Tab order at 1440 and at 390 (menu opened), as role/name list.
//   Prompt 03: the hero image checked is the ACTIVE season layer; at load exactly one hero <img> may exist (the other
//   seasons sit in <template>s until idle), and with JS off the season chips must still be links to #services.
//   The full switcher pass (network, frames, CLS across a cycle, ?season=, keyboard) is `npm run qa:season`.
// Output: PNGs + qa-home-<date>.json in the brief folder's qa/. Exit code 1 on overflow, CLS > 0, or broken links.
import { writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { launch, sleep } from "./lib/cdp.mjs";
import { runStamp } from "./lib/stamp.mjs";

const BASE = process.env.BASE_URL ?? "http://127.0.0.1:8787";
const OUT = process.env.QA_DIR ?? "../brief/qa";
const TAG = runStamp(); // one JSON per run (Prompt 04)
mkdirSync(OUT, { recursive: true });

const VP = {
  390: { w: 390, h: 844, mobile: true },
  768: { w: 768, h: 1024, mobile: false },
  1440: { w: 1440, h: 900, mobile: false },
};
const report = { captures: [], perf: [], links: [], keyboard: {} };
let failed = false;

const cdp = await launch({ port: 9341 });
const { send, evaluate, viewport, load, screenshot } = cdp;
const save = (file, b64) => { writeFileSync(join(OUT, file), Buffer.from(b64, "base64")); return file; };
const widths = () => evaluate(`({ scrollWidth: document.documentElement.scrollWidth, innerWidth: innerWidth, height: document.documentElement.scrollHeight })`);

try {
  await send("Network.enable");
  await send("Network.setCacheDisabled", { cacheDisabled: true });

  // 1. Captures
  for (const w of [390, 768, 1440]) {
    await viewport(VP[w]);
    await load(BASE + "/", { allImages: true });
    const m = await widths();
    const files = [save(`home-${w}-viewport.png`, await screenshot()), save(`home-${w}.png`, await screenshot({ fullPage: true }))];
    if (m.scrollWidth > w || m.innerWidth > w) failed = true;
    report.captures.push({ page: "/", width: w, ...m, files });
  }
  await viewport(VP[390]);
  await load(BASE + "/privacy/");
  report.captures.push({ page: "/privacy/", width: 390, ...(await widths()), files: [save("privacy-390.png", await screenshot({ fullPage: true }))] });

  // 2. JS off, reduced motion
  // JS off: page evaluation is blocked too, so wait on the load event and read sizes from layout metrics.
  // (Chrome loads loading="lazy" images eagerly when scripting is disabled.)
  await send("Emulation.setScriptExecutionDisabled", { value: true });
  for (const w of [390, 1440]) {
    await viewport(VP[w]);
    const loaded = cdp.once("Page.loadEventFired");
    await send("Page.navigate", { url: BASE + "/" });
    await loaded;
    await sleep(1500);
    const { cssContentSize, cssLayoutViewport } = await send("Page.getLayoutMetrics");
    const m = { scrollWidth: Math.round(cssContentSize.width), innerWidth: cssLayoutViewport.clientWidth, height: Math.round(cssContentSize.height) };
    if (m.scrollWidth > w) failed = true;
    // Runtime.evaluate still works with page scripting disabled (it is DevTools, not page script).
    const chips = await evaluate(`[...document.querySelectorAll("[data-season-chips] [data-season]")].map((c) => c.tagName.toLowerCase() + (c.getAttribute("href") ? " " + c.getAttribute("href") : "") + (c.getAttribute("aria-current") ? " current" : "")).join(", ")`).catch((e) => "n/a: " + e.message);
    const heroImgs = await evaluate(`document.querySelectorAll(".hero img").length`).catch(() => null);
    if (heroImgs !== null && heroImgs !== 1) failed = true;
    report.captures.push({ page: "/ (JS off)", width: w, ...m, seasonChips: chips, heroImgs, files: [save(`home-${w}-js-off.png`, await screenshot({ fullPage: true }))] });
  }
  await send("Emulation.setScriptExecutionDisabled", { value: false });
  await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
  await viewport(VP[1440]);
  await load(BASE + "/", { allImages: true });
  report.captures.push({ page: "/ (reduced motion)", width: 1440, ...(await widths()), files: [save("home-1440-reduced-motion.png", await screenshot({ fullPage: true }))] });
  await send("Emulation.setEmulatedMedia", { features: [] });

  // 3. CLS and LCP (observers registered before any page script via addScriptToEvaluateOnNewDocument)
  const { identifier } = await send("Page.addScriptToEvaluateOnNewDocument", {
    source: `window.__cls = 0; window.__shifts = []; window.__lcp = null;
      new PerformanceObserver((l) => { for (const e of l.getEntries()) if (!e.hadRecentInput) { window.__cls += e.value; window.__shifts.push({ value: e.value, sources: (e.sources || []).map((s) => s.node && (s.node.className || s.node.nodeName)) }); } }).observe({ type: "layout-shift", buffered: true });
      document.addEventListener("DOMContentLoaded", () => { window.__heroImgsAtLoad = document.querySelectorAll(".hero img").length; });
      new PerformanceObserver((l) => { const e = l.getEntries().at(-1); window.__lcp = { time: Math.round(e.startTime), size: e.size, el: e.element ? (e.element.tagName + " " + (e.element.currentSrc || e.element.className || "")).slice(0, 140) : null }; }).observe({ type: "largest-contentful-paint", buffered: true });`,
  });
  for (const w of [390, 1440]) {
    await viewport(VP[w]);
    await load(BASE + "/");
    await sleep(1500);
    // Scroll to the bottom and back so lazy images below the fold load (they must not shift layout either).
    await evaluate(`(async () => { for (let y = 0; y < document.documentElement.scrollHeight; y += 500) { scrollTo(0, y); await new Promise(r => setTimeout(r, 60)); } scrollTo(0, 0); await new Promise(r => setTimeout(r, 400)); return true; })()`);
    const p = await evaluate(`({ cls: Math.round(window.__cls * 10000) / 10000, shifts: window.__shifts, lcp: window.__lcp,
      heroImgsAtLoad: window.__heroImgsAtLoad,
      heroImg: (() => { const i = document.querySelector(".hero__season.is-active img"); return i && { currentSrc: i.currentSrc.split("/").pop(), width: i.getAttribute("width"), height: i.getAttribute("height"), loading: i.loading, fetchpriority: i.getAttribute("fetchpriority") }; })() })`);
    if (p.cls > 0 || p.heroImgsAtLoad !== 1) failed = true;
    report.perf.push({ width: w, ...p });
  }
  await send("Page.removeScriptToEvaluateOnNewDocument", { identifier });

  // 4. Links
  for (const page of ["/", "/privacy/"]) {
    await viewport(VP[1440]);
    await load(BASE + page);
    const links = await evaluate(`[...document.querySelectorAll("a[href]")].map((a) => ({ href: a.getAttribute("href"), text: (a.textContent || a.getAttribute("aria-label") || "").trim().replace(/\\s+/g, " ").slice(0, 40) }))`);
    const seen = new Set();
    for (const l of links) {
      if (seen.has(l.href)) continue;
      seen.add(l.href);
      let ok = true, detail = "";
      if (l.href.startsWith("tel:")) detail = "tel link";
      else {
        const url = new URL(l.href, BASE + page);
        if (url.origin !== new URL(BASE).origin) { ok = false; detail = "external"; }
        else {
          const res = await fetch(url.origin + url.pathname, { redirect: "manual" });
          detail = `HTTP ${res.status}`;
          ok = res.status === 200;
          if (url.hash) {
            await load(url.origin + url.pathname);
            const hit = await evaluate(`!!document.getElementById(${JSON.stringify(decodeURIComponent(url.hash.slice(1)))})`);
            detail += hit ? `, ${url.hash} found` : `, ${url.hash} MISSING`;
            ok = ok && hit;
            await load(BASE + page);
          }
        }
      }
      if (!ok) failed = true;
      report.links.push({ page, href: l.href, text: l.text, ok, detail });
    }
  }

  // 5. Keyboard: Tab order
  const tabOrder = async (count) => {
    const order = [];
    for (let i = 0; i < count; i++) {
      await send("Input.dispatchKeyEvent", { type: "keyDown", key: "Tab", code: "Tab", windowsVirtualKeyCode: 9 });
      await send("Input.dispatchKeyEvent", { type: "keyUp", key: "Tab", code: "Tab", windowsVirtualKeyCode: 9 });
      order.push(await evaluate(`(() => { const a = document.activeElement; if (!a || a === document.body) return "(body)";
        const name = (a.getAttribute("aria-label") || a.textContent || a.value || a.name || "").trim().replace(/\\s+/g, " ").slice(0, 38);
        const sec = a.closest("section, header, footer, nav, form")?.id || a.closest("header,footer")?.tagName.toLowerCase() || "";
        const ring = getComputedStyle(a).outlineStyle !== "none" || getComputedStyle(a).boxShadow !== "none" || a.closest(".chip--input, .check__row") !== null;
        return a.tagName.toLowerCase() + (a.type ? "[" + a.type + "]" : "") + " '" + name + "'" + (sec ? " @" + sec : "") + (ring ? "" : " (NO VISIBLE FOCUS?)"); })()`));
    }
    return order;
  };
  await viewport(VP[1440]);
  await load(BASE + "/");
  report.keyboard.desktop = await tabOrder(40);
  await viewport(VP[390]);
  await load(BASE + "/");
  await evaluate(`document.querySelector("[data-menu-toggle]").click(); true`);
  await evaluate(`document.querySelector("[data-menu-toggle]").focus(); true`);
  report.keyboard.phoneMenuOpen = await tabOrder(8);
} finally {
  writeFileSync(join(OUT, `qa-home-${TAG}.json`), JSON.stringify(report, null, 2));
  cdp.close();
}

for (const c of report.captures) console.log(`${String(c.width).padEnd(5)} ${c.page.padEnd(20)} scrollWidth/innerWidth ${c.scrollWidth}/${c.innerWidth}  height ${c.height}${c.seasonChips ? `  chips: ${c.seasonChips}; hero imgs ${c.heroImgs}` : ""}`);
for (const p of report.perf) console.log(`${p.width}: hero imgs at DOMContentLoaded ${p.heroImgsAtLoad}  CLS ${p.cls}  LCP ${p.lcp?.time} ms (${p.lcp?.el})  hero img ${JSON.stringify(p.heroImg)}`);
const bad = report.links.filter((l) => !l.ok);
console.log(`Links checked: ${report.links.length}, broken: ${bad.length}`);
for (const l of report.links) console.log(`  ${l.ok ? "ok  " : "FAIL"} ${l.page.padEnd(10)} ${l.href.padEnd(22)} ${l.detail}`);
console.log("Tab order 1440:\n  " + report.keyboard.desktop?.join("\n  "));
console.log("Tab order 390 (menu open):\n  " + report.keyboard.phoneMenuOpen?.join("\n  "));
process.exitCode = failed ? 1 : 0;
