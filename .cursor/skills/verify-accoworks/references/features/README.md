# accoworks.dev verification map

This directory is the maintained source for verifying what a visitor can do on accoworks.dev. Read this index before driving the site. Then use the matching feature file as the recipe.

## Baseline preconditions

- Node >= 22.12 is first on `PATH`, and `npm ci` has run.
- `node .cursor/skills/verify-accoworks/scripts/control-app.mjs launch` returned `"ok": true` with a `http://127.0.0.1:<port>/` URL.
- `control-app doctor` returns `"ok": true`, with no `build-fresh` or `revision` warning. If either warning shows, run `stop` and `launch` to rebuild.
- `src/data/races.json` has a race on or after the build day, or you expect no race line.
- Never drive https://accoworks.dev or any instance this run did not start.

## Driving conventions

- Every command below is `control-app <command>`, short for `node .cursor/skills/verify-accoworks/scripts/control-app.mjs <command>`.
- Each drive opens a fresh browser context: empty `localStorage` and reduced motion (`home-motion` switches motion on itself). Recipes start from the page they name.
- Prefer accessible names (`getByRole`, `getByLabel`) and the repo's `data-*` handles over CSS position.
- Run the mobile path with `--viewport mobile` whenever a feature changes layout. The hero, the nav and the coaching form all reflow at 760px.
- Treat `/api/*` (and `/ravenloft-forge/api/*`) as production-only. Locally it is either stubbed in the browser (coaching, reactions, Forge reads) or a 404.
- Cleanup with `control-app stop` keeps every artifact under `--out`.

## Proof and skip reporting

- Proof for a feature is its `drive-<feature>/result-<viewport>.json` with `"ok": true`, all steps ok, `unexpectedBlocked: []` (and `blocked: []`, except the Google Fonts request `subtero-deck` is allowed), plus the PNGs it lists.
- For page appearance, add `control-app shot <route> --viewport desktop` and `--viewport mobile`.
- For stubbed submissions, quote the `captured` payload as the side-effect proof.
- Report the feature ID, viewport and any `--dry-run`/`--stub` flag with every artifact.
- Some paths cannot be verified locally: Cloudflare `_redirects` (`/writing/*`), real email delivery, and real KV counts. Forge party writes (HP, rests, level-up picks, portraits, loot, DM grants) go to D1 and are never driven. Report those as not verified locally. Do not count them as passed through a stub.

## Feature entry contract

Each feature file starts with an H1 and one paragraph on the visitor-facing behavior, then exactly four H2s in this order: `Sub-features`, `How to get to it (user POV)`, `Driving it with control-app` (starts with `Preconditions:`, then labeled bullets pairing an action, a command and an observable result), and `Gotchas`.

## Features

- [Home hero and next race](./home-cover.md) covers the hero, the nav, the Field Notes bento, the next race line and its build-time selection, the click-through to the lead post, and the Anime.js entrances and link nudge (`home-motion`).
- [Field Notes and the like button](./field-notes.md) covers the archive, its CSS-only label filter, post pages and the stubbed like button.
- [Remote coaching application](./coaching.md) covers `/coaching/`, form validation, fill, and stubbed submission in its success and error states.
- [Navigation and footer](./nav-footer.md) covers the Main nav and `aria-current`, the `Ac, home` mark and the footer links.
- [About, contact and projects](./about-contact.md) covers the three profile pages and their outbound links.
- [Subtero at QOMPLEX deck](./subtero-deck.md) covers the unlisted `/subtero-banilad/` slide deck: cue, keys, progress bar, arrows, tap and hash deep links.
- [Rotary talk deck](./rotary-deck.md) covers the unlisted `/rotary-talk/` slide deck: click builds, keys, speaker notes, the slide overview, deep links, the Suzy clip, rolling numbers and phone swipes (one known bug).
- [Character Forge and the Barovia party](./forge.md) covers the `/ravenloft-forge/` solo builder and the party roster and play sheets, with the Forge API reads stubbed.
