// Quote endpoint tests (Prompt 06): Node's built-in test runner + fetch against `wrangler dev --local`.
// Structure reused from P1's scripts/qa-worker.mjs (no Turnstile yet; P3 fields, seasons and references).
// Usage (after `npm run build`):  npm run qa:worker
// Starts its own Wrangler on port 8789 with a throwaway local state (D1 + R2) and a throwaway IP_HASH_SALT in a
// temporary env file outside the repo (never printed, deleted afterwards). Nothing is sent to Cloudflare.
// Writes to the brief folder's qa/: worker-report-<stamp>.json, worker-test-output.txt, worker-wrangler-log.txt,
// worker-form-success-1440.png, worker-form-server-error-1440.png, worker-privacy-1440.png.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, readdirSync, rmSync, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { randomBytes } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { launch, sleep } from "./lib/cdp.mjs";
import { runStamp } from "./lib/stamp.mjs";

const cfg = (await import("../src/config/quote.config.json", { with: { type: "json" } })).default;
const M = cfg.messages;
const DB_NAME = "kestrel-ridge-leads";
const CRON = "17 * * * *";
const SITE = resolve(import.meta.dirname, "..");
const PORT = Number(process.env.QA_WORKER_PORT ?? 8789);
const BASE = `http://127.0.0.1:${PORT}`;
const OUT = process.env.QA_DIR ?? "../brief/qa";
mkdirSync(OUT, { recursive: true });
const TMP = mkdtempSync(join(tmpdir(), "qa-worker-"));
const STATE = join(TMP, "state");
const ENV_FILE = join(TMP, "test.env");
const isWin = process.platform === "win32";
const report = { generated: new Date().toISOString(), base: BASE, results: [] };
let wrangler;
let log = "";
const pii = new Set();          // every personal-looking string sent in a test: must never appear in the logs

// ---------- server ----------
function wranglerCli(args, opts = {}) {
  return execFileSync(isWin ? "npx.cmd" : "npx", ["wrangler", ...args], { cwd: SITE, encoding: "utf8", shell: isWin, env: { ...process.env, CI: "1" }, ...opts });
}
async function startServer() {
  wrangler = spawn(isWin ? "npx.cmd" : "npx", ["wrangler", "dev", "--local", "--port", String(PORT), "--persist-to", `"${STATE}"`,
    "--env-file", `"${ENV_FILE}"`, "--show-interactive-dev-session=false"], { cwd: SITE, shell: isWin, env: { ...process.env, CI: "1" } });
  wrangler.stdout.on("data", (d) => { log += d; });
  wrangler.stderr.on("data", (d) => { log += d; });
  for (let i = 0; i < 120; i++) {
    try { if ((await fetch(BASE + "/")).ok) return; } catch {}
    await sleep(500);
  }
  throw new Error("wrangler dev did not start");
}
function stopServer() {
  if (!wrangler) return;
  try { isWin ? execFileSync("taskkill", ["/pid", String(wrangler.pid), "/T", "/F"], { stdio: "ignore" }) : wrangler.kill("SIGTERM"); } catch {}
  wrangler = undefined;
}

// ---------- storage inspection (read-only, straight from the local D1 / R2 files) ----------
const sqliteIn = (dir) => join(dir, readdirSync(dir).find((f) => /^[0-9a-f]{64}\.sqlite$/.test(f)));
const d1 = () => new DatabaseSync(sqliteIn(join(STATE, "v3/d1/miniflare-D1DatabaseObject")), { readOnly: true });
const r2 = () => new DatabaseSync(sqliteIn(join(STATE, "v3/r2/miniflare-R2BucketObject")), { readOnly: true });
const q = (db, sql, ...a) => { const h = db(); try { return h.prepare(sql).all(...a); } finally { h.close(); } };
const r2Exists = () => { try { return Boolean(readdirSync(join(STATE, "v3/r2/miniflare-R2BucketObject")).find((f) => /^[0-9a-f]{64}\.sqlite$/.test(f))); } catch { return false; } };
const counts = () => ({
  leads: q(d1, "SELECT COUNT(*) AS n FROM quote_leads")[0].n,
  photos: q(d1, "SELECT COUNT(*) AS n FROM quote_photos")[0].n,
  objects: r2Exists() ? q(r2, "SELECT COUNT(*) AS n FROM _mf_objects")[0].n : 0,
});

// ---------- requests ----------
let ipN = 10;
const nextIp = () => `203.0.113.${ipN++}`;
const bytes = (n, head = []) => { const b = new Uint8Array(n); b.set(head); return b; };
const JPEG = (n = 2048) => bytes(n, [0xff, 0xd8, 0xff, 0xe0]);
const PNG = (n = 2048) => bytes(n, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const WEBP = (n = 2048) => bytes(n, [0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50]);
const BASE_FIELDS = {
  season: "winter", services: ["seasonal-contract"], size: "About 60 feet", town: "Lakeview Test Town",
  notes: "Long gravel driveway with two steps.", name: "Robin Tester", email: "robin.tester@example.com",
  phone: "", contactMethod: "email", consent: "yes", website: "",
};
const PII_FIELDS = ["name", "email", "phone", "notes", "town", "size", "website"];
function body(over = {}, photos = []) {
  const f = { ...BASE_FIELDS, ...over };
  const fd = new FormData();
  for (const [k, v] of Object.entries(f)) {
    if (v === undefined) continue;
    for (const x of Array.isArray(v) ? v : [v]) {
      fd.append(k, x);
      if (typeof x === "string" && x.length >= 6 && PII_FIELDS.includes(k)) pii.add(x);
    }
  }
  for (const p of photos) { fd.append("photos", new Blob([p.data], { type: p.type ?? "image/jpeg" }), p.name); pii.add(p.name); }
  return fd;
}
async function post(fd, { ip = nextIp(), origin, headers = {} } = {}) {
  pii.add(ip);
  const h = { "CF-Connecting-IP": ip, ...headers };
  if (origin) h.Origin = origin;
  const res = await fetch(`${BASE}/api/quote`, { method: "POST", body: fd, headers: h });
  const text = await res.text();
  let json; try { json = JSON.parse(text); } catch {}
  return { status: res.status, json, text, headers: Object.fromEntries(res.headers) };
}
const rec = (name, pass, detail) => report.results.push({ name, pass, detail });
const checks = [];
function check(name, fn) { checks.push({ name, fn }); }

async function setup() {
  writeFileSync(ENV_FILE, `IP_HASH_SALT=${randomBytes(32).toString("base64")}\n`);   // throwaway, never printed
  wranglerCli(["d1", "migrations", "apply", DB_NAME, "--local", "--persist-to", `"${STATE}"`]);
  await startServer();
}
function teardown() {
  stopServer();
  try { rmSync(TMP, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 }); }
  catch { report.tempLeftBehind = "temporary test state could not be deleted (locked); it holds only test data and the throwaway salt"; }
  const passed = report.results.filter((r) => r.pass).length;
  report.summary = `${passed}/${report.results.length} passed`;
  const file = `worker-report-${runStamp()}.json`;
  writeFileSync(join(OUT, file), JSON.stringify(report, null, 2));
  writeFileSync(join(OUT, "worker-test-output.txt"),
    report.results.map((r) => `${r.pass ? "PASS" : "FAIL"}  ${r.name}${r.pass ? "" : "\n      " + r.detail}`).join("\n") + `\n\n${report.summary}\nReport: ${file}\n`);
  console.log(`\n${report.summary}. Report: ${join(OUT, file)}`);
}

// ---------- 1. a valid submission ----------
let validRef;
check("Valid submission with two photos: 200, one D1 row, two R2 objects, KR-#### reference, expiry 7 days out", async () => {
  const before = counts();
  const r = await post(body({ services: ["seasonal-contract", "ice-salt"] }, [{ name: "driveway-before.jpg", data: JPEG() }, { name: "front-steps.png", data: PNG(), type: "image/png" }]));
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.ok, true);
  assert.match(r.json.reference, /^KR-\d{4}$/);
  assert.deepEqual(r.json.summary, { season: "winter", services: ["seasonal-contract", "ice-salt"] });
  assert.equal(r.json.photoCount, 2);
  for (const [k, v] of [["x-robots-tag", "noindex, nofollow"], ["x-content-type-options", "nosniff"], ["cache-control", "no-store"]]) assert.equal(r.headers[k], v);
  assert.equal(r.headers["access-control-allow-origin"], undefined);
  assert.equal(r.headers["set-cookie"], undefined);
  const after = counts();
  assert.deepEqual({ leads: after.leads - before.leads, photos: after.photos - before.photos, objects: after.objects - before.objects }, { leads: 1, photos: 2, objects: 2 });
  const [row] = q(d1, "SELECT * FROM quote_leads WHERE reference = ?", r.json.reference);
  const days = (Date.parse(row.expires_at) - Date.parse(row.created_at)) / 86400000;
  assert.equal(days, 7);
  assert.equal(row.mode, "demo");
  assert.equal(row.season, "winter");
  // Prompt 07: demo leads are stored as 'preview' (composed and shown, never sent) in the same batch as the lead.
  assert.equal(row.notify_status, "preview", "demo lead stored with notify_status 'preview'");
  assert.equal(row.notify_attempts, 0);
  assert.equal(row.notify_error, "");
  assert.ok(r.json.preview?.owner && r.json.preview?.customer, "demo 200 carries the email preview");
  assert.match(row.ip_hash, /^[0-9a-f]{64}$/);
  const photos = q(d1, "SELECT r2_key, content_type, bytes FROM quote_photos WHERE lead_id = ? ORDER BY id", row.id);
  assert.match(photos[0].r2_key, /^quotes\/[0-9a-f-]{36}\/1\.jpg$/);
  assert.match(photos[1].r2_key, /^quotes\/[0-9a-f-]{36}\/2\.png$/);
  assert.deepEqual(photos.map((p) => [p.content_type, p.bytes]), [["image/jpeg", 2048], ["image/png", 2048]]);
  const objs = q(r2, "SELECT key, size, http_metadata FROM _mf_objects WHERE key IN (?, ?)", photos[0].r2_key, photos[1].r2_key);
  assert.equal(objs.length, 2);
  assert.ok(!JSON.stringify(objs).includes("driveway-before"), "visitor filename must not be stored");
  validRef = r.json.reference;
  return { reference: r.json.reference, expiresInDays: days, photoKeys: photos.map((p) => p.r2_key), r2: objs.map((o) => ({ key: o.key, size: o.size, meta: o.http_metadata })) };
});

// ---------- 2. each season ----------
for (const s of cfg.seasons) {
  check(`Valid submission for ${s.label}: 200, season and service keys echoed`, async () => {
    const services = s.services.slice(0, 2).map((x) => x.key);
    const r = await post(body({ season: s.key, services }));
    assert.equal(r.status, 200, r.text);
    assert.deepEqual(r.json.summary, { season: s.key, services });
    const [row] = q(d1, "SELECT season, services FROM quote_leads WHERE reference = ?", r.json.reference);
    assert.deepEqual({ season: row.season, services: JSON.parse(row.services) }, { season: s.key, services });
    return r.json;
  });
}

// ---------- 3. each validation error on its own field ----------
const fieldCases = [
  ["season missing", { season: undefined }, [], "season", M.season],
  ["season not one of the four", { season: "autumn" }, [], "season", M.season],
  ["service key from the wrong season (winter key with spring)", { season: "spring", services: ["seasonal-contract"] }, [], "services", M.services],
  ["services missing", { services: [] }, [], "services", M.services],
  ["services unknown key", { services: ["roof"] }, [], "services", M.services],
  ["services duplicated", { services: ["one-time-plow", "one-time-plow"] }, [], "services", M.services],
  ["more than 4 services", { services: ["one-time-plow", "seasonal-contract", "walkway-shoveling", "ice-salt", "leaf-removal"] }, [], "services", M.services],
  ["size over 60 characters", { size: "s".repeat(61) }, [], "size", M.size],
  ["town under 2 characters", { town: "X" }, [], "town", M.town],
  ["town over 100 characters", { town: "T".repeat(101) }, [], "town", M.town],
  ["notes over 1000 characters", { notes: "n".repeat(1001) }, [], "notes", M.notes],
  ["name under 2 characters", { name: " R " }, [], "name", M.name],
  ["name over 100 characters", { name: "N".repeat(101) }, [], "name", M.name],
  ["email invalid", { email: "robin@" }, [], "email", M.email],
  ["email with a space", { email: "robin tester@example.com" }, [], "email", M.email],
  ["email over 254 characters", { email: `${"a".repeat(250)}@example.com` }, [], "email", M.email],
  ["phone under 10 digits", { phone: "(507) 555" }, [], "phone", M.phone],
  ["phone over 15 digits", { phone: "+1 507 555 0178 0178 99" }, [], "phone", M.phone],
  ["phone with letters", { phone: "507-555-PLOW" }, [], "phone", M.phone],
  ["contactMethod not an option", { contactMethod: "pigeon" }, [], "contactMethod", M.contactMethod],
  ["Text message chosen with no phone", { contactMethod: "text", phone: "" }, [], "phone", M.phoneNeeded],
  ["consent missing", { consent: undefined }, [], "consent", M.consent],
  ["text file renamed .jpg", {}, [{ name: "notes.jpg", data: new TextEncoder().encode("just some text, not a photo at all"), type: "image/jpeg" }], "photos", M.fileType],
  ["photo of 8 MB + 1 byte", {}, [{ name: "big.jpg", data: JPEG(cfg.maxPhotoBytes + 1) }], "photos", M.fileSize],
  ["sixth photo", {}, Array.from({ length: 6 }, (_, i) => ({ name: `p${i}.webp`, data: WEBP(), type: "image/webp" })), "photos", M.fileCount],
  ["zero-byte photo", {}, [{ name: "empty.jpg", data: new Uint8Array(0) }], "photos", M.fileEmpty],
];
for (const [label, over, photos, field, message] of fieldCases) {
  check(`422 on ${field} only: ${label}`, async () => {
    const before = counts();
    const r = await post(body(over, photos));
    assert.equal(r.status, 422, r.text);
    assert.deepEqual(r.json, { ok: false, errors: { [field]: message } });
    assert.deepEqual(counts(), before, "nothing stored");
    return r.json.errors;
  });
}
check("Phone with spaces, dots, dashes, parentheses and a leading + is accepted (Phone call)", async () => {
  const r = await post(body({ phone: "+1 (507) 555-0178", contactMethod: "phone" }));
  assert.equal(r.status, 200, r.text);
  return r.json;
});
check("Five valid photos (JPEG, PNG, WebP mix) are accepted, types decided by bytes", async () => {
  const r = await post(body({}, [JPEG(), PNG(), WEBP(), JPEG(), PNG()].map((d, i) => ({ name: `ok${i}.png`, data: d, type: "image/png" }))));
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.photoCount, 5);
  const keys = q(d1, "SELECT p.r2_key, p.content_type FROM quote_photos p JOIN quote_leads l ON l.id = p.lead_id WHERE l.reference = ? ORDER BY p.id", r.json.reference);
  assert.deepEqual(keys.map((k) => k.content_type), ["image/jpeg", "image/png", "image/webp", "image/jpeg", "image/png"]);
  return keys.map((k) => k.r2_key.split("/").pop());
});

// ---------- 4. several errors at once ----------
check("Several errors at once come back in one 422", async () => {
  const r = await post(body({ season: "spring", services: [], town: "", name: "", email: "nope", phone: "12", consent: undefined, size: "x".repeat(70) },
    [{ name: "x.jpg", data: new Uint8Array(0) }]));
  assert.equal(r.status, 422);
  assert.deepEqual(Object.keys(r.json.errors).sort(), ["consent", "email", "name", "phone", "photos", "services", "size", "town"]);
  return r.json.errors;
});

// ---------- 5. honeypot ----------
check("Honeypot filled: 200 with a believable reference, photoCount 0, nothing stored", async () => {
  const before = counts();
  const r = await post(body({ website: "https://spam.example" }, [{ name: "bot.jpg", data: JPEG() }]));
  assert.equal(r.status, 200);
  assert.equal(r.json.ok, true);
  assert.match(r.json.reference, /^KR-\d{4}$/);
  assert.equal(r.json.photoCount, 0);
  assert.deepEqual(counts(), before);
  await sleep(300);
  assert.ok(/"code":"honeypot"/.test(log), "logged as honeypot only");
  return r.json;
});

// ---------- 6. rate limit ----------
check("Sixth request in an hour from one IP gets 429 with Retry-After; another visitor is not affected", async () => {
  const ip = nextIp();
  const statuses = [];
  for (let i = 0; i < 5; i++) statuses.push((await post(body(), { ip })).status);
  const sixth = await post(body(), { ip });
  assert.deepEqual(statuses, [200, 200, 200, 200, 200]);
  assert.equal(sixth.status, 429);
  assert.deepEqual(sixth.json, { ok: false });
  const ra = Number(sixth.headers["retry-after"]);
  assert.ok(ra > 3500 && ra <= 3600, `Retry-After ${ra}`);
  assert.equal((await post(body(), { ip: nextIp() })).status, 200);
  return { statuses: [...statuses, sixth.status], retryAfter: ra };
});

// ---------- 7. method, origin, size, content type ----------
check("GET returns 405 with Allow: POST", async () => {
  const r = await fetch(`${BASE}/api/quote`);
  assert.equal(r.status, 405);
  assert.equal(r.headers.get("allow"), "POST");
  assert.deepEqual(await r.json(), { ok: false });
  assert.equal(r.headers.get("x-robots-tag"), "noindex, nofollow");
  assert.equal(r.headers.get("x-content-type-options"), "nosniff");
  return { status: r.status, allow: r.headers.get("allow") };
});
check("Wrong Origin returns 403; same origin and local dev origins are allowed", async () => {
  const bad = await post(body(), { origin: "https://evil.example" });
  const same = await post(body(), { origin: BASE });
  const local = await post(body(), { origin: "http://localhost:4321" });
  assert.equal(bad.status, 403);
  assert.deepEqual(bad.json, { ok: false });
  assert.equal(same.status, 200);
  assert.equal(local.status, 200);
  return { evil: bad.status, sameOrigin: same.status, localhost: local.status };
});
check("Body over the 42 MB limit returns 413 (decided from Content-Length, body never parsed)", async () => {
  const before = counts();
  const r = await post(body({}, [{ name: "huge.jpg", data: JPEG(cfg.maxBodyBytes + 1024) }]));
  assert.equal(r.status, 413);
  assert.deepEqual(r.json, { ok: false });
  assert.deepEqual(counts(), before);
  await sleep(200);
  assert.ok(/"status":413,"code":"too_large"/.test(log), "rejected by the length check, not by validation");
  return { status: r.status, bodyBytes: cfg.maxBodyBytes + 1024, limit: cfg.maxBodyBytes };
});
check("Wrong content type and an unreadable body return 400", async () => {
  const jsonType = await fetch(`${BASE}/api/quote`, { method: "POST", headers: { "Content-Type": "application/json", "CF-Connecting-IP": nextIp() }, body: JSON.stringify(BASE_FIELDS) });
  const broken = await fetch(`${BASE}/api/quote`, { method: "POST", headers: { "Content-Type": "multipart/form-data; boundary=nope", "CF-Connecting-IP": nextIp() }, body: "this is not multipart" });
  assert.equal(jsonType.status, 400);
  assert.equal(broken.status, 400);
  assert.deepEqual(await broken.json(), { ok: false });
  return { json: jsonType.status, broken: broken.status };
});
check("GET /api/projects is still the 501 stub", async () => {
  const r = await fetch(`${BASE}/api/projects`);
  assert.equal(r.status, 501);
  assert.equal(r.headers.get("x-robots-tag"), "noindex, nofollow");
  return { status: r.status };
});

// ---------- 8. nothing left behind ----------
check("No data left behind after a rejected request (valid photos + one bad field, or one bad photo)", async () => {
  const before = counts();
  const a = await post(body({ email: "bad" }, [{ name: "a.jpg", data: JPEG() }, { name: "b.png", data: PNG(), type: "image/png" }]));
  assert.equal(a.status, 422);
  assert.deepEqual(counts(), before);
  const b = await post(body({}, [{ name: "a.jpg", data: JPEG() }, { name: "c.txt.jpg", data: new TextEncoder().encode("nope") }]));
  assert.equal(b.status, 422);
  assert.deepEqual(counts(), before, "a valid photo next to a bad one is not stored either");
  return { before, after: counts() };
});

// ---------- 9. Unicode ----------
check("Unicode and emoji are stored as NFC and returned intact; control characters stripped", async () => {
  const decomposed = "Zoe\u0308 \u00c5ngstr\u00f6m \u674e \ud83d\udc77\ud83c\udffd\u200d\u2640\ufe0f";   // ë as e + combining diaeresis
  const r = await post(body({ name: decomposed, town: "Saint Pe\u0301ter \u2744\ufe0f", notes: "Plow before 7 \u2603\ufe0f,\r\nplease salt the steps.\u0007", email: "ZOE@Example.COM" }));
  assert.equal(r.status, 200, r.text);
  const [row] = q(d1, "SELECT name, town, notes, email FROM quote_leads WHERE reference = ?", r.json.reference);
  assert.equal(row.name, decomposed.normalize("NFC"));
  assert.ok(row.name.includes("Zo\u00eb"));
  assert.ok(row.name.endsWith("\ud83d\udc77\ud83c\udffd\u200d\u2640\ufe0f"));
  assert.equal(row.town, "Saint P\u00e9ter \u2744\ufe0f");
  assert.equal(row.notes, "Plow before 7 \u2603\ufe0f,\nplease salt the steps.");
  assert.equal(row.email, "zoe@example.com");
  report.unicodeRow = row;
  return { stored: row, responseSummary: r.json.summary };
});

// ---------- 10. schema and one stored row ----------
check("Final D1 schema and one stored row", async () => {
  const out = wranglerCli(["d1", "execute", DB_NAME, "--local", "--persist-to", `"${STATE}"`, "--json",
    "--command", `"SELECT type, name, sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' AND name NOT LIKE 'd1_%' ORDER BY type DESC, name"`]);
  const schema = JSON.parse(out)[0].results;
  assert.ok(schema.some((s) => s.name === "quote_leads") && schema.some((s) => s.name === "quote_photos"));
  const leadsSql = schema.find((s) => s.name === "quote_leads").sql;
  assert.match(leadsSql, /notify_attempts INTEGER NOT NULL DEFAULT 0/, "migration 0002 applied");
  assert.match(leadsSql, /notify_error\s+TEXT\s+NOT NULL DEFAULT ''/, "migration 0002 applied");
  assert.ok(schema.some((s) => s.name === "idx_quote_leads_notify"), "notify index from 0002");
  report.schema = schema.map((s) => s.sql).filter(Boolean);
  const [row] = q(d1, "SELECT * FROM quote_leads WHERE reference = ?", validRef);
  report.storedRow = { ...row, ip_hash: row.ip_hash ? `${row.ip_hash.slice(0, 8)}... (64 hex chars, salted SHA-256)` : null };
  report.storedPhotos = q(d1, "SELECT id, lead_id, r2_key, content_type, bytes FROM quote_photos WHERE lead_id = ?", row.id);
  return { tables: schema.map((s) => `${s.type} ${s.name}`) };
});

// ---------- 11. cleanupExpired ----------
check("cleanupExpired with a future time removes expired rows and their R2 objects, keeps unexpired ones", async () => {
  // Keep one lead that has photos "unexpired" at the future time (set through Wrangler, not by editing files).
  const keepRef = q(d1, "SELECT reference FROM quote_leads WHERE photo_count > 0 ORDER BY id DESC LIMIT 1")[0].reference;
  const far = new Date(Date.now() + 30 * 86400000).toISOString();
  wranglerCli(["d1", "execute", DB_NAME, "--local", "--persist-to", `"${STATE}"`, "--command", `"UPDATE quote_leads SET expires_at = '${far}' WHERE reference = '${keepRef}'"`]);
  const keepPhotoKeys = q(d1, "SELECT p.r2_key FROM quote_photos p JOIN quote_leads l ON l.id = p.lead_id WHERE l.reference = ?", keepRef).map((x) => x.r2_key);
  const before = counts();
  const future = Date.now() + 8 * 86400000;
  const res = await fetch(`${BASE}/cdn-cgi/local/scheduled?cron=${encodeURIComponent(CRON)}&time=${future}`);
  assert.ok(res.ok, `scheduled trigger answered ${res.status}`);
  for (let i = 0; i < 40 && counts().leads !== 1; i++) await sleep(250);
  const afterC = counts();
  const left = q(d1, "SELECT reference, ip_hash FROM quote_leads");
  assert.deepEqual(left.map((l) => l.reference), [keepRef]);
  assert.equal(left[0].ip_hash, null, "IP hash cleared once older than 23 hours");
  assert.ok(keepPhotoKeys.length > 0);
  assert.equal(afterC.photos, keepPhotoKeys.length);
  assert.deepEqual(q(r2, "SELECT key FROM _mf_objects").map((o) => o.key).sort(), [...keepPhotoKeys].sort());
  await sleep(300);
  const cleanupLog = log.match(/\{"evt":"cleanup"[^}]*\}/g)?.pop();
  return { before, after: afterC, kept: keepRef, cleanupLog };
});

// ---------- 12. the real form, in a browser ----------
const FILL = (name, email, notes, withPhoto) => `(async () => {
  const wait = (ms) => new Promise((x) => setTimeout(x, ms));
  const sec = document.getElementById("quote"); sec.scrollIntoView({ behavior: "instant" });
  for (let i = 0; i < 160 && !document.querySelector("[data-quote-form]")?.dataset.ready; i++) await wait(50);
  const f = document.querySelector("[data-quote-form]"); const $ = (s) => f.querySelector(s);
  $('[data-q-season="winter"]').click(); await wait(50);
  $('[data-q-service="seasonal-contract"]').click();
  $("#q-size").value = "About 80 feet";
  $('[data-panel="1"] [data-q-next]').click(); await wait(150);
  $("#q-town").value = "Browserville"; $("#q-notes").value = ${JSON.stringify(notes)};
  ${withPhoto ? `const jpeg = new Uint8Array(4096); jpeg.set([0xff, 0xd8, 0xff, 0xe0]);
  const dt = new DataTransfer(); dt.items.add(new File([jpeg], "browser-driveway.jpg", { type: "image/jpeg" }));
  const inp = $("#q-photos"); inp.files = dt.files; inp.dispatchEvent(new Event("change", { bubbles: true })); await wait(100);` : ""}
  $('[data-panel="2"] [data-q-next]').click(); await wait(150);
  $("#q-name").value = ${JSON.stringify(name)}; $("#q-email").value = ${JSON.stringify(email)}; $("#q-consent").click();
  return f.querySelector(".quote-panel.is-active").dataset.panel;
})()`;
const cardClip = `(() => { const c = document.querySelector("[data-callbar]"); if (c) c.style.visibility = "hidden";
  const r = document.querySelector("[data-quote-form]").getBoundingClientRect();
  return { x: Math.floor(r.left + scrollX), y: Math.floor(r.top + scrollY), width: Math.ceil(r.width), height: Math.ceil(r.height) }; })()`;

check("Real form: valid data reaches the success state with the reference; the photo lands in R2", async () => {
  const before = counts();
  const b = await launch({ port: 9470 });
  try {
    await b.viewport({ w: 1440, h: 900, mobile: false });
    await b.load(BASE + "/");
    const step = await b.evaluate(FILL("Casey Browser", "casey.browser@example.com", "Browser test: plow the drive.", true));
    ["Casey Browser", "casey.browser@example.com", "Browser test: plow the drive.", "browser-driveway.jpg", "Browserville", "About 80 feet"].forEach((s) => pii.add(s));
    assert.equal(step, "3");
    const out = await b.evaluate(`(async () => { const f = document.querySelector("[data-quote-form]"); const $ = (s) => f.querySelector(s);
      $("[data-q-send]").click();
      const act = () => f.querySelector(".quote-panel.is-active").dataset.panel;
      for (let i = 0; i < 150 && !["success", "error", "rate-limited"].includes(act()); i++) await new Promise((x) => setTimeout(x, 100));
      return { panel: act(), thanks: $("[data-q-thanks]").textContent, summary: $("[data-q-summary]").textContent,
        photos: $("[data-q-photo-count]").textContent, ref: $("[data-q-reference]").textContent }; })()`);
    await sleep(400);
    writeFileSync(join(OUT, "worker-form-success-1440.png"), Buffer.from(await b.screenshot({ clip: await b.evaluate(cardClip) }), "base64"));
    assert.equal(out.panel, "success", JSON.stringify(out));
    assert.equal(out.summary, "Winter · Seasonal contract");
    assert.equal(out.photos, "1 photo attached");
    const ref = out.ref.match(/KR-\d{4,5}/)?.[0];
    assert.ok(ref, out.ref);
    const afterC = counts();
    assert.deepEqual({ leads: afterC.leads - before.leads, objects: afterC.objects - before.objects }, { leads: 1, objects: 1 });
    const [row] = q(d1, "SELECT season, services, size, town, photo_count FROM quote_leads WHERE reference = ?", ref);
    assert.deepEqual({ ...row }, { season: "winter", services: '["seasonal-contract"]', size: "About 80 feet", town: "Browserville", photo_count: 1 });
    return { ...out, stored: row, file: "worker-form-success-1440.png" };
  } finally { b.close(); }
});

check("Real form with the server stopped: server-error state, answers kept", async () => {
  const b = await launch({ port: 9471 });
  try {
    await b.viewport({ w: 1440, h: 900, mobile: false });
    await b.load(BASE + "/");
    await b.evaluate(FILL("Jamie Offline", "jamie.offline@example.com", "Server stopped test.", false));
    ["Jamie Offline", "jamie.offline@example.com", "Server stopped test."].forEach((s) => pii.add(s));
    stopServer();
    await sleep(1500);
    const out = await b.evaluate(`(async () => { const f = document.querySelector("[data-quote-form]"); const $ = (s) => f.querySelector(s);
      $("[data-q-send]").click();
      const act = () => f.querySelector(".quote-panel.is-active").dataset.panel;
      for (let i = 0; i < 200 && act() !== "error"; i++) await new Promise((x) => setTimeout(x, 100));
      return { panel: act(), name: $("#q-name").value, email: $("#q-email").value, town: $("#q-town").value }; })()`);
    await sleep(400);
    writeFileSync(join(OUT, "worker-form-server-error-1440.png"), Buffer.from(await b.screenshot({ clip: await b.evaluate(cardClip) }), "base64"));
    assert.deepEqual(out, { panel: "error", name: "Jamie Offline", email: "jamie.offline@example.com", town: "Browserville" });
    return { ...out, file: "worker-form-server-error-1440.png" };
  } finally { b.close(); }
});

// ---------- 13. the Wrangler log holds no personal data ----------
check("Wrangler log from the whole run contains no names, emails, phones, towns, notes, filenames or IPs", async () => {
  writeFileSync(join(OUT, "worker-wrangler-log.txt"), log);
  const needles = [...pii, "Robin Tester", "robin.tester@example.com", "507 555", "555-0178", "Lakeview Test Town", "Long gravel driveway", "driveway-before.jpg", "Zo\u00eb", "\u00c5ngstr\u00f6m", "Saint P"];
  const found = needles.filter((s) => log.includes(s));
  assert.deepEqual(found, []);
  const lines = log.match(/\{"evt":"(quote|cleanup)"[^}]*\}/g) ?? [];
  const fields = new Set(lines.flatMap((l) => Object.keys(JSON.parse(l))));
  assert.ok([...fields].every((f) => ["evt", "status", "code", "ms", "ref", "photos", "deleted", "photosDeleted", "hashesCleared"].includes(f)), [...fields].join(","));
  return { searchedStrings: needles.length, found, logLines: log.split("\n").length, workerLogLines: lines.length, logFields: [...fields] };
});

// ---------- 14. /privacy capture (needs the server again) ----------
check("/privacy capture with the updated text; no cookie set", async () => {
  await startServer();
  const b = await launch({ port: 9472 });
  try {
    await b.viewport({ w: 1440, h: 900, mobile: false });
    await b.load(BASE + "/privacy/");
    const text = await b.evaluate(`document.querySelector("main").innerText`);
    writeFileSync(join(OUT, "worker-privacy-1440.png"), Buffer.from(await b.screenshot({ fullPage: true }), "base64"));
    assert.ok(text.includes("one-way scrambled version of your network address") && text.includes("for up to 24 hours") && text.includes("Photos are stored privately"), text);
    for (const p of ["/privacy/", "/"]) assert.equal((await fetch(BASE + p)).headers.get("set-cookie"), null);
    return { file: "worker-privacy-1440.png" };
  } finally { b.close(); stopServer(); }
});

test("POST /api/quote (Prompt 06)", async (t) => {
  await setup();
  try {
    for (const c of checks) {
      await t.test(c.name, async () => {
        try { rec(c.name, true, await c.fn()); }
        catch (e) { rec(c.name, false, String(e?.message ?? e).slice(0, 800)); throw e; }
      });
    }
  } finally {
    teardown();
  }
});
