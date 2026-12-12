-- Barovia party home base, PR 1: shared character sheets, save history,
-- level-up feat choices with DM approval, and per-address rate limits.
-- Live HP/slots (PR 2) and the DM tracker (PR 3) add their own migrations.
-- Applied by hand: npx wrangler d1 migrations apply forge --remote

CREATE TABLE IF NOT EXISTS characters (
  id            INTEGER PRIMARY KEY,
  slug          TEXT    NOT NULL UNIQUE,
  name          TEXT    NOT NULL,
  sheet_json    TEXT    NOT NULL,           -- Character Forge v3 state (no feat status: see feat_choices)
  sheet_version INTEGER NOT NULL DEFAULT 1, -- bumped on every save; a stale save gets 409
  updated_at    TEXT    NOT NULL
);

-- Every saved sheet, so a bad level-up can be rolled back by hand.
CREATE TABLE IF NOT EXISTS sheet_versions (
  character_id INTEGER NOT NULL REFERENCES characters(id),
  version      INTEGER NOT NULL,
  sheet_json   TEXT    NOT NULL,
  saved_by     TEXT    NOT NULL CHECK (saved_by IN ('seed', 'party', 'dm')),
  created_at   TEXT    NOT NULL,
  PRIMARY KEY (character_id, version)
);

-- One row per improvement slot the sheet has spent ("asi", "asi2", "asi8"...).
-- The status is owned by the server: a sheet save never sets it, only the
-- DM's decision does, and a changed choice (signature) resets it to pending.
CREATE TABLE IF NOT EXISTS feat_choices (
  character_id INTEGER NOT NULL REFERENCES characters(id),
  slot         TEXT    NOT NULL,
  level        INTEGER,                     -- the level the slot arrives at, when the slot name says it
  kind         TEXT    NOT NULL CHECK (kind IN ('asi', 'feat')),
  feat_name    TEXT    NOT NULL,            -- the feat, or "+2 STR" / "+1 CHA, +1 CON" for an ASI
  signature    TEXT    NOT NULL,            -- normalised choice; a change resets the status
  link         TEXT    NOT NULL DEFAULT '',
  why          TEXT    NOT NULL DEFAULT '',
  status       TEXT    NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  decided_at   TEXT,
  updated_at   TEXT    NOT NULL,
  PRIMARY KEY (character_id, slot)
);

-- Fixed-window counters per hashed client address and bucket.
CREATE TABLE IF NOT EXISTS rate_limits (
  key      TEXT    PRIMARY KEY,
  count    INTEGER NOT NULL,
  reset_at INTEGER NOT NULL              -- epoch seconds
);
