# Barovia party: character files

The six current party members, each a Character Forge export
(`{ format: "character-forge", version: 1, character: <v3 state> }`). Any of
them can be loaded with the Forge's Import button. These files are not served:
they live outside `public/` on purpose.

`tests/barovia-party.test.mjs` loads each file through the Forge's
`parseImport` and `compute` and checks AC, max HP, hit dice, saving throws and
spell slots against the printed sheets the players supplied (October 2026).

| File | Character | Source | Player must confirm |
| --- | --- | --- | --- |
| `baldwin-eisenstrom.json` | Baldwin Eisenstrom, Human Paladin (Devotion) 3 | Fixture sheet, unchanged | No |
| `erwin-eisenstrom.json` | Erwin Eisenstrom, Human Paladin (Vengeance) 3 | Fixture sheet, unchanged | No |
| `eldrad-eldradsson.json` | Eldrad Eldradsson, High Elf Wizard (Evoker) 3 | Rebuilt from his 10/1/26 printed sheet | **Yes** |
| `kaelen-nightshade.json` | Kaelen Nightshade, Human Warlock (Fiend) 3 | Rebuilt from his newer printed sheet | **Yes** |
| `karne-blackbeard.json` | Karne Blackbeard, Dwarf Bard (Glamour) 3 | His own Forge export, unchanged | No |
| `silas-crane.json` | Doctor Silas Crane, Aasimar Monk (Mercy) 3 | Rebuilt from his 10/9/26 printed sheet; see `tests/fixtures/character-forge/silas-crane.json` | **Yes** |

Mortimer Vale is retired and is not in the party.

## What the rebuilt sheets assume

Each rebuilt sheet reproduces every number on its printed sheet. The choices
below are not printed, so they were inferred. None of them changes a number.

**Eldrad** (the old `eldrad` test fixture is an earlier build of him):
- Standard array with Sage +2 Int, +1 Con (base Int 15, Dex 14, Con 13,
  Cha 12, Wis 10, Str 8).
- Evocation Savant picks: Scorching Ray and Shatter (the last two spellbook
  entries, as the sheet appends Savant picks).
- Class skills Insight and Investigation, Keen Senses Perception, Scholar
  expertise Arcana (unchanged from the fixture).

**Kaelen** (the old `kaelen-nightshade` test fixture is an earlier build):
- Standard array with Noble +2 Cha, +1 Int (base Cha 15, Con 14, Dex 13,
  Wis 12, Int 10, Str 8).
- Skills: the eight proficiencies are certain; the split is not. Recorded as
  class Deception and Intimidation, Skillful Perception, Skilled (Noble)
  Acrobatics, Sleight of Hand and Investigation.
- Versatile origin feat: Alert. Invocations: Armor of Shadows, Pact of the
  Blade, Agonizing Blast (on Eldritch Blast).
- Shortsword bought for 10 GP (printed under Bought).

**Silas**: listed in the `inferred` block of his fixture.
