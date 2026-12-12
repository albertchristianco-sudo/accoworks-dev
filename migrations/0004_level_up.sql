-- Barovia level-up screen: a player's pick for an improvement slot (level 4,
-- 8, 12, 16 or 19), waiting for the DM. A pick never touches the sheet until
-- the DM PIN approves it; then the server writes it onto sheet_json in the
-- same batch that marks this row approved.
-- Applied by hand: npx --yes wrangler@4.173.1 d1 migrations apply forge --remote
-- Until it is applied /api/forge/c/:slug/levelup answers 503; the rest of the Forge works.

CREATE TABLE IF NOT EXISTS level_picks (
  character_id INTEGER NOT NULL REFERENCES characters(id),
  slot         TEXT    NOT NULL CHECK (slot IN ('asi', 'asi8', 'asi12', 'asi16', 'asi19')),
  level        INTEGER NOT NULL,
  mode         TEXT    NOT NULL CHECK (mode IN ('plus2', 'plus1plus1', 'feat')),
  ability_a    TEXT    NOT NULL DEFAULT '',
  ability_b    TEXT    NOT NULL DEFAULT '',
  feat_name    TEXT    NOT NULL DEFAULT '',
  link         TEXT    NOT NULL DEFAULT '',
  status       TEXT    NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  rev          INTEGER NOT NULL DEFAULT 1,        -- bumped on every change; a decision names the rev it saw
  created_at   TEXT    NOT NULL,
  decided_at   TEXT,
  PRIMARY KEY (character_id, slot)                -- one pick per slot
);
