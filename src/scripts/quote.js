// Quote form (Prompt 05; Figma 6:266, 8:139, 9:143, 9:171, 9:198, 9:212). Browser side only:
// - Three steps, one visible at a time (panels stacked in one grid cell, so the card height never changes).
// - Answers live in memory and in the form controls only: never localStorage, cookies or the URL.
// - Validation on Continue / Send, then per field on blur once that field has shown an error. Never while typing
//   the first time. Error summary at the top of the step; focus to the first invalid control.
// - Season: pre-selected from the hero (<body data-season> + "season:change"); changing it here never changes the
//   hero. A season change swaps the service chips, clears the chosen services and announces it.
// - Photos are held in memory and sent with the final submit (multipart POST /api/quote, 15 s timeout).
// - Responses: 200 success, 422 field errors, 429 rate limited, anything else (5xx, network, timeout, bad JSON)
//   the server-error state with every answer kept. The stub answers 501 until prompt 06, so that is what shows now.
// - ?demo=submitting | server-error | rate-limited | success (demo mode only): preview states with sample data,
//   nothing is ever sent from them.
// - Prompt 07: a demo-mode 200 carries `preview` (both emails, composed by the Worker). The success card then shows
//   the demo line and the panel below the card renders it (src/scripts/quote-preview.js, textContent only). Live: no
//   preview, no line, no panel. "Start over" removes the panel. ?demo=success composes the Figma sample with the same
//   functions the Worker uses (src/worker/lib/messages.js) and sends nothing.
import Q from "../config/quote.config.json";
import { seasonLabel, serviceLabels } from "../lib/quote-labels.js";
import { renderPreview, clearPreview } from "./quote-preview.js";
import { composePreview } from "../worker/lib/messages.js";
import { previewSample } from "../data/quote-preview.js";

const form = document.querySelector("[data-quote-form]");

if (form && !form.dataset.ready) {
  form.dataset.ready = "1";
  const $ = (s, r = form) => r.querySelector(s);
  const $$ = (s, r = form) => [...r.querySelectorAll(s)];
  const panels = Object.fromEntries($$("[data-panel]").map((p) => [p.dataset.panel, p]));
  const live = $("[data-q-live]");
  const seasonsByKey = Object.fromEntries(Q.seasons.map((s) => [s.key, s]));
  const MB = (n) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

  // Every message lives in quote.config.json "messages" (Prompt 06), shared with the Worker so they cannot drift.
  const MSG = Q.messages;

  // Which step owns each field (also used to route 422 errors).
  const STEP_OF = { season: 1, services: 1, size: 1, town: 2, notes: 2, photos: 2, name: 3, email: 3, phone: 3, contactMethod: 3, consent: 3 };

  const el = {
    size: $("#q-size"),
    sizeLabel: $('label[for="q-size"]'),
    town: $("#q-town"),
    notes: $("#q-notes"),
    name: $("#q-name"),
    email: $("#q-email"),
    phone: $("#q-phone"),
    consent: $("#q-consent"),
    website: $("#q-website"),
    fileInput: $("#q-photos"),
    upload: $(".upload"),
    fileList: $(".upload__list"),
    fileError: $("#q-photos-error"),
    send: $("[data-q-send]"),
  };

  const state = {
    step: 1,
    season: "",
    photos: [], // File[]
    touched: new Set(), // fields that have shown an error: re-validate those on blur
    sending: false,
    preview: false,
  };

  const say = (text) => {
    live.textContent = "";
    // A fresh text node after a tick makes screen readers announce repeats too.
    setTimeout(() => (live.textContent = text), 30);
  };

  // ---------- panels ----------
  const show = (name, focus = true) => {
    for (const [k, p] of Object.entries(panels)) {
      const on = k === String(name);
      p.classList.toggle("is-active", on);
      p.inert = !on;
    }
    if (/^[123]$/.test(String(name))) state.step = Number(name);
    if (focus) {
      const h = $(".quote-panel__title", panels[name]);
      h.focus({ preventScroll: true });
      ensureVisible(panels[name]);
    }
  };
  // Keep the card top in view after a step change (no smooth scroll: instant, and only if needed).
  const ensureVisible = (panel) => {
    const card = form.closest("[data-quote-card]");
    const r = card.getBoundingClientRect();
    const top = panel.getBoundingClientRect().top;
    if (top < 0 || top > innerHeight * 0.6) scrollTo({ top: Math.max(0, r.top + scrollY - 16), behavior: "instant" });
  };

  // ---------- season and services ----------
  const seasonChips = $$("[data-q-season]");
  const serviceGroups = Object.fromEntries($$("[data-services-for]").map((g) => [g.dataset.servicesFor, g]));
  const chosenServices = () => $$("[data-q-service][aria-pressed=true]", serviceGroups[state.season] || form).map((c) => c.dataset.qService);
  const currentSeason = () => seasonChips.find((c) => c.getAttribute("aria-pressed") === "true")?.dataset.qSeason || "";

  const setSeason = (season, { announce = false } = {}) => {
    if (!seasonsByKey[season]) return;
    const changed = season !== state.season;
    state.season = season;
    for (const c of seasonChips) c.setAttribute("aria-pressed", String(c.dataset.qSeason === season));
    for (const [k, g] of Object.entries(serviceGroups)) g.hidden = k !== season;
    if (changed) for (const c of $$("[data-q-service]")) c.setAttribute("aria-pressed", "false");
    const s = seasonsByKey[season];
    el.sizeLabel.textContent = s.sizeLabel;
    el.size.placeholder = s.sizeExample;
    if (state.touched.has("season")) validateField("season");
    if (changed && announce) say(`Services updated for ${s.label}`);
  };

  for (const c of seasonChips) c.addEventListener("click", () => {
    if (c.getAttribute("aria-pressed") === "true" || state.sending) return;
    setSeason(c.dataset.qSeason, { announce: true });
    if (state.touched.has("services")) validateField("services");
  });
  for (const c of $$("[data-q-service]")) c.addEventListener("click", () => {
    if (state.sending) return;
    c.setAttribute("aria-pressed", String(c.getAttribute("aria-pressed") !== "true"));
    if (state.touched.has("services")) validateField("services");
  });

  // Hero carry-over (one way): the hero's season pre-selects the form's season.
  const heroSeason = () => document.body.dataset.season;
  // It never overwrites answers already given: once a service is chosen, the form keeps its own season.
  document.addEventListener("season:change", (e) => {
    if (state.preview || state.sending || chosenServices().length) return;
    setSeason(e.detail.season);
  });

  // ---------- errors ----------
  const fieldWrap = (input) => input.closest(".field, .check");
  const errorEl = (key) => {
    if (key === "season") return $("#q-season-error");
    if (key === "services") return $("#q-services-error");
    if (key === "photos") return el.fileError;
    const input = el[key];
    const wrap = fieldWrap(input);
    let p = $(".field__error", wrap);
    if (!p) {
      p = document.createElement("p");
      p.className = "field__error";
      p.id = `${input.id}-error`;
      p.hidden = true;
      wrap.append(p);
    }
    return p;
  };
  const describe = (input, id, on) => {
    const ids = new Set((input.getAttribute("aria-describedby") || "").split(/\s+/).filter(Boolean));
    on ? ids.add(id) : ids.delete(id);
    ids.size ? input.setAttribute("aria-describedby", [...ids].join(" ")) : input.removeAttribute("aria-describedby");
  };
  const setError = (key, msg) => {
    const p = errorEl(key);
    p.textContent = msg || "";
    p.hidden = !msg;
    if (key === "season" || key === "services") {
      const group = $(`[data-group="${key}"]`);
      group.classList.toggle("has-error", !!msg);
      return;
    }
    if (key === "photos") {
      el.upload.classList.toggle("has-error", !!msg);
      return;
    }
    const input = el[key];
    fieldWrap(input).classList.toggle("has-error", !!msg);
    msg ? input.setAttribute("aria-invalid", "true") : input.removeAttribute("aria-invalid");
    describe(input, p.id, !!msg);
  };

  const digits = (v) => v.replace(/\D/g, "");
  const contactMethod = () => $('input[name="contactMethod"]:checked')?.value || Q.defaultContactMethod;

  const RULES = {
    season: () => (seasonsByKey[currentSeason()] ? "" : MSG.season),
    services: () => (chosenServices().length ? "" : MSG.services),
    town: () => {
      const n = el.town.value.trim().length;
      return n >= Q.townMin && n <= Q.townMax ? "" : MSG.town;
    },
    name: () => {
      const n = el.name.value.trim().length;
      return n >= Q.nameMin && n <= Q.nameMax ? "" : MSG.name;
    },
    email: () => (/^[^\s@]+@[^\s@.]+(\.[^\s@.]+)+$/.test(el.email.value.trim()) ? "" : MSG.email),
    phone: () => {
      const v = el.phone.value.trim();
      if (!v) return contactMethod() === "email" ? "" : MSG.phoneNeeded;
      return digits(v).length >= Q.phoneMinDigits ? "" : MSG.phone;
    },
    consent: () => (el.consent.checked ? "" : MSG.consent),
  };
  const STEP_FIELDS = { 1: ["season", "services"], 2: ["town"], 3: ["name", "email", "phone", "consent"] };

  const validateField = (key) => {
    const msg = RULES[key]();
    setError(key, msg);
    if (msg) state.touched.add(key);
    updateSummary(STEP_OF[key], false);
    return !msg;
  };
  const summaryEl = (step) => $(`#q-step${step}-summary`);
  // Photo errors are not counted: a rejected file is simply not added, so it never blocks Continue.
  const countErrors = (step) => STEP_FIELDS[step].filter((k) => !errorEl(k).hidden).length;
  // The summary updates its count as errors are fixed on blur, and hides at zero. It only appears on a failed
  // Continue / Send (`open`), never on blur.
  const updateSummary = (step, open) => {
    const s = summaryEl(step);
    if (!s) return;
    const n = countErrors(step);
    if (!n) { s.hidden = true; s.textContent = ""; return; }
    if (s.hidden && !open) return;
    const text = `Please fix ${n} ${n === 1 ? "thing" : "things"} below to send your request.`;
    if (s.textContent !== text) s.textContent = text;
    s.hidden = false;
  };
  const firstInvalid = (step) => {
    for (const k of STEP_FIELDS[step]) {
      if (errorEl(k).hidden) continue;
      if (k === "season") return seasonChips[0];
      if (k === "services") return $("[data-q-service]", serviceGroups[state.season]);
      return el[k];
    }
    return null;
  };
  const validateStep = (step) => {
    let ok = true;
    for (const k of STEP_FIELDS[step]) {
      const msg = RULES[k]();
      setError(k, msg);
      if (msg) { ok = false; state.touched.add(k); }
    }
    updateSummary(step, true);
    if (!ok) {
      const target = firstInvalid(step);
      target?.focus();
    }
    return ok;
  };

  // Blur re-validation, only for fields that already showed an error.
  for (const k of ["town", "name", "email", "phone"]) {
    el[k].addEventListener("blur", () => state.touched.has(k) && validateField(k));
  }
  el.consent.addEventListener("change", () => state.touched.has("consent") && validateField("consent"));
  for (const r of $$('input[name="contactMethod"]')) r.addEventListener("change", () => state.touched.has("phone") && validateField("phone"));

  // ---------- photos ----------
  const okType = (f) => Q.photoTypes.includes(f.type) || (!f.type && Q.photoExtensions.some((x) => f.name.toLowerCase().endsWith(x)));
  const renderFiles = (focusIndex) => {
    el.fileList.replaceChildren(
      ...state.photos.map((f, i) => {
        const li = document.createElement("li");
        li.className = "upload__item";
        const name = Object.assign(document.createElement("span"), { className: "upload__name", textContent: f.name, title: f.name });
        const size = Object.assign(document.createElement("span"), { className: "upload__size", textContent: MB(f.size) });
        const status = Object.assign(document.createElement("span"), { className: "upload__status", textContent: "Added" });
        const rm = Object.assign(document.createElement("button"), { type: "button", className: "upload__remove", textContent: "Remove" });
        rm.setAttribute("aria-label", `Remove ${f.name}`);
        rm.addEventListener("click", () => {
          if (state.sending) return;
          state.photos.splice(i, 1);
          setError("photos", "");
          renderFiles(i);
          say(`Removed ${f.name}`);
        });
        li.append(name, size, status, rm);
        return li;
      }),
    );
    el.fileList.hidden = state.photos.length === 0;
    if (focusIndex !== undefined) {
      const next = el.fileList.querySelectorAll(".upload__remove")[focusIndex];
      (next || el.fileInput).focus();
    }
  };
  el.fileInput.addEventListener("change", () => {
    const picked = [...el.fileInput.files];
    el.fileInput.value = ""; // the files live in state.photos; the input is only a picker
    let err = "";
    let added = 0;
    for (const f of picked) {
      if (!okType(f)) { err ||= MSG.fileType; continue; }
      if (f.size > Q.maxPhotoBytes) { err ||= MSG.fileSize; continue; }
      if (state.photos.length >= Q.maxPhotos) { err = MSG.fileCount; break; }
      state.photos.push(f);
      added++;
    }
    setError("photos", err);
    renderFiles();
    say([added ? `${added} ${added === 1 ? "photo" : "photos"} added.` : "", err].filter(Boolean).join(" "));
  });

  // ---------- navigation ----------
  const go = (step) => show(step);
  for (const b of $$("[data-q-next]")) b.addEventListener("click", () => {
    if (validateStep(state.step)) go(state.step + 1);
  });
  for (const b of $$("[data-q-back]")) b.addEventListener("click", () => {
    if (state.sending) return;
    go(state.step - 1);
  });
  // Enter in a single-line field moves forward like Continue (or sends on step 3); never submits natively.
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    if (state.step < 3) $("[data-q-next]", panels[state.step]).click();
    else el.send.click();
  });
  form.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && e.target.matches("input:not([type=file]):not([type=checkbox]):not([type=radio])")) {
      e.preventDefault();
      form.requestSubmit();
    }
  });

  // ---------- submit ----------
  const lock = (on) => {
    state.sending = on;
    for (const c of $$("input, textarea", panels[3])) c.disabled = on;
    for (const b of $$("button", panels[3])) {
      if (on) b.setAttribute("aria-disabled", "true");
      else b.removeAttribute("aria-disabled");
    }
    el.send.textContent = on ? "Sending..." : "Send my request";
  };

  const buildData = () => {
    const fd = new FormData();
    fd.append("season", state.season);
    for (const s of chosenServices()) fd.append("services", s);
    fd.append("size", el.size.value.trim());
    fd.append("town", el.town.value.trim());
    fd.append("notes", el.notes.value.trim());
    fd.append("name", el.name.value.trim());
    fd.append("email", el.email.value.trim());
    fd.append("phone", el.phone.value.trim());
    fd.append("contactMethod", contactMethod());
    fd.append("consent", el.consent.checked ? "yes" : "");
    fd.append("website", el.website.value);
    for (const f of state.photos) fd.append("photos", f, f.name);
    return fd;
  };

  const send = async () => {
    if (state.sending || state.preview) return;
    lock(true);
    say("Sending...");
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 15000);
    let res, body;
    try {
      res = await fetch("/api/quote", { method: "POST", body: buildData(), signal: ctrl.signal, headers: { Accept: "application/json" } });
      body = await res.json().catch(() => null);
    } catch {
      res = null;
    } finally {
      clearTimeout(timer);
    }
    lock(false);
    handle(res, body);
  };

  const handle = (res, body) => {
    if (res && res.status === 200 && body && body.ok === true) return showSuccess(body);
    if (res && res.status === 422 && body && body.errors && typeof body.errors === "object") {
      const keys = Object.keys(body.errors).filter((k) => STEP_OF[k]);
      if (keys.length) {
        const step = Math.min(...keys.map((k) => STEP_OF[k]));
        for (const k of keys) {
          const msg = String(body.errors[k]);
          if (k === "size" || k === "notes" || k === "contactMethod") {
            // No inline error slot designed for these: show the message in the step summary instead.
            continue;
          }
          setError(k, msg);
          state.touched.add(k);
        }
        show(step, false);
        updateSummary(step, true);
        const extra = keys.filter((k) => ["size", "notes", "contactMethod"].includes(k)).map((k) => String(body.errors[k]));
        if (extra.length) summaryEl(step).textContent += " " + extra.join(" ");
        (firstInvalid(step) || summaryEl(step)).focus();
        return;
      }
    }
    if (res && res.status === 429) return show("rate-limited");
    show("error");
  };

  el.send.addEventListener("click", () => {
    if (state.sending || state.preview) return;
    if (validateStep(3)) send();
  });
  for (const b of $$("[data-q-retry]")) b.addEventListener("click", () => {
    show(3);
    if (!state.preview && validateStep(3)) send();
  });

  // ---------- success / reset ----------
  const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
  const showSuccess = (body, sample) => {
    const first = (sample?.name ?? el.name.value).trim().split(/\s+/)[0] || "there";
    const email = (sample?.email ?? el.email.value).trim();
    $("[data-q-thanks]").textContent = `Thanks, ${first}. We will reply to ${email} within one business day (demo timing).`;
    const season = seasonsByKey[body.summary?.season] ? body.summary.season : state.season;
    const labels = serviceLabels(season, body.summary?.services || []);
    $("[data-q-summary]").textContent = [seasonLabel(season), labels.join(", ")].filter(Boolean).join(" · ");
    const n = Number(body.photoCount) || 0;
    const pc = $("[data-q-photo-count]");
    pc.textContent = `${plural(n, "photo", "photos")} attached`;
    pc.hidden = n === 0;
    $("[data-q-reference]").textContent = body.reference ? `Reference: ${body.reference} (demo)` : "";
    // Demo preview (Prompt 07): the line in the card and the panel below it, only when the response carries one.
    const shown = body.preview ? renderPreview(previewSlot, body.preview) : (clearPreview(previewSlot), false);
    demoNote?.classList.toggle("is-off", !shown);
    show("success");
    say("Request received");
  };

  const previewSlot = document.querySelector("[data-q-preview-slot]");
  const demoNote = $("[data-q-demo-note]");

  const reset = () => {
    clearPreview(previewSlot);
    demoNote?.classList.add("is-off");
    for (const c of [el.size, el.town, el.notes, el.name, el.email, el.phone, el.website]) c.value = "";
    el.consent.checked = false;
    const def = $(`input[name="contactMethod"][value="${Q.defaultContactMethod}"]`);
    if (def) def.checked = true;
    state.photos = [];
    renderFiles();
    for (const k of ["season", "services", "photos", "town", "name", "email", "phone", "consent"]) setError(k, "");
    for (const s of [1, 2, 3]) updateSummary(s, false);
    state.touched.clear();
    state.season = "";
    setSeason(seasonsByKey[heroSeason()] ? heroSeason() : form.dataset.defaultSeason || "winter");
    for (const c of $$("[data-q-service]")) c.setAttribute("aria-pressed", "false");
  };
  $("[data-q-restart]").addEventListener("click", () => {
    reset();
    show(1);
  });

  // ---------- init ----------
  setSeason(seasonsByKey[heroSeason()] ? heroSeason() : currentSeason());

  // Demo preview states (never linked, demo mode only, nothing sent).
  const demo = new URLSearchParams(location.search).get("demo");
  if (form.dataset.mode === "demo" && ["submitting", "server-error", "rate-limited", "success"].includes(demo)) {
    state.preview = true;
    // The Figma 28:142 sample (src/data/quote-preview.js): Jordan Lee, Winter, Seasonal contract, Lakeview.
    const sample = previewSample;
    setSeason(sample.season);
    for (const k of sample.services) $(`[data-q-service="${k}"]`)?.setAttribute("aria-pressed", "true");
    el.size.value = sample.size;
    el.town.value = sample.town;
    el.notes.value = sample.notes;
    el.name.value = sample.name;
    el.email.value = sample.email;
    el.consent.checked = true;
    state.photos = [new File([new Uint8Array(1024 * 1300)], "driveway.jpg", { type: "image/jpeg" })];
    renderFiles();
    if (demo === "submitting") { show(3, false); lock(true); state.sending = true; }
    else if (demo === "server-error") show("error", false);
    else if (demo === "rate-limited") show("rate-limited", false);
    else showSuccess({ reference: sample.reference, summary: { season: sample.season, services: sample.services },
      photoCount: sample.photoCount, preview: composePreview(sample) }, sample);
    if (demo === "success") $(".quote-panel__title", panels.success).blur();
  }
}
