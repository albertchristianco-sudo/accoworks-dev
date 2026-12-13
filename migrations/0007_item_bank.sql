-- Applied by hand: npx --yes wrangler@4.173.1 d1 migrations apply forge --remote
-- Apply before merging. Until then ordinary loot still works without the new audit fields.
-- Only catalog changes are characterless.
ALTER TABLE change_log RENAME TO change_log_0006;
CREATE TABLE change_log (
  id           INTEGER PRIMARY KEY,
  character_id INTEGER REFERENCES characters(id),
  actor        TEXT    NOT NULL CHECK (length(actor) <= 40),          -- "dm" or the character's own slug
  field        TEXT    NOT NULL CHECK (field IN ('str', 'dex', 'con', 'int', 'wis', 'cha',
                                                 'cantrips', 'prepared', 'spellbook', 'portrait', 'inventory', 'magic')),
  old_value    TEXT    NOT NULL DEFAULT '' CHECK (length(old_value) <= 2000),
  new_value    TEXT    NOT NULL DEFAULT '' CHECK (length(new_value) <= 2000),
  note         TEXT    NOT NULL DEFAULT '' CHECK (length(note) <= 200),
  created_at   TEXT    NOT NULL,
  CHECK ((field = 'magic') = (character_id IS NULL))
);
CREATE INDEX changes_v7_newest ON change_log (id DESC);
CREATE INDEX changes_v7_character ON change_log (character_id, id DESC);

INSERT INTO change_log (id, character_id, actor, field, old_value, new_value, note, created_at)
SELECT id, character_id, actor, field, old_value, new_value, note, created_at FROM change_log_0006;
DROP TABLE change_log_0006;

CREATE TABLE magic_items (
  id TEXT PRIMARY KEY NOT NULL,
  revision INTEGER NOT NULL DEFAULT 1 CHECK (revision > 0),
  definition TEXT NOT NULL CHECK (json_valid(definition) AND length(definition) <= 2000)
);
