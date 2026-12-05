// Notification tests (Prompt 07): email templates, demo preview, private photo links, delivery failure and retry, the
// Cloudflare adapter against the locally simulated send_email binding, log privacy, and the preview panel in a real
// browser. Node's built-in runner + fetch against `wrangler dev --local`. Structure adapted from P1's qa-notify.mjs.
// Usage (after `npm run build`):  npm run qa:notify
//
// Servers (all local; nothing is sent anywhere, no call leaves the machine):
//   demo : the real wrangler.jsonc (site.config.js mode "demo"), port 8791, its own throwaway D1/R2 state.
//   live : a temporary Wrangler config (written to a temp folder, never committed) whose `main` is the test-only entry
//          scripts/lib/qa-live-worker.js. It builds the same Worker with mode "live" passed in, so site.config.js stays
//          "demo" and there is no deploy-time switch. Port 8792, its own state, restarted with different throwaway env
//          files: QA_ADAPTER=fail -> QA_ADAPTER=ok -> no QA_ADAPTER and no PHOTO_LINK_SECRET (the production adapter
//          choice, no EMAIL binding: not_configured) -> no QA_ADAPTER with an EMAIL binding (Cloudflare adapter,
//          simulated by wrangler dev).
// Throwaway values (IP_HASH_SALT, PHOTO_LINK_SECRET, QA_ADAPTER) live in temporary env files outside the repo, are
// never printed, and are deleted afterwards.
// Writes to the brief folder's qa/: notify-report-<stamp>.json, notify-test-output.txt, notify-wrangler-log.txt,
// notify-snapshots.txt, compare-notify-1440-figma-vs-code.png, compare-notify-390-figma-vs-code.png,
// notify-panel-1440.png, notify-panel-390.png, notify-panel-768.png, notify-success-card-1440.png,
// notify-success-card-390.png, notify-step1-banner-1440.png, notify-demo-success-1440.png.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, readFileSync, readdirSync, rmSync, mkdirSync, existsSync, unlinkSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { randomBytes } from "node:crypto";
import { pathToFileURL } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { build } from "esbuild";
import { launch, sleep } from "./lib/cdp.mjs";
import { runStamp } from "./lib/stamp.mjs";

const SITE = resolve(import.meta.dirname, "..");
const SITE_FWD = SITE.replace(/\\/g, "/");
const OUT = process.env.QA_DIR ?? "../brief/qa";
mkdirSync(OUT, { recursive: true });
const TMP = mkdtempSync(join(tmpdir(), "qa-notify-"));
const TMP_FWD = TMP.replace(/\\/g, "/");
const isWin = process.platform === "win32";
const DB_NAME = "kestrel-ridge-leads";
const CRON = "17 * * * *";
const report = { generated: new Date().toISOString(), results: [] };
const pii = new Set();          // every personal-looking string sent or composed in a test: must never appear in the logs
let log = "";
let simLog = "";                // the server with the simulated EMAIL binding (its simulator prints whole messages)
const save = (file, data) => { writeFileSync(join(OUT, file), data); return file; };

// ---------- the real template code, bundled for Node (the same files the Worker and the browser use) ----------
const BUNDLE = join(TMP, "messages.mjs");
await build({
  stdin: { contents: `export * from "./src/worker/lib/messages.js"; export * from "./src/worker/lib/photo-links.js"; export { attempt } from "./src/worker/lib/notify.js"; export { cloudflareAdapter, pickAdapter } from "./src/worker/lib/email-adapter.js";`, resolveDir: SITE, loader: "js" },
  bundle: true, format: "esm", platform: "neutral", outfile: BUNDLE, logLevel: "error",
});
const M = await import(pathToFileURL(BUNDLE).href);

// ---------- servers ----------
const servers = {};
const SECRET = randomBytes(32).toString("base64");                 // throwaway PHOTO_LINK_SECRET, never printed
function envFile(name, vars) {
  const p = join(TMP, `${name}.env`);
  writeFileSync(p, Object.entries(vars).map(([k, v]) => `${k}=${v}\n`).join(""));
  return p;
}
/** Temporary Wrangler config for the live test server (same bindings as wrangler.jsonc, test-only entry). */
function liveConfig(name, { email = false } = {}) {
  const p = join(TMP, `${name}.jsonc`);
  writeFileSync(p, JSON.stringify({
    name: "kestrel-ridge-qa-live", main: `${SITE_FWD}/scripts/lib/qa-live-worker.js`, compatibility_date: "2026-12-01",
    d1_databases: [{ binding: "DB", database_name: DB_NAME, database_id: "00000000-0000-0000-0000-000000000000", migrations_dir: `${SITE_FWD}/migrations` }],
    r2_buckets: [{ binding: "UPLOADS", bucket_name: "kestrel-ridge-uploads" }],
    ...(email ? { send_email: [{ name: "EMAIL" }] } : {}),
  }, null, 2));
  return p.replace(/\\/g, "/");
}
const LIVE_CFG = liveConfig("live");
const LIVE_EMAIL_CFG = liveConfig("live-email", { email: true });
const STATE = { demo: `${TMP_FWD}/state-demo`, live: `${TMP_FWD}/state-live` };

const wranglerCli = (args) => execFileSync(isWin ? "npx.cmd" : "npx", ["wrangler", ...args], { cwd: SITE, encoding: "utf8", shell: isWin, env: { ...process.env, CI: "1" } });
async function startServer(name, { port, config, env, state, sim = false }) {
  const cfgArgs = config ? ["--config", `"${config}"`] : [];
  if (!existsSync(state)) wranglerCli(["d1", "migrations", "apply", DB_NAME, "--local", ...cfgArgs, "--persist-to", `"${state}"`]);
  const proc = spawn(isWin ? "npx.cmd" : "npx", ["wrangler", "dev", "--local", ...cfgArgs, "--port", String(port), "--persist-to", `"${state}"`,
    "--env-file", `"${env}"`, "--show-interactive-dev-session=false"], { cwd: SITE, shell: isWin, env: { ...process.env, CI: "1" } });
  const tag = sim ? (d) => { simLog += String(d); } : (d) => { log += String(d); };
  proc.stdout.on("data", tag);
  proc.stderr.on("data", tag);
  const base = `http://127.0.0.1:${port}`;
  servers[name] = { proc, base, state };
  for (let i = 0; i < 120; i++) {
    try { await fetch(base + "/api/ready-check"); return servers[name]; } catch {}
    await sleep(500);
  }
  throw new Error(`wrangler dev (${name}) did not start`);
}
function stopServer(name) {
  const s = servers[name];
  if (!s) return;
  try { isWin ? execFileSync("taskkill", ["/pid", String(s.proc.pid), "/T", "/F"], { stdio: "ignore" }) : s.proc.kill("SIGTERM"); } catch {}
  delete servers[name];
}
async function restartLive(envName, vars, config = LIVE_CFG) {
  stopServer("live");
  await sleep(1500);
  await startServer("live", { port: 8792, config, state: STATE.live, sim: config === LIVE_EMAIL_CFG,
    env: envFile(envName, { IP_HASH_SALT: randomBytes(32).toString("base64"), ...vars }) });
}
const sqliteIn = (dir) => join(dir, readdirSync(dir).find((f) => /^[0-9a-f]{64}\.sqlite$/.test(f)));
const d1 = (state, sql, ...a) => { const h = new DatabaseSync(sqliteIn(join(state, "v3/d1/miniflare-D1DatabaseObject")), { readOnly: true }); try { return h.prepare(sql).all(...a); } finally { h.close(); } };
const d1exec = (state, sql) => wranglerCli(["d1", "execute", DB_NAME, "--local", "--config", `"${LIVE_CFG}"`, "--persist-to", `"${state}"`, "--command", `"${sql}"`]);

// ---------- requests ----------
let ipN = 20;
const nextIp = () => `198.51.100.${ipN++}`;
const JPEG = (n = 3000, fill = 7) => { const b = new Uint8Array(n).fill(fill); b.set([0xff, 0xd8, 0xff, 0xe0]); return b; };
const PNG = (n = 3000) => { const b = new Uint8Array(n).fill(9); b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]); return b; };
const PII_KEYS = ["name", "email", "phone", "notes", "town", "size", "website"];
function form(fields, photos = []) {
  const fd = new FormData();
  const f = { season: "winter", services: ["one-time-plow"], size: "", town: "", notes: "", phone: "", contactMethod: "email", consent: "yes", website: "", ...fields };
  for (const [k, v] of Object.entries(f)) for (const x of Array.isArray(v) ? v : [v]) {
    fd.append(k, x);
    if (typeof x === "string" && x.length >= 6 && PII_KEYS.includes(k)) pii.add(x);
  }
  photos.forEach((p, i) => { const fn = `visitor-photo-${i}-${Date.now()}.jpg`; pii.add(fn); fd.append("photos", new Blob([p.data], { type: p.type ?? "image/jpeg" }), fn); });
  return fd;
}
async function post(server, fd) {
  const ip = nextIp();
  pii.add(ip);
  const res = await fetch(`${servers[server].base}/api/quote`, { method: "POST", body: fd, headers: { "CF-Connecting-IP": ip } });
  const text = await res.text();
  let json; try { json = JSON.parse(text); } catch {}
  return { status: res.status, json, text };
}
const leadRow = (state, ref) => d1(state, "SELECT * FROM quote_leads WHERE reference = ?", ref)[0];
async function waitFor(fn, ms = 10000) {
  for (let t = 0; t < ms; t += 200) { const v = fn(); if (v) return v; await sleep(200); }
  return fn();
}
async function cron(server, time = Date.now()) {
  const r = await fetch(`${servers[server].base}/cdn-cgi/local/scheduled?cron=${encodeURIComponent(CRON)}&time=${time}`);
  assert.ok(r.ok, `scheduled trigger answered ${r.status}`);
}
const TOKEN_RE = /[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{43}/;

// ---------- checks ----------
const checks = [];
const check = (name, fn) => checks.push({ name, fn });
const snapshots = [];
const snap = (title, msg) => {
  snapshots.push(`=== ${title}\nFrom: ${msg.from}\nTo: ${msg.to}${msg.toDisplay && msg.toDisplay !== msg.to ? `   (preview shows: ${msg.toDisplay})` : ""}\nReply-To: ${msg.replyTo}\nSubject: ${msg.subject}\n--- text\n${msg.text}--- html\n${msg.html}\n`);
  for (const l of msg.lines) if (l.length >= 6) pii.add(l);
};

// Sample leads (unit tests: never sent to a server).
const LEAD_A = { reference: "KR-2001", season: "winter", services: ["seasonal-contract"], size: "About 60 feet", town: "Lakeview Test Town",
  notes: "Gravel drive.\nTwo steps to the porch.", name: "Robin Tester", email: "robin.tester@example.com", phone: "", contactMethod: "email", photoCount: 2 };
const LEAD_B = { reference: "KR-2002", season: "summer", services: ["weekly-mowing", "garden-beds", "patio-walkway"], size: "", town: "Hillcrest Sample",
  notes: "", name: "Sam Rivera", email: "sam.rivera@example.com", phone: "", contactMethod: "email", photoCount: 0 };
const LEAD_C = { reference: "KR-2003", season: "fall", services: ["leaf-removal"], size: "About a quarter acre", town: "Riverbend Sample",
  notes: "Big oak in the back.", name: "Dana Caller", email: "dana.caller@example.com", phone: "507-555-0177", contactMethod: "phone", photoCount: 0 };
const LEAD_D = { ...LEAD_C, reference: "KR-2004", name: "Taylor Texter", email: "taylor.texter@example.com", phone: "(507) 555-0166", contactMethod: "text" };

check("Snapshot: owner + customer, 1 service with 2 photos (demo preview wording, and live with private links)", async () => {
  const o = M.composeOwnerEmail(LEAD_A, { mode: "demo" });
  const c = M.composeCustomerEmail(LEAD_A, { mode: "demo" });
  const links = ["http://127.0.0.1:8792/api/photo/LINK1", "http://127.0.0.1:8792/api/photo/LINK2"];
  const ol = M.composeOwnerEmail(LEAD_A, { mode: "live", photoLinks: links });
  const cl = M.composeCustomerEmail(LEAD_A, { mode: "live" });
  snap("A owner (demo)", o); snap("A customer (demo)", c); snap("A owner (live, links)", ol); snap("A customer (live)", cl);
  assert.equal(o.subject, "New winter quote request: Seasonal contract (Robin Tester)");
  assert.equal(o.from, "Kestrel Ridge website <leads@kestrelridge.example>");
  assert.equal(o.toDisplay, "owner@kestrelridge.example (demo inbox)");
  assert.equal(o.replyTo, "robin.tester@example.com");
  assert.deepEqual(o.lines, ["Name: Robin Tester", "Email: robin.tester@example.com", "Phone: not given", "Best way to reach: Email",
    "Season: Winter", "Services: Seasonal contract", "Town or area: Lakeview Test Town", "Size: About 60 feet",
    "Notes: Gravel drive.\nTwo steps to the porch.", "Photos: 2 attached", "Photo 1: private link (expires in 24 hours)",
    "Photo 2: private link (expires in 24 hours)", "Reference: KR-2001", "Reply to this email to answer Robin directly."]);
  assert.deepEqual(ol.lines.slice(10, 12), [`Photo 1: ${links[0]}`, `Photo 2: ${links[1]}`]);
  assert.equal(ol.to, "LIVE_OWNER_EMAIL_PLACEHOLDER", "live owner address comes from config");
  assert.ok(ol.html.includes(`<a href="${links[0]}">${links[0]}</a>`));
  assert.ok(o.html.includes("Notes: Gravel drive.<br>Two steps to the porch."), "line breaks kept");
  assert.equal(c.subject, "We got your request (KR-2001)");
  assert.equal(c.from, "Kestrel Ridge Landscaping <hello@kestrelridge.example>");
  assert.equal(c.to, "robin.tester@example.com");
  assert.deepEqual(c.lines, ["Hi Robin,", "Thanks for contacting Kestrel Ridge Landscaping. We received your seasonal contract request for winter and will reply within one business day with a time for a free visit.",
    "If it is urgent, call (507) 555-0178.", "On this demo site we delete your details within 7 days. To see or delete them sooner, reply to this email.",
    "Kestrel Ridge Landscaping (fictional demo business)"]);
  assert.equal(cl.lines[3], "We only use your details to reply to this request and keep them for 12 months. To see or delete them, reply to this email.");
  return { owner: o.lines, customer: c.lines, liveOwnerPhotoLines: ol.lines.slice(10, 12), liveRetention: cl.lines[3] };
});

check("Snapshot: 3 services; no size, no notes, no phone", async () => {
  const o = M.composeOwnerEmail(LEAD_B, { mode: "demo" });
  const c = M.composeCustomerEmail(LEAD_B, { mode: "demo" });
  snap("B owner (demo)", o); snap("B customer (demo)", c);
  assert.equal(o.subject, "New summer quote request: Weekly mowing, Garden beds, Patio or walkway (Sam Rivera)");
  assert.deepEqual(o.lines, ["Name: Sam Rivera", "Email: sam.rivera@example.com", "Phone: not given", "Best way to reach: Email",
    "Season: Summer", "Services: Weekly mowing, Garden beds, Patio or walkway", "Town or area: Hillcrest Sample", "Size: not given",
    "Notes: none", "Photos: none", "Reference: KR-2002", "Reply to this email to answer Sam directly."]);
  assert.equal(c.lines[1], "Thanks for contacting Kestrel Ridge Landscaping. We received your weekly mowing, garden beds and patio or walkway request for summer and will reply within one business day with a time for a free visit.");
  return { subject: o.subject, owner: o.lines, customerLine2: c.lines[1] };
});

check("Snapshot: Phone call lead and Text message lead", async () => {
  const o = M.composeOwnerEmail(LEAD_C, { mode: "demo" });
  const t = M.composeOwnerEmail(LEAD_D, { mode: "demo" });
  snap("C owner (demo, phone call)", o); snap("D owner (demo, text message)", t);
  assert.equal(o.subject, "New fall quote request: Leaf removal (Dana Caller)");
  assert.deepEqual(o.lines.slice(2, 8), ["Phone: 507-555-0177", "Best way to reach: Phone call", "Season: Fall", "Services: Leaf removal", "Town or area: Riverbend Sample", "Size: About a quarter acre"]);
  assert.deepEqual(t.lines.slice(2, 4), ["Phone: (507) 555-0166", "Best way to reach: Text message"]);
  return { phoneCall: o.lines.slice(2, 4), textMessage: t.lines.slice(2, 4) };
});

check("Subject is cut to 150 whole characters (an emoji at the cut is not split)", async () => {
  const worker = "\u{1F477}\u{1F3FD}\u200D\u2640\uFE0F";               // one grapheme, 5 code points
  const lead = { ...LEAD_B, services: ["weekly-mowing", "garden-beds", "patio-walkway", "retaining-wall"], name: `Alexandria ${worker.repeat(80)}` };
  const o = M.composeOwnerEmail(lead, { mode: "demo" });
  const g = [...new Intl.Segmenter("en", { granularity: "grapheme" }).segment(o.subject)];
  assert.equal(g.length, 150);
  assert.ok(o.subject.endsWith(worker), "ends on a whole emoji");
  assert.ok(!/[\uD800-\uDBFF]$/.test(o.subject));
  return { graphemes: g.length, codeUnits: o.subject.length, start: o.subject.slice(0, 100) + "…" };
});

check("First-name rules: emoji, accented and decomposed names, 40-character cap, no usable word", async () => {
  const E = "\u{1F477}\u{1F3FD}\u200D\u2640\uFE0F";
  const cases = {
    "Zo\u00eb \u00c5ngstr\u00f6m": "Zo\u00eb",
    "Jos\u00e9-Mar\u00eda L\u00f3pez": "Jos\u00e9-Mar\u00eda",
    "Zoe\u0308 Decomposed": "Zoe\u0308",                                 // combining mark kept with its letter
    [`${E} Builder`]: `${E} Builder`,                                    // first word has no letter: whole name
    [`Ana${E.repeat(45)} Lee`]: `Ana${E.repeat(37)}`,                    // 40 whole characters, emoji not split
    ["\u00e9".repeat(50)]: "\u00e9".repeat(40),
    "  Jordan   Lee ": "Jordan",
  };
  const out = {};
  for (const [name, want] of Object.entries(cases)) {
    out[name.slice(0, 24)] = M.firstName(name);
    assert.equal(M.firstName(name), want, `firstName(${JSON.stringify(name.slice(0, 20))})`);
  }
  const c = M.composeCustomerEmail({ ...LEAD_A, name: "Zo\u00eb \u00c5ngstr\u00f6m" }, { mode: "demo" });
  assert.equal(c.lines[0], "Hi Zo\u00eb,");
  return out;
});

check("HTML escaping: <script>, <img onerror>, quotes, ampersands and javascript: in name, town and notes come out inert", async () => {
  const lead = { ...LEAD_A, name: `<script>alert(1)</script> O'Brien & "Co"`, town: `<img src=x onerror=alert(1)> "Lake" & Co`,
    notes: `<img src=x onerror=alert(1)> "quoted" & javascript:alert(1)\n<a href="javascript:alert(2)">x</a>` };
  const links = ["http://127.0.0.1:8792/api/photo/LINK1", "http://127.0.0.1:8792/api/photo/LINK2"];
  const o = M.composeOwnerEmail(lead, { mode: "live", photoLinks: links });
  const c = M.composeCustomerEmail(lead, { mode: "live" });
  snap("Escaping: owner (live)", o); snap("Escaping: customer (live)", c);
  const tagsIn = (h) => [...new Set([...h.matchAll(/<\/?([a-z!][a-z0-9]*)/gi)].map((m) => m[1].toLowerCase()))].sort();
  for (const h of [o.html, c.html]) {
    assert.ok(tagsIn(h).every((t) => ["!doctype", "html", "head", "meta", "body", "p", "br", "a"].includes(t)), `tags: ${tagsIn(h)}`);
    assert.ok(!/<a href="javascript/i.test(h));
    const hrefs = [...h.matchAll(/href="([^"]*)"/g)].map((m) => m[1]);
    assert.ok(hrefs.every((u) => links.includes(u)), `only photo links: ${hrefs}`);
    assert.ok(!/<img|<link|@import|url\(|<style/i.test(h), "no images, fonts or styles");
  }
  assert.ok(o.html.includes("Name: &lt;script&gt;alert(1)&lt;/script&gt; O&#39;Brien &amp; &quot;Co&quot;"));
  assert.ok(o.html.includes("Town or area: &lt;img src=x onerror=alert(1)&gt; &quot;Lake&quot; &amp; Co"));
  assert.ok(o.html.includes("Notes: &lt;img src=x onerror=alert(1)&gt; &quot;quoted&quot; &amp; javascript:alert(1)<br>&lt;a href=&quot;javascript:alert(2)&quot;&gt;x&lt;/a&gt;"));
  assert.ok(o.text.includes(`Name: <script>alert(1)</script> O'Brien & "Co"`), "plain text body keeps the text as typed");
  report.escapingHtml = o.html;
  return { tagsInOwnerHtml: tagsIn(o.html), tagsInCustomerHtml: tagsIn(c.html), ownerHtml: o.html, customerHtml: c.html };
});

check("CRLF and 'Bcc:' in the name create no header (Subject, From, To, Reply-To are single lines)", async () => {
  const lead = { ...LEAD_A, name: "Mallory\r\nBcc: victim@example.net\r\nX-Evil: 1" };
  const o = M.composeOwnerEmail(lead, { mode: "live", photoLinks: [] });
  const c = M.composeCustomerEmail(lead, { mode: "live" });
  const headerBlock = (m) => [`From: ${m.from}`, `To: ${m.to}`, `Reply-To: ${m.replyTo}`, `Subject: ${m.subject}`].join("\r\n");
  for (const m of [o, c]) {
    for (const k of ["from", "to", "replyTo", "subject"]) assert.ok(!/[\r\n\u2028\u2029]/.test(m[k]), `${k} is one line`);
    const lines = headerBlock(m).split(/\r\n|\n|\r/);
    assert.equal(lines.length, 4);
    assert.ok(!lines.some((l) => /^(Bcc|X-Evil):/i.test(l)), "no injected header line");
  }
  assert.equal(o.subject, "New winter quote request: Seasonal contract (Mallory Bcc: victim@example.net X-Evil: 1)");
  // A visitor email holding CR/LF never reaches a header either: it is refused before any adapter runs.
  let calls = 0;
  const spy = { name: "spy", deliver: async () => { calls++; return { ok: true }; } };
  const badEmail = "mallory@example.com\r\nBcc: x@y.z";
  pii.add(badEmail);
  const r = await M.attempt(spy, M.composeOwnerEmail({ ...LEAD_A, email: badEmail }, { mode: "live", photoLinks: [] }));
  assert.deepEqual(r, { ok: false, code: "invalid_address" });
  assert.equal(calls, 0);
  return { ownerHeaders: headerBlock(o).split("\r\n"), customerHeaders: headerBlock(c).split("\r\n"), crlfEmail: r };
});

check("The live owner address in site.config.js is still a placeholder: delivery refuses it (invalid_address) and never calls the adapter", async () => {
  let calls = 0;
  const spy = { name: "spy", deliver: async () => { calls++; return { ok: true }; } };
  const o = M.composeOwnerEmail(LEAD_A, { mode: "live", photoLinks: [] });
  assert.equal(o.to, "LIVE_OWNER_EMAIL_PLACEHOLDER");
  assert.deepEqual(await M.attempt(spy, o), { ok: false, code: "invalid_address" });
  assert.equal(calls, 0);
  const t = M.composeOwnerEmail(LEAD_A, { mode: "live", photoLinks: [], liveOwnerEmail: "owner@kestrelridge.example" });
  assert.deepEqual(await M.attempt(spy, t), { ok: true });
  return { configOwner: o.to, result: "invalid_address, adapter not called", testServerOwner: t.to };
});

// ---------- demo Worker ----------
check("Demo mode: a saved submission's 200 has `preview` (same text as the compose functions), stored as 'preview', no photo token", async () => {
  const fields = { season: "winter", services: ["seasonal-contract", "ice-salt"], size: "About 70 feet", town: "Previewville Sample",
    notes: "Demo preview test:\nsteep driveway.", name: "Quinn Preview", email: "quinn.preview@example.com", phone: "(507) 555-0123" };
  const r = await post("demo", form(fields, [{ data: JPEG() }]));
  assert.equal(r.status, 200, r.text);
  assert.ok(r.json.preview, "preview present");
  const expected = M.composePreview({ reference: r.json.reference, ...fields, contactMethod: "email", photoCount: 1 });
  assert.deepEqual(r.json.preview, expected, "identical to the compose functions");
  assert.ok(!TOKEN_RE.test(r.text) && !r.text.includes("/api/photo/"), "no photo link token in the response");
  assert.ok(r.json.preview.owner.lines.includes("Photo 1: private link (expires in 24 hours)"));
  assert.deepEqual(Object.keys(r.json.preview.owner).sort(), ["from", "lines", "subject", "to"]);
  const row = leadRow(STATE.demo, r.json.reference);
  assert.deepEqual({ status: row.notify_status, attempts: row.notify_attempts, error: row.notify_error, mode: row.mode }, { status: "preview", attempts: 0, error: "", mode: "demo" });
  return { reference: r.json.reference, preview: r.json.preview, stored: { notify_status: row.notify_status, notify_attempts: row.notify_attempts } };
});

check("Demo mode: honeypot 200 has no preview", async () => {
  const r = await post("demo", form({ town: "Botville Sample", name: "Bot Name", email: "bot@example.com", website: "https://spam.example" }));
  assert.equal(r.status, 200);
  assert.equal(r.json.ok, true);
  assert.equal(r.json.preview, undefined);
  return r.json;
});

check("Demo mode: a Text message lead without a phone is still rejected (422, nothing stored)", async () => {
  const before = d1(STATE.demo, "SELECT COUNT(*) AS n FROM quote_leads")[0].n;
  const r = await post("demo", form({ town: "Textless Sample", name: "Pat Nophone", email: "pat.nophone@example.com", contactMethod: "text", phone: "" }));
  assert.equal(r.status, 422);
  assert.deepEqual(r.json, { ok: false, errors: { phone: "Add a phone number so we can reach you that way." } });
  assert.equal(d1(STATE.demo, "SELECT COUNT(*) AS n FROM quote_leads")[0].n, before);
  return r.json;
});

// ---------- live Worker: fake failing adapter ----------
const live = {};
check("Live mode (mode passed in, fake failing adapter): 200 with the reference, no preview, lead kept unchanged, 'failed' with attempts 1", async () => {
  const fields = { season: "fall", services: ["fall-cleanup", "leaf-removal"], size: "About half an acre", town: "Failtown Sample",
    notes: "Live failure test: lots of leaves\nunder the maples.", name: "Morgan Livetest", email: "morgan.livetest@example.com", phone: "(507) 555-0144", contactMethod: "text" };
  const r = await post("live", form(fields, [{ data: JPEG(4000, 3) }, { data: PNG(), type: "image/png" }]));
  assert.equal(r.status, 200, r.text);
  assert.match(r.json.reference, /^KR-\d{4,5}$/);
  assert.equal(r.json.preview, undefined, "no preview in live mode");
  const row = await waitFor(() => { const x = leadRow(STATE.live, r.json.reference); return x?.notify_attempts >= 1 && x; });
  assert.equal(row.mode, "live");
  assert.deepEqual({ s: row.notify_status, a: row.notify_attempts, e: row.notify_error }, { s: "failed", a: 1, e: "owner:fake_fail" });
  assert.deepEqual({ name: row.name, email: row.email, notes: row.notes, town: row.town, size: row.size, phone: row.phone, photos: row.photo_count },
    { name: fields.name, email: fields.email, notes: fields.notes, town: fields.town, size: fields.size, phone: fields.phone, photos: 2 }, "lead not lost or altered");
  assert.equal((Date.parse(row.expires_at) - Date.parse(row.created_at)) / 86400000, 365, "live retention");
  live.failRef = r.json.reference;
  live.failId = row.id;
  live.photos = d1(STATE.live, "SELECT id, r2_key, content_type, bytes FROM quote_photos WHERE lead_id = ? ORDER BY id", row.id);
  return { response: r.json, stored: { notify_status: row.notify_status, notify_attempts: row.notify_attempts, notify_error: row.notify_error } };
});

check("Live: honeypot 200 has no preview either", async () => {
  const r = await post("live", form({ town: "Botville Sample", name: "Bot Name", email: "bot@example.com", website: "https://spam.example" }));
  assert.equal(r.status, 200);
  assert.equal(r.json.preview, undefined);
  return r.json;
});

check("Live: a second lead (no photos) to use for the photo route's 'other lead' case", async () => {
  const r = await post("live", form({ town: "Otherton Sample", name: "Avery Otherlead", email: "avery.other@example.com" }));
  assert.equal(r.status, 200, r.text);
  const row = await waitFor(() => { const x = leadRow(STATE.live, r.json.reference); return x?.notify_attempts >= 1 && x; });
  live.otherId = row.id;
  return { reference: r.json.reference, notify_status: row.notify_status };
});

const PHOTO_HEADERS = { "content-security-policy": "default-src 'none'; sandbox", "cache-control": "private, no-store", "x-content-type-options": "nosniff", "x-robots-tag": "noindex, nofollow" };
check("Photo route: a valid link serves the bytes with every header (GET and HEAD)", async () => {
  const [p1, p2] = live.photos;
  const base = servers.live.base;
  const t1 = await M.makePhotoToken(SECRET, { lead: live.failId, photo: p1.id, expires: Date.now() + 3600e3 });
  const t2 = await M.makePhotoToken(SECRET, { lead: live.failId, photo: p2.id, expires: Date.now() + 3600e3 });
  pii.add(t1); pii.add(t2);
  const r = await fetch(`${base}/api/photo/${t1}`);
  const body = new Uint8Array(await r.arrayBuffer());
  assert.equal(r.status, 200);
  assert.deepEqual([...body], [...JPEG(4000, 3)], "same bytes as uploaded");
  const h = Object.fromEntries(r.headers);
  assert.equal(h["content-type"], "image/jpeg");
  assert.equal(h["content-disposition"], 'inline; filename="photo-1.jpg"');
  for (const [k, v] of Object.entries(PHOTO_HEADERS)) assert.equal(h[k], v, k);
  const r2 = await fetch(`${base}/api/photo/${t2}`);
  assert.equal(r2.headers.get("content-type"), "image/png");
  assert.equal(r2.headers.get("content-disposition"), 'inline; filename="photo-2.png"');
  await r2.arrayBuffer();
  const head = await fetch(`${base}/api/photo/${t1}`, { method: "HEAD" });
  assert.equal(head.status, 200);
  assert.equal((await head.arrayBuffer()).byteLength, 0);
  live.validToken = t1;
  return { status: r.status, bytes: body.length, headers: Object.fromEntries(["content-type", "content-disposition", ...Object.keys(PHOTO_HEADERS)].map((k) => [k, h[k]])), png: r2.headers.get("content-disposition"), head: head.status };
});

check("Photo route: tampered signature or payload, other secret, expired, other lead's photo id, bad format, deleted photo: the same plain 404; POST/DELETE 405", async () => {
  const base = servers.live.base;
  const [p1, p2] = live.photos;
  const get = async (t, init) => { const r = await fetch(`${base}/api/photo/${t}`, init); return { status: r.status, body: await r.text(), type: r.headers.get("content-type"), allow: r.headers.get("allow") }; };
  const valid = live.validToken;
  const [pay, sig] = valid.split(".");
  const flip = (s) => (s[5] === "A" ? s.slice(0, 5) + "B" + s.slice(6) : s.slice(0, 5) + "A" + s.slice(6));
  const forged = Buffer.from(JSON.stringify({ l: live.failId, p: p2.id, e: Date.now() + 3600e3 })).toString("base64url");
  const cases = {
    tamperedSignature: `${pay}.${flip(sig)}`,
    tamperedPayload: `${forged}.${sig}`,
    signedWithOtherSecret: await M.makePhotoToken("not-the-secret", { lead: live.failId, photo: p1.id, expires: Date.now() + 3600e3 }),
    expired: await M.makePhotoToken(SECRET, { lead: live.failId, photo: p1.id, expires: Date.now() - 1000 }),
    otherLeadsPhotoId: await M.makePhotoToken(SECRET, { lead: live.otherId, photo: p1.id, expires: Date.now() + 3600e3 }),
    badFormat: "not-a-token",
    empty: "",
  };
  const out = {};
  for (const [k, t] of Object.entries(cases)) out[k] = await get(t);
  d1exec(STATE.live, `DELETE FROM quote_photos WHERE id = ${p2.id}`);     // as the cleanup job would
  out.deletedPhoto = await get(await M.makePhotoToken(SECRET, { lead: live.failId, photo: p2.id, expires: Date.now() + 3600e3 }));
  const ref404 = out.tamperedSignature;
  for (const [k, v] of Object.entries(out)) assert.deepEqual({ status: v.status, body: v.body, type: v.type }, { status: 404, body: ref404.body, type: ref404.type }, k);
  assert.equal(ref404.body, "Not found");
  const postR = await get(valid, { method: "POST" });
  const del = await get(valid, { method: "DELETE" });
  assert.equal(postR.status, 405);
  assert.equal(postR.allow, "GET, HEAD");
  assert.equal(del.status, 405);
  return { notFound: Object.fromEntries(Object.entries(out).map(([k, v]) => [k, `${v.status} ${v.type} "${v.body}"`])), post: `${postR.status} Allow: ${postR.allow}`, delete: del.status };
});

check("Retry: two more failures give up after the third attempt and log notify_giveup with the reference", async () => {
  await cron("live");
  const second = await waitFor(() => { const x = leadRow(STATE.live, live.failRef); return x.notify_attempts >= 2 && x; });
  assert.equal(second.notify_status, "failed");
  await cron("live");
  const third = await waitFor(() => { const x = leadRow(STATE.live, live.failRef); return x.notify_attempts >= 3 && x; });
  assert.deepEqual({ s: third.notify_status, a: third.notify_attempts }, { s: "failed", a: 3 });
  await sleep(400);
  const give = log.match(new RegExp(`\\{"evt":"notify_giveup","ref":"${live.failRef}"[^}]*\\}`));
  assert.ok(give, "notify_giveup logged");
  await cron("live");
  await sleep(1500);
  assert.equal(leadRow(STATE.live, live.failRef).notify_attempts, 3, "not retried after giving up");
  return { attempts: [1, second.notify_attempts, third.notify_attempts], giveupLog: give[0], afterFourthRun: 3 };
});

check("Retry: a lead that failed once is sent on the second try (fake working adapter), recorded 'sent' with attempts 2", async () => {
  const r = await post("live", form({ town: "Retryville Sample", name: "Riley Retry", email: "riley.retry@example.com" }));
  assert.equal(r.status, 200, r.text);
  const first = await waitFor(() => { const x = leadRow(STATE.live, r.json.reference); return x?.notify_attempts >= 1 && x; });
  assert.deepEqual({ s: first.notify_status, a: first.notify_attempts }, { s: "failed", a: 1 });
  await restartLive("live-ok", { PHOTO_LINK_SECRET: SECRET, QA_ADAPTER: "ok" });
  await cron("live");
  const row = await waitFor(() => { const x = leadRow(STATE.live, r.json.reference); return x.notify_status === "sent" && x; });
  assert.deepEqual({ s: row.notify_status, a: row.notify_attempts, e: row.notify_error }, { s: "sent", a: 2, e: "" });
  assert.equal(leadRow(STATE.live, live.failRef).notify_attempts, 3, "the given-up lead stays given up");
  return { reference: r.json.reference, before: { status: first.notify_status, attempts: first.notify_attempts }, after: { status: row.notify_status, attempts: row.notify_attempts } };
});

check("Live mode with no adapter (production choice, no EMAIL binding) and no PHOTO_LINK_SECRET: 'failed' / 'not_configured', logged loudly; photo route 404", async () => {
  await restartLive("live-none", {});
  const before = log.length;
  const r = await post("live", form({ town: "Nosend Sample", name: "Jesse Noadapter", email: "jesse.noadapter@example.com" }, [{ data: JPEG() }]));
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.preview, undefined);
  const row = await waitFor(() => { const x = leadRow(STATE.live, r.json.reference); return x?.notify_attempts >= 1 && x; });
  assert.deepEqual({ s: row.notify_status, a: row.notify_attempts, e: row.notify_error }, { s: "failed", a: 1, e: "owner:not_configured" });
  await sleep(500);
  const logs = log.slice(before);
  assert.ok(new RegExp(`"evt":"notify","ref":"${r.json.reference}","code":"no_photo_secret"`).test(logs), "missing secret logged");
  const loud = logs.split(/\r?\n/).find((l) => l.includes(`"ref":"${r.json.reference}","status":"failed","code":"owner:not_configured","attempt":1`));
  assert.ok(loud, "not_configured logged");
  assert.match(loud, /ERROR/, "logged at error level (console.error)");
  const photoRes = await fetch(`${servers.live.base}/api/photo/${live.validToken}`);
  assert.equal(photoRes.status, 404, "route fails closed without the secret");
  assert.equal(await photoRes.text(), "Not found");
  return { stored: { notify_status: row.notify_status, notify_error: row.notify_error, notify_attempts: row.notify_attempts },
    logLines: logs.match(/\{"evt":"(notify|photo)"[^}]*\}/g), photoRouteWithoutSecret: photoRes.status };
});

check("Cloudflare adapter: the full live path through env.EMAIL.send, using wrangler dev's local send_email simulation (nothing leaves the machine)", async () => {
  await restartLive("live-email", { PHOTO_LINK_SECRET: SECRET }, LIVE_EMAIL_CFG);
  // No QA_ADAPTER: the production choice, which picks the Cloudflare adapter because the EMAIL binding exists.
  const r = await post("live", form({ town: "Bindington Sample", name: "Bailey Binding", email: "bailey.binding@example.com" }));
  assert.equal(r.status, 200, r.text);
  const row = await waitFor(() => { const x = leadRow(STATE.live, r.json.reference); return x?.notify_attempts >= 1 && x; });
  assert.deepEqual({ s: row.notify_status, a: row.notify_attempts, e: row.notify_error }, { s: "sent", a: 1, e: "" });
  await sleep(800);
  const simulated = (simLog.match(/send_email binding called/g) ?? []).length;
  assert.equal(simulated, 2, "the simulator received the owner email and the customer acknowledgment");
  assert.ok(simLog.includes("Subject: New winter quote request: One-time plow (Bailey Binding)"));
  assert.ok(simLog.includes("Subject: We got your request (" + r.json.reference + ")"));
  // An error from the binding becomes a short code, never a message.
  const failing = M.cloudflareAdapter({ send: async () => { const e = new Error("Recipient bob@example.com is not verified"); e.code = "E_RECIPIENT_PLAN_RESTRICTED"; throw e; } });
  const weird = M.cloudflareAdapter({ send: async () => { throw new Error("boom with bob@example.com"); } });
  assert.deepEqual(await failing.deliver(M.composeCustomerEmail(LEAD_A, { mode: "live" })), { ok: false, code: "E_RECIPIENT_PLAN_RESTRICTED" });
  assert.deepEqual(await weird.deliver(M.composeCustomerEmail(LEAD_A, { mode: "live" })), { ok: false, code: "send_failed" });
  assert.equal(M.pickAdapter({}).name, "not_configured");
  assert.equal(M.pickAdapter({ EMAIL: { send() {} } }).name, "cloudflare");
  save("notify-wrangler-email-sim-log.txt", simLog);
  stopServer("live");
  return { reference: r.json.reference, stored: { notify_status: row.notify_status, notify_attempts: row.notify_attempts }, simulatorCalls: simulated,
    errorCodes: ["E_RECIPIENT_PLAN_RESTRICTED", "send_failed"], simulatorLog: "notify-wrangler-email-sim-log.txt" };
});

check("Cron: the hourly job still deletes expired leads and their photos and clears old IP hashes", async () => {
  const s = STATE.demo;
  const leads = () => d1(s, "SELECT COUNT(*) AS n FROM quote_leads")[0].n;
  const objects = () => { try { const h = new DatabaseSync(sqliteIn(join(s, "v3/r2/miniflare-R2BucketObject")), { readOnly: true }); try { return h.prepare("SELECT COUNT(*) AS n FROM _mf_objects").get().n; } finally { h.close(); } } catch { return 0; } };
  const before = { leads: leads(), objects: objects() };
  assert.ok(before.leads > 0 && before.objects > 0);
  await cron("demo", Date.now() + 8 * 86400000);
  await waitFor(() => leads() === 0, 10000);
  const after = { leads: leads(), objects: objects() };
  assert.deepEqual(after, { leads: 0, objects: 0 });
  // IP hash rule (23 h) unchanged: a fresh lead keeps its hash now and loses it in a run 24 hours later.
  const r = await post("demo", form({ town: "Hashville Sample", name: "Harper Hash", email: "harper.hash@example.com" }));
  assert.equal(r.status, 200);
  assert.match(leadRow(s, r.json.reference).ip_hash, /^[0-9a-f]{64}$/);
  await cron("demo", Date.now() + 24 * 3600e3);
  const cleared = await waitFor(() => leadRow(s, r.json.reference)?.ip_hash === null);
  assert.ok(cleared, "hash cleared after 23 hours, lead kept");
  await sleep(300);
  const cleanupLine = log.match(/\{"evt":"cleanup","status":200,"deleted":[1-9][^}]*\}/)?.[0];
  return { before, after, hashClearedAt24h: true, cleanupLine };
});

// ---------- the panel in a real browser (demo Worker) ----------
const consoleErrors = [];
let cport = 9480;
async function browser(w) {
  const b = await launch({ port: cport++ });
  b.on((m) => {
    if (m.method === "Runtime.exceptionThrown") consoleErrors.push(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text);
    if (m.method === "Runtime.consoleAPICalled" && m.params.type === "error") consoleErrors.push(m.params.args.map((a) => a.value).join(" "));
    if (m.method === "Log.entryAdded" && m.params.entry.level === "error") consoleErrors.push(`${m.params.entry.source}: ${m.params.entry.text} ${m.params.entry.url ?? ""}`);
  });
  await b.send("Log.enable");
  await b.viewport({ 1440: { w: 1440, h: 900, mobile: false }, 1280: { w: 1280, h: 900, mobile: false }, 1200: { w: 1200, h: 900, mobile: false },
    1024: { w: 1024, h: 900, mobile: false }, 768: { w: 768, h: 1024, mobile: false }, 390: { w: 390, h: 844, mobile: true } }[w]);
  return b;
}
const OBS = `window.__ls = []; new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__ls.push({ v: e.value, t: e.startTime, input: e.hadRecentInput, nodes: (e.sources || []).map((s) => s.node && (s.node.className || s.node.nodeName)) }); }).observe({ type: "layout-shift", buffered: true });`;
const HIDE_CALLBAR = `document.querySelectorAll("[data-callbar], .callbar, .sticky-call").forEach((e) => (e.style.visibility = "hidden"));`;
// Fill the real form step by step and submit it through the real UI; returns once a result panel shows.
const SUBMIT = (f) => `(async () => {
  const wait = (ms) => new Promise((x) => setTimeout(x, ms));
  ${HIDE_CALLBAR}
  const sec = document.getElementById("quote"); sec.scrollIntoView({ behavior: "instant" });
  for (let i = 0; i < 160 && !document.querySelector("[data-quote-form]")?.dataset.ready; i++) await wait(50);
  const fm = document.querySelector("[data-quote-form]"); const $ = (s) => fm.querySelector(s);
  const act = () => fm.querySelector(".quote-panel.is-active").dataset.panel;
  const H = () => document.querySelector("[data-quote-card]").getBoundingClientRect().height;
  const heights = [];   // [before, after] each step change (Continue, Continue, Send); a picked photo may add a row in between
  $('[data-q-season="${f.season}"]').click(); await wait(50);
  ${JSON.stringify(f.services)}.forEach((k) => $('[data-q-service="' + k + '"]').click());
  $("#q-size").value = ${JSON.stringify(f.size)};
  let h0 = H(); $('[data-panel="1"] [data-q-next]').click(); await wait(150); heights.push([h0, H()]);
  $("#q-town").value = ${JSON.stringify(f.town)}; $("#q-notes").value = ${JSON.stringify(f.notes)};
  ${f.photo ? `const jpeg = new Uint8Array(4096); jpeg.set([0xff, 0xd8, 0xff, 0xe0]);
  const dt = new DataTransfer(); dt.items.add(new File([jpeg], "driveway.jpg", { type: "image/jpeg" }));
  const inp = $("#q-photos"); inp.files = dt.files; inp.dispatchEvent(new Event("change", { bubbles: true })); await wait(100);` : ""}
  h0 = H(); $('[data-panel="2"] [data-q-next]').click(); await wait(150); heights.push([h0, H()]);
  $("#q-name").value = ${JSON.stringify(f.name)}; $("#q-email").value = ${JSON.stringify(f.email)}; $("#q-phone").value = ${JSON.stringify(f.phone ?? "")};
  $('input[name="contactMethod"][value="${f.contactMethod ?? "email"}"]').click(); $("#q-consent").click();
  window.__submitAt = performance.now();
  h0 = H();
  $("[data-q-send]").click();
  for (let i = 0; i < 150 && !["success", "error", "rate-limited"].includes(act()); i++) await wait(100);
  await wait(400);
  heights.push([h0, H()]);
  return { panel: act(), focused: document.activeElement === $("#q-success-title"), heights,
    ref: ($("[data-q-reference]").textContent.match(/KR-\\d{4,5}/) || [])[0] || null };
})()`;
const clipOf = (sel) => `(() => { ${HIDE_CALLBAR} const r = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect(); return { x: Math.floor(r.left + scrollX), y: Math.floor(r.top + scrollY), width: Math.ceil(r.width), height: Math.ceil(r.height) }; })()`;
const shot = async (b, sel, file) => { const clip = await b.evaluate(clipOf(sel)); save(file, Buffer.from((await b.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: true, clip: { ...clip, scale: 1 } })).data, "base64")); return { file, ...clip }; };
const PANEL_TEXT = `(() => { const p = document.querySelector(".qpreview"); if (!p) return null; const card = (i) => { const c = p.querySelectorAll(".qpreview__card")[i];
  const h = [...c.querySelectorAll(".qpreview__hdr")].map((x) => x.textContent);
  return { from: h[0].replace(/^From: /, ""), to: h[1].replace(/^To: /, ""), subject: h[2].replace(/^Subject: /, ""), lines: [...c.querySelectorAll(".qpreview__line")].map((x) => x.textContent) }; };
  return { owner: card(0), customer: card(1) }; })()`;
const WAIT_PANEL = `(async () => { for (let i = 0; i < 160 && !document.querySelector(".qpreview"); i++) await new Promise((x) => setTimeout(x, 50)); return !!document.querySelector(".qpreview"); })()`;
// The Figma sample, submitted for real (the comparison sheets show a real submit, not ?demo=success).
const SAMPLE = { season: "winter", services: ["seasonal-contract"], size: "About 60 feet", town: "Lakeview", notes: "Long gravel driveway, two steps to the porch.",
  name: "Jordan Lee", email: "jordan@example.com", photo: true };
[SAMPLE.name, SAMPLE.email, SAMPLE.notes, SAMPLE.size, "driveway.jpg"].forEach((s) => pii.add(s));
const sampleLead = (ref) => ({ reference: ref, season: SAMPLE.season, services: SAMPLE.services, size: SAMPLE.size, town: SAMPLE.town, notes: SAMPLE.notes,
  name: SAMPLE.name, email: SAMPLE.email, phone: "", contactMethod: "email", photoCount: 1 });

const ui = {};
check("UI 1440: the panel renders from the real response; demo line in the card; focus stays on the success heading; Tab reaches the panel; CLS 0", async () => {
  const b = await browser(1440);
  try {
    await b.send("Page.addScriptToEvaluateOnNewDocument", { source: OBS });
    await b.load(servers.demo.base + "/");
    await sleep(1200);
    const loadCls = await b.evaluate(`+window.__ls.reduce((a, e) => a + e.v, 0).toFixed(4)`);
    const res = await b.evaluate(SUBMIT(SAMPLE));
    assert.equal(res.panel, "success", JSON.stringify(res));
    assert.ok(res.ref);
    assert.ok(res.focused, "success heading keeps focus");
    assert.ok(res.heights.every(([a, b]) => a === b), `card height fixed across each step change: ${JSON.stringify(res.heights)}`);
    const panel = await b.evaluate(PANEL_TEXT);
    const expected = M.composePreview(sampleLead(res.ref));
    assert.deepEqual(panel, expected, "panel text = response preview = compose functions");
    const note = await b.evaluate(`(() => { const n = document.querySelector("[data-q-demo-note]"); return n && getComputedStyle(n).visibility === "visible" ? n.textContent : null; })()`);
    assert.equal(note, "Demo: no email was sent. The emails it would send are shown below.");
    await sleep(1100);
    const cls = await b.evaluate(`(() => { const s = window.__ls; const at = window.__submitAt; const sum = (l) => +l.reduce((a, e) => a + e.v, 0).toFixed(4);
      return { total: sum(s), excludingInput: sum(s.filter((e) => !e.input)), fromSendOn: sum(s.filter((e) => e.t >= at)), beforeSend: s.filter((e) => e.t < at) }; })()`);
    assert.equal(loadCls, 0, "no layout shift on load");
    assert.equal(cls.fromSendOn, 0, `no layout shift from Send through the success card and the panel: ${JSON.stringify(cls)}`);
    // Before Send, the only shift allowed is the Prompt 05 one: picking a photo adds a row to step 2, the card grows and the
    // vertically centred left-hand text (1200 px and up) follows. A real file pick is user input, so CLS excludes it;
    // here the file is set by script, so the browser does not flag it as input.
    assert.ok(cls.beforeSend.every((e) => e.nodes.includes("quote__copy")), `unexpected shift before Send: ${JSON.stringify(cls.beforeSend)}`);
    const panelShot = await shot(b, ".qpreview", "notify-panel-1440.png");
    const successShot = await shot(b, "[data-quote-card]", "notify-success-card-1440.png");
    // Keyboard: Tab from the focused success heading.
    const order = [];
    for (let i = 0; i < 6; i++) {
      await b.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Tab", code: "Tab", windowsVirtualKeyCode: 9 });
      await b.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Tab", code: "Tab", windowsVirtualKeyCode: 9 });
      order.push(await b.evaluate(`(() => { const a = document.activeElement; return a.matches(".qpreview") ? "PANEL section (aria-labelledby=" + a.getAttribute("aria-labelledby") + ", focus-visible: " + a.matches(":focus-visible") + ")" : (a.textContent || a.tagName).trim().replace(/\\s+/g, " ").slice(0, 40); })()`));
      if (order.at(-1).startsWith("PANEL")) break;
    }
    assert.ok(order.at(-1).startsWith("PANEL"), `Tab order: ${order.join(" -> ")}`);
    await b.evaluate(`document.querySelector(".qpreview").scrollIntoView({ block: "start" }); true`);
    await sleep(150);
    const ring = await shot(b, ".qpreview", "notify-panel-1440-focus.png");
    // Accessibility tree of the panel.
    await b.send("Accessibility.enable");
    await b.send("DOM.enable");
    const { nodes } = await b.send("Accessibility.getFullAXTree");
    const { root } = await b.send("DOM.getDocument", { depth: 0 });
    const { nodeId } = await b.send("DOM.querySelector", { nodeId: root.nodeId, selector: ".qpreview" });
    const { node } = await b.send("DOM.describeNode", { nodeId });
    const byId = new Map(nodes.map((n) => [n.nodeId, n]));
    const top = nodes.find((n) => n.backendDOMNodeId === node.backendNodeId);
    const ax = [];
    const walk = (n, d) => { if (!n) return; const role = n.role?.value; const name = n.name?.value ?? "";
      const skip = n.ignored || ["generic", "none", "InlineTextBox", "StaticText"].includes(role);
      if (!skip) ax.push(`${"  ".repeat(d)}${role}${name ? ` "${name.slice(0, 80)}"` : ""}${n.properties?.find((p) => p.name === "level") ? ` level ${n.properties.find((p) => p.name === "level").value.value}` : ""}`);
      for (const c of n.childIds ?? []) walk(byId.get(c), skip ? d : d + 1); };
    walk(top, 0);
    assert.match(ax[0], /^region "What the owner and the customer would receive"/);
    const tags = await b.evaluate(`[...new Set([...document.querySelectorAll(".qpreview *")].map((e) => e.tagName))].sort()`);
    assert.deepEqual(tags, ["ARTICLE", "DIV", "H3", "P"]);
    // Start over removes the panel and hides the line.
    const after = await b.evaluate(`(async () => { document.querySelector("[data-q-restart]").click(); await new Promise((x) => setTimeout(x, 200));
      return { panel: !!document.querySelector(".qpreview"), slotHidden: document.querySelector("[data-q-preview-slot]").hidden,
        note: getComputedStyle(document.querySelector("[data-q-demo-note]")).visibility, step: document.querySelector(".quote-panel.is-active").dataset.panel }; })()`);
    assert.deepEqual(after, { panel: false, slotHidden: true, note: "hidden", step: "1" });
    ui.ref1440 = res.ref;
    return { reference: res.ref, focusOnSuccessHeading: res.focused, cardHeights: res.heights, tabOrder: order, loadCls, cls,
      axTree: ax, panelTags: tags, startOver: after, files: [panelShot.file, successShot.file, ring.file] };
  } finally { b.close(); }
});

check("UI 390 and 768: panel stacks; no sideways scroll at 390 / 768 / 1440; visitor markup stays text", async () => {
  const out = {};
  for (const w of [390, 768]) {
    const b = await browser(w);
    try {
      await b.send("Page.addScriptToEvaluateOnNewDocument", { source: OBS });
      await b.load(servers.demo.base + "/");
      await sleep(800);
      const f = w === 390 ? SAMPLE : { ...SAMPLE, name: `<img src=x onerror="window.__pwned=1"> <b>Bold</b> & "Co"`, email: "markup.test@example.com",
        town: `<script>window.__pwned=3</script>Town`, notes: `<script>window.__pwned=2</script> line one\nline two`, photo: false };
      [f.name, f.email, f.notes, f.town].forEach((s) => pii.add(s));
      const res = await b.evaluate(SUBMIT(f));
      assert.equal(res.panel, "success", JSON.stringify(res));
      assert.ok(res.heights.every(([a, b]) => a === b), `card height fixed across each step change at ${w}: ${JSON.stringify(res.heights)}`);
      out[w] = await b.evaluate(`({ scrollWidth: document.documentElement.scrollWidth, innerWidth, pass: document.documentElement.scrollWidth <= innerWidth,
        cardsSideBySide: (() => { const c = document.querySelectorAll(".qpreview__card"); return c[0].getBoundingClientRect().top === c[1].getBoundingClientRect().top; })(),
        pwned: window.__pwned ?? null, injected: !!document.querySelector(".qpreview img, .qpreview script, .qpreview b"),
        cls: +window.__ls.filter((e) => !e.input).reduce((a, e) => a + e.v, 0).toFixed(4) })`);
      assert.ok(out[w].pass, `sideways scroll at ${w}`);
      assert.equal(out[w].cardsSideBySide, false, `cards stack at ${w}`);
      assert.equal(out[w].pwned, null);
      assert.equal(out[w].injected, false);
      assert.equal(out[w].cls, 0, `CLS at ${w}`);
      if (w === 768) {
        const lines = await b.evaluate(`[...document.querySelectorAll(".qpreview__line")].map((x) => x.textContent).filter((t) => /^(Name|Town or area|Notes):/.test(t))`);
        assert.deepEqual(lines, [`Name: ${f.name}`, `Town or area: ${f.town}`, `Notes: ${f.notes}`]);
        out[w].shownAsText = lines;
      }
      out[w].panel = (await shot(b, ".qpreview", `notify-panel-${w}.png`)).file;
      if (w === 390) out[w].success = (await shot(b, "[data-quote-card]", "notify-success-card-390.png")).file;
    } finally { b.close(); }
  }
  const b = await browser(1440);
  try {
    await b.load(servers.demo.base + "/?demo=success");
    assert.ok(await b.evaluate(WAIT_PANEL));
    out[1440] = await b.evaluate(`({ scrollWidth: document.documentElement.scrollWidth, innerWidth, pass: document.documentElement.scrollWidth <= innerWidth,
      cardsSideBySide: (() => { const c = document.querySelectorAll(".qpreview__card"); return c[0].getBoundingClientRect().top === c[1].getBoundingClientRect().top; })() })`);
    assert.ok(out[1440].pass);
    assert.equal(out[1440].cardsSideBySide, true, "side by side from 1024");
  } finally { b.close(); }
  return out;
});

check("UI ?demo=success: the panel shows the built-in sample (Figma 28:142 word for word) and sends nothing", async () => {
  const b = await browser(1440);
  try {
    const reqs = [];
    await b.send("Network.enable");
    b.on((m) => { if (m.method === "Network.requestWillBeSent") reqs.push(`${m.params.request.method} ${new URL(m.params.request.url).pathname}`); });
    await b.load(servers.demo.base + "/?demo=success#quote");
    assert.ok(await b.evaluate(WAIT_PANEL));
    await sleep(500);
    const panel = await b.evaluate(PANEL_TEXT);
    // Figma 28:142 text, typed from the frame (get_design_context), not from the code.
    const figma = {
      owner: { from: "Kestrel Ridge website <leads@kestrelridge.example>", to: "owner@kestrelridge.example (demo inbox)", subject: "New winter quote request: Seasonal contract (Jordan Lee)",
        lines: ["Name: Jordan Lee", "Email: jordan@example.com", "Phone: not given", "Best way to reach: Email", "Season: Winter", "Services: Seasonal contract",
          "Town or area: Lakeview", "Size: About 60 feet", "Notes: Long gravel driveway, two steps to the porch.", "Photos: 1 attached",
          "Photo 1: private link (expires in 24 hours)", "Reference: KR-1042", "Reply to this email to answer Jordan directly."] },
      customer: { from: "Kestrel Ridge Landscaping <hello@kestrelridge.example>", to: "jordan@example.com", subject: "We got your request (KR-1042)",
        lines: ["Hi Jordan,", "Thanks for contacting Kestrel Ridge Landscaping. We received your seasonal contract request for winter and will reply within one business day with a time for a free visit.",
          "If it is urgent, call (507) 555-0178.", "On this demo site we delete your details within 7 days. To see or delete them sooner, reply to this email.",
          "Kestrel Ridge Landscaping (fictional demo business)"] },
    };
    assert.deepEqual(panel, figma, "word for word with Figma 28:142");
    const header = await b.evaluate(`[...document.querySelectorAll(".qpreview__eyebrow, .qpreview__title, .qpreview__intro, .qpreview__card-eyebrow")].map((e) => e.textContent)`);
    assert.deepEqual(header, ["DEMO PREVIEW", "What the owner and the customer would receive",
      "In demo mode these emails are shown here and never sent. In live mode the owner email goes to the business and the customer email goes to the person who filled in the form.",
      "OWNER NOTIFICATION", "CUSTOMER ACKNOWLEDGMENT"]);
    const api = reqs.filter((r) => r.includes("/api/"));
    assert.deepEqual(api, [], "no API request");
    const s = await shot(b, ".qpreview", "notify-demo-success-1440.png");
    return { apiRequests: api, matchesFigma: true, header, file: s.file };
  } finally { b.close(); }
});

check("UI demo banner: long text from 768 (desktop), short on phone; one line or a clean wrap at 1024 to 1440; card height unchanged by the banner", async () => {
  const out = {};
  for (const w of [390, 768, 1024, 1200, 1280, 1440]) {
    const b = await browser(w);
    try {
      await b.load(servers.demo.base + "/#quote");
      await b.evaluate(`(async () => { for (let i = 0; i < 160 && !document.querySelector("[data-quote-form]")?.dataset.ready; i++) await new Promise((x) => setTimeout(x, 50)); })()`);
      out[w] = await b.evaluate(`(() => {
        const ban = document.querySelector(".quote-card .demo-banner"); const card = document.querySelector("[data-quote-card]");
        const lh = parseFloat(getComputedStyle(ban).lineHeight); const pad = parseFloat(getComputedStyle(ban).paddingTop) + parseFloat(getComputedStyle(ban).paddingBottom);
        const text = ban.innerText.trim(); const lines = Math.round((ban.getBoundingClientRect().height - pad) / lh);
        const withLong = card.getBoundingClientRect().height;
        // Same card with the short text forced: the banner must not be what sets the card's height.
        const long = ban.querySelector(".demo-banner__long"), short = ban.querySelector(".demo-banner__short");
        const sv = [long.style.display, short.style.display]; long.style.display = "none"; short.style.display = "inline";
        const withShort = card.getBoundingClientRect().height; long.style.display = sv[0]; short.style.display = sv[1];
        return { text, lines, bannerWidth: Math.round(ban.getBoundingClientRect().width), cardWidth: Math.round(card.getBoundingClientRect().width), cardHeight: withLong, cardHeightWithShortText: withShort,
          overflow: ban.scrollWidth > ban.clientWidth + 1 };
      })()`);
      const want = w < 768 ? "Demo: nothing is sent." : "Demo: nothing is sent. You will see what the owner would receive.";
      assert.equal(out[w].text, want, `banner text at ${w}`);
      assert.equal(out[w].overflow, false);
      if (w >= 1024) {
        assert.ok(out[w].lines <= 2, `banner at ${w}: ${out[w].lines} lines`);
        assert.equal(out[w].cardHeight, out[w].cardHeightWithShortText, `banner changes the card height at ${w}`);
      }
      if (w === 1440) out.capture = (await shot(b, "[data-quote-card]", "notify-step1-banner-1440.png")).file;
    } finally { b.close(); }
  }
  return out;
});

check("UI contrast pairs (computed colours, WCAG 2.x)", async () => {
  const b = await browser(1440);
  try {
    await b.load(servers.demo.base + "/?demo=success#quote");
    assert.ok(await b.evaluate(WAIT_PANEL));
    const items = {
      "Panel eyebrow (yellow on ink)": [".qpreview__eyebrow", "text", 4.5],
      "Panel heading (white on ink)": [".qpreview__title", "text", 3],
      "Panel intro (on-dark-muted on ink)": [".qpreview__intro", "text", 4.5],
      "Card eyebrow (gold on white)": [".qpreview__card-eyebrow", "text", 4.5],
      "From / To lines (muted on white)": [".qpreview__hdr", "text", 4.5],
      "Subject line (ink on white)": [".qpreview__hdr--subject", "text", 4.5],
      "Body paragraphs (ink on white)": [".qpreview__line", "text", 4.5],
      "Success demo line (muted on white)": ["[data-q-demo-note]", "text", 4.5],
      "Demo banner text (ink on yellow)": [".quote-card .demo-banner", "text", 4.5],
      "Panel focus ring (yellow on ink)": [".qpreview", "ring", 3],
      "Card border (border-subtle on ink; decorative, the white card itself is the boundary)": [".qpreview__card", "border", 1],
    };
    const r = await b.evaluate(`(() => {
      const parse = (c) => { const m = c.match(/[\\d.]+/g).map(Number); return { r: m[0], g: m[1], b: m[2], a: m[3] ?? 1 }; };
      const lin = (v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
      const L = (c) => 0.2126 * lin(c.r) + 0.7152 * lin(c.g) + 0.0722 * lin(c.b);
      const ratio = (a, b) => { const x = L(a), y = L(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
      const bgOf = (el) => { for (let e = el; e; e = e.parentElement) { const c = parse(getComputedStyle(e).backgroundColor); if (c.a > 0) return c; } return { r: 255, g: 255, b: 255 }; };
      const out = {};
      document.querySelector(".qpreview").focus();
      for (const [k, [sel, kind, need]] of Object.entries(${JSON.stringify(items)})) {
        const e = document.querySelector(sel); if (!e) { out[k] = { missing: sel }; continue; }
        const cs = getComputedStyle(e);
        const fg = parse(kind === "border" ? cs.borderTopColor : kind === "ring" ? cs.outlineColor : cs.color);
        const bg = kind === "border" || kind === "ring" ? bgOf(e.parentElement) : bgOf(e); const r = ratio(fg, bg);
        out[k] = { ratio: +r.toFixed(2), need, pass: r >= need, fg: "rgb(" + fg.r + "," + fg.g + "," + fg.b + ")", bg: "rgb(" + bg.r + "," + bg.g + "," + bg.b + ")" };
      }
      return out; })()`);
    for (const [k, v] of Object.entries(r)) assert.ok(v.pass, `${k}: ${JSON.stringify(v)}`);
    return r;
  } finally { b.close(); }
});

check("Comparison sheets: Figma 28:142 | built panel at 1440 (real submit); Figma 28:182 | built panel at 390", async () => {
  const sheet = async (file, cells, width) => {
    const html = `<!doctype html><meta charset="utf-8"><style>body{margin:0;padding:20px;background:#fff;font:600 14px system-ui;color:#16221f}.row{display:flex;gap:24px;align-items:flex-start}figure{margin:0}figcaption{margin-bottom:6px}img{display:block;border:1px solid #ccc}</style><div class="row">${cells.map(([cap, src, w]) => `<figure><figcaption>${cap}</figcaption><img src="${src}" style="width:${w}px"></figure>`).join("")}</div>`;
    const p = join(OUT, `_${file}.html`);
    writeFileSync(p, html);
    const c = await launch({ port: cport++ });
    try { await c.viewport({ w: width, h: 900, mobile: false }); await c.load(pathToFileURL(p).href); return save(file, Buffer.from(await c.screenshot({ fullPage: true }), "base64")); }
    finally { c.close(); unlinkSync(p); }
  };
  for (const f of ["figma-preview-panel-28-142.png", "figma-preview-panel-phone-28-182.png"]) assert.ok(existsSync(join(OUT, f)), `missing ${f}`);
  return {
    sheets: [
      await sheet("compare-notify-1440-figma-vs-code.png", [["Figma 28:142 (desktop frame incl. its 64 px padding, 50%)", "figma-preview-panel-28-142.png", 720],
        [`Built panel at 1440 after a real demo submit (${ui.ref1440 ?? "ref"}; 50%)`, "notify-panel-1440.png", 656]], 1460),
      await sheet("compare-notify-390-figma-vs-code.png", [["Figma 28:182 (phone)", "figma-preview-panel-phone-28-182.png", 390], ["Built panel at 390 (real submit)", "notify-panel-390.png", 358],
        ["Built success card at 390", "notify-success-card-390.png", 358]], 1240),
    ],
  };
});

check("Source check: no innerHTML in the form and panel code", async () => {
  const files = ["src/scripts/quote.js", "src/scripts/quote-preview.js", "src/components/sections/QuoteSection.astro", "src/worker/lib/messages.js"];
  const hits = files.flatMap((f) => readFileSync(join(SITE, f), "utf8").split("\n").map((l, i) => [f, i + 1, l]).filter(([, , l]) => /innerHTML|outerHTML|insertAdjacentHTML|document\.write/.test(l)));
  assert.deepEqual(hits, []);
  return { grep: "innerHTML|outerHTML|insertAdjacentHTML|document.write", files, matches: hits.length };
});

check("Logs from the whole run: no test names, emails, phones, towns, notes, filenames or IPs anywhere; no photo tokens in the Worker's own log lines", async () => {
  await sleep(500);
  save("notify-wrangler-log.txt", log);
  const needles = [...pii].filter((s) => s && s.length >= 6);
  const tokens = needles.filter((s) => TOKEN_RE.test(s));
  const personal = needles.filter((s) => !TOKEN_RE.test(s));
  const found = personal.filter((s) => log.includes(s) || log.includes(JSON.stringify(s).slice(1, -1)));
  assert.deepEqual(found, [], "personal data in the log");
  // Wrangler's dev server prints one access line per request ("[wrangler:info] GET /api/photo/<token> 200 OK"):
  // that is the request URL, not the Worker's logging. Everything else (the Worker's console output) must hold no token.
  const lines = log.split(/\r?\n/);
  const access = lines.filter((l) => /\[wrangler:info\] (GET|HEAD|POST|PUT|DELETE|PATCH|OPTIONS) \//.test(l));
  const workerLines = lines.filter((l) => !access.includes(l));
  const tokenInWorkerLines = workerLines.filter((l) => TOKEN_RE.test(l) || tokens.some((t) => l.includes(t)));
  assert.deepEqual(tokenInWorkerLines, [], "photo token in the Worker's own logs");
  const evts = log.match(/\{"evt":"[a-z_]+"[^}]*\}/g) ?? [];
  const fields = new Set(evts.flatMap((l) => Object.keys(JSON.parse(l))));
  const allowed = ["evt", "status", "code", "ms", "ref", "photos", "attempt", "deleted", "photosDeleted", "hashesCleared", "retried", "sent", "failed", "gaveUp"];
  assert.ok([...fields].every((f) => allowed.includes(f)), [...fields].join(","));
  // The simulated-binding server: the Worker's own lines must be clean too. The simulator's message dumps
  // ("send_email binding called with MessageBuilder: ...") are wrangler dev printing the email it pretends to send;
  // a deployed Worker has no such output. They are counted and kept apart in notify-wrangler-email-sim-log.txt.
  const simWorkerLines = (simLog.match(/\{"evt":"[a-z_]+"[^}]*\}/g) ?? []);
  const simFound = personal.filter((s) => simWorkerLines.some((l) => l.includes(s)));
  assert.deepEqual(simFound, [], "personal data in the Worker's own lines on the simulated-binding server");
  return { simulatedBindingServer: { workerEventLines: simWorkerLines.length, personalDataInWorkerLines: simFound,
      simulatorMessageDumps: (simLog.match(/send_email binding called/g) ?? []).length },
    searchedPersonalStrings: personal.length, searchedTokens: tokens.length, searchList: personal.filter((s) => s.length < 90),
    found, tokenInWorkerLines: 0, photoUrlsInWranglerAccessLines: access.filter((l) => l.includes("/api/photo/")).length, logFields: [...fields], eventLines: evts.length };
});

check("No console errors in any browser page", async () => {
  assert.deepEqual(consoleErrors, []);
  return { consoleErrors };
});

// ---------- run ----------
test("Notifications (Prompt 07)", async (t) => {
  await startServer("demo", { port: 8791, state: STATE.demo, env: envFile("demo", { IP_HASH_SALT: randomBytes(32).toString("base64"), PHOTO_LINK_SECRET: SECRET }) });
  await startServer("live", { port: 8792, config: LIVE_CFG, state: STATE.live, env: envFile("live-fail", { IP_HASH_SALT: randomBytes(32).toString("base64"), PHOTO_LINK_SECRET: SECRET, QA_ADAPTER: "fail" }) });
  try {
    for (const c of checks) {
      await t.test(c.name, async () => {
        try { report.results.push({ name: c.name, pass: true, detail: await c.fn() }); }
        catch (e) { report.results.push({ name: c.name, pass: false, detail: String(e?.message ?? e).slice(0, 1500) }); throw e; }
      });
    }
  } finally {
    for (const n of Object.keys(servers)) stopServer(n);
    save("notify-snapshots.txt", snapshots.join("\n"));
    try { rmSync(TMP, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 }); }
    catch { report.tempLeftBehind = "temporary state could not be deleted (locked); it holds only test data and throwaway secrets"; }
    const passed = report.results.filter((r) => r.pass).length;
    report.summary = `${passed}/${report.results.length} passed`;
    const file = `notify-report-${runStamp()}.json`;
    save(file, JSON.stringify(report, null, 2));
    save("notify-test-output.txt", report.results.map((r) => `${r.pass ? "PASS" : "FAIL"}  ${r.name}${r.pass ? "" : "\n      " + r.detail}`).join("\n") + `\n\n${report.summary}\nReport: ${file}\n`);
    console.log(`\n${report.summary}. Report: ${join(OUT, file)}`);
  }
});
