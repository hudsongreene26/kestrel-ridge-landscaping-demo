// Delivery adapters (Prompt 07). Interface: { name, deliver(message) -> { ok: true } | { ok: false, code } }.
//
// cloudflareAdapter: Cloudflare Email Sending through a `send_email` binding (checked 2026-12-02 against
//   https://developers.cloudflare.com/email-service/api/send-emails/workers-api/ : env.EMAIL.send({ from, to, subject,
//   text, html, replyTo }) resolves to { messageId } or throws an error with a `code` such as
//   E_RECIPIENT_PLAN_RESTRICTED or E_SENDER_DOMAIN_NOT_AVAILABLE). Locally, `wrangler dev` simulates the binding: the
//   message is written to local files and nothing leaves the machine (scripts/qa-notify.mjs exercises it that way).
// notConfiguredAdapter: used when there is no binding. Never pretends to send.
//
// The deployed Worker has no binding (wrangler.jsonc keeps `send_email` commented), so real sending is OFF.
// Turning it on is the user's decision: a sender domain onboarded to Cloudflare Email Service, then the binding.

/** The adapter used when nothing is configured. */
export const notConfiguredAdapter = { name: "not_configured", deliver: async () => ({ ok: false, code: "not_configured" }) };

/** "Name <a@b.c>" -> { name, email }; a bare address -> the string itself. */
function mailbox(value) {
  const m = String(value).match(/^\s*([^<>]*?)\s*<([^<>]+)>\s*$/);
  return m ? { name: m[1], email: m[2] } : String(value);
}

/** Error codes are copied into notify_error and the logs, so only a short safe word survives. */
const safeCode = (err) => {
  const c = String(err?.code ?? "send_failed");
  return /^[A-Za-z0-9_]{1,32}$/.test(c) ? c : "send_failed";
};

/** @param {{ send: (msg: object) => Promise<unknown> }} binding the `send_email` binding */
export function cloudflareAdapter(binding) {
  return {
    name: "cloudflare",
    async deliver(message) {
      try {
        await binding.send({
          from: mailbox(message.from),
          to: message.to,
          replyTo: message.replyTo,
          subject: message.subject,
          text: message.text,
          html: message.html,
        });
        return { ok: true };
      } catch (err) {
        return { ok: false, code: safeCode(err) };
      }
    },
  };
}

/** The production choice: the Cloudflare adapter when an EMAIL binding exists, otherwise not_configured. */
export function pickAdapter(env) {
  return env?.EMAIL && typeof env.EMAIL.send === "function" ? cloudflareAdapter(env.EMAIL) : notConfiguredAdapter;
}
