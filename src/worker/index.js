// Worker entry. Wrangler runs this first for /api/* only (wrangler.jsonc assets.run_worker_first: ["/api/*"]);
// every other request is served straight from the static assets (dist/) with public/_headers applied.
// The routes and the hourly job live in app.js (Prompt 07). Production uses the defaults: mode from site.config.js,
// email adapter from the bindings (none deployed, so live delivery records 'not_configured').
// cleanupExpired(env, now) (lib/store.js) and retryFailedNotifications(env, now) (lib/notify.js) are not re-exported
// here: named exports of the main module are treated as Worker entrypoints. Tests reach them through the local
// scheduled route with a chosen time.
import { createWorker } from "./app.js";

export default createWorker();
