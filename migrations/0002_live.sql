-- Barovia party home base, PR 2: live play state per party character.
-- Applied by hand: npx --yes wrangler@4.173.1 d1 migrations apply forge --remote
-- Until it is applied the live routes answer 503; the rest of party mode works.
--
-- Only what has been used is stored. Maximums (max HP, slots per level, Pact
-- Magic, hit dice) always come from the sheet through the Forge's compute(),
-- so a level-up or a sheet change can never leave this out of step.

CREATE TABLE IF NOT EXISTS live_state (
  character_id    INTEGER PRIMARY KEY REFERENCES characters(id),
  hp_damage       INTEGER NOT NULL DEFAULT 0 CHECK (hp_damage >= 0),      -- current HP = max HP - hp_damage
  temp_hp         INTEGER NOT NULL DEFAULT 0 CHECK (temp_hp >= 0),
  slots_used      TEXT    NOT NULL DEFAULT '{}',                           -- {"1":2,"2":1,"pact":1}
  hit_dice_used   INTEGER NOT NULL DEFAULT 0 CHECK (hit_dice_used >= 0),
  death_successes INTEGER NOT NULL DEFAULT 0 CHECK (death_successes BETWEEN 0 AND 3),
  death_failures  INTEGER NOT NULL DEFAULT 0 CHECK (death_failures BETWEEN 0 AND 3),
  rev             INTEGER NOT NULL DEFAULT 0,                              -- party-wide clock: MAX(rev) + 1 on every write
  updated_at      TEXT
);

CREATE INDEX IF NOT EXISTS live_state_rev ON live_state (rev);
