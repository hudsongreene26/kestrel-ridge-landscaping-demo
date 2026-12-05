-- D1 database kestrel-ridge-leads: quote requests (Prompt 06). Replaces Prompt 01's placeholder (never applied remotely).
-- Apply locally:  npx wrangler d1 migrations apply kestrel-ridge-leads --local
-- Apply remotely (the user, before deploying):  npx wrangler d1 migrations apply kestrel-ridge-leads --remote
-- Times are ISO 8601 UTC text (lexical order = time order). D1 enforces foreign keys by default.

CREATE TABLE quote_leads (
  id             INTEGER PRIMARY KEY,
  reference      TEXT    NOT NULL UNIQUE,              -- "KR-1042": random, not sequential
  created_at     TEXT    NOT NULL,
  expires_at     TEXT    NOT NULL,                     -- created_at + 7 days (demo) or 365 days (live)
  mode           TEXT    NOT NULL CHECK (mode IN ('demo', 'live')),
  season         TEXT    NOT NULL CHECK (season IN ('spring', 'summer', 'fall', 'winter')),
  services       TEXT    NOT NULL,                     -- JSON array of service keys of that season
  size           TEXT    NOT NULL DEFAULT '',
  town           TEXT    NOT NULL,
  notes          TEXT    NOT NULL DEFAULT '',
  name           TEXT    NOT NULL,
  email          TEXT    NOT NULL,                     -- lower-cased
  phone          TEXT    NOT NULL DEFAULT '',
  contact_method TEXT    NOT NULL CHECK (contact_method IN ('email', 'phone', 'text')),
  consent_at     TEXT    NOT NULL,
  photo_count    INTEGER NOT NULL DEFAULT 0,
  notify_status  TEXT    NOT NULL DEFAULT 'pending',   -- prompt 07 updates it ('skipped' from the stubs for now)
  ip_hash        TEXT                                  -- salted SHA-256 of the IP; set to NULL after 23 hours
);

CREATE TABLE quote_photos (
  id           INTEGER PRIMARY KEY,
  lead_id      INTEGER NOT NULL REFERENCES quote_leads(id) ON DELETE CASCADE,
  r2_key       TEXT    NOT NULL UNIQUE,                -- quotes/<uuid>/<n>.<ext>; never the visitor's filename
  content_type TEXT    NOT NULL,
  bytes        INTEGER NOT NULL
);

CREATE INDEX idx_quote_leads_expires_at ON quote_leads (expires_at);
CREATE INDEX idx_quote_leads_ip_hash_created ON quote_leads (ip_hash, created_at);
CREATE INDEX idx_quote_photos_lead_id ON quote_photos (lead_id);
