-- Preserve the original log as a backup. Only catalog changes are characterless.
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

INSERT INTO change_log SELECT * FROM change_log_0006;

CREATE TABLE magic_items (
  id TEXT PRIMARY KEY NOT NULL,
  definition TEXT NOT NULL CHECK (json_valid(definition) AND length(definition) <= 2000)
);
