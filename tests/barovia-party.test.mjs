// The Barovia party's shared character files (data/barovia/*.json) must load
// through the Forge exactly as an imported export does, and the engine must
// reproduce each player's printed sheet. Expected values are copied from the
// printed PDFs (pdftotext -layout) the party supplied in October 2026. Never
// edit an expected value to make a test pass: a mismatch means the data or
// the engine is wrong, and it gets reported.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import test from 'node:test';

import { loadForge, digest, clone } from './support/load-forge.mjs';

const { APP } = loadForge();
const DIR = new URL('../data/barovia/', import.meta.url);

/* Printed sheet values, per character. saves are STR, DEX, CON, INT, WIS, CHA.
   slots is the SPELL SLOTS line, or null when the sheet prints no slots. */
const PRINTED = {
  'baldwin-eisenstrom': {
    name: 'Baldwin Eisenstrom', ac: 14, hp: 22, hitDice: '3d10', slots: '3 x L1',
    // The PDF text layer drops the save row. These follow from the printed
    // scores (16/11/11/10/12/15) and save proficiencies (Wisdom and
    // Charisma) at +2, and agree with the Baldwin fixture.
    saves: [3, 0, 0, 0, 3, 4],
  },
  'eldrad-eldradsson': {
    name: 'Eldrad Eldradsson', ac: 12, hp: 20, hitDice: '3d6', slots: '4 x L1, 2 x L2',
    saves: [-1, 2, 2, 5, 2, 1],
  },
  'erwin-eisenstrom': {
    name: 'Erwin Eisenstrom', ac: 15, hp: 28, hitDice: '3d10', slots: '3 x L1',
    saves: [3, 1, 2, -1, 2, 3],
  },
  'kaelen-nightshade': {
    name: 'Kaelen Nightshade', ac: 12, hp: 24, hitDice: '3d8', slots: '2 x L2',
    saves: [-1, 1, 2, 0, 3, 5],
  },
  'karne-blackbeard': {
    name: 'Karne Blackbeard', ac: 13, hp: 27, hitDice: '3d8', slots: '4 x L1, 2 x L2',
    saves: [-1, 4, 2, -1, 1, 5],
  },
  'silas-crane': {
    name: 'Doctor Silas Crane', ac: 16, hp: 21, hitDice: '3d8', slots: null,
    saves: [2, 5, 1, 1, 3, -1],
  },
};
const ABILITIES = ['str', 'dex', 'con', 'int', 'wis', 'cha'];
// compute() gives slots as { level: count }; the sheet prints "4 x L1, 2 x L2".
const slotLine = (slots) => Object.keys(slots).map(Number).sort((a, b) => a - b)
  .map((l) => `${slots[l]} x L${l}`).join(', ');

const files = () => {
  try { return readdirSync(DIR).filter((f) => f.endsWith('.json')).sort(); } catch { return []; }
};

test('the party roster is exactly the six current characters', () => {
  assert.deepEqual(files(), Object.keys(PRINTED).map((slug) => slug + '.json'));
});

for (const [slug, want] of Object.entries(PRINTED)) {
  test(`${slug}: the file is a Character Forge export the page can import`, () => {
    const raw = readFileSync(new URL(slug + '.json', DIR), 'utf8');
    const file = JSON.parse(raw);
    assert.equal(file.format, 'character-forge');
    assert.equal(file.version, 1);
    assert.equal(file.character.v, 3);
    const r = APP.parseImport(raw);
    assert.ok(r.ok, r.error);
    assert.equal(r.state.name, want.name);
    assert.equal(r.state.level, 3);
  });

  test(`${slug}: the engine reproduces the printed AC, HP, hit dice, saves and slots`, () => {
    const r = APP.parseImport(readFileSync(new URL(slug + '.json', DIR), 'utf8'));
    assert.ok(r.ok, r.error);
    const R = APP.compute(r.state);
    assert.equal(R.ac.value, want.ac, 'AC');
    assert.equal(R.hp.max, want.hp, 'max HP');
    assert.equal(R.hp.hitDice, want.hitDice, 'hit dice');
    assert.deepEqual(ABILITIES.map((k) => R.saves[k].value), want.saves, 'saving throws');
    assert.equal(R.caster ? slotLine(R.caster.slots) : null, want.slots, 'spell slots');
  });
}

/* Silas Crane was rebuilt from his printed sheet text. His fixture records
   the printed values and the inferred choices; the party file must be that
   same sheet. */
const SILAS = JSON.parse(readFileSync(new URL('./fixtures/character-forge/silas-crane.json', import.meta.url), 'utf8'));

test('silas-crane: the fixture reproduces his printed sheet and is flagged for his player', () => {
  assert.equal(SILAS.baseline, false);
  assert.match(SILAS.needsPlayerConfirmation, /player must confirm/);
  const d = digest(APP.compute(APP.hydrate(clone(SILAS.sheet))));
  const p = SILAS.printed;
  for (const k of ['ac', 'hp', 'hitDice', 'initiative', 'speed', 'pb', 'passivePerception', 'coin', 'armorWorn']) {
    assert.equal(d[k], p[k], k);
  }
  assert.deepEqual(d.scores, p.scores);
  assert.deepEqual(d.saves, p.saves);
  assert.deepEqual(d.skills, p.skills);
  assert.deepEqual(d.attacks, p.attacks);
  assert.deepEqual(d.cantrips, p.cantrips.slice().sort());
  assert.deepEqual(d.spells, p.spells.slice().sort());
  assert.deepEqual(d.features, p.features.slice().sort());
  assert.deepEqual(d.feats, p.feats);
});

test('silas-crane: the party file holds exactly the fixture sheet', () => {
  const file = JSON.parse(readFileSync(new URL('silas-crane.json', DIR), 'utf8'));
  assert.deepEqual(file.character, SILAS.sheet);
});
