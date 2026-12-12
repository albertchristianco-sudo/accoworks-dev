# Barovia party mode on the Character Forge

(This lives here because `/docs/` is git-ignored in this repo.)

## Architecture

- **Page:** `public/ravenloft-forge/index.html` plus `party.js`. With `?c=<slug>`
  the page asks for a PIN, loads the sheet from the API and saves it back with
  **Save to party**. Without `?c=`, the Forge works as before, from this
  browser's localStorage. In party mode the Forge's `save()`, `load()` and
  Reset leave that local character alone.
- **Roster:** `public/ravenloft-forge/party/` links the six sheets.
- **API:** `functions/api/forge/[[path]].js`. It is mounted again at
  `functions/ravenloft-forge/api/forge/[[path]].js` for forge.accoworks.dev
  (see Routing).
- **Storage:** Cloudflare D1, binding `DB`, database `forge`. The schema is
  `migrations/0001_forge.sql`: `characters`, `sheet_versions` (every save),
  `feat_choices` and `rate_limits`.

## Roles

| PIN | Secret | Can |
| --- | --- | --- |
| Party | `FORGE_PARTY_PIN` | Read the roster and every sheet, save any sheet |
| DM | `FORGE_DM_PIN` | Everything the party PIN can, plus approve, reject or reset a level-up choice |

- **Sending the PIN:** the browser keeps it in `sessionStorage` (this tab
  only) and sends it as `Authorization: Bearer <PIN>`.
- **Checking it:** the server compares SHA-256 digests in constant time.
- **Errors:** no PIN or a wrong PIN gets 401. A party PIN on a DM route gets
  403. A missing or identical pair of secrets gets 503.
- **Reads need a PIN too:** the site is public.
- **Who owns a choice's status:** the server, never the sheet.
  - A save stores every `featNotes[slot].status` as pending and drops
    `featNoteFor`.
  - A read puts the `feat_choices` status back, and sets `featNoteFor` for
    approved feats.
  - An approval survives later saves while the choice stays the same. A
    different feat or different ability bumps reset it to pending.
  - A note reads approved only while the sheet holds the exact choice the DM
    approved.
  - A save is one D1 batch: the sheet, its history row and its feat choices
    change together or not at all.
  - In party mode the feat step's own Status field is locked. The feat step
    shows a rejected feat as pending; the party panel above it says
    "Rejected by the DM".
- **Sheets are checked on save:** every field must have the type the Forge
  gives it, rolled scores and hit point rolls must be small whole numbers,
  and class, species and background must be ones the Forge knows. A save also
  drops the builder's step. The page cleans a loaded sheet the same way
  before it reads it.
- **Limits, in D1:**
  - Address = the IPv4 address, or the IPv6 /64, hashed.
  - 10 wrong PINs per address per 15 minutes; after that every PIN from that
    address gets 429 until the window ends, the right PIN too (letting it
    through would tell a guesser which guess was right). Right PINs never
    count.
  - Each PIN check is counted before the PIN is compared, so a burst of
    parallel guesses cannot test more than the limit.
  - Over 60 wrong PINs across all addresses in 15 minutes, each address gets
    3 instead of 10. Addresses with no wrong PINs keep working.
  - 60 saves or decisions per 10 minutes.
  - 600 reads per 10 minutes.
- **Other guards:** request bodies are capped at 64 KB, and every response is
  `Cache-Control: no-store`.
- **Choose PINs of 8+ characters:** the lockouts slow guessing but do not
  stop someone with very many addresses.

## API

| Route | PIN | Result |
| --- | --- | --- |
| `GET /api/forge/health` | none | `{ ok: true }` |
| `GET /api/forge/party` | party/DM | `{ role, characters: [{ slug, name, level, cls, subclass, sheetVersion, updatedAt, pendingChoices }] }` |
| `GET /api/forge/c/:slug` | party/DM | `{ slug, name, role, sheet, sheetVersion, updatedAt, feats }` |
| `PUT /api/forge/c/:slug/sheet` | party/DM | body `{ sheet, expectedVersion }` returns `{ sheetVersion, feats }`; a stale version gets 409 `{ sheetVersion }` |
| `POST /api/forge/c/:slug/feat/:slot` | DM | body `{ status: approved, rejected or pending }` returns `{ feat }` |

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
2. `npx wrangler d1 migrations apply forge --remote`
3. `node scripts/forge-seed.mjs`, then
   `npx wrangler d1 execute forge --remote --file .wrangler/forge-seed.sql`.
   The seed only inserts, so re-running it never overwrites a saved sheet.
4. `npx wrangler pages secret put FORGE_PARTY_PIN --project-name landing-page`
5. `npx wrangler pages secret put FORGE_DM_PIN --project-name landing-page`
6. After the deploy, check that
   `curl -s https://forge.accoworks.dev/api/forge/health` returns
   `{"ok":true}`.

## Local run

1. Put test PINs in `.dev.vars` (git-ignored):
   `FORGE_PARTY_PIN=...` and `FORGE_DM_PIN=...`.
2. `npm run build`
3. `node scripts/forge-seed.mjs --apply-local --persist-to /tmp/forge-d1`
4. `npx wrangler pages dev dist --persist-to /tmp/forge-d1`
5. `set -a; . ./.dev.vars; set +a; node scripts/forge-party-acceptance.mjs http://127.0.0.1:8788`
