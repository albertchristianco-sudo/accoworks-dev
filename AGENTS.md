# AGENTS.md for accoworks.dev

Operational rules for any AI coding agent working in this repo. Read this
before touching anything.

## CRITICAL: this repo is pushed to from multiple hosts

`main` receives commits from **more than one machine**:
- This MacBook (`Acs-MacBook-Pro`)
- The **Mac mini** (`uther-mini`, git author `Uther <uther@uther-mini.local>`)
- Ac directly (`Ac <albertchristianco@gmail.com>`)

Your local clone WILL go stale. On 2026-06-13 an agent branched off a
13-day-old local `main`, did a full redesign, and nearly force-pushed over
a week of work done on the Mac mini. The push was rejected and it was
recovered, but do not repeat it.

**Always do this before branching or starting work:**

```sh
git fetch origin
git status -sb            # confirm you are not behind origin/main
git pull --rebase         # if behind (pull.rebase is configured true)
```

Then branch, build, verify, and merge. Never assume local `main` is current.

## Deploy = push to main (this is production)

Pushing to `main` triggers `.github/workflows/deploy.yml`, which runs
`npm ci && npm run build && npx wrangler pages deploy dist --project-name
landing-page --branch main`. So:

- Treat `main` as production. It auto-deploys to Cloudflare Pages
  (project `landing-page`, live at https://accoworks.dev).
- Do work on a branch, run `npm run build` and `npx astro check`, verify,
  then merge to `main` only when you intend to ship.
- Get Albert's explicit OK before every merge to `main` (merging deploys to production).

## Coding lane and review

Since 2026-11-23 (Albert's order):

- **Who codes**: Claude Code writes all code. Default surface: T3 Code on `uther-mini` (Claude provider). Fallback: Claude Code CLI on the box.
- **Models**: Opus 5.5 by default (`--model opus`). Fable 5.2 at high effort (`--model fable --effort high`) only for complex work (stubborn bugs, large multi-file changes, migrations) or design. Audits: `--model fable --effort xhigh`. Fast mode off unless Albert says it is urgent.
- **Review**: after coding, Claude Code reviews its own work with the bundled `/code-review` in a FRESH pass. In T3: a new thread in this project whose first message starts with `/code-review high <PR#>`. Via CLI: `claude -p "/code-review high"` (or `claude -p "/code-review high <PR#>"`), without `--fix` or `--comment`. Add `/security-review` when the change touches auth, payments, PII or anything internet-exposed.
- Fix blocking findings and review again, at most 2 rounds. In the PR description, summarize the findings and how each was handled, plus run proof from `.cursor/skills/verify-accoworks`.
- Never use `/code-review ultra`, `/ultrareview` or `claude ultrareview`.
- Cursor cloud agent reviews are dropped (they use shared tokens). No Codex, no OMP, no separate pstack review gate, no other reviewer.
- Keep PRs small, one task per branch. Albert approves every merge and every deploy in his own words; an agent relaying approval does not count.

## Stack

- **Astro 6** (static output). `@astrojs/react` is registered in
  `astro.config.mjs` so React islands can be added later, but **no island is
  used today and no page may ship React**. `npm run check:no-react` is an npm
  script to run after `npm run build`; it scans `dist/` and fails if any page
  loads the React runtime. It is not yet wired into CI or `deploy.yml`: that
  is a pending workflow change, so run it
  yourself before merging. If you add an island, add that page to
  `ALLOWED_PAGES` in `scripts/check-no-react.mjs` on purpose.
- **Home layout check**: `npm run check:cover` (after `npm run build`) runs
  `scripts/check-cover-layout.mjs`. The name is kept from the magazine cover
  it used to check; it now checks the hero that replaced it. It serves `dist/`
  on a free local port and opens home in headless Chrome at 360x640, 360x740,
  390x844, 760x900, 761x900, 768x1024, 1024x768, 1080x900, 1280x800, 1366x768
  and 1440x900, with and without motion. It fails if the page scrolls
  sideways, the nav bar leaves the viewport or wraps (four links above 760px,
  the Menu button at 760px and below), or the headline wraps past 3 lines.
  With reduced motion it also needs the headline, name line and links fully
  shown above the photo card and the hero one screen tall; with motion it
  needs the photo full-bleed, the name line on the photo below the nav, and
  pin travel on the hero. When the build has no upcoming race there is no
  race line: the script then warns "race line not rendered: no upcoming race;
  its width check skipped" and still passes, so read the output after race
  day. It needs Chrome (`CHROME_PATH`, else `/usr/bin/google-chrome`, else the
  macOS app) and the `playwright-core` dev dependency, so it is not part of
  `npm test` or CI: run it yourself before merging any change to the hero,
  the nav, the tokens or the breakpoints. It stops its server itself.
- **Page check**: `npm run check:pages` (after `npm run build`) runs
  `scripts/check-pages.mjs`. It serves `dist/` and opens every page at
  1280x800, 390x844 and 360x740 with reduced motion, and fails on sideways
  scroll, a console error, a failed request, an image that did not load or an
  image drawn wider than its file. It also types an area into `/power/` and
  opens the schedule. `/api/*` is answered in the browser from the sample data
  in `scripts/fixtures/api-stubs.mjs`. Screenshots go to `review-shots/`
  (git-ignored). Needs Chrome like `check:cover`, so it is not in `npm test`.
- **MDX field notes** in `src/content/field-notes/`. Schema in
  `src/content.config.ts` (labels: Training | Building | Operating).
  `/field-notes/<slug>/` is the canonical post URL; `/writing/...` redirects
  there via `public/_redirects`.
- **One layout, one stylesheet:** `src/layouts/SiteLayout.astro` +
  `src/styles/site.css` carry every page: home, `/field-notes/`, posts,
  `/projects/`, `/about/`, `/contact/`, `/links/`, the unlisted (noindex)
  `/coaching/`, `/power/` and the private `/power/update/`. Components live in
  `src/components/site/`. The Power pages keep their page styles in their own
  `<style is:global>` blocks, on the site tokens. `DESIGN.md` describes the
  system. The Character Forge (`public/ravenloft-forge/index.html`) is a
  standalone file with the same tokens copied in; its two script blocks are
  covered by `tests/character-forge.test.mjs` and must not change in a restyle.
- **Fonts**: Inter variable (optical size axis), self-hosted from
  `public/fonts/` (the Forge has its own copy beside it). No Google Fonts or
  CDNs. `schibsted-grotesk-latin-wght.woff2` stays only because the unlisted
  `/rotary-talk/` deck loads it.
- **Next race line** on home (under the Power strip) reads
  `src/data/races.json`. The race is picked at **build time** (earliest race
  on or after the build date, Asia/Manila), so the deployed page does not
  update itself: after race day the site needs a rebuild (any push to `main`)
  to drop or advance the line. Until then a tiny inline script removes it once
  the Manila date is past its `data-until`; with JS off it stays visible. No
  scheduled deploy exists yet (pending workflow change). Edit the data, not
  the markup.
- **Like button**: `src/components/LikeButton.astro` + Cloudflare Pages
  Function `functions/api/reactions.js`, backed by Workers KV
  (binding `REACTIONS`, see `wrangler.toml`).
- Do not port the concept's TechText / React Bits name treatment: its
  MIT + Commons Clause license does not fit this public repo.

## Dependencies / npm audit

`npm install` reports ~10 audit findings (5 high from `esbuild`/`vite` via the
Astro/Vite build chain; 5 moderate from `yaml` via `@astrojs/check`). **All are
build/dev-time only** and do not ship. This is a static site with no Node
runtime in production, so none of these packages run for visitors.

- **Do NOT run `npm audit fix --force`.** The only fix it offers is a major
  downgrade (`astro` toward 2.x, `@astrojs/check` downgrade) that breaks the
  build. Uther correctly refused it on 2026-06-13.
- Leave them. They clear via a routine `npm update` once upstream ships
  patched ranges. Re-check with `npm audit` occasionally; don't chase the
  count.

## Debugging

When builds fail, deployments stall, or multi-host sync issues arise, load the
`systematic-debugging` skill. Reproduce, isolate, understand, then fix all
instances of the bug class at once. This project has a known failure mode
(multi-host `main` drift) that a single-symptom fix cannot resolve permanently.

## Conventions

- Build: `npm run build`. Type/template check: `npx astro check`. After a
  build: `npm run check:no-react`, `npm run check:cover` and
  `npm run check:pages`. Tests: `npm test`.
- Motion follows the approved apple-motion concept: on home the hero, the
  statement and the projects row are pinned and scrubbed, and inner pages only
  get the condensing nav and section entrances. It is CSS scroll-driven first,
  with a vanilla fallback script (`src/scripts/site-motion.js`). The base
  stylesheet is the static page; motion classes on `<html>` are only set when
  the visitor has no reduced-motion preference, and the site reads fully with
  JS off. No GSAP, no Lenis, no scroll hijacking or preloaders.
- 21st.dev / Aceternity components are React + Tailwind; this project is
  plain CSS. Adapt them to plain CSS + small islands, do not add Tailwind.
- Removed on purpose (do not reintroduce): `GooeyTextMorph`, `TypewriterText`.
