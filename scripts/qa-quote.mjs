// Quote form QA (Prompt 05), with the site running (`npm run worker:dev`). Real device emulation via CDP.
//   1. Behaviour checks (pass/fail): step 1 blocks (no season, no service), season swap clears services and announces,
//      hero preselect + one-way carry-over, town required + blur re-validation, notes limit, photo type / size /
//      count rejections with exact copy, Remove focus, step 3 errors (email, short phone, phone needed, consent),
//      summary count, valid path, Back keeps answers, a mocked 500 -> server-error with answers intact,
//      Try again, double press, 15 s timeout, bad JSON, mocked 200 / 422 / 429, the four ?demo= states,
//      nothing stored (localStorage, sessionStorage, cookies, URL).
//   2. Keyboard-only run through all three steps; accessibility tree for step 3 with errors and for success.
//   3. Captures at 390 and 1440 of every state, saved as quote-<width>-<state>.png.
//   4. CLS over a full scroll (cold load) and across step changes with trusted clicks; card and page height per step.
//   5. JS off (fallback text + tel link) and reduced motion; scrollWidth at 390/768/1440; computed-colour contrast;
//      console errors; built HTML (noindex, one H1, no third-party URLs); first-screen bytes.
// Output: PNGs + qa-quote-<run stamp>.json in the brief folder's qa/. Exit code 1 on any failed check.
// Env: BASE_URL (default http://127.0.0.1:8787). QA_FIRST_SCREEN_ONLY=1 measures only first-screen bytes (used to
// measure the previous commit's build for the before/after number).
import { writeFileSync, mkdirSync, readFileSync, copyFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { launch, sleep } from "./lib/cdp.mjs";
import { runStamp } from "./lib/stamp.mjs";

const BASE = process.env.BASE_URL ?? "http://127.0.0.1:8787";
const OUT = process.env.QA_DIR ?? "../brief/qa";
const TAG = runStamp();
mkdirSync(OUT, { recursive: true });
const Q = JSON.parse(readFileSync(new URL("../src/config/quote.config.json", import.meta.url), "utf8"));

const VP = { 390: { w: 390, h: 844, mobile: true }, 768: { w: 768, h: 1024, mobile: true }, 1440: { w: 1440, h: 900, mobile: false } };
const report = { checks: [], keyboard: [], ax: {}, captures: [], layout: [], jsOff: [], reducedMotion: {}, widths: [], contrast: [], console: [], build: {}, firstScreen: {} };
const check = (ok, name, detail) => { report.checks.push({ ok: !!ok, name, ...(detail !== undefined ? { detail } : {}) }); return ok; };

// ---------- test files ----------
const FIX = join(tmpdir(), "kestrel-quote-fixtures");
mkdirSync(FIX, { recursive: true });
const img = new URL("../src/assets/images/kestrel-tools.jpg", import.meta.url);
for (let i = 1; i <= 6; i++) copyFileSync(img, join(FIX, `yard-${i}.jpg`));
writeFileSync(join(FIX, "notes.txt"), "not a photo");
if (!existsSync(join(FIX, "huge.jpg"))) writeFileSync(join(FIX, "huge.jpg"), Buffer.alloc(9 * 1024 * 1024, 1));
const F = (n) => join(FIX, n).replaceAll("\\", "/");

const cdp = await launch({ port: 9351 });
const { send, evaluate, viewport, load, screenshot, on } = cdp;
const save = (file, b64) => { writeFileSync(join(OUT, file), Buffer.from(b64, "base64")); return file; };
const js = (v) => JSON.stringify(v);

// Console errors and exceptions over the whole run.
on((m) => {
  if (m.method === "Runtime.exceptionThrown") report.console.push({ type: "exception", text: m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text });
  if (m.method === "Runtime.consoleAPICalled" && m.params.type === "error") report.console.push({ type: "console.error", text: m.params.args.map((a) => a.value ?? a.description).join(" ") });
  if (m.method === "Log.entryAdded" && m.params.entry.level === "error") report.console.push({ type: `log:${m.params.entry.source}`, text: m.params.entry.text, url: m.params.entry.url });
});

// ---------- /api/quote mocking (Fetch domain) ----------
let mock = { mode: "pass" }; // pass | json {status, body, delay} | raw {status, text} | hang
let apiRequests = 0;
let lastPost = null;
on(async (m) => {
  if (m.method !== "Fetch.requestPaused") return;
  const { requestId, request } = m.params;
  apiRequests++;
  lastPost = { method: request.method, contentType: request.headers["Content-Type"] || request.headers["content-type"] || "" };
  const cur = mock;
  try {
    if (cur.mode === "pass") return await send("Fetch.continueRequest", { requestId });
    if (cur.mode === "hang") return;
    if (cur.delay) await sleep(cur.delay);
    const text = cur.mode === "raw" ? cur.text : JSON.stringify(cur.body);
    await send("Fetch.fulfillRequest", { requestId, responseCode: cur.status, responseHeaders: [{ name: "Content-Type", value: cur.mode === "raw" ? "text/html" : "application/json" }], body: Buffer.from(text).toString("base64") });
  } catch {}
});

// ---------- page helpers ----------
const ready = () => evaluate(`new Promise((r) => { const t = Date.now(); const f = () => document.querySelector("[data-quote-form]")?.dataset.ready ? r(true) : Date.now() - t > 8000 ? r(false) : setTimeout(f, 40); f(); })`);
const open = async (path = "/", w = 1440) => {
  await viewport(VP[w]);
  await load(BASE + path);
  await evaluate(`document.getElementById("quote").scrollIntoView({ behavior: "instant" }); true`);
  return ready();
};
const click = (sel) => evaluate(`(() => { const e = document.querySelector(${js(sel)}); if (!e) throw new Error("no " + ${js(sel)}); e.click(); return true; })()`).then(() => sleep(80));
const panelBtn = (panel, attr) => `[data-panel="${panel}"] [${attr}]`;
const focusEl = (sel) => evaluate(`document.querySelector(${js(sel)}).focus(); true`);
const typeInto = async (sel, text, { clear = true } = {}) => {
  await evaluate(`(() => { const e = document.querySelector(${js(sel)}); e.focus(); ${clear ? "e.value = '';" : ""} return true; })()`);
  await send("Input.insertText", { text });
};
const blur = () => evaluate(`document.activeElement && document.activeElement.blur(); true`).then(() => sleep(60));
const files = async (paths) => {
  const { root } = await send("DOM.getDocument", { depth: 0 });
  const { nodeId } = await send("DOM.querySelector", { nodeId: root.nodeId, selector: "#q-photos" });
  await send("DOM.setFileInputFiles", { nodeId, files: paths.map(F) });
  await sleep(150);
};
const S = () => evaluate(`(() => {
  const f = document.querySelector("[data-quote-form]");
  const act = f.querySelector(".quote-panel.is-active");
  const a = document.activeElement;
  const vis = (e) => e && !e.hidden && !!(e.offsetWidth || e.offsetHeight);
  return {
    panel: act.dataset.panel,
    inertOthers: [...f.querySelectorAll(".quote-panel:not(.is-active)")].every((p) => p.inert),
    stepLabel: act.querySelector(".progress__label")?.textContent.trim() ?? null,
    bars: [...act.querySelectorAll(".progress__seg.is-done")].length,
    summary: [...f.querySelectorAll(".quote-panel__summary")].filter(vis).map((s) => s.textContent.trim()).join(" | "),
    errors: Object.fromEntries([...f.querySelectorAll(".field__error")].filter((e) => !e.hidden && e.textContent.trim()).map((e) => [e.id, e.textContent.trim()])),
    invalid: [...f.querySelectorAll("[aria-invalid=true]")].map((e) => e.id),
    season: f.querySelector("[data-q-season][aria-pressed=true]")?.dataset.qSeason ?? null,
    services: [...f.querySelectorAll("[data-q-service][aria-pressed=true]")].map((c) => c.dataset.qService),
    serviceGroup: f.querySelector("[data-services-for]:not([hidden])")?.dataset.servicesFor,
    serviceLabels: [...f.querySelectorAll("[data-services-for]:not([hidden]) [data-q-service]")].map((c) => c.textContent.trim()),
    sizeLabel: f.querySelector('label[for="q-size"]').textContent.trim(),
    sizePlaceholder: f.querySelector("#q-size").placeholder,
    values: { size: q("#q-size"), town: q("#q-town"), notes: q("#q-notes"), name: q("#q-name"), email: q("#q-email"), phone: q("#q-phone") },
    notesLength: f.querySelector("#q-notes").value.length,
    contact: f.querySelector('input[name="contactMethod"]:checked')?.value,
    consent: f.querySelector("#q-consent").checked,
    photos: [...f.querySelectorAll(".upload__item")].map((li) => [...li.children].map((c) => c.textContent.trim()).join(" ")),
    focus: a === document.body ? "(body)" : (a.id ? "#" + a.id : a.tagName.toLowerCase()) + " '" + (a.getAttribute("aria-label") || a.textContent || a.value || "").trim().replace(/\\s+/g, " ").slice(0, 40) + "'",
    send: f.querySelector("[data-q-send]").textContent.trim(),
    sendAriaDisabled: f.querySelector("[data-q-send]").getAttribute("aria-disabled"),
    step3Disabled: [...f.querySelectorAll('[data-panel="3"] input')].every((i) => i.disabled),
    live: f.querySelector("[data-q-live]").textContent,
    success: { thanks: f.querySelector("[data-q-thanks]").textContent, summary: f.querySelector("[data-q-summary]").textContent, photos: vis(f.querySelector("[data-q-photo-count]")) ? f.querySelector("[data-q-photo-count]").textContent : "(hidden)", ref: f.querySelector("[data-q-reference]").textContent },
    heroSeason: document.querySelector("[data-season-card]")?.dataset.season, bodySeason: document.body.dataset.season,
  };
  function q(s) { return f.querySelector(s).value; }
})()`);

// Fill a valid form and stop on step 3.
const fillValid = async ({ photos = 1 } = {}) => {
  await click('[data-q-service="seasonal-contract"]');
  await click(panelBtn(1, "data-q-next"));
  await typeInto("#q-town", "Mankato");
  await typeInto("#q-notes", "Long driveway, two steps");
  if (photos) await files(Array.from({ length: photos }, (_, i) => `yard-${i + 1}.jpg`));
  await click(panelBtn(2, "data-q-next"));
  await typeInto("#q-name", "Jordan Lee");
  await typeInto("#q-email", "jordan@example.com");
  await click("#q-consent");
};

try {
  await send("Network.enable");
  await send("Log.enable");

  // ---------- first-screen bytes (cold, 1440 and 390, no scroll) ----------
  const firstScreen = async (w) => {
    await send("Network.setCacheDisabled", { cacheDisabled: true });
    const got = new Map();
    const off = on((m) => {
      if (m.method === "Network.responseReceived") got.set(m.params.requestId, { url: m.params.response.url, type: m.params.type, bytes: 0 });
      if (m.method === "Network.loadingFinished" && got.has(m.params.requestId)) got.get(m.params.requestId).bytes = m.params.encodedDataLength;
    });
    await viewport(VP[w]);
    await load(BASE + "/");
    await sleep(2500);
    off();
    await send("Network.setCacheDisabled", { cacheDisabled: false });
    const list = [...got.values()];
    const sum = (f) => list.filter(f).reduce((a, r) => a + r.bytes, 0);
    return { total: sum(() => true), scripts: sum((r) => r.type === "Script"), scriptFiles: list.filter((r) => r.type === "Script").map((r) => `${r.url.split("/").pop()} ${r.bytes}`), requests: list.length };
  };
  report.firstScreen = { 1440: await firstScreen(1440), 390: await firstScreen(390) };
  if (process.env.QA_FIRST_SCREEN_ONLY) throw "first-screen-only";
  check(!report.firstScreen[1440].scriptFiles.some((s) => /^quote\./.test(s)), "quote.js not loaded on the first screen (1440)", report.firstScreen[1440].scriptFiles);
  check(!report.firstScreen[390].scriptFiles.some((s) => /^quote\./.test(s)), "quote.js not loaded on the first screen (390)", report.firstScreen[390].scriptFiles);

  await send("Fetch.enable", { patterns: [{ urlPattern: "*/api/quote*", requestStage: "Request" }] });

  // ---------- 1. behaviour ----------
  // No service blocks Continue.
  await open();
  await click(panelBtn(1, "data-q-next"));
  let s = await S();
  check(s.panel === "1" && s.errors["q-services-error"] === "Choose at least one service." && s.summary === "Please fix 1 thing below to send your request." && s.focus.includes("One-time plow"), "no service blocks Continue (error, summary, focus first chip)", s);
  await click('[data-q-service="ice-salt"]');
  s = await S();
  check(!s.errors["q-services-error"] && !s.summary, "choosing a service clears the error and the summary", s);

  // No season blocks Continue (the UI never lets the last season be un-pressed, so the state is forced).
  await evaluate(`document.querySelectorAll("[data-q-season]").forEach((c) => c.setAttribute("aria-pressed", "false")); true`);
  await click(panelBtn(1, "data-q-next"));
  s = await S();
  check(s.panel === "1" && s.errors["q-season-error"] === "Choose a season." && s.focus.includes("Spring"), "no season blocks Continue (forced state)", s);

  // Season change swaps chips, clears services, announces.
  await open();
  await click('[data-q-service="one-time-plow"]');
  await click('[data-q-season="spring"]');
  await sleep(100);
  s = await S();
  const springLabels = Q.seasons.find((x) => x.key === "spring").services.map((x) => x.label);
  check(s.season === "spring" && s.serviceGroup === "spring" && s.services.length === 0 && js(s.serviceLabels) === js(springLabels) && s.live === "Services updated for Spring" && s.sizeLabel === "Yard size (optional)" && s.sizePlaceholder === "About a quarter acre", "season change swaps chips, clears services, announces, relabels size", s);
  await click('[data-q-season="winter"]');
  s = await S();
  check(s.sizeLabel === "Driveway length (optional)" && s.sizePlaceholder === "About 60 feet" && s.heroSeason === "winter", "back to Winter: driveway label; hero untouched", s);

  // Hero preselect and one-way carry-over.
  await open("/?season=summer");
  s = await S();
  check(s.season === "summer" && s.serviceGroup === "summer", "?season=summer pre-selects Summer in the form", s);
  await open();
  await click('[data-season-chips] [data-season="fall"]');
  s = await S();
  check(s.season === "fall" && s.bodySeason === "fall", "hero chip Fall carries over to the form", s);
  await click('[data-q-season="spring"]');
  s = await S();
  check(s.season === "spring" && s.heroSeason === "fall" && s.bodySeason === "fall", "form season change leaves the hero alone (one way)", s);
  await click('[data-q-service="planting"]');
  await click('[data-season-chips] [data-season="summer"]');
  s = await S();
  check(s.season === "spring" && js(s.services) === js(["planting"]), "hero change after a service is chosen keeps the form's answers", s);

  // Step 2: town required, blur re-validation, notes limit.
  await open();
  await click('[data-q-service="seasonal-contract"]');
  await click(panelBtn(1, "data-q-next"));
  s = await S();
  check(s.panel === "2" && s.focus.startsWith("#q-step2-title") && s.stepLabel === "Step 2 of 3" && s.bars === 2 && s.inertOthers, "Continue -> step 2, heading focused, label and bars updated", s);
  await click(panelBtn(2, "data-q-next"));
  s = await S();
  check(s.panel === "2" && s.errors["q-town-error"] === "Enter your town or area." && s.focus.startsWith("#q-town") && s.invalid.includes("q-town"), "town required (error, aria-invalid, focus)", s);
  await typeInto("#q-town", "M");
  s = await S();
  check(s.errors["q-town-error"], "no re-validation while typing (error stays until blur)", s.errors);
  await blur();
  s = await S();
  check(s.errors["q-town-error"] === "Enter your town or area.", "1 character still invalid on blur", s.errors);
  await typeInto("#q-town", "Mankato");
  await blur();
  s = await S();
  check(!s.errors["q-town-error"] && !s.summary && !s.invalid.includes("q-town"), "fixed town clears on blur, summary hides", s);
  await typeInto("#q-notes", "x".repeat(Q.notesMax + 100));
  s = await S();
  check(s.notesLength === Q.notesMax, `notes capped at ${Q.notesMax}`, s.notesLength);

  // Photos.
  await files(["notes.txt"]);
  s = await S();
  check(s.errors["q-photos-error"] === "Wrong file type. Please use JPG, PNG or WebP." && s.photos.length === 0, "wrong file type rejected with exact copy", s.errors);
  await files(["huge.jpg"]);
  s = await S();
  check(s.errors["q-photos-error"] === "Too large. Photos must be under 8 MB." && s.photos.length === 0, "oversize file rejected with exact copy", s.errors);
  await files(["yard-1.jpg", "yard-2.jpg", "yard-3.jpg", "yard-4.jpg", "yard-5.jpg", "yard-6.jpg"]);
  s = await S();
  check(s.photos.length === 5 && s.errors["q-photos-error"] === "You can add up to 5 photos." && /yard-1\.jpg \d+ KB Added Remove/.test(s.photos[0]), "sixth photo rejected with exact copy; rows show name, size, Added, Remove", s);
  await focusEl(".upload__item:nth-child(2) .upload__remove");
  await evaluate(`document.activeElement.click(); true`);
  await sleep(80);
  s = await S();
  check(s.photos.length === 4 && s.focus.includes("Remove yard-3.jpg"), "Remove returns focus to the next row", s.focus);
  await focusEl(".upload__item:last-child .upload__remove");
  await evaluate(`document.activeElement.click(); true`);
  await sleep(80);
  s = await S();
  check(s.photos.length === 3 && s.focus.startsWith("#q-photos"), "Removing the last row returns focus to the upload button", s.focus);

  // Step 3 errors.
  await click(panelBtn(2, "data-q-next"));
  await typeInto("#q-name", "Jordan Lee");
  await typeInto("#q-email", "name@");
  await typeInto("#q-phone", "507 555");
  await click("[data-q-send]");
  s = await S();
  check(s.panel === "3" && s.errors["q-email-error"] === "Enter an email like name@example.com." && s.errors["q-phone-error"] === "Enter a 10-digit phone number." && s.errors["q-consent-error"] === "Please agree so we can reply." && s.summary === "Please fix 3 things below to send your request." && s.focus.startsWith("#q-email"), "step 3: invalid email, short phone, consent; summary count 3; focus email", s);
  report.ax.step3Errors = await axTree("[data-panel='3']");
  await captureCard("step3-errors", 1440);
  await typeInto("#q-phone", "", { clear: true });
  await click('input[name="contactMethod"][value="phone"]');
  await click("[data-q-send]");
  s = await S();
  check(s.errors["q-phone-error"] === "Add a phone number so we can reach you that way.", "Phone call chosen with no phone", s.errors);
  const chipFills = await evaluate(`[...document.querySelectorAll('[data-group="contactMethod"] label.chip')].map((l) => l.textContent.trim() + ":" + getComputedStyle(l).backgroundColor)`);
  check(chipFills.filter((c) => !c.endsWith("rgb(255, 255, 255)")).length === 1 && chipFills[1].startsWith("Phone call") && !chipFills[1].endsWith("rgb(255, 255, 255)"), "only the checked contact option looks selected", chipFills);
  await click('input[name="contactMethod"][value="text"]');
  s = await S();
  check(s.errors["q-phone-error"] === "Add a phone number so we can reach you that way.", "Text message chosen with no phone", s.errors);
  await click('input[name="contactMethod"][value="email"]');
  s = await S();
  check(!s.errors["q-phone-error"], "switching back to Email clears the phone error", s.errors);
  await typeInto("#q-email", "jordan@example.com");
  await blur();
  await click("#q-consent");
  s = await S();
  check(Object.keys(s.errors).filter((k) => k !== "q-photos-error").length === 0 && !s.summary, "all step 3 errors fixed; summary hidden", s);

  // Back keeps answers.
  await click(panelBtn(3, "data-q-back"));
  s = await S();
  check(s.panel === "2" && s.values.town === "Mankato" && s.photos.length === 3 && s.focus.startsWith("#q-step2-title"), "Back to step 2 keeps town and photos", s);
  await click(panelBtn(2, "data-q-back"));
  s = await S();
  check(s.panel === "1" && js(s.services) === js(["seasonal-contract"]), "Back to step 1 keeps season and services", s);
  await click(panelBtn(1, "data-q-next"));
  await click(panelBtn(2, "data-q-next"));

  // Server error (mocked 500, the endpoint's { ok: false } shape since prompt 06) -> server error, answers intact.
  // Before prompt 06 this passed through to the real 501 stub; the real endpoint now saves leads, and qa:worker
  // covers it end to end, so this suite mocks every /api/quote answer.
  mock = { mode: "json", status: 500, body: { ok: false } };
  apiRequests = 0;
  await click("[data-q-send]");
  await sleep(800);
  s = await S();
  check(s.panel === "error" && s.focus.startsWith("#q-error-title") && apiRequests === 1 && /multipart\/form-data/.test(lastPost.contentType), "500 -> server-error state, heading focused, one multipart POST", { s, lastPost });
  check(s.values.name === "Jordan Lee" && s.values.town === "Mankato" && s.photos.length === 3 && js(s.services) === js(["seasonal-contract"]) && s.consent, "answers intact after the server error", s.values);
  report.stored = await evaluate(`({ localStorage: localStorage.length, sessionStorage: sessionStorage.length, cookie: document.cookie, url: location.search + location.hash })`);
  check(report.stored.localStorage === 0 && report.stored.sessionStorage === 0 && report.stored.cookie === "" && !/Jordan|Mankato|jordan/.test(report.stored.url), "nothing stored in localStorage, sessionStorage, cookies or the URL", report.stored);

  // Try again re-sends (still 500 -> error).
  await click("[data-q-retry]");
  await sleep(800);
  s = await S();
  check(apiRequests === 2 && s.panel === "error", "Try again sends again and lands on the error state again", { apiRequests, panel: s.panel });

  // Double press while sending (mock delays 1.2 s).
  await click("[data-q-retry]");
  await sleep(900);
  mock = { mode: "json", status: 503, body: { ok: false }, delay: 1200 };
  apiRequests = 0;
  await evaluate(`(() => { const b = document.querySelector("[data-q-send]"); b.click(); b.click(); b.click(); return true; })()`);
  await sleep(150);
  s = await S();
  check(apiRequests === 1 && s.send === "Sending..." && s.sendAriaDisabled === "true" && s.step3Disabled && s.live === "Sending...", "double press sends once; button 'Sending...', fields locked, status announced", s);
  await sleep(1400);
  s = await S();
  check(s.panel === "error", "503 -> server-error state", s.panel);

  // Bad JSON.
  mock = { mode: "raw", status: 200, text: "<html>oops</html>" };
  await click("[data-q-retry]");
  await sleep(600);
  check((await S()).panel === "error", "non-JSON response -> server-error state");

  // 429.
  mock = { mode: "json", status: 429, body: { ok: false, error: "rate_limited" } };
  await click("[data-q-retry]");
  await sleep(600);
  s = await S();
  check(s.panel === "rate-limited" && s.focus.startsWith("#q-429-title"), "mocked 429 -> rate-limited state", s);
  await captureCard("rate-limited-live", 1440, false);

  // 422 -> errors under the fields, back to the first step holding an error.
  mock = { mode: "json", status: 422, body: { ok: false, errors: { email: "Enter an email like name@example.com.", town: "Enter your town or area." } } };
  await click("[data-q-retry]");
  await sleep(600);
  s = await S();
  check(s.panel === "2" && s.errors["q-town-error"] === "Enter your town or area." && s.errors["q-email-error"] === "Enter an email like name@example.com." && s.focus.startsWith("#q-town") && s.summary.startsWith("Please fix 1 thing"), "mocked 422 -> step 2 with server messages, focus town", s);

  // Timeout (15 s).
  await click(panelBtn(2, "data-q-next"));
  await typeInto("#q-email", "jordan@example.com");
  mock = { mode: "hang" };
  const t0 = Date.now();
  await click("[data-q-send]");
  await evaluate(`new Promise((r) => { const f = () => document.querySelector(".quote-panel.is-active").dataset.panel === "error" ? r(true) : setTimeout(f, 200); f(); })`);
  const waited = Date.now() - t0;
  check(waited > 14000 && waited < 17500, "no response -> server-error after the 15 s timeout", `${waited} ms`);

  // 200 -> success; Start over resets.
  mock = { mode: "json", status: 200, body: { ok: true, reference: "KR-1042", summary: { season: "winter", services: ["seasonal-contract", "ice-salt"] }, photoCount: 3 } };
  await click("[data-q-retry]");
  await sleep(600);
  s = await S();
  check(s.panel === "success" && s.focus.startsWith("#q-success-title") && s.success.thanks === "Thanks, Jordan. We will reply to jordan@example.com within one business day (demo timing)." && s.success.summary === "Winter · Seasonal contract, Ice and salt" && s.success.photos === "3 photos attached" && s.success.ref === "Reference: KR-1042 (demo)", "mocked 200 -> success with thanks, summary, photos, reference", s.success);
  report.ax.success = await axTree("[data-panel='success']");
  await click("[data-q-restart]");
  s = await S();
  check(s.panel === "1" && s.focus.startsWith("#q-step1-title") && !s.values.name && !s.values.town && s.photos.length === 0 && s.services.length === 0 && !s.consent && s.contact === "email" && s.season === "winter", "Start over resets to step 1 with the hero season", s);
  mock = { mode: "json", status: 200, body: { ok: true, reference: "KR-7", summary: { season: "winter", services: ["one-time-plow"] }, photoCount: 0 } };
  await fillValid({ photos: 0 });
  await click("[data-q-send]");
  await sleep(500);
  s = await S();
  check(s.success.photos === "(hidden)" && s.success.summary === "Winter · One-time plow", "zero photos: photo line hidden", s.success);
  mock = { mode: "pass" };

  // Demo states.
  for (const d of ["submitting", "server-error", "rate-limited", "success"]) {
    apiRequests = 0;
    await open(`/?demo=${d}`);
    await sleep(300);
    s = await S();
    const want = { submitting: "3", "server-error": "error", "rate-limited": "rate-limited", success: "success" }[d];
    const extra = d === "submitting" ? s.send === "Sending..." && s.step3Disabled : d === "success" ? s.success.summary === "Winter · Seasonal contract" && s.success.photos === "1 photo attached" && s.success.ref === "Reference: KR-1042 (demo)" && s.success.thanks.startsWith("Thanks, Jordan.") : true;
    if (d === "submitting") { await click("[data-q-send]"); await sleep(200); }
    if (d === "server-error") { await click("[data-q-retry]"); await click("[data-q-send]"); await sleep(200); }
    check(s.panel === want && extra && apiRequests === 0, `?demo=${d} shows its state and never submits`, { panel: s.panel, apiRequests });
  }
  await open("/?demo=loading");
  check((await S()).panel === "1", "?demo=loading leaves the quote form on step 1 (gallery state only)");

  // ---------- 2. keyboard ----------
  await open();
  const key = async (k, code, vk, mods = 0) => {
    await send("Input.dispatchKeyEvent", { type: "keyDown", key: k, code, windowsVirtualKeyCode: vk, modifiers: mods, text: k === " " ? " " : k === "Enter" ? "\r" : undefined });
    await send("Input.dispatchKeyEvent", { type: "keyUp", key: k, code, windowsVirtualKeyCode: vk, modifiers: mods });
    await sleep(110);
  };
  const TAB = ["Tab", "Tab", 9], SPACE = [" ", "Space", 32], ENTER = ["Enter", "Enter", 13], SHIFT_TAB = ["Tab", "Tab", 9, 8], RIGHT = ["ArrowRight", "ArrowRight", 39];
  const kb = async (label, k, n = 1) => { for (let i = 0; i < n; i++) await key(...k); const st = await S(); report.keyboard.push({ key: label, focus: st.focus, panel: st.panel, ring: await evaluate(`document.activeElement.matches(":focus-visible")`) }); return st; };
  await evaluate(`document.querySelector(".quote__call a").focus(); true`);
  await kb("Tab", TAB);            // Spring (season chips)
  await kb("Tab x3", TAB, 3);      // Summer, Fall, Winter
  await kb("Tab", TAB);            // One-time plow
  s = await kb("Space (toggle)", SPACE);
  check(s.services.includes("one-time-plow"), "Space toggles a service chip", s.services);
  await kb("Tab", TAB);            // Seasonal contract
  s = await kb("Enter (toggle)", ENTER);
  check(s.services.includes("seasonal-contract"), "Enter toggles a service chip", s.services);
  await kb("Tab x2", TAB, 2);      // Walkway, Ice
  await kb("Tab", TAB);            // size
  await kb("Tab", TAB);            // Continue
  s = await kb("Enter (Continue)", ENTER);
  check(s.panel === "2" && s.focus.startsWith("#q-step2-title"), "keyboard Continue -> focus on step 2 heading", s.focus);
  await kb("Tab", TAB);            // town
  await kb("Tab", TAB);            // notes
  await kb("Tab", TAB);            // file input (Choose photos)
  await kb("Tab", TAB);            // Back
  await kb("Tab", TAB);            // Continue
  s = await kb("Enter (Continue, town empty)", ENTER);
  check(s.panel === "2" && s.focus.startsWith("#q-town"), "failed Continue moves focus to the first invalid control", s.focus);
  await send("Input.insertText", { text: "Mankato" });
  s = await kb("Enter in town field", ENTER);
  check(s.panel === "3" && s.focus.startsWith("#q-step3-title"), "Enter in a field continues; focus on step 3 heading", s.focus);
  await kb("Tab", TAB);            // name
  await send("Input.insertText", { text: "Jordan Lee" });
  await kb("Tab", TAB);            // email
  await send("Input.insertText", { text: "jordan@example.com" });
  await kb("Tab", TAB);            // phone
  await kb("Tab", TAB);            // contact radio (Email)
  s = await kb("ArrowRight (radio)", RIGHT);
  check(s.contact === "phone", "arrow keys move between contact options (real radios)", s.contact);
  await kb("Tab", TAB);            // consent
  s = await kb("Space (consent)", SPACE);
  check(s.consent, "Space checks the consent box", s.consent);
  await kb("Tab", TAB);            // privacy notice link
  await kb("Tab", TAB);            // Back
  await kb("Tab", TAB);            // Send
  await kb("Shift+Tab", SHIFT_TAB);
  report.keyboardTabOrder = report.keyboard.map((k) => `${k.key}: ${k.focus}${k.ring ? " [ring]" : ""}`);

  // ---------- 3. captures ----------
  for (const w of [390, 1440]) {
    await open("/", w);
    await captureSection("step1", w);
    await click('[data-q-service="seasonal-contract"]');
    await click(panelBtn(1, "data-q-next"));
    await typeInto("#q-town", "Mankato");
    await typeInto("#q-notes", "Long driveway, two steps");
    await files(["yard-1.jpg"]);
    await blur();
    await captureCard("step2", w);
    await click(panelBtn(2, "data-q-next"));
    await typeInto("#q-name", "Jordan Lee");
    await typeInto("#q-email", "name@");
    await typeInto("#q-phone", "507 555");
    await click('input[name="contactMethod"][value="phone"]');
    await click("#q-consent");
    await click("[data-q-send]");
    await captureCard("step3-errors", w);
    for (const d of ["submitting", "server-error", "rate-limited", "success"]) {
      await open(`/?demo=${d}`, w);
      await sleep(200);
      await captureCard(d, w);
    }
  }

  // Side-by-side sheets: Figma frame | code at 390 | code at 1440 (Figma PNGs downloaded into qa/ beforehand).
  const b64 = (f) => existsSync(join(OUT, f)) ? "data:image/png;base64," + readFileSync(join(OUT, f)).toString("base64") : null;
  const sheets = [
    ["home-section-step1", [["Figma 6:258 (desktop)", "figma-quote-desktop-6-258.png"], ["Code 1440", "quote-1440-step1-section.png"]]],
    ["home-section-step1-390", [["Figma 8:139 (phone)", "figma-quote-phone-8-139.png"], ["Code 390", "quote-390-step1-section.png"]]],
    ["step2", [["Figma 9:143", "figma-quote-step2-9-143.png"], ["Code 390", "quote-390-step2.png"], ["Code 1440 (card)", "quote-1440-step2.png"]]],
    ["step3-errors", [["Figma 9:171", "figma-quote-step3-errors-9-171.png"], ["Code 390", "quote-390-step3-errors.png"], ["Code 1440 (card)", "quote-1440-step3-errors.png"]]],
    ["error-429-submitting", [["Figma 9:212", "figma-quote-errors-9-212.png"], ["Code 390 server error", "quote-390-server-error.png"], ["Code 390 429", "quote-390-rate-limited.png"], ["Code 390 submitting", "quote-390-submitting.png"]]],
    ["error-429-submitting-1440", [["Figma 9:212", "figma-quote-errors-9-212.png"], ["Code 1440 server error", "quote-1440-server-error.png"], ["Code 1440 429", "quote-1440-rate-limited.png"], ["Code 1440 submitting", "quote-1440-submitting.png"]]],
    ["success", [["Figma 9:198 (preview panel is prompt 07)", "figma-quote-success-9-198.png"], ["Code 390", "quote-390-success.png"], ["Code 1440 (card)", "quote-1440-success.png"]]],
  ];
  await viewport({ w: 1600, h: 900, mobile: false });
  for (const [name, cols] of sheets) {
    const imgs = cols.map(([label, f]) => [label, b64(f)]).filter(([, d]) => d);
    if (imgs.length < 2) continue;
    await send("Page.navigate", { url: "about:blank" });
    await sleep(150);
    const { frameTree } = await send("Page.getFrameTree");
    await send("Page.setDocumentContent", { frameId: frameTree.frame.id, html: `<body style="margin:0;background:#fff;font:600 14px system-ui;display:flex;gap:24px;padding:16px;align-items:flex-start;width:max-content">${imgs.map(([l, d]) => `<figure style="margin:0"><figcaption style="margin-bottom:8px">${l}</figcaption><img src="${d}" style="display:block;max-width:none;outline:1px solid #ccc"></figure>`).join("")}</body>` });
    await evaluate(`Promise.all([...document.images].map((i) => i.decode())).then(() => true)`);
    const size = await evaluate(`({ w: document.body.scrollWidth, h: document.body.scrollHeight })`);
    const file = save(`compare-quote-${name}-figma-vs-code.png`, (await send("Page.captureScreenshot", { format: "png", captureBeyondViewport: true, clip: { x: 0, y: 0, width: size.w, height: size.h, scale: 1 } })).data);
    report.captures.push({ state: `compare ${name}`, file });
  }

  // ---------- 4. layout: CLS over a full scroll, and across step changes ----------
  await send("Network.setCacheDisabled", { cacheDisabled: true });
  const { identifier } = await send("Page.addScriptToEvaluateOnNewDocument", {
    source: `window.__cls = 0; window.__shifts = [];
      new PerformanceObserver((l) => { for (const e of l.getEntries()) { window.__shifts.push({ value: Math.round(e.value * 10000) / 10000, hadRecentInput: e.hadRecentInput, sources: (e.sources || []).map((s) => s.node ? String(s.node.className || s.node.nodeName).slice(0, 60) : "?") }); if (!e.hadRecentInput) window.__cls += e.value; } }).observe({ type: "layout-shift", buffered: true });`,
  });
  const scrollAll = `(async () => { for (let y = 0; y < document.documentElement.scrollHeight; y += 400) { scrollTo({ top: y, behavior: "instant" }); await new Promise(r => setTimeout(r, 80)); } return true; })()`;
  const realClick = async (sel) => {
    const r = await evaluate(`(() => { const e = document.querySelector(${js(sel)}); e.scrollIntoView({ block: "center", behavior: "instant" }); const b = e.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; })()`);
    await sleep(80);
    for (const type of ["mousePressed", "mouseReleased"]) await send("Input.dispatchMouseEvent", { type, x: r.x, y: r.y, button: "left", clickCount: 1 });
    await sleep(250);
  };
  const geo = () => evaluate(`({ card: Math.round(document.querySelector("[data-quote-card]").getBoundingClientRect().height), hoursTop: Math.round(document.getElementById("hours")?.getBoundingClientRect().top + scrollY), page: document.documentElement.scrollHeight, panel: document.querySelector(".quote-panel.is-active").dataset.panel })`);
  for (const w of [390, 1440]) {
    await viewport(VP[w]);
    await load(BASE + "/");
    await sleep(1000);
    await evaluate(scrollAll);
    await sleep(600);
    let r = await evaluate(`({ cls: Math.round(window.__cls * 10000) / 10000, shifts: window.__shifts })`);
    check(r.cls === 0, `${w}: CLS 0 over a full scroll (quote.js loads on the way)`, r.cls);
    report.layout.push({ width: w, phase: "cold load + full scroll", ...r });
    const steps = [await geo()];
    await realClick('[data-q-service="seasonal-contract"]');
    await realClick(panelBtn(1, "data-q-next")); steps.push(await geo());
    await realClick("#q-town"); await send("Input.insertText", { text: "Mankato" });
    await realClick(panelBtn(2, "data-q-next")); steps.push(await geo());
    await realClick(panelBtn(3, "data-q-back")); steps.push(await geo());
    await realClick(panelBtn(2, "data-q-back")); steps.push(await geo());
    r = await evaluate(`({ cls: Math.round(window.__cls * 10000) / 10000, shifts: window.__shifts })`);
    const same = steps.every((g) => g.card === steps[0].card && g.hoursTop === steps[0].hoursTop);
    check(same && r.cls === 0, `${w}: step changes move nothing (card height and the next section fixed)`, steps);
    report.layout.push({ width: w, phase: "step changes with trusted clicks 1 -> 2 -> 3 -> 2 -> 1", cls: r.cls, steps, shifts: r.shifts });
  }
  await send("Page.removeScriptToEvaluateOnNewDocument", { identifier });
  await send("Network.setCacheDisabled", { cacheDisabled: false });

  // ---------- 5. widths, contrast ----------
  for (const w of [390, 768, 1440]) {
    await open("/", w);
    const a = await evaluate(`({ scrollWidth: document.documentElement.scrollWidth, innerWidth })`);
    await click(panelBtn(1, "data-q-next"));
    const b = await evaluate(`({ scrollWidth: document.documentElement.scrollWidth })`);
    const t = await evaluate(`(() => { const sel = '#quote button:not([tabindex="-1"]), #quote input:not([type=hidden]):not(#q-website), #quote a, #quote label.chip'; const small = []; for (const e of document.querySelectorAll(sel)) { const el = e.matches(".chip__input, .upload__input, .check__input") ? e.closest("label") || e.nextElementSibling : e; const r = el.getBoundingClientRect(); if (!r.width) continue; if (r.height < ${w < 768 ? 48 : 44} - 0.5) small.push((el.textContent || el.id).trim().slice(0, 30) + " " + Math.round(r.height)); } return small; })()`);
    check(a.scrollWidth <= w && b.scrollWidth <= w, `${w}: no horizontal overflow (step 1 and with errors)`, { ...a, withErrors: b.scrollWidth });
    report.widths.push({ width: w, ...a, withErrors: b.scrollWidth, smallTargets: t });
  }
  await open("/", 1440);
  await click(panelBtn(1, "data-q-next"));
  report.contrast = await evaluate(`(() => {
    const rgb = (c) => c.match(/[\\d.]+/g).slice(0, 3).map(Number);
    const L = (c) => { const [r, g, b] = rgb(c).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
    const ratio = (a, b) => { const x = L(a), y = L(b); return Math.round(((Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05)) * 100) / 100; };
    const cs = (s, p) => getComputedStyle(document.querySelector(s))[p];
    const card = cs("[data-quote-card]", "backgroundColor");
    const out = [];
    const add = (name, fg, bg, need) => out.push({ name, fg, bg, ratio: ratio(fg, bg), need, ok: ratio(fg, bg) >= need });
    add("error text on card", cs("#q-services-error", "color"), card, 4.5);
    add("field border on card", cs("#q-size", "borderTopColor"), card, 3);
    add("chip border (default) on card", cs('[data-q-service="one-time-plow"]', "borderTopColor"), card, 3);
    add("chip text (default)", cs('[data-q-service="one-time-plow"]', "color"), cs('[data-q-service="one-time-plow"]', "backgroundColor"), 4.5);
    add("chip text (selected)", cs('[data-q-season][aria-pressed=true]', "color"), cs('[data-q-season][aria-pressed=true]', "backgroundColor"), 4.5);
    add("selected chip fill vs card", cs('[data-q-season][aria-pressed=true]', "backgroundColor"), card, 3);
    add("alert text on mist", cs("#q-step1-summary", "color"), cs("#q-step1-summary", "backgroundColor"), 4.5);
    add("alert border on card", cs("#q-step1-summary", "borderTopColor"), card, 3);
    add("success alert border on card", cs('[data-panel="success"] .alert--success', "borderTopColor"), card, 3);
    add("success alert text", cs('[data-panel="success"] .alert--success', "color"), cs('[data-panel="success"] .alert--success', "backgroundColor"), 4.5);
    add("upload 'Added' (success) on mist row", getComputedStyle(document.documentElement).getPropertyValue("--color-status-success").trim().replace(/^#?(..)(..)(..)$/, (m, r, g, b) => "rgb(" + [r, g, b].map((h) => parseInt(h, 16)).join(",") + ")"), "rgb(234,240,238)", 4.5);
    add("step label (muted) on card", cs('[data-panel="1"] .progress__label', "color"), card, 4.5);
    add("demo banner text on yellow", cs(".quote-card .demo-banner", "color"), cs(".quote-card .demo-banner", "backgroundColor"), 4.5);
    add("privacy link on card", cs(".quote-panel__privacy a", "color"), card, 4.5);
    return out;
  })()`);
  for (const c of report.contrast) check(c.ok, `contrast: ${c.name} ${c.ratio}:1 (needs ${c.need})`);

  // ---------- JS off, reduced motion ----------
  await send("Emulation.setScriptExecutionDisabled", { value: true });
  for (const w of [390, 1440]) {
    await viewport(VP[w]);
    const loaded = cdp.once("Page.loadEventFired");
    await send("Page.navigate", { url: BASE + "/" });
    await loaded;
    await sleep(1200);
    const st = await evaluate(`(() => { const vis = (e) => !!(e && (e.offsetWidth || e.offsetHeight)); const card = document.querySelector("[data-quote-card]");
      return { fallback: card.querySelector(".quote-card__nojs").textContent.replace(/\\s+/g, " ").trim(), fallbackShown: vis(card.querySelector(".quote-card__nojs")), tel: card.querySelector(".quote-card__nojs a").getAttribute("href"),
        formShown: vis(card.querySelector("form")), visibleControls: [...card.querySelectorAll("button, input, textarea")].filter(vis).length }; })()`);
    check(st.fallbackShown && !st.formShown && st.visibleControls === 0 && st.tel === "tel:+15075550178" && st.fallback === "The quote form needs JavaScript. Please call (507) 555-0178 or email hello@kestrelridge.example.", `JS off ${w}: fallback text, tel link, no controls`, st);
    const clip = await evaluate(`(() => { const r = document.getElementById("quote").getBoundingClientRect(); return { x: 0, y: r.top + scrollY, width: innerWidth, height: r.height }; })()`);
    report.jsOff.push({ width: w, ...st, file: save(`quote-${w}-js-off.png`, (await send("Page.captureScreenshot", { format: "png", captureBeyondViewport: true, clip: { ...clip, scale: 1 } })).data) });
  }
  await send("Emulation.setScriptExecutionDisabled", { value: false });
  await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
  await open("/", 1440);
  await click('[data-q-service="seasonal-contract"]');
  await click(panelBtn(1, "data-q-next"));
  report.reducedMotion = { panel: (await S()).panel, transitions: await evaluate(`[...document.querySelectorAll(".quote-panel, .quote-card")].map((e) => getComputedStyle(e).transitionDuration + "/" + getComputedStyle(e).animationName).join(", ")`), file: await captureCard("reduced-motion-step2", 1440, false) };
  await send("Emulation.setEmulatedMedia", { features: [] });

  // ---------- /privacy with the updated list ----------
  for (const w of [390, 1440]) {
    await viewport(VP[w]);
    await load(BASE + "/privacy/");
    const items = await evaluate(`[...document.querySelectorAll(".privacy__list li")].map((l) => l.textContent.trim())`);
    const { cssContentSize } = await send("Page.getLayoutMetrics");
    const file = save(`quote-privacy-${w}.png`, (await send("Page.captureScreenshot", { format: "png", captureBeyondViewport: true, clip: { x: 0, y: 0, width: w, height: Math.ceil(cssContentSize.height), scale: 1 } })).data);
    check(items.length === 7, `/privacy at ${w} lists what the form collects`, items);
    report.captures.push({ width: w, state: "privacy", file });
  }

  // ---------- build checks ----------
  const html = readFileSync(new URL("../dist/index.html", import.meta.url), "utf8");
  const urls = [...html.matchAll(/(?:src|href|action)="(https?:)?\/\/([^"/]+)/g)].map((m) => m[2]);
  report.build = { noindex: /<meta name="robots" content="noindex/.test(html), h1: (html.match(/<h1[\s>]/g) || []).length, thirdParty: [...new Set(urls)], formAction: /action="\/api\/quote"/.test(html) };
  check(report.build.noindex && report.build.h1 === 1 && report.build.thirdParty.length === 0 && !report.build.formAction, "built HTML: noindex, one H1, no third-party URLs, no dead form action", report.build);
} catch (e) {
  if (e !== "first-screen-only") { report.crash = String(e?.stack || e); console.error(e); }
} finally {
  const expected = (c) => c.type === "log:network" && /\/api\/quote/.test(c.url || c.text);
  report.consoleUnexpected = report.console.filter((c) => !expected(c));
  if (!process.env.QA_FIRST_SCREEN_ONLY) check(report.consoleUnexpected.length === 0, "no console errors (except the expected network errors from /api/quote)", report.consoleUnexpected);
  writeFileSync(join(OUT, `qa-quote-${TAG}.json`), JSON.stringify(report, null, 2));
  cdp.close();
}

console.log("First screen:", JSON.stringify(report.firstScreen));
if (!process.env.QA_FIRST_SCREEN_ONLY) {
  for (const c of report.checks) console.log(`${c.ok ? "ok  " : "FAIL"} ${c.name}${c.ok ? "" : "  " + JSON.stringify(c.detail)?.slice(0, 600)}`);
  console.log("\nKeyboard:\n  " + (report.keyboardTabOrder || []).join("\n  "));
  console.log("\nLayout:");
  for (const l of report.layout) console.log(`  ${l.width} ${l.phase}: CLS ${l.cls}${l.steps ? " steps " + l.steps.map((g) => `${g.panel}:card ${g.card}/next ${g.hoursTop}`).join(" ") : ""}`);
  console.log("Widths:", JSON.stringify(report.widths));
  console.log("Captures:", report.captures.map((c) => c.file).join(", "));
  const failed = report.checks.filter((c) => !c.ok);
  console.log(report.crash ? "\nCRASHED: " + report.crash : failed.length ? `\n${failed.length} FAILED` : `\nAll ${report.checks.length} checks passed.`);
  process.exitCode = failed.length || report.crash ? 1 : 0;
}

// ---------- helpers that need the page ----------
async function captureCard(state, w, push = true) {
  const clip = await evaluate(`(() => { const c = document.querySelector("[data-quote-card]"); c.scrollIntoView({ block: "start", behavior: "instant" }); const r = c.getBoundingClientRect(); const pad = ${w < 768 ? 16 : 24}; return { x: Math.max(0, r.left - pad), y: r.top + scrollY - pad, width: r.width + 2 * pad, height: r.height + 2 * pad }; })()`);
  await evaluate(`document.querySelector(".callbar, [data-callbar], .sticky-call") && (document.querySelectorAll(".callbar, [data-callbar], .sticky-call").forEach((e) => e.style.visibility = "hidden")); true`).catch(() => {});
  await sleep(250);
  const file = save(`quote-${w}-${state}.png`, (await send("Page.captureScreenshot", { format: "png", captureBeyondViewport: true, clip: { ...clip, scale: 1 } })).data);
  if (push) report.captures.push({ width: w, state, file });
  return file;
}
async function captureSection(state, w) {
  const clip = await evaluate(`(() => { const s = document.getElementById("quote"); s.scrollIntoView({ block: "start", behavior: "instant" }); const r = s.getBoundingClientRect(); return { x: 0, y: r.top + scrollY, width: innerWidth, height: r.height }; })()`);
  await sleep(250);
  const file = save(`quote-${w}-${state}-section.png`, (await send("Page.captureScreenshot", { format: "png", captureBeyondViewport: true, clip: { ...clip, scale: 1 } })).data);
  report.captures.push({ width: w, state: state + " (section)", file });
}
// Accessibility tree under one element: role, name, and the states that matter here.
async function axTree(selector) {
  const { root } = await send("DOM.getDocument", { depth: 0 });
  const { nodeId } = await send("DOM.querySelector", { nodeId: root.nodeId, selector });
  const { node } = await send("DOM.describeNode", { nodeId });
  const { nodes } = await send("Accessibility.getFullAXTree");
  const byId = new Map(nodes.map((n) => [n.nodeId, n]));
  const start = nodes.find((n) => n.backendDOMNodeId === node.backendNodeId);
  const lines = [];
  const walk = (n, d) => {
    if (!n) return;
    const role = n.role?.value;
    const name = n.name?.value;
    const props = (n.properties || []).filter((p) => ["invalid", "required", "pressed", "checked", "disabled", "focusable", "describedby", "focused"].includes(p.name) && p.value?.value && p.value.value !== "false").map((p) => `${p.name}=${p.value.value}`);
    const desc = n.description?.value;
    const skip = n.ignored || role === "none" || role === "generic" && !name || role === "InlineTextBox" || role === "StaticText" && !name;
    if (!skip) lines.push(`${"  ".repeat(d)}${role}${name ? ` "${name}"` : ""}${desc ? ` desc="${desc}"` : ""}${props.length ? " [" + props.join(", ") + "]" : ""}`);
    for (const c of n.childIds || []) walk(byId.get(c), skip ? d : d + 1);
  };
  walk(start, 0);
  return lines;
}
