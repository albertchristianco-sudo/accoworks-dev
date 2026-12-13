# Barovia party mode on the Character Forge

(This lives here because `/docs/` is git-ignored in this repo.)

## Architecture

- **Entry** — The public Forge root and the Projects link open the local builder.
  Open `/party/` for the Barovia table. Choose one of six
  portraits to play or **DM Login Here** to open the table as DM.
  **Switch / log out** clears the choice on this browser.
- **Sheets** — `public/ravenloft-forge/index.html` and `party.js` use
  `?c=<slug>` to load a shared sheet. **Save to party** writes it back.
  Unselected visitors and mismatched links go to the roster first.
  `?solo` opens the separate local builder. Party saves, loads and resets
  leave that browser's solo character alone.
- **Play sheet (hub)** — `/party/sheet/?c=<slug>` (`party/sheet/index.html`,
  `party-sheet.js`, `party/hub.css`). Roster cards and the table's
  **Open sheet** land here. It is the whole sheet for play: stats, abilities
  and saves, skills, live HP and rests, attacks, spells with slots, features
  and gear, all from the saved sheet through the Forge's own `compute()`.
  Build choices are shown locked. The character and the DM get every control,
  the level-up badge and a secondary **Open in builder** link; another
  character reads it without controls. The live controls are party.js's
  shared panel (`RF_PARTY_LIVE`), the same one the builder shows.
- **Loot and coin** — The hub's Gear section adds and removes items (name,
  quantity, note), adds or spends coin in PP, GP, EP, SP and CP (never below
  zero), marks starting gear used up, and keeps a loot log of the last 30
  changes (who, what, when, why). It is stored on the sheet as
  `sheet.inventory`, owned by the server like a feat's status: only
  `POST /api/forge/c/:slug/inventory` writes it (the character or the DM),
  every change is a new sheet version (history and poll as usual), a sheet
  save can never set it and always keeps the stored one, and a builder save
  from an older copy still goes through when the versions since changed only
  the inventory. The purse starts as the builder's starting coin and is
  stored from the first coin change (bounded to what a starting package
  gives, and logged). Loot changes have their own rate budget (120 per 10
  minutes per address), apart from sheet saves. Every loot change also
  writes a history row, so a restore (below) brings back that version's
  inventory too. No migration.
- **API:** `functions/api/forge/[[path]].js`. It is mounted again at
  `functions/ravenloft-forge/api/forge/[[path]].js` for forge.accoworks.dev
  (see Routing).
- **Storage:** Cloudflare D1, binding `DB`, database `forge`. The schema is
  `migrations/0001_forge.sql`: `characters`, `sheet_versions` (every save),
  `feat_choices` and `rate_limits`; and `migrations/0002_live.sql`:
  `live_state` (the Table panel). Until 0002 is applied the live routes
  answer 503 "Live state is not set up yet" and the rest works.
- **Name shortcut:** `?c=` takes a slug, a full name or one first name or
  surname, in any case, with spaces, underscores or hyphens
  (`?c=Kaelen`, `?c=doctor silas crane`). party.js resolves it against its
  own copy of the roster and puts the selected slug in the
  address bar. A name that is not a party character leaves the solo Forge
  alone. A name that fits more than one (`?c=eisenstrom`) shows a chooser and
  loads nothing.

## Roles

This is a public, honor-system table. Anyone with the link can read the
sheets and choose any character or DM. The browser remembers the choice in
localStorage (`forge-party-actor`) and sends it in `x-forge-actor`. The
header is self-declared. It provides no proof of identity.

- A character slug can save that character's sheet and change their live state.
- `dm` can edit any sheet and live state, decide feats and run initiative.
- Missing or mismatched selections on writes return 403. Missing DB returns 503.
- Changing the selection blocks stale writes and sends other party tabs to
  the roster. A sheet with unsaved edits stays open for JSON export. Selecting
  the original role again lets that tab save its draft.
- **Who owns a choice's status:** the server, never the sheet.
  - A save stores every `featNotes[slot].status` as pending and drops
    `featNoteFor`.
  - A read puts the `feat_choices` status back, and sets `featNoteFor` for
    approved feats.
  - An approval survives later saves while the choice stays the same. A
    different feat or different ability bumps reset it to pending.
  - "The same" is the choice's signature: the whole feat name (case and
    spacing folded, every letter and digit in any script kept, nothing cut)
    plus the feat's own options: `<slot>FeatOpts` (ability, skill, spells...),
    the Magic Initiate entry in `mi` for the list the name gives, and
    Skilled's picks (`skillPicks["skilled:<slot>"]`). Changing any of them
    resets the approval; a missing `mi` entry or Skilled list counts the
    same as an empty one. Feat names are capped at 120 characters and need a
    letter or digit; a longer name, or one with no letters or digits, is
    refused, not cut.
  - The signature in `feats[]` is the SHA-256 of that text, 64 hex digits,
    so a long choice still fits. The DM's Approve or Reject sends the
    signature of the choice the DM was shown. If the player changed the
    choice since, the server answers 409, nothing changes, and the panel
    says to Reload. A decision without a 64-hex-digit signature gets 400.
  - Only slots the Forge uses (`asi`, `asi8`, `asi12`, `asi16`, `asi19`, and
    `asi2` for a Fighter's level 6) that the sheet's level has reached
    become choices.
  - A note reads approved only while the sheet holds the exact choice the DM
    approved.
  - A save is one D1 batch: the sheet, its history row and its feat choices
    change together or not at all.
  - In party mode the feat step's own Status field is locked. The feat step
    shows a rejected feat as pending; the party panel above it says
    "Rejected by the DM".
- **Sheets are checked on save:** every field must have the type the Forge
  gives it, rolled scores and hit point rolls must be small whole numbers,
  and class, species and background must be ones the Forge knows. Nested
  values must have the shapes the Forge reads: choice maps of text
  (`speciesChoice`, `classChoice`, `subChoice`), lists of text
  (`skillPicks`, `expertise`), `bgAssign` `{ two, one }` abilities,
  invocations `{ n, t?, c: [], s: [] }`, `mi` entries `{ c: [], s, a }` and
  feat options with only the Forge's keys. `speciesAbility` is blank or an
  ability. No name, list entry, choice value or map key (outside the prose
  fields: name, pronouns, appearance, trait, ideal, bond, flaw, feat notes)
  may be an `Object.prototype` name such as `constructor` or `toString`,
  alone or in parentheses ("Magic Initiate (toString)"): the Forge looks
  names up in plain objects and would throw. A save also drops the builder's
  step. The page cleans a loaded sheet the same way before it reads it.
- **A sheet the page cannot read** (it should not happen, given the checks)
  shows "This party sheet could not be read" with Reload and Switch / log out
  still there. Roll it back with the commands under "Restore an earlier
  version".
- **Limits, in D1:**
  - Address = the IPv4 address, or the IPv6 /64, hashed.
  - 60 saves or decisions per 10 minutes.
  - 600 reads per 10 minutes.
  - 300 Table actions (damage, slots, rests...) per 10 minutes: a table
    often shares one address.
- **Other guards:** request bodies are capped at 64 KB, and every response is
  `Cache-Control: no-store`.

## API

| Route | Access | Result |
| --- | --- | --- |
| `GET /api/forge/health` | none | `{ ok: true }` |
| `GET /api/forge/party` | public | `{ role, characters: [{ slug, name, level, cls, subclass, sheetVersion, updatedAt, pendingChoices }] }` |
| `GET /api/forge/c/:slug` | public | `{ slug, name, role, sheet, sheetVersion, updatedAt, feats }` |
| `PUT /api/forge/c/:slug/sheet` | matching character or DM | body `{ sheet, expectedVersion }` returns `{ sheetVersion, feats }`; a stale version gets 409 `{ sheetVersion }` |
| `POST /api/forge/c/:slug/feat/:slot` | DM | body `{ status: approved, rejected or pending, signature }` (the 64-hex-digit `signature` from the loaded `feats[]`) returns `{ feat }`; a changed choice gets 409 `{ feat }`, a missing or malformed signature 400 |
| `GET /api/forge/c/:slug/live` | public | `{ slug, level, hitDie, hitDice, live, clock }` |
| `POST /api/forge/c/:slug/live` | matching character or DM | body `{ op, ..., expectedRev? }` returns `{ live }`; no slot or hit die left, a Long Rest at 0 HP, or a stale `expectedRev`, gets 409 `{ live }` |
| `GET /api/forge/poll?since=<clock>` | public | `{ clock, live: [changed rows], sheets: [{ slug, sheetVersion }] }` |
| `GET /api/forge/initiative` | public | `{ initiative, role }` (role omitted for background polls) |
| `POST /api/forge/initiative` | DM | body `{ round, turn, order }` returns `{ initiative }` |

## Live play state (the Table panel)

- **Stored:** damage taken (`hp_damage`; current HP = max HP minus it), temp
  HP, slots used per level (`{"1":2,"pact":1}`), hit dice spent, death save
  successes and failures, `rev`. **Never stored:** any maximum. The page
  computes max HP, slots (Pact Magic apart) and hit dice from the saved
  sheet with the Forge's `compute()` and sends max HP / the slot maximum with
  each operation; the server takes hit dice from the sheet's level and class.
  A level-up therefore raises max HP without touching the damage taken.
- **Operations**, each one SQL `UPDATE` on what is stored now, so two
  players' damage adds up:

  | op | body | effect |
  | --- | --- | --- |
  | `damage` | `amount`, `maxHp` | temp HP soak it first; HP stops at 0 |
  | `heal` | `amount`, `maxHp` | up to max; any healing resets death saves |
  | `temp` | `amount` (0 clears) | replaces temp HP (they do not stack) |
  | `slot_use` / `slot_restore` | `level` (`1`-`9` or `pact`), `max` for use | no slot left gives 409 |
  | `hitdie` | `count`, `con`, `maxHp`, `rolls?` | each die heals its roll, or die / 2 + 1, plus Con (never below 0); not enough dice gives 409 |
  | `short_rest` | as `hitdie`, `count` may be 0 | spends the dice and brings Pact Magic slots back |
  | `long_rest` | `maxHp` | all HP, all hit dice, all slots back; temp HP and death saves cleared. Needs at least 1 current HP: at 0 HP it gets 409 "A Long Rest needs at least 1 HP" and nothing changes. The page disables the button at 0 HP and says why. A Short Rest and hit dice still work at 0 HP |
  | `death_save` / `death_clear` | `result`: `success` or `failure` | counts to 3 each / clears |

- **rev and polling:** every write takes the next party-wide `rev`. The page
  polls `poll?since=<clock>` about every 3 s while visible and 15 s while
  hidden. Background GETs to `poll` and `initiative` use `x-forge-poll: 1`
  to avoid writing a rate-limit counter on every tick. Anyone can send this
  marker. It has no effect on other reads or on any write.
- **Rules (2024):** see the PR 2 description for what was checked.
  Class resources (Bardic Inspiration, Channel Divinity, Focus Points...) are
  not tracked yet.

## Routing (forge.accoworks.dev)

These are Cloudflare dashboard rules, not repo config. What `curl` showed on
2026-12-12:

- `accoworks.dev/ravenloft-forge/*` returns a 301 to
  `forge.accoworks.dev/*`. That is a Redirect Rule.
- forge.accoworks.dev rewrites every path to `/ravenloft-forge/<path>` on this
  Pages project. Evidence: `/index.html` gets Pages' own 308 to
  `/ravenloft-forge/`, and `/fonts/...` serves the Forge's fonts.
- Before this change, `forge.accoworks.dev/api/*` became
  `/ravenloft-forge/api/*`, which matched nothing and fell back to the home
  page HTML.

The fix is in the repo: the second mount at
`functions/ravenloft-forge/api/forge/`. No dashboard change is needed. The
page calls `api/forge/` relative to `party.js`, which works on
forge.accoworks.dev and under `wrangler pages dev` alike.

## Operator commands (AC, by hand)

1. `npx wrangler d1 create forge`, then put the printed `database_id` into
   `wrangler.toml`. A deploy with the placeholder id fails.
2. `npx --yes wrangler@4.173.1 d1 migrations apply forge --remote` (applies
   every migration not yet applied, including `0002_live.sql`)
3. `node scripts/forge-seed.mjs`, then
   `npx wrangler d1 execute forge --remote --file .wrangler/forge-seed.sql`.
   The seed only inserts, so re-running it never overwrites a saved sheet.
4. After the deploy, check that
   `curl -s https://forge.accoworks.dev/api/forge/health` returns
   `{"ok":true}`.

## Restore an earlier version (AC or the DM, by hand)

Every save is kept in `sheet_versions`. To roll a sheet back to version `N`
(replace `kaelen-nightshade` and `3` below; run the list first):

1. List the versions:

   ```sh
   npx wrangler d1 execute forge --remote --command "SELECT sv.version, sv.saved_by, sv.created_at FROM sheet_versions sv JOIN characters c ON c.id = sv.character_id WHERE c.slug = 'kaelen-nightshade' ORDER BY sv.version"
   ```

2. Restore version 3 as a new version (the history keeps the bad one):

   <!-- restore-command: tests/forge-api.test.mjs runs this SQL -->
   ```sh
   npx wrangler d1 execute forge --remote --command "UPDATE characters SET sheet_json = (SELECT sv.sheet_json FROM sheet_versions sv WHERE sv.character_id = characters.id AND sv.version = 3), sheet_version = sheet_version + 1, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE slug = 'kaelen-nightshade'; INSERT INTO sheet_versions (character_id, version, sheet_json, saved_by, created_at) SELECT id, sheet_version, sheet_json, 'dm', updated_at FROM characters WHERE slug = 'kaelen-nightshade'"
   ```

   If version 3 does not exist the UPDATE fails (`sheet_json` cannot be
   NULL) and nothing changes.
3. Open the sheet and press **Save to party** once, so its level-up choices
   are rebuilt from the restored sheet. Until then an approval shows only if
   it matches the restored choice.

For a local D1 (`wrangler pages dev`), use `--local --persist-to <dir>`
instead of `--remote`.

## Local run

1. `npm run build`
2. `node scripts/forge-seed.mjs --apply-local --persist-to /tmp/forge-d1`
3. `npx wrangler pages dev dist --persist-to /tmp/forge-d1`
4. `node scripts/forge-live-acceptance.mjs http://127.0.0.1:8788`
   (on a freshly seeded D1), then
   `node scripts/forge-party-acceptance.mjs http://127.0.0.1:8788`
5. On another freshly seeded D1: `node scripts/forge-hub-acceptance.mjs
   http://127.0.0.1:8788 [shots-dir]` checks the hub at 375px for all six and the DM.
   It opens the portrait picker by mobile tap and, at 1280x800, by desktop
   click, Enter and Space after tabbing to the input.
