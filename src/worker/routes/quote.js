// POST /api/quote (Prompt 06). Client: src/scripts/quote.js. Structure reused from P1's finished route.
// Order: Origin -> content type -> Content-Length (413 before reading) -> salted IP hash -> rate limit -> parse ->
//        honeypot -> Turnstile hook (off until prompt 08) -> validate -> store (R2 then D1, all or nothing) ->
//        notifications (Prompt 07; never fail the request).
// Responses: 200 { ok, reference, summary: { season, services }, photoCount, preview? }; 422 { ok: false, errors };
//            400 / 403 / 405 / 413 / 429 (Retry-After) / 500 as { ok: false }. All no-store, noindex, nosniff.
// preview (Prompt 07, additive; demo mode, saved submissions only):
//   { owner: { from, to, subject, lines[] }, customer: { from, to, subject, lines[] } }, built by the same compose
//   functions as the real emails (lib/messages.js), never with a photo link. Live mode and the honeypot: no preview.
// Mode comes from site.config.js (lib/mode.js). Tests pass { mode, adapter, liveOwnerEmail } as the fourth argument instead of
// a deploy-time switch (scripts/lib/qa-live-worker.js); the production entry never does.
// Logs only: reference, status, an error code, photo count, timing (lib/log.js).
import cfg from "../../config/quote.config.json";
import { json, fail } from "../lib/respond.js";
import { logEvent } from "../lib/log.js";
import { validateQuote } from "../lib/validate.js";
import { ipHash, checkRateLimit } from "../lib/rate-limit.js";
import { checkTurnstile } from "../lib/turnstile.js";
import { saveLead, clearOldHashes, makeReference } from "../lib/store.js";
import { deliverLead } from "../lib/notify.js";
import { composePreview } from "../lib/messages.js";
import { siteMode } from "../lib/mode.js";

const LOCAL_ORIGIN = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;

function originAllowed(request, mode) {
  const origin = request.headers.get("Origin");
  if (!origin) return true;                                     // non-browser clients send no Origin
  if (origin === new URL(request.url).origin) return true;
  return mode === "demo" && LOCAL_ORIGIN.test(origin);
}

/**
 * @param {Request} request @param {Record<string, any>} env @param {ExecutionContext} ctx
 * @param {{ mode?: "demo" | "live", adapter?: object, liveOwnerEmail?: string }} [opts] tests only; production uses
 *   site.config.js and the adapter lib/email-adapter.js picks.
 */
export async function handleQuote(request, env, ctx, { mode = siteMode(), adapter, liveOwnerEmail } = {}) {
  const started = Date.now();
  const done = (res, code, extra = {}) => { logEvent("quote", { status: res.status, code, ms: Date.now() - started, ...extra }); return res; };
  try {
    if (!originAllowed(request, mode)) return done(fail(403), "origin");
    const type = (request.headers.get("Content-Type") ?? "").toLowerCase();
    if (!type.startsWith("multipart/form-data")) return done(fail(400), "content_type");
    const lengthHeader = request.headers.get("Content-Length");
    const length = lengthHeader === null ? NaN : Number(lengthHeader);
    if (!Number.isFinite(length)) return done(fail(400), "no_length");
    if (length > cfg.maxBodyBytes) return done(fail(413), "too_large");

    const hash = await ipHash(request, env);
    if (!hash) return done(fail(500), "no_salt");               // fail closed: never count or store raw IPs
    const limit = await checkRateLimit(env, hash);
    if (!limit.allowed) return done(fail(429, { "Retry-After": String(limit.retryAfterSeconds) }), "rate_limited");

    let form;
    try { form = await request.formData(); } catch { return done(fail(400), "unreadable"); }

    // Honeypot: look like a normal success, store nothing, do not reveal the trap.
    const website = form.get("website");
    if (typeof website === "string" ? website.trim() !== "" : website !== null) {
      const season = cfg.seasons.some((s) => s.key === form.get("season")) ? form.get("season") : "winter";
      return done(json({ ok: true, reference: makeReference(), summary: { season, services: [] }, photoCount: 0 }), "honeypot");
    }

    const turnstile = await checkTurnstile(form, env);
    if (!turnstile.ok) return done(fail(403), "turnstile");

    const result = await validateQuote(form);
    if (!result.ok) return done(json({ ok: false, errors: result.errors }, 422), "invalid");

    const now = Date.now();
    // Demo: notify_status 'preview' is written in the same D1 batch as the lead. Live: 'pending' until delivery.
    const { reference, leadId } = await saveLead(env, result.data, result.photos, hash, now, mode, mode === "demo" ? "preview" : "pending");
    ctx.waitUntil(clearOldHashes(env, now).catch(() => {}));

    const { season, services } = result.data;
    const body = { ok: true, reference, summary: { season, services }, photoCount: result.photos.length };
    if (mode === "demo") {
      // Composed, shown on the page, never sent. A compose error only drops the preview, never the 200.
      try { body.preview = composePreview({ reference, ...result.data, photoCount: result.photos.length }); }
      catch { logEvent("quote", { ref: reference, code: "preview_failed" }, { warn: true }); }
    } else {
      // Live: send after the response. Failures are recorded on the lead and retried hourly; the visitor never sees them.
      const origin = new URL(request.url).origin;
      ctx.waitUntil(deliverLead(env, leadId, { now, origin, liveOwnerEmail, ...(adapter ? { adapter } : {}) })
        .catch(() => logEvent("notify", { ref: reference, code: "deliver_crashed" }, { warn: true })));
    }
    return done(json(body), "saved", { ref: reference, photos: result.photos.length });
  } catch {
    return done(fail(500), "unexpected");
  }
}
