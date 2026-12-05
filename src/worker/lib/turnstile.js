// Turnstile: the one place the bot-check token will be verified (prompt 08 builds it, as in P1).
// While site.config.js has turnstile.enabled false, it answers "not required yet" and nothing is called.
// The secret will be env.TURNSTILE_SECRET_KEY (a secret binding, never in a file).
import { siteConfig } from "../../../site.config.js";

export const SITEVERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";

/**
 * @param {FormData} form @param {Record<string, any>} env
 * @returns {Promise<{ ok: true, status: "not_required" } | { ok: boolean, status: number }>}
 */
export async function checkTurnstile(form, env) {
  if (!siteConfig.turnstile?.enabled) return { ok: true, status: "not_required" };
  throw new Error("Turnstile is switched on in site.config.js but not built yet (prompt 08).");
}
