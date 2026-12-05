// Checks the Worker while `npm run worker:dev` runs: GET /api/projects is still a 501 stub, POST /api/quote (built in
// prompt 06) rejects a JSON body with 400 { ok: false } (it takes multipart only; qa:worker tests it fully), unknown API
// paths 404, wrong methods 405, and static pages carry X-Robots-Tag from public/_headers.
// Usage: npm run qa:api   (BASE_URL default http://127.0.0.1:8787)
const BASE = process.env.BASE_URL ?? "http://127.0.0.1:8787";

const checks = [
  { method: "POST", path: "/api/quote", status: 400, body: "{}", expectJson: { ok: false } },
  { method: "GET", path: "/api/projects", status: 501 },
  { method: "GET", path: "/api/quote", status: 405, expectJson: { ok: false }, allow: "POST" },
  { method: "GET", path: "/api/nope", status: 404 },
  { method: "GET", path: "/", status: 200, html: true },
  { method: "GET", path: "/scaffold-check/", status: 200, html: true },
  { method: "GET", path: "/fonts/outfit-latin-700-normal.woff2", status: 200, asset: true },
];

let failed = 0;
for (const c of checks) {
  const res = await fetch(BASE + c.path, {
    method: c.method,
    headers: c.body ? { "Content-Type": "application/json", Origin: BASE } : {},
    body: c.body,
    redirect: "manual",
  });
  const robots = res.headers.get("x-robots-tag");
  const type = res.headers.get("content-type") ?? "";
  let detail = "";
  if (type.includes("json")) detail = JSON.stringify(await res.json());
  else if (c.html) {
    const text = await res.text();
    detail = /<meta name="robots" content="noindex, nofollow">/.test(text) ? "meta robots noindex present" : "META ROBOTS MISSING";
    if (detail.includes("MISSING")) failed++;
  } else await res.arrayBuffer();
  if (c.expectJson && detail !== JSON.stringify(c.expectJson)) { failed++; detail += "  (expected " + JSON.stringify(c.expectJson) + ")"; }
  if (c.allow && res.headers.get("allow") !== c.allow) { failed++; detail += `  ALLOW=${res.headers.get("allow")}`; }
  const ok = res.status === c.status && robots === "noindex, nofollow";
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"} ${c.method.padEnd(4)} ${c.path.padEnd(38)} ${res.status} x-robots-tag=${robots ?? "(none)"}  ${detail}`);
}
console.log(failed ? `${failed} check(s) failed` : "All checks passed");
process.exitCode = failed ? 1 : 0;
