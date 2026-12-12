# Character Forge progression and spell choices

The six Barovia heroes need to complete missing level 4 choices and advance one level at a time through 20 using 2024 rules. Players propose changes, the DM decides, and only approved changes reach the play sheet. Keep identity choices locked.

## Order and ownership

1. Write tests in tests/forge-progression.test.mjs against the calculator and in-memory D1. Demonstrate failures for slot tables, counts, ASI timing, invalid lists and approval bypasses. Keep those tests fixed during implementation.
2. Add rules and a name-only spell catalog under public/ravenloft-forge, integrate index.html calculation and normalization, and include SRD 5.2 attribution here and on the site.
3. Extend functions/api/forge/[[path]].js with current choices, one-level proposals, server validation and revision-checked DM decisions. Persist approved choices in sheet JSON. Check storage constraints before adding any local migration for pending picks.
4. Connect levelup.js and party/levelup.css to the existing dialog and party-sheet.js to approved features and spells. Keep the independent ASI and feat review.
5. Run npm test, npm run build, npx astro check, npm run check:no-react, npm run check:cover, npm run check:pages and local browser checks. Push forge/levelup-spells and open a PR against main. No production writes, merge or deployment.

## Implementation decisions

- The shared source is src/lib/forge-rules.js. Run node scripts/sync-forge-progression.mjs to embed it in the standalone engine. A test checks for drift. src/lib/forge-progress.js builds and validates proposals.
- Migration 0004 constrains both the slot and mode of level_picks. A pending request must leave sheet_json and sheet_version untouched. migrations/0005_forge_progress.sql adds one column for the revisioned proposal. The GET route keeps the original improvement flow available before 0005. No migration is applied remotely.
- tests/forge-advancement.test.mjs follows all six seeded heroes through approval, hydration and normalization at every level. The hub footer and public/ravenloft-forge/SRD.md carry the SRD 5.2.1 attribution.
