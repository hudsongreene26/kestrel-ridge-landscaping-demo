// Notification delivery (Prompt 07; adapted from P1's lib/notify.js). Replaces the Prompt 06 stubs (src/worker/notify.js).
// Demo mode never comes here: the quote route composes both emails, returns them as an on-page preview and stores
// notify_status 'preview' in the same D1 batch as the lead. Live mode runs deliverLead() after the response
// (ctx.waitUntil); the hourly job retries 'failed' leads (retryFailedNotifications).
//
// A delivery failure never changes the visitor's response and never loses or alters the lead: only notify_status,
// notify_attempts and notify_error (a short code) change. Logs: reference, status word, code, attempt number.
import { siteConfig } from "../../../site.config.js";
import { composeOwnerEmail, composeCustomerEmail } from "./messages.js";
import { makePhotoToken, linkExpiry } from "./photo-links.js";
import { loadLead, setNotifyResult } from "./store.js";
import { pickAdapter } from "./email-adapter.js";
import { logEvent } from "./log.js";

const N = siteConfig.notify;
const HOUR = 3600 * 1000;

/** One delivery attempt. A message with a bad address (messages.js addressOk) is never handed to the adapter. */
export async function attempt(adapter, message) {
  if (message?.addressesOk !== true) return { ok: false, code: "invalid_address" };
  try {
    const r = await adapter.deliver(message);
    return r?.ok === true ? { ok: true } : { ok: false, code: String(r?.code || "unknown").slice(0, 32) };
  } catch {
    return { ok: false, code: "adapter_threw" };
  }
}

/** Private photo links for the owner email, or null when they cannot be made (missing secret or origin). */
async function photoLinks(env, lead, { now, origin }) {
  if (!lead.photoIds.length) return [];
  const base = N.linkOrigin || origin;
  if (!env.PHOTO_LINK_SECRET || !base) {
    logEvent("notify", { ref: lead.reference, code: env.PHOTO_LINK_SECRET ? "no_link_origin" : "no_photo_secret" }, { warn: true });
    return null;
  }
  const expires = linkExpiry(now, N.photoLinkHours[lead.mode === "live" ? "live" : "demo"]);
  return Promise.all(lead.photoIds.map(async (photo) =>
    `${base}/api/photo/${await makePhotoToken(env.PHOTO_LINK_SECRET, { lead: lead.id, photo, expires })}`));
}

/**
 * Send the owner email, then the customer acknowledgment (only if the owner email went out, unless config says to
 * send both regardless). A retry after a customer-only failure ("customer:<code>") sends only the acknowledgment.
 * @param {object} env @param {number} leadId
 * @param {{ now?: number, origin?: string, adapter?: object, liveOwnerEmail?: string }} opts adapter and
 *   liveOwnerEmail: tests only (production: the binding-based choice and site.config.js)
 * @returns {Promise<{ status: "sent" | "failed" | "skipped", attempt?: number }>}
 */
export async function deliverLead(env, leadId, { now = Date.now(), origin = "", adapter = pickAdapter(env), liveOwnerEmail } = {}) {
  let lead;
  try { lead = await loadLead(env, leadId); } catch { lead = null; }
  if (!lead || lead.mode !== "live") return { status: "skipped" };

  const attemptNo = (lead.notify.attempts || 0) + 1;
  const customerOnly = lead.notify.status === "failed" && lead.notify.error.startsWith("customer:");
  let error = "";

  if (!customerOnly) {
    const owner = composeOwnerEmail(lead, { mode: "live", photoLinks: await photoLinks(env, lead, { now, origin }), ...(liveOwnerEmail ? { liveOwnerEmail } : {}) });
    const r = await attempt(adapter, owner);
    if (!r.ok) error = `owner:${r.code}`;
  }
  if (!error || N.sendCustomerIfOwnerFails) {
    const r = await attempt(adapter, composeCustomerEmail(lead, { mode: "live" }));
    if (!r.ok && !error) error = `customer:${r.code}`;
  }

  const status = error ? "failed" : "sent";
  await setNotifyResult(env, lead.id, { status, attempts: attemptNo, error });
  logEvent("notify", { ref: lead.reference, status, code: error || "ok", attempt: attemptNo }, { warn: Boolean(error) });
  if (error && attemptNo >= N.maxAttempts) logEvent("notify_giveup", { ref: lead.reference, code: error, attempt: attemptNo }, { warn: true });
  return { status, attempt: attemptNo };
}

/**
 * Hourly retry (live leads only): 'failed' leads with fewer than maxAttempts attempts, and 'pending' leads older than
 * an hour (their first delivery never finished). Called by the cron next to cleanupExpired; tests pass a fixed time.
 * @param {object} env @param {number} now ms @param {{ adapter?: object, liveOwnerEmail?: string }} [opts] tests only
 */
export async function retryFailedNotifications(env, now = Date.now(), { adapter = pickAdapter(env), liveOwnerEmail } = {}) {
  const stale = new Date(now - HOUR).toISOString();
  const { results } = await env.DB.prepare(
    `SELECT id FROM quote_leads WHERE mode = 'live' AND notify_attempts < ?1
       AND (notify_status = 'failed' OR (notify_status = 'pending' AND created_at <= ?2)) ORDER BY id LIMIT 50`,
  ).bind(N.maxAttempts, stale).all();
  const out = { retried: 0, sent: 0, failed: 0, gaveUp: 0 };
  for (const { id } of results) {
    const r = await deliverLead(env, id, { now, adapter, liveOwnerEmail });
    if (r.status === "skipped") continue;
    out.retried++;
    if (r.status === "sent") out.sent++;
    else { out.failed++; if (r.attempt >= N.maxAttempts) out.gaveUp++; }
  }
  return out;
}
