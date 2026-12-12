-- Barovia player table: one shared initiative tracker for the party.
-- Applied by hand: npx --yes wrangler@4.173.1 d1 migrations apply forge --remote
-- Until it is applied /api/forge/initiative answers 503; the rest of the Forge works.

CREATE TABLE IF NOT EXISTS initiative (
  id         INTEGER PRIMARY KEY CHECK (id = 1),             -- one row: the party's current fight
  round      INTEGER NOT NULL DEFAULT 1 CHECK (round >= 1),
  turn       INTEGER NOT NULL DEFAULT 0 CHECK (turn >= 0),   -- index into order_json
  order_json TEXT    NOT NULL DEFAULT '[]',                  -- [{"name":"Strahd","init":22}, ...]
  rev        INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT
);
