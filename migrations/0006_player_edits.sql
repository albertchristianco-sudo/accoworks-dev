-- Player edits on the play-sheet hub: a player changes their own ability
-- scores, spells and portrait at once, without the DM. Every change writes
-- one change_log row per field, in the same D1 batch as the change itself,
-- so the DM screen (/party/table/) can show who changed what.
-- Applied by hand: npx --yes wrangler@4.173.1 d1 migrations apply forge --remote
-- Until it is applied the edit and portrait routes answer 503; the rest of the Forge works.

CREATE TABLE IF NOT EXISTS change_log (
  id           INTEGER PRIMARY KEY,
  character_id INTEGER NOT NULL REFERENCES characters(id),
  actor        TEXT    NOT NULL CHECK (length(actor) <= 40),          -- "dm" or the character's own slug
  field        TEXT    NOT NULL CHECK (field IN ('str', 'dex', 'con', 'int', 'wis', 'cha',
                                                 'cantrips', 'prepared', 'spellbook', 'portrait')),
  old_value    TEXT    NOT NULL DEFAULT '' CHECK (length(old_value) <= 2000),
  new_value    TEXT    NOT NULL DEFAULT '' CHECK (length(new_value) <= 2000),
  note         TEXT    NOT NULL DEFAULT '' CHECK (length(note) <= 200),
  created_at   TEXT    NOT NULL
);
CREATE INDEX IF NOT EXISTS change_log_newest ON change_log (id DESC);
CREATE INDEX IF NOT EXISTS change_log_character ON change_log (character_id, id DESC);

-- The uploaded portrait per character, image bytes included (a BLOB of at
-- most 1 MB, well inside D1's 2,000,000-byte row limit). Kept apart from
-- characters.sheet_json and the characters row, so sheet loads and polls
-- never read it: only GET /api/forge/c/:slug/portrait selects image. The
-- row is written in the same batch as its change_log row.
CREATE TABLE IF NOT EXISTS portraits (
  character_id INTEGER PRIMARY KEY REFERENCES characters(id),
  content_type TEXT    NOT NULL CHECK (content_type IN ('image/png', 'image/jpeg', 'image/webp')),
  bytes        INTEGER NOT NULL CHECK (bytes BETWEEN 1 AND 1048576),
  sha256       TEXT    NOT NULL CHECK (length(sha256) = 64),
  image        BLOB    NOT NULL CHECK (typeof(image) = 'blob' AND length(image) BETWEEN 1 AND 1048576),
  updated_at   TEXT    NOT NULL
);
