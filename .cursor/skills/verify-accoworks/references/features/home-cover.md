# Home hero and next race

The home page opens on a dark "code glow" hero (`src/components/site/HeroGlow.astro`): the headline, the name line, a short intro, the "See what I build" and "Read the writing" links, a cut-out portrait in a colour glow over falling glyphs (canvas), and three stats (10+ years coaching, 2 CrossFit gyms, 5 public repositories). The hero is not pinned. Below it: the "Next race" line taken from `src/data/races.json` (only when a race qualifies), the statement lit word by word, the facts, the pinned projects row (the three `featured` projects plus a "See all projects" link), the Field Notes bento, About and contact.

With motion allowed, `src/scripts/home-motion.js` (Anime.js v5, home only) adds three small entrances and nudges on top of a page that is complete without it.

The feature keeps the name `home-cover` from the magazine cover it replaced.

## Sub-features

- `hero-copy` shows the h1 "Coach, builder and business owner in Cebu." and the name line "Albert Christian Co. Goes by Ac."
- `nav` is the floating bar with the `Ac, home` mark and the Main nav (Writing, Projects, About, Contact). At 760px and below the four links move into the Menu sheet.
- `bento` lists the six newest notes as tiles, the first as the large lead tile.
- `next-race` shows "Next race: <name>, <Mon D>" for the earliest race on or after the build day (Asia/Manila), and hides it client-side after `data-until`.
- `bento-click` opens a tile's post.
- `pinned scenes` scrub the statement and the projects row on scroll when motion is allowed (the hero has no `data-scrub`).
- `hero-entrance` settles the hero copy and stats up a few pixels on load, always fully opaque. It is skipped when the script starts more than 1.5s after navigation or the page opens scrolled.
- `projects-reveal` fades (from 0.35) and raises the projects heading and cards once, when the card row enters from below. Scrolling back does not replay it; parts already in the top half of the screen stay still.
- `link-nudge` moves "Read the writing" 4px right on mouse hover or keyboard focus, and back on leave or blur. "See what I build" keeps only its CSS press.
- `reduced motion` gets the static page. Switching the preference on mid-visit stops the animations and removes their inline styles.

## How to get to it (user POV)

- Visit `/`.
- Click the `Ac, home` mark on any other page.

## Driving it with control-app

Preconditions:

- Baseline preconditions from the README hold.
- To expect a race line, a race in `src/data/races.json` must fall on or after the day `dist/` was built. As of 2026-12-26 the only race is HYROX Singapore (2026-11-28), so a fresh build has no race line and `next-race` passes by finding none.

- **Open home.** Run `control-app drive home-cover`. Step `open-home` reports `mark: "Ac"`, the h1, the name line and four nav links. `home-cover-desktop.png` shows the first screen.
- **Bento.** Step `cover-lines` lists six `{text, href}` items, each `/field-notes/<slug>/`.
- **Next race.** Step `next-race` compares the `.flash` line with the race the build should have picked. It prints `buildDay`, `today` (Manila, when the drive runs), the text (e.g. `Next race: HYROX Singapore, Nov 28`) and `data-until`. If the build picked no race, or today is after that race's date (the inline script has removed it), the step passes only if `.flash` is absent. Otherwise it needs exactly one visible `.flash` with that name and `data-until`. The decision is `expectedFlash()` in `scripts/race-flash.mjs`, tested by `tests/verify-race-flash.test.mjs`.
- **Click through.** Step `open-lead` clicks the lead bento tile and checks the post's h1 equals the tile title. `home-cover-lead-post-desktop.png` is the landing page.
- **Mobile.** Run `control-app drive home-cover --viewport mobile`. The same steps run at 390x844.
- **Motion.** Run `control-app drive home-motion` (and `--viewport mobile`). It turns motion on itself and samples inline styles every frame. `reduced-static` expects no animation under reduced motion; `hero-entrance` expects movement, opacity 1 throughout and no inline styles left; `link-hover` (desktop only) and `link-focus` expect a 4px shift that returns to 0; `projects-reveal` expects an opacity dip that settles; `reveal-once` expects no replay; `reduce-mid-visit` expects the nudge dropped. `home-motion-projects-desktop.png` shows the settled row.
- **Appearance.** Run `control-app shot / --viewport desktop` and `control-app shot / --viewport mobile`. Add `--motion` to capture with motion allowed.
- **Layout regression.** Run `npm run check:cover` after a build for the 11-viewport hero and nav checks, with and without motion, and `npm run check:pages` for overflow, console errors, failed requests and image sizes on every page. Both are outside control-app and need no running instance.

## Gotchas

- The race line is chosen at build time. Change `races.json` or the date and you must `stop` + `launch` to rebuild; `--skip-build` keeps the old pick.
- After race day, a stale build still has the line in HTML; the inline script removes it only when JS runs and the Manila date is past `data-until`.
- Clicking a post logs one expected `404 /api/reactions` (no Functions under preview).
- With motion allowed, a full-page shot of home (`--full`) catches the pinned scenes mid-travel and leaves sections that have not entered yet hidden. Use viewport shots, or keep reduced motion on for full-page shots.
- `home-cover` runs with reduced motion, so it never exercises `home-motion.js`. Use `home-motion` for any change there.
- On a slow machine `hero-entrance` can report `moved: 0` because the script skips a late start (over 1.5s). Rerun it before calling it a regression.
- Read the name from `.hero-name`. The older photo hero (`Hero.astro`, with its motion-only `.hero-intro`) is still in the repo but home does not use it.
- Do not port the concept's TechText / React Bits name treatment; a "fix" that adds React fails `npm run check:no-react`.
