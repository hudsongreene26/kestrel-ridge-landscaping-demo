-- D1 database kestrel-ridge-leads: notification delivery state (Prompt 07). No visitor data is added.
-- Apply locally:  npx wrangler d1 migrations apply kestrel-ridge-leads --local
-- Apply remotely (the user, before deploying):  npx wrangler d1 migrations apply kestrel-ridge-leads --remote
-- notify_status values: 'pending' (live, not delivered yet), 'preview' (demo: composed and shown, not sent),
-- 'sent', 'failed'. Replaces 'skipped' from the Prompt 06 stubs; rows saved before this migration may still hold it
-- (demo rows only, deleted within 7 days by the hourly cleanup).

ALTER TABLE quote_leads ADD COLUMN notify_attempts INTEGER NOT NULL DEFAULT 0;
ALTER TABLE quote_leads ADD COLUMN notify_error    TEXT    NOT NULL DEFAULT '';   -- short code only, e.g. 'owner:not_configured'

CREATE INDEX idx_quote_leads_notify ON quote_leads (mode, notify_status, notify_attempts);
