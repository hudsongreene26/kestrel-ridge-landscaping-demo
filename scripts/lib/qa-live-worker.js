// TEST-ONLY Worker entry for `npm run qa:notify` (Prompt 07). Never deployed: wrangler.jsonc's `main` is
// src/worker/index.js, and this file is only used through a temporary Wrangler config that qa-notify.mjs writes to a
// temp folder. It builds the same Worker (src/worker/app.js) with values passed in instead of a deploy-time switch:
//   mode "live"               site.config.js stays "demo"
//   liveOwnerEmail            a reserved .example test address; the config's live owner address is a placeholder,
//                             which delivery correctly refuses (invalid_address) before any adapter runs
//   adapter via QA_ADAPTER    from a throwaway env file:
//     fail  -> always { ok:false, code:"fake_fail" }   ok -> always { ok:true }   (both send nothing)
//     unset -> the production choice: the Cloudflare adapter if an EMAIL binding exists (wrangler dev only simulates
//              it, nothing leaves the machine), otherwise not_configured.
import { createWorker } from "../../src/worker/app.js";

const fakes = {
  ok: { name: "fake_ok", deliver: async () => ({ ok: true }) },
  fail: { name: "fake_fail", deliver: async () => ({ ok: false, code: "fake_fail" }) },
};

export default createWorker({ mode: "live", liveOwnerEmail: "owner@kestrelridge.example", adapterFor: (env) => fakes[env.QA_ADAPTER] });
