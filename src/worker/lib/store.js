// Storage for quote requests (Prompt 06, reused from P1): D1 rows (quote_leads, quote_photos), R2 objects (photos).
// Save order: every photo into R2 first, then all D1 rows in one batch (a D1 batch is all-or-nothing). If an R2 put
// or the D1 batch fails, the objects already uploaded are deleted, so a failure part-way leaves nothing behind.
// Cleanup: R2 objects are deleted before their rows, so a failed R2 delete is simply retried on the next run.
import { siteConfig } from "../../../site.config.js";

const DAY = 24 * 3600 * 1000;
const iso = (ms) => new Date(ms).toISOString();

/** "KR-" + random 4 digits (1000 to 9999), or 5 digits when `wide`. Not sequential, so it does not reveal volume. */
export function makeReference(wide = false) {
  const [min, span] = wide ? [10000, 90000] : [1000, 9000];
  return `KR-${min + (crypto.getRandomValues(new Uint32Array(1))[0] % span)}`;
}

export function expiryFor(now, mode) {
  const { liveRetentionDays, demoRetentionDays } = siteConfig.limits;
  return iso(now + (mode === "live" ? liveRetentionDays : demoRetentionDays) * DAY);
}

/**
 * Save a validated lead and its photos. Returns { reference, leadId } or throws (nothing left behind).
 * @param {object} env @param {object} data cleaned fields @param {{ file: File, type: string, ext: string, bytes: number }[]} photos
 * @param {string} ipHash @param {number} now @param {"demo" | "live"} mode
 * @param {string} [notifyStatus] Prompt 07: demo writes 'preview' in the same D1 batch as the lead; live starts at
 *   'pending' and the delivery step updates it.
 */
export async function saveLead(env, data, photos, ipHash, now, mode, notifyStatus = "pending") {
  const folder = `quotes/${crypto.randomUUID()}`;
  const keys = [];
  try {
    for (const [i, p] of photos.entries()) {
      const key = `${folder}/${i + 1}.${p.ext}`;          // never the visitor's filename
      await env.UPLOADS.put(key, await p.file.arrayBuffer(), { httpMetadata: { contentType: p.type } });
      keys.push(key);
    }
    const created = iso(now);
    // The reference is UNIQUE: retry on a clash, and switch to 5 digits after five tries.
    for (let attempt = 0; attempt < 8; attempt++) {
      const reference = makeReference(attempt >= 5);
      const stmts = [
        env.DB.prepare(
          `INSERT INTO quote_leads (reference, created_at, expires_at, mode, season, services, size, town, notes, name, email,
             phone, contact_method, consent_at, photo_count, ip_hash, notify_status)
           VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17)`,
        ).bind(reference, created, expiryFor(now, mode), mode, data.season, JSON.stringify(data.services), data.size, data.town,
          data.notes, data.name, data.email, data.phone, data.contactMethod, created, photos.length, ipHash, notifyStatus),
        ...photos.map((p, i) => env.DB.prepare(
          "INSERT INTO quote_photos (lead_id, r2_key, content_type, bytes) VALUES ((SELECT id FROM quote_leads WHERE reference = ?1), ?2, ?3, ?4)",
        ).bind(reference, keys[i], p.type, p.bytes)),
      ];
      try {
        await env.DB.batch(stmts);
        const row = await env.DB.prepare("SELECT id FROM quote_leads WHERE reference = ?1").bind(reference).first();
        return { reference, leadId: row?.id };
      } catch (err) {
        if (/UNIQUE constraint failed: quote_leads\.reference/.test(String(err?.message ?? err))) continue;
        throw err;
      }
    }
    throw new Error("reference_exhausted");
  } catch (err) {
    if (keys.length) await env.UPLOADS.delete(keys).catch(() => {});
    throw err;
  }
}

/** Store a delivery result (Prompt 07). Never throws: the lead is already saved. Error is a short code only. */
export async function setNotifyResult(env, leadId, { status, attempts, error = "" }) {
  try {
    await env.DB.prepare("UPDATE quote_leads SET notify_status = ?1, notify_attempts = ?2, notify_error = ?3 WHERE id = ?4")
      .bind(status, attempts, error, leadId).run();
    return true;
  } catch { return false; }
}

/** A stored lead in the shape the email templates use, plus its delivery state and photo ids (in upload order). */
export async function loadLead(env, leadId) {
  const row = await env.DB.prepare(
    `SELECT id, reference, mode, season, services, size, town, notes, name, email, phone, contact_method, photo_count,
            notify_status, notify_attempts, notify_error FROM quote_leads WHERE id = ?1`,
  ).bind(leadId).first();
  if (!row) return null;
  const { results: photos } = await env.DB.prepare("SELECT id FROM quote_photos WHERE lead_id = ?1 ORDER BY id").bind(leadId).all();
  let services = [];
  try { services = JSON.parse(row.services); } catch {}
  return {
    id: row.id, reference: row.reference, mode: row.mode, season: row.season, services, size: row.size, town: row.town,
    notes: row.notes, name: row.name, email: row.email, phone: row.phone, contactMethod: row.contact_method,
    photoCount: row.photo_count, photoIds: photos.map((p) => p.id),
    notify: { status: row.notify_status, attempts: row.notify_attempts, error: row.notify_error },
  };
}

/** Clear the IP hash from leads older than limits.ipHashClearHours. */
export async function clearOldHashes(env, now = Date.now()) {
  const cutoff = iso(now - siteConfig.limits.ipHashClearHours * 3600 * 1000);
  const res = await env.DB.prepare("UPDATE quote_leads SET ip_hash = NULL WHERE ip_hash IS NOT NULL AND created_at <= ?1").bind(cutoff).run();
  return res?.meta?.changes ?? 0;
}

/**
 * Delete expired leads and their R2 objects, and clear old IP hashes. Safe to run often.
 * Called by the Cron Trigger (index.js scheduled) and by tests with a future time.
 * @param {object} env @param {number} now ms
 * @returns {Promise<{ deleted: number, photosDeleted: number, hashesCleared: number }>}
 */
export async function cleanupExpired(env, now = Date.now()) {
  const cutoff = iso(now);
  let deleted = 0;
  let photosDeleted = 0;
  for (let round = 0; round < 50; round++) {
    const { results: leads } = await env.DB.prepare("SELECT id FROM quote_leads WHERE expires_at <= ?1 ORDER BY id LIMIT 100").bind(cutoff).all();
    if (!leads.length) break;
    const ids = leads.map((l) => l.id);
    const marks = ids.map((_, i) => `?${i + 1}`).join(",");
    const { results: photos } = await env.DB.prepare(`SELECT r2_key FROM quote_photos WHERE lead_id IN (${marks})`).bind(...ids).all();
    const keys = photos.map((p) => p.r2_key);
    for (let i = 0; i < keys.length; i += 1000) await env.UPLOADS.delete(keys.slice(i, i + 1000));   // R2: up to 1000 keys per call
    await env.DB.prepare(`DELETE FROM quote_leads WHERE id IN (${marks})`).bind(...ids).run();       // photo rows cascade
    deleted += ids.length;
    photosDeleted += keys.length;
  }
  const hashesCleared = await clearOldHashes(env, now);
  return { deleted, photosDeleted, hashesCleared };
}
