# Home hero and next race

The home page opens on the dark code-glow hero (`HeroGlow.astro`, `.hero.hero-glow`): a normal one-screen section, not pinned, with the headline, name line, a short intro, two links ("See what I build" to `/projects/`, "Read the writing" to `/field-notes/`), a glowing silhouette of Ac with two decorative glyph canvases, and three highlight stats. The canvases animate only with motion allowed; under reduced motion they draw one still frame. The nav is dark over it (`html.nav-dark`). Below it: the "Next race" line from `src/data/races.json` (only when the build has an upcoming race), the statement lit word by word, the facts, the pinned projects row, the Field Notes bento, About and contact.

The feature keeps the name `home-cover` from the magazine cover it replaced.

## Sub-features

- `hero-copy` shows the h1 "Coach, builder and business owner in Cebu." ("builder" in the italic serif), the name line "Albert Christian Co. Goes by Ac.", the intro and the two hero links.
- `hero-glow` draws the silhouette (`/glow-ac-640.*`) and the glyph canvases (`[data-glyph-field]`, `[data-glyph-back]`, both `aria-hidden`), plus the `Highlights` stats list (10+ years coaching, 25+ code repositories, 5+ business start-ups).
- `nav` is the floating bar with the `Ac, home` mark and the Main nav (Writing, Projects, About, Contact). At 760px and below the four links move into the Menu sheet.
- `bento` lists the six newest notes as tiles, the first as the large lead tile.
- `next-race` shows "Next race: <name>, <Mon D>" for the earliest race on or after the build day (Asia/Manila), and hides it client-side after `data-until`. With no upcoming race the whole strip is left out of the HTML.
- `bento-click` opens a tile's post.
- `pinned scenes` scrub the statement and the projects row on scroll when motion is allowed. The hero is not pinned.

## How to get to it (user POV)

- Visit `/`.
- Click the `Ac, home` mark on any other page.

## Driving it with control-app

Preconditions:

- Baseline preconditions from the README hold.
- To expect a race line, a race in `src/data/races.json` must fall on or after the day `dist/` was built.

- **Open home.** Run `control-app drive home-cover`. Step `open-home` reports `mark: "Ac"`, the h1, the name line and four nav links. `home-cover-desktop.png` shows the first screen.
- **Bento.** Step `cover-lines` lists six `{text, href}` items, each `/field-notes/<slug>/`.
- **Next race.** Step `next-race` compares the `.flash` line with the race the build should have picked. It prints `buildDay`, `today` (Manila, when the drive runs), the text (e.g. `Next race: HYROX Singapore, Nov 28`) and `data-until`. If the build picked no race, or today is after that race's date (the inline script has removed it), the step passes only if `.flash` is absent. Otherwise it needs exactly one visible `.flash` with that name and `data-until`. The decision is `expectedFlash()` in `scripts/race-flash.mjs`, tested by `tests/verify-race-flash.test.mjs`.
- **Click through.** Step `open-lead` clicks the lead bento tile and checks the post's h1 equals the tile title. `home-cover-lead-post-desktop.png` is the landing page.
- **Mobile.** Run `control-app drive home-cover --viewport mobile`. The same steps run at 390x844.
- **Appearance.** Run `control-app shot / --viewport desktop` and `control-app shot / --viewport mobile`. Add `--motion` to capture with the glyph canvases animating.
- **Layout regression.** Run `npm run check:cover` after a build for the 11-viewport hero and nav checks (copy below the nav, links on the first screen, no pin travel, stats inside the viewport, back canvas clear of the copy), with and without motion, and `npm run check:pages` for overflow, console errors, failed requests and image sizes on every page. Both are outside control-app and need no running instance.

## Gotchas

- The race line is chosen at build time. Change `races.json` or the date and you must `stop` + `launch` to rebuild; `--skip-build` keeps the old pick.
- After race day, a stale build still has the line in HTML; the inline script removes it only when JS runs and the Manila date is past `data-until`.
- Clicking a post logs one expected `404 /api/reactions` (no Functions under preview).
- With motion allowed, a full-page shot of home (`--full`) catches the pinned scenes mid-travel and leaves sections that have not entered yet hidden. Use viewport shots, or keep reduced motion on for full-page shots.
- The drive does not script the hero links, the stats or the canvases. Check them in the `home-cover-desktop.png` / mobile PNGs or with `npm run check:cover`.
- The `races.json` race (HYROX Singapore, 2026-11-28) is past, so builds after that day have no race line and `next-race` passes on its absence. Add the next race to `races.json` to bring the line back.
- `Hero.astro` (the old photo-card hero) is still in `src/components/site/` but no page uses it.
- Do not port the concept's TechText / React Bits name treatment; a "fix" that adds React fails `npm run check:no-react`.
