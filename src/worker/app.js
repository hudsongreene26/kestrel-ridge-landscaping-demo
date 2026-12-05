// The Worker itself (Prompt 07 moved it here from index.js so tests can build one with { mode, adapterFor }).
// Routes: POST /api/quote, GET|HEAD /api/projects, GET|HEAD /api/photo/<token> (private photo links, Prompt 07).
// scheduled(): the hourly Cron Trigger deletes expired leads and their photos, clears IP hashes older than
// limits.ipHashClearHours, and retries failed live notifications (Prompt 07).
// Production (index.js) calls createWorker() with no options: mode from site.config.js, adapter from the bindings.
import { handleQuote } from "./routes/quote.js";
import { handleProjects } from "./routes/projects.js";
import { handlePhoto } from "./routes/photo.js";
import { methodNotAllowed, notFound, withNoIndex } from "./lib/respond.js";
import { cleanupExpired } from "./lib/store.js";
import { retryFailedNotifications } from "./lib/notify.js";
import { logEvent } from "./lib/log.js";

/**
 * @param {{ mode?: "demo" | "live", adapterFor?: (env: object) => object, liveOwnerEmail?: string }} [opts] tests only
 */
export function createWorker({ mode, adapterFor, liveOwnerEmail } = {}) {
  const adapterOf = (env) => adapterFor?.(env);         // undefined -> the production choice (lib/email-adapter.js)
  const opts = (env) => { const adapter = adapterOf(env); return { ...(mode ? { mode } : {}), ...(adapter ? { adapter } : {}), ...(liveOwnerEmail ? { liveOwnerEmail } : {}) }; };
  const routes = {
    "/api/quote": { POST: (req, env, ctx) => handleQuote(req, env, ctx, opts(env)) },
    "/api/projects": { GET: handleProjects, HEAD: handleProjects },
  };

  return {
    /** @param {Request} request @param {Record<string, any>} env @param {ExecutionContext} ctx */
    async fetch(request, env, ctx) {
      const url = new URL(request.url);
      const path = url.pathname.replace(/\/+$/, "") || "/";

      if (path === "/api" || path.startsWith("/api/")) {
        // Private photo links: /api/photo/<token>, GET and HEAD only. No token at all is the same 404.
        if (path === "/api/photo" || path.startsWith("/api/photo/")) {
          if (request.method !== "GET" && request.method !== "HEAD") return methodNotAllowed(["GET", "HEAD"]);
          return handlePhoto(request, env, path.slice("/api/photo/".length));
        }
        const route = routes[path];
        if (!route) return notFound();
        const handler = route[request.method];
        if (!handler) return methodNotAllowed(Object.keys(route));
        return handler(request, env, ctx);
      }

      // Safety net: if the Worker is ever invoked for a non-API path, hand it to static assets and keep noindex
      // (Worker-generated responses do not get public/_headers).
      if (!env.ASSETS) return notFound();
      return withNoIndex(await env.ASSETS.fetch(request));
    },

    /** @param {ScheduledController} controller @param {Record<string, any>} env @param {ExecutionContext} ctx */
    async scheduled(controller, env, ctx) {
      const now = controller.scheduledTime ?? Date.now();
      ctx.waitUntil(cleanupExpired(env, now).then(
        (r) => logEvent("cleanup", { status: 200, ...r }),
        () => logEvent("cleanup", { status: 500, code: "cleanup_failed" }, { warn: true }),
      ));
      ctx.waitUntil(retryFailedNotifications(env, now, { ...(adapterOf(env) ? { adapter: adapterOf(env) } : {}), ...(liveOwnerEmail ? { liveOwnerEmail } : {}) }).then(
        (r) => logEvent("notify_retry", { status: 200, ...r }),
        () => logEvent("notify_retry", { status: 500, code: "retry_failed" }, { warn: true }),
      ));
    },
  };
}
