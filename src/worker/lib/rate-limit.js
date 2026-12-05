// Rate limit for POST /api/quote: 5 per hour and 20 per day per visitor (site.config.js limits).
// Cloudflare's Workers Rate Limiting binding only supports 10 or 60 second periods
// (developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/, checked 2026-12-02), so the count is kept in
// D1 as in P1: recent quote_leads rows with the same ip_hash. Only saved leads count.
// The IP itself is never stored: only a salted SHA-256 hash (salt = secret IP_HASH_SALT). Hashes are cleared from
// leads older than limits.ipHashClearHours (store.js clearOldHashes, on every save and every hourly cron run).
import { siteConfig } from "../../../site.config.js";

const HOUR = 3600 * 1000;
const DAY = 24 * HOUR;

/** Salted hash of the visitor's IP. Null when the salt secret is missing (the caller fails closed). */
export async function ipHash(request, env) {
  const salt = env.IP_HASH_SALT;
  if (!salt) return null;
  const ip = request.headers.get("CF-Connecting-IP") ?? "unknown";
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${salt}:${ip}`));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** @returns {Promise<{ allowed: boolean, retryAfterSeconds?: number }>} */
export async function checkRateLimit(env, hash, now = Date.now()) {
  const { rateLimitPerHour, rateLimitPerDay } = siteConfig.limits;
  const { results } = await env.DB.prepare(
    "SELECT created_at FROM quote_leads WHERE ip_hash = ?1 AND created_at > ?2 ORDER BY created_at ASC",
  ).bind(hash, new Date(now - DAY).toISOString()).all();
  const times = results.map((r) => Date.parse(r.created_at));
  const lastHour = times.filter((t) => t > now - HOUR);
  const wait = (t, span) => Math.max(1, Math.ceil((t + span - now) / 1000));
  if (times.length >= rateLimitPerDay) return { allowed: false, retryAfterSeconds: wait(times[times.length - rateLimitPerDay], DAY) };
  if (lastHour.length >= rateLimitPerHour) return { allowed: false, retryAfterSeconds: wait(lastHour[lastHour.length - rateLimitPerHour], HOUR) };
  return { allowed: true };
}
