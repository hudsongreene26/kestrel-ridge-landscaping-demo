// Server-side validation for POST /api/quote (Prompt 06, reusing P1's rules). Never trusts the client.
// Option keys, limits and messages come from src/config/quote.config.json, which the form uses too.
// Strings: NFC, control characters stripped (notes keeps line breaks), trimmed. Lengths count code points.
import cfg from "../../config/quote.config.json";
import { validatePhotos } from "./uploads.js";

const M = cfg.messages;
const SEASONS = new Map(cfg.seasons.map((s) => [s.key, new Set(s.services.map((x) => x.key))]));
const ALL_SERVICES = new Set(cfg.seasons.flatMap((s) => s.services.map((x) => x.key)));
const CONTACT_KEYS = new Set(cfg.contactMethods.map((c) => c.key));
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;   // pragmatic: one @, a dot in the domain, no spaces

/** Clean one text value. Files and missing fields become "". */
export function clean(value, { multiline = false } = {}) {
  if (typeof value !== "string") return "";
  let s = value.normalize("NFC");
  s = multiline
    ? s.replace(/\r\n?/g, "\n").replace(/[\u0000-\u0009\u000B-\u001F\u007F-\u009F]/g, "")
    : s.replace(/[\u0000-\u001F\u007F-\u009F]/g, "");
  return s.trim();
}
const len = (s) => [...s].length;

/**
 * Validate a parsed multipart body. Returns every error found (field -> message), or the cleaned data and photos.
 * @param {FormData} form
 */
export async function validateQuote(form) {
  const errors = {};

  const season = clean(form.get("season"));
  if (!SEASONS.has(season)) errors.season = M.season;

  // 1 to 4 services, no duplicates, each a key of the chosen season (any season's keys if the season itself is bad).
  const services = form.getAll("services").map((v) => clean(v));
  const allowed = SEASONS.get(season) ?? ALL_SERVICES;
  if (services.length < 1 || services.length > cfg.maxServices || new Set(services).size !== services.length || !services.every((k) => allowed.has(k))) {
    errors.services = M.services;
  }

  const size = clean(form.get("size"));
  if (len(size) > cfg.sizeMax) errors.size = M.size;

  const town = clean(form.get("town"));
  if (len(town) < cfg.townMin || len(town) > cfg.townMax) errors.town = M.town;

  const notes = clean(form.get("notes"), { multiline: true });
  if (len(notes) > cfg.notesMax) errors.notes = M.notes;

  const name = clean(form.get("name"));
  if (len(name) < cfg.nameMin || len(name) > cfg.nameMax) errors.name = M.name;

  const email = clean(form.get("email")).toLowerCase();
  if (!email || email.length > cfg.emailMax || !EMAIL_RE.test(email)) errors.email = M.email;

  const contactMethod = clean(form.get("contactMethod"));
  if (!CONTACT_KEYS.has(contactMethod)) errors.contactMethod = M.contactMethod;

  const phone = clean(form.get("phone"));
  if (phone) {
    const digits = phone.replace(/[\s\-.()]/g, "").replace(/^\+/, "");
    if (!/^\d+$/.test(digits) || digits.length < cfg.phoneMinDigits || digits.length > cfg.phoneMaxDigits) errors.phone = M.phone;
  } else if (contactMethod === "phone" || contactMethod === "text") {
    errors.phone = M.phoneNeeded;
  }

  if (clean(form.get("consent")) !== "yes") errors.consent = M.consent;

  const photoCheck = await validatePhotos(form.getAll("photos"));
  if (!photoCheck.ok) errors.photos = photoCheck.error;

  if (Object.keys(errors).length) return { ok: false, errors };
  return { ok: true, data: { season, services, size, town, notes, name, email, phone, contactMethod }, photos: photoCheck.photos };
}
