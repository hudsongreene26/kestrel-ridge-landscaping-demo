// Option labels for quote answers (season, service, contact method). The one place keys become words (Prompt 07):
// used by the browser success summary (src/scripts/quote.js) and the Worker's email templates
// (src/worker/lib/messages.js). The options themselves live in src/config/quote.config.json.
import cfg from "../config/quote.config.json";

const seasons = new Map(cfg.seasons.map((s) => [s.key, s]));
const allServices = new Map(cfg.seasons.flatMap((s) => s.services.map((x) => [x.key, x])));

/** "winter" -> "Winter"; "" for an unknown key. */
export const seasonLabel = (key) => seasons.get(key)?.label ?? "";

/**
 * Service keys -> labels, looked up in the season first, then in any season. Unknown keys come back as the key
 * itself (the Worker only ever passes validated keys).
 * @param {string} season @param {string[]} keys
 */
export function serviceLabels(season, keys) {
  const own = seasons.get(season)?.services ?? [];
  return (Array.isArray(keys) ? keys : []).map((k) => own.find((x) => x.key === k)?.label ?? allServices.get(k)?.label ?? String(k));
}

/** "phone" -> "Phone call"; "" for an unknown key. */
export const contactLabel = (key) => cfg.contactMethods.find((c) => c.key === key)?.label ?? "";
