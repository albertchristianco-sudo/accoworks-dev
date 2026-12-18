# Character Forge and the Barovia party

`/ravenloft-forge/` is the Character Forge: a D&D 2024 character builder (levels 1 to 6) that runs entirely in the browser from `public/ravenloft-forge/index.html`, saves to `localStorage["character-forge-v1"]` and prints the sheet to PDF. Since 2026-12-12 it also hosts the unlisted Barovia party (noindex via `public/_headers`): a roster at `/ravenloft-forge/party/`, a play sheet per character at `/ravenloft-forge/party/sheet/?c=<slug>`, the DM table at `/ravenloft-forge/party/table/`, and party sheets opened in the builder with `?c=<slug>`. The party pages read and write a D1 database through the Pages Function `functions/api/forge/[[path]].js` (also mounted at `/ravenloft-forge/api/forge/*`). There are no PINs: a visitor picks a character or "DM Login Here", and the browser remembers it in `localStorage["forge-party-actor"]`, sent as the `x-forge-actor` header.

## Sub-features

- `builder` walks the steps (Welcome, Species, Background, Class, Subclass, Abilities, Improvement, Skills, Equipment, Spells, Details, Review) with the Level select, Back/Next and Review in the "Builder controls" toolbar. No API call without `?c=`.
- `party-roster` lists six characters (Karne Blackbeard, Baldwin and Erwin Eisenstrom, Eldrad Eldradsson, Kaelen Nightshade, Doctor Silas Crane) in `[data-party-roster]`, then rewrites each `[data-roster-meta]` line ("Level N Class · Subclass") from `GET /api/forge/party`. Without the API the static lines stay.
- `choose-character` stores the actor and opens that character's play sheet; "DM Login Here" stores `dm` and opens the table.
- `play-sheet` (`party/sheet/`) shows HP with damage/heal/temp HP, death saves, rests, abilities, attacks, spells, skills, features and gear (loot, coin purse), a level-up screen, portrait upload and a "Switch / log out" control. It is ready when `[data-hub-ready] [data-live-hp]` renders.
- `table` (`party/table/`) is the DM's initiative tracker, live hero cards, change log and magic item grants.
- Writes (HP, rests, level-up picks with DM approval, player stat and spell edits, portraits in D1, loot, DM grants) all go to `/api/forge/*`.

## How to get to it (user POV)

- Click "Open Character Forge" on `/projects/` or the home projects row (that link goes to `https://forge.accoworks.dev/`; locally open `/ravenloft-forge/`).
- Open a shared `/ravenloft-forge/party/` link and pick a character, or "DM Login Here".

## Driving it with control-app

Preconditions:

- Baseline preconditions from the README hold.
- `scripts/fixtures/api-stubs.mjs` and `scripts/forge-seed.mjs` are present: the drive answers Forge API reads from them, as `npm run check:pages` does.

- **Builder.** Run `control-app drive forge`. Step `builder` opens `/ravenloft-forge/` and checks h1 "Character Forge", the "Character level" select and Next, with zero Forge API calls. See `forge-builder-desktop.png`.
- **Pick a class.** Step `pick-class` clicks the "Class" step tab and the "Fighter" card; the card gets `aria-pressed="true"` and `character-forge-v1` holds cls Fighter.
- **Review.** Step `review` clicks "Review" in the "Builder controls" toolbar and expects `#sheet` to name Fighter, still with no API call. See `forge-review-desktop.png`.
- **Roster.** Step `party-roster` opens `/ravenloft-forge/party/` and expects h1 "The Barovia party", 6 characters, "DM Login Here" and every meta line rewritten to "Level N ..." from the stubbed `GET party`. See `forge-party-roster-desktop.png`.
- **Choose a character.** Step `choose-character` clicks "Karne Blackbeard", expects `party/sheet/?c=karne-blackbeard`, `forge-party-actor = karne-blackbeard`, the hub's `[data-live-hp]`, and every sheet read sent as that actor. See `forge-party-hub-desktop.png`.
- **No writes.** Step `no-writes` lists every Forge API call; it fails if any was not a GET. The JSON's `forgeApi` array is the record.
- **Mobile.** Run `control-app drive forge --viewport mobile`.
- **Other party pages.** `npm run check:pages` opens the roster, a builder party sheet as Kaelen, the DM table and two hubs (player and DM) with the same stubs, at three widths.

## Gotchas

- The builder has two "Review" buttons (the step tab and the toolbar). Scope by `getByRole('navigation', { name: 'Builder controls' })`.
- The class cards are `button.card[role=radio]` with `data-group="cls"` and `data-value=<class>`; their accessible name includes the description, so select by `data-value`.
- The stubs cover reads only (party, initiative, magic, poll, changes, `c/:slug`, `/live`, `/levelup`). The drive answers every write with 405 inside the browser and never reaches D1. Damage, heal, rests, level-up, edits, portraits and loot are not verified locally.
- `?c=<slug>` on the builder and every party page call the API; without stubs they 404 under preview and the pages show their static fallback.
- Projects link to `https://forge.accoworks.dev/` (a separate host), which the network guard blocks; the local copy is `/ravenloft-forge/`.
- Its fonts are self-hosted; the only third-party URLs are 5e.tools link targets, which are never fetched. `blocked` must stay `[]`.
