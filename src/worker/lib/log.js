// The only logging the Worker does (reused from P1). Allowed fields: reference, HTTP status (or a notification status
// word), an error code, photo count, timing, attempt number, cleanup and retry counts (Prompt 07 added the last two).
// Never the body, names, emails, phones, notes, town, filenames, IP addresses, message text or photo tokens.
const ALLOWED = new Set(["ref", "status", "code", "photos", "ms", "attempt", "deleted", "photosDeleted", "hashesCleared",
  "retried", "sent", "failed", "gaveUp"]);

/**
 * @param {string} event
 * @param {Record<string, string | number | undefined>} fields
 * @param {{ warn?: boolean }} [opts] warn: written with console.error so it stands out in the logs
 */
export function logEvent(event, fields = {}, { warn = false } = {}) {
  const safe = { evt: event };
  for (const [k, v] of Object.entries(fields)) {
    if (ALLOWED.has(k) && v !== undefined && (typeof v === "number" || /^[A-Za-z0-9_.:-]{1,40}$/.test(String(v)))) safe[k] = v;
  }
  (warn ? console.error : console.log)(JSON.stringify(safe));
}
