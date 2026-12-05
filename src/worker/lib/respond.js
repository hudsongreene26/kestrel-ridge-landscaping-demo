// JSON responses for /api/*. Worker responses do not get public/_headers applied
// (https://developers.cloudflare.com/workers/static-assets/headers/), so the same headers are set here.
// No CORS headers on purpose: the API is same-origin only.

export const BASE_HEADERS = {
  "X-Robots-Tag": "noindex, nofollow",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "X-Frame-Options": "DENY",
  "Cache-Control": "no-store",
};

export function json(body, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", ...BASE_HEADERS, ...extraHeaders },
  });
}

/** Error responses of the quote contract carry no details: `{ ok: false }` only (Prompt 06). */
export const fail = (status, extraHeaders = {}) => json({ ok: false }, status, extraHeaders);

/** 501 for routes that exist but are not built yet (GET /api/projects stays a stub). */
export const notImplemented = (route, comesIn) =>
  json({ ok: false, error: "not_implemented", message: `${route} is a scaffold stub. It is built in ${comesIn}.`, route }, 501);

export const methodNotAllowed = (allowed) => fail(405, { Allow: allowed.join(", ") });

export const notFound = () => fail(404);

/** Add the noindex header to a response that came from the static assets binding. */
export function withNoIndex(res) {
  const out = new Response(res.body, res);
  out.headers.set("X-Robots-Tag", BASE_HEADERS["X-Robots-Tag"]);
  return out;
}
