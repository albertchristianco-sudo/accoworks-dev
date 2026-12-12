import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

import { loadForge, loadFixtures, readBaseline, digest, clone } from './support/load-forge.mjs';

const { D, APP } = loadForge();
const FIXTURES = loadFixtures();
// The 2bcbcbb baseline, with the one intentional spell rename applied.
const RENAMED = { "Tasha's Hideous Laughter": 'Hideous Laughter' };
const rename = (n) => RENAMED[n] || n;
const BASELINE = Object.fromEntries(Object.entries(readBaseline().characters).map(([slug, d]) => [slug, {
  ...d, spells: d.spells.map(rename).sort(), spellbook: d.spellbook.map(rename),
}]));
const STEP_IDS = APP.STEPS.map((s) => s.id);

function issues(st) {
  const out = {};
  for (const id of STEP_IDS) {
    if (!APP.stepApplies(st, id)) continue;
    const list = APP.stepIssues(st, id);
    if (list.length) out[id] = [...list];
  }
  return out;
}

// A fixture as the page reads it back from storage.
const hydrated = (fx) => APP.hydrate(clone(fx.sheet));

// The page's boot path: hydrate the stored object, then normalize it.
function boot(sheet) {
  APP.setState(APP.hydrate(clone(sheet)));
  APP.normalize();
  return APP.getState();
}

function setLevel(st, n) {
  APP.setState(st);
  APP.setLevel(n);
  return APP.getState();
}

const SKILLED = { 'kaelen-nightshade': ['Acrobatics', 'Sleight of Hand', 'Arcana'], 'mortimer-vale': ['History', 'Religion', 'Perception'] };

// Step issues a fix deliberately raises on a fixture as recorded: both
// Paladins wear and wield gear they never paid for, and the Paladins and the
// Rogue have Weapon Mastery picks the Forge never recorded.
const GEAR_FLAGGED = { 'baldwin-eisenstrom': ['Breastplate', 'Greatsword'], 'erwin-eisenstrom': ['Breastplate', 'Maul'] };
const MASTERY_OWED = ['baldwin-eisenstrom', 'erwin-eisenstrom', 'mortimer-vale'];
function expectedIssue(slug, step, text) {
  if (step !== 'equipment') return false;
  if ((GEAR_FLAGGED[slug] || []).some((item) => text.includes(item + ' but do not own it'))) return true;
  return MASTERY_OWED.includes(slug) && text === 'Weapon Mastery: choose 2 kinds of weapons (you have 0).';
}
function unexpectedIssues(slug, st) {
  const out = {};
  for (const [step, list] of Object.entries(issues(st))) {
    const rest = list.filter((t) => !expectedIssue(slug, step, t));
    if (rest.length) out[step] = rest;
  }
  return out;
}

test('there are five level 3 fixtures', () => {
  assert.deepEqual(FIXTURES.map((f) => f.slug), [
    'baldwin-eisenstrom', 'eldrad', 'erwin-eisenstrom', 'kaelen-nightshade', 'mortimer-vale',
  ]);
  for (const fx of FIXTURES) assert.equal(fx.sheet.level, 3, fx.slug);
});

for (const fx of FIXTURES) {
  test(`${fx.slug}: the engine reproduces the printed sheet`, () => {
    const d = digest(APP.compute(hydrated(fx)));
    const p = fx.printed;
    assert.equal(d.ac, p.ac, 'AC');
    assert.equal(d.hp, p.hp, 'HP');
    assert.equal(d.hitDice, p.hitDice);
    assert.equal(d.initiative, p.initiative);
    assert.equal(d.speed, p.speed);
    assert.equal(d.pb, p.pb);
    assert.equal(d.passivePerception, p.passivePerception);
    assert.deepEqual(d.scores, p.scores);
    assert.deepEqual(d.saves, p.saves);
    assert.deepEqual(d.skills, p.skills);
    assert.deepEqual(d.expertise, p.expertise.slice().sort());
    assert.deepEqual(d.attacks.map((a) => a[0]), p.attacks.map((a) => a[0]));
    for (const [name, atk, line] of p.attacks) {
      const got = d.attacks.find((a) => a[0] === name);
      assert.equal(got[1], atk, name);
      assert.equal(got[2].replace(/\s+/g, ' '), line, name);
    }
    assert.equal(d.coin, p.coin);
    assert.equal(d.armorWorn, p.armorWorn);
  });

  test(`${fx.slug}: derived numbers match the 2bcbcbb baseline`, () => {
    assert.deepEqual(digest(APP.compute(hydrated(fx))), BASELINE[fx.slug]);
  });

  test(`${fx.slug}: passes every step check as recorded, apart from deliberate flags`, () => {
    assert.deepEqual(unexpectedIssues(fx.slug, hydrated(fx)), {});
  });
}

/* ---------- Fix 1: Skilled picks survive load and level changes ---------- */

test('legacy index keys for Skilled picks move to the slot that grants the feat', () => {
  for (const [slug, picks] of Object.entries(SKILLED)) {
    const st = hydrated(FIXTURES.find((f) => f.slug === slug));
    assert.equal(st.skillPicks.skilled0, undefined, slug);
    assert.deepEqual([...st.skillPicks['skilled:background']], picks, slug);
  }
});

for (const fx of FIXTURES) {
  test(`${fx.slug}: the boot path keeps every choice and every number`, () => {
    const st = boot(fx.sheet);
    if (SKILLED[fx.slug]) assert.deepEqual([...st.skillPicks['skilled:background']], SKILLED[fx.slug]);
    assert.deepEqual(unexpectedIssues(fx.slug, st), {});
    assert.deepEqual(digest(APP.compute(st)), BASELINE[fx.slug]);
    const again = clone(st);
    APP.setState(again);
    APP.normalize();
    assert.deepEqual(clone(APP.getState()), clone(st), 'normalize is idempotent');
  });

  test(`${fx.slug}: a level change 3 to 4 and back keeps Skilled picks and skill numbers`, () => {
    const st = boot(fx.sheet);
    const before = clone(st);
    const up = setLevel(st, 4);
    if (SKILLED[fx.slug]) assert.deepEqual([...up.skillPicks['skilled:background']], SKILLED[fx.slug]);
    assert.equal(issues(up).skills, undefined, 'no skill step issues at level 4');
    const at4 = digest(APP.compute(up));
    assert.deepEqual(at4.skills, BASELINE[fx.slug].skills, 'PB is still +2 at level 4');
    assert.equal(at4.passivePerception, BASELINE[fx.slug].passivePerception);
    const down = setLevel(up, 3);
    assert.deepEqual(clone(down), before, 'the round trip changes nothing');
    assert.deepEqual(digest(APP.compute(down)), BASELINE[fx.slug]);
  });

  test(`${fx.slug}: a level change 3 to 5 keeps Skilled picks and adds +1 proficiency`, () => {
    const up = setLevel(boot(fx.sheet), 5);
    if (SKILLED[fx.slug]) assert.deepEqual([...up.skillPicks['skilled:background']], SKILLED[fx.slug]);
    const R = APP.compute(up);
    for (const s of R.skills) {
      const base = BASELINE[fx.slug].skills[s.name];
      assert.equal(s.value, base + (s.exp ? 2 : s.prof ? 1 : 0), s.name);
    }
  });
}

test('changing the source of a Skilled feat clears only that source', () => {
  const kaelen = FIXTURES.find((f) => f.slug === 'kaelen-nightshade');
  APP.setState(boot(kaelen.sheet));
  APP.setGroup('humanFeat', 'Crafter');
  APP.setGroup('humanFeat', 'Skilled');
  let st = APP.getState();
  assert.deepEqual([...st.skillPicks['skilled:background']], SKILLED['kaelen-nightshade'], 'background Skilled picks untouched');
  assert.equal((st.skillPicks['skilled:human'] || []).length, 0, 'the new Versatile Skilled starts empty');
  APP.setGroup('skill:skilled:human', 'Stealth');
  APP.setGroup('humanFeat', 'Skilled');
  st = APP.getState();
  assert.equal(st.skillPicks['skilled:human'], undefined, 'dropping the feat drops its picks');
  assert.deepEqual([...st.skillPicks['skilled:background']], SKILLED['kaelen-nightshade']);

  APP.setState(boot(FIXTURES.find((f) => f.slug === 'mortimer-vale').sheet));
  APP.setGroup('background', 'Noble');
  st = APP.getState();
  assert.equal((st.skillPicks['skilled:background'] || []).length, 0, 'a new background, even another Skilled one, starts fresh');
});

test('rolled hit points survive a level up; only the new level is rolled', () => {
  const st = boot(FIXTURES.find((f) => f.slug === 'erwin-eisenstrom').sheet);
  st.hpMode = 'roll';
  st.hpRolls = [7, 4];
  const up = setLevel(st, 4);
  assert.deepEqual([...up.hpRolls], [7, 4]);
  assert.ok(APP.stepIssues(up, 'equipment').some((t) => /Roll your hit points/.test(t)));
});

/* ---------- Fix 2: General feats at the level 4 improvement ---------- */

const fixture = (slug) => FIXTURES.find((f) => f.slug === slug);

// Every improvement feat needs the player's why-note for the DM.
const WHY_NOTES = () => ({ asi: { why: 'Fits the story.', status: 'pending' }, asi2: { why: 'Fits the story.', status: 'pending' } });

function takeFeat(slug, feat, opts, level = 4) {
  const st = setLevel(boot(fixture(slug).sheet), level);
  st.asiMode = 'feat';
  st.asiFeat = feat;
  st.asiFeatOpts = opts;
  st.featNotes = WHY_NOTES();
  APP.setState(st);
  APP.normalize();
  return APP.getState();
}

const asiIssues = (st) => [...APP.stepIssues(st, 'asi')];

test('every improvement feat, PHB or any book, needs a why-note for the DM', () => {
  const st = takeFeat('eldrad', 'Resilient', { ability: 'con' });
  st.featNotes = {};
  assert.ok(asiIssues(st).some((t) => /say why Resilient fits your character/.test(t)));
  st.asiFeat = 'Ember of the Fire Giant';
  assert.ok(asiIssues(st).some((t) => /say why Ember of the Fire Giant fits your character/.test(t)));
  st.featNotes = WHY_NOTES();
  assert.deepEqual(asiIssues(st), []);
});

test('the level 4 improvement offers every 2024 General feat', () => {
  assert.deepEqual(Object.keys(D.GENERAL_FEATS), [
    'Actor', 'Athlete', 'Charger', 'Chef', 'Crossbow Expert', 'Crusher', 'Defensive Duelist', 'Dual Wielder',
    'Durable', 'Elemental Adept', 'Fey Touched', 'Grappler', 'Great Weapon Master', 'Heavily Armored',
    'Heavy Armor Master', 'Inspiring Leader', 'Keen Mind', 'Lightly Armored', 'Mage Slayer',
    'Martial Weapon Training', 'Medium Armor Master', 'Moderately Armored', 'Mounted Combatant', 'Observant',
    'Piercer', 'Poisoner', 'Polearm Master', 'Resilient', 'Ritual Caster', 'Sentinel', 'Shadow Touched',
    'Sharpshooter', 'Shield Master', 'Skill Expert', 'Skulker', 'Slasher', 'Speedy', 'Spell Sniper',
    'Telekinetic', 'Telepathic', 'War Caster', 'Weapon Master',
  ]);
  for (const [name, f] of Object.entries(D.GENERAL_FEATS)) {
    assert.ok(f.text && f.text.length > 40, name);
    assert.ok(f.asi === 'unprofSave' || (f.asi.length && f.asi.every((k) => ['str', 'dex', 'con', 'int', 'wis', 'cha'].includes(k))), name);
  }
});

test('Eldrad takes Resilient (Constitution): +1 Con raises HP and adds the save', () => {
  const st = takeFeat('eldrad', 'Resilient', { ability: 'con' });
  assert.deepEqual(asiIssues(st), []);
  const R = APP.compute(st);
  assert.equal(R.scores.con, 16);
  assert.equal(R.hp.max, 30, '6 + 3, then three levels of 4 + 3');
  assert.equal(R.saves.con.prof, true);
  assert.equal(R.saves.con.value, 5);
  assert.match(R.feats.find((f) => f.name === 'Resilient').choices, /\+1 Constitution, and proficiency in Constitution saving throws/);
  assert.equal(APP.compute(setLevel(boot(fixture('eldrad').sheet), 4)).hp.max, 26, 'without the feat');
});

test('Resilient cannot pick a save the class already has', () => {
  const st = takeFeat('eldrad', 'Resilient', { ability: 'int' });
  assert.ok(asiIssues(st).some((t) => /Intelligence is not an option/.test(t)));
  assert.equal(APP.compute(st).scores.int, 17, 'an illegal choice adds nothing');
});

test('Baldwin takes Great Weapon Master: +1 Str and PB damage on Heavy weapons', () => {
  const st = takeFeat('baldwin-eisenstrom', 'Great Weapon Master', { ability: 'str' });
  assert.deepEqual(asiIssues(st), []);
  const R = APP.compute(st);
  assert.equal(R.scores.str, 17);
  const gs = R.attacks.find((a) => a.name === 'Greatsword');
  assert.deepEqual([...gs.notes], ['+2 damage on a hit as part of the Attack action (Great Weapon Master)']);
  assert.equal(R.attacks.find((a) => a.name === 'Longsword').notes.length, 0, 'not Heavy');
  assert.match(APP.sheetHTML(), /Great Weapon Master/);
});

test('Kaelen takes Observant (Wisdom, Perception): proficiency becomes Expertise', () => {
  const st = takeFeat('kaelen-nightshade', 'Observant', { ability: 'wis', skill: 'Perception' });
  assert.deepEqual(asiIssues(st), []);
  const R = APP.compute(st);
  assert.equal(R.scores.wis, 15);
  const per = R.skills.find((s) => s.name === 'Perception');
  assert.equal(per.exp, true);
  assert.equal(per.value, 6);
  assert.equal(R.passivePerception, 16);
  assert.deepEqual([...st.skillPicks['skilled:background']], SKILLED['kaelen-nightshade'], 'Skilled picks untouched');
});

test('Mortimer takes Speedy (Dexterity): Dex 18 moves AC, initiative, skills, and Speed', () => {
  const st = takeFeat('mortimer-vale', 'Speedy', { ability: 'dex' });
  assert.deepEqual(asiIssues(st), []);
  const R = APP.compute(st);
  assert.equal(R.scores.dex, 18);
  assert.equal(R.ac.value, 15);
  assert.equal(R.initiative, 4);
  assert.equal(R.speed.value, 40);
  assert.equal(R.skills.find((s) => s.name === 'Stealth').value, 8);
  assert.equal(R.attacks.find((a) => a.name === 'Shortsword').attack, 6);
});

test('Erwin takes Heavy Armor Master (Strength): Str 18 raises his attacks', () => {
  const st = takeFeat('erwin-eisenstrom', 'Heavy Armor Master', { ability: 'str' });
  assert.deepEqual(asiIssues(st), []);
  const R = APP.compute(st);
  assert.equal(R.scores.str, 18);
  assert.equal(R.attacks.find((a) => a.name === 'Longsword').attack, 6);
  assert.equal(R.attacks.find((a) => a.name === 'Longsword').line, '1d8 +4 Slashing');
  assert.match(R.feats.find((f) => f.name === 'Heavy Armor Master').text, /reduced by your Proficiency Bonus \(2\)/);
});

test('feats with unmet prerequisites are rejected by the step checks', () => {
  const cases = [
    ['mortimer-vale', 'Great Weapon Master', /needs Strength 13 or higher/],
    ['mortimer-vale', 'Heavy Armor Master', /needs Heavy armor training/],
    ['mortimer-vale', 'Elemental Adept', /needs the Spellcasting or Pact Magic feature/],
    ['eldrad', 'Actor', /needs Charisma 13 or higher/],
    ['eldrad', 'Great Weapon Master', /needs Strength 13 or higher/],
    ['eldrad', 'Moderately Armored', /needs Light armor training/],
    ['kaelen-nightshade', 'Heavily Armored', /needs Medium armor training/],
    ['baldwin-eisenstrom', 'Keen Mind', /needs Intelligence 13 or higher/],
    ['baldwin-eisenstrom', 'Crossbow Expert', /needs Dexterity 13 or higher/],
    ['erwin-eisenstrom', 'Observant', /needs Intelligence or Wisdom 13 or higher/],
  ];
  for (const [slug, feat, why] of cases) {
    const st = takeFeat(slug, feat, { ability: D.GENERAL_FEATS[feat].asi[0] });
    assert.ok(asiIssues(st).some((t) => why.test(t) && t.includes('cannot take it')), `${slug} ${feat}`);
  }
});

test('a prerequisite is judged before the improvement that grants the feat', () => {
  // Eldrad has Dexterity 13, so Speedy is legal; the +1 it grants is not what qualifies him.
  const ok = takeFeat('eldrad', 'Speedy', { ability: 'dex' });
  assert.deepEqual(asiIssues(ok), []);
  // A Fighter with Strength 12 cannot take Great Weapon Master at 4, but can at 6 after +1 Str at 4.
  const f = APP.hydrate(APP.BLANK());
  Object.assign(f, {
    level: 6, species: 'Human', humanFeat: 'Alert', background: 'Soldier', bgAssign: { two: 'con', one: 'dex' },
    cls: 'Fighter', fightingStyle: 'Defense', abilityMethod: 'array',
    assign: { str: 3, dex: 0, con: 1, int: 4, wis: 2, cha: 5 },
    asiMode: 'feat', asiFeat: 'Great Weapon Master', asiFeatOpts: { ability: 'str' },
  });
  assert.equal(APP.scoresBefore(f, 'asi').str, 12);
  assert.ok(asiIssues(f).some((t) => /Level 4 improvement: Great Weapon Master needs Strength 13/.test(t)));
  Object.assign(f, { asiMode: 'plus1plus1', asiBumpA: 'str', asiBumpB: 'con', asiFeat: '', asiFeatOpts: {} });
  Object.assign(f, { asi2Mode: 'feat', asi2Feat: 'Great Weapon Master', asi2FeatOpts: { ability: 'str' } });
  assert.equal(APP.scoresBefore(f, 'asi2').str, 13);
  assert.ok(!asiIssues(f).some((t) => /Great Weapon Master needs/.test(t)));
  assert.equal(APP.compute(f).scores.str, 14);
});

test('armor training feats chain: Moderately Armored at 4 qualifies Heavily Armored at 6', () => {
  const f = APP.hydrate(APP.BLANK());
  Object.assign(f, {
    level: 6, species: 'Human', humanFeat: 'Alert', background: 'Soldier', bgAssign: { two: 'con', one: 'dex' },
    cls: 'Fighter', fightingStyle: 'Defense', abilityMethod: 'array', assign: { str: 0, dex: 1, con: 2, int: 3, wis: 4, cha: 5 },
  });
  assert.equal(APP.featPrereq(f, 'asi', 'Heavy Armor Master'), '', 'a Fighter already has Heavy armor training');
  const k = setLevel(boot(fixture('kaelen-nightshade').sheet), 4);
  k.asiMode = 'feat'; k.asiFeat = 'Moderately Armored'; k.asiFeatOpts = { ability: 'dex' }; k.featNotes = WHY_NOTES();
  assert.deepEqual(asiIssues(k), []);
  const R = APP.compute(k);
  assert.equal(R.armorFlags.medium, true);
  assert.equal(R.armorFlags.shield, true);
  assert.match(R.proficiencies.armor, /Medium armor and Shield \(Moderately Armored\)/);
});

test('Keen Mind, Skill Expert, and the other computed feat effects', () => {
  // Keen Mind on an unproficient skill gives proficiency; Kaelen has Int 13.
  let st = takeFeat('kaelen-nightshade', 'Keen Mind', { ability: 'int', skill: 'Nature' });
  assert.deepEqual(asiIssues(st), []);
  let R = APP.compute(st);
  assert.equal(R.scores.int, 14);
  assert.equal(R.skills.find((s) => s.name === 'Nature').value, 4, '+2 Int, +2 proficiency');

  // Skill Expert: one new proficiency plus Expertise in a proficient skill.
  st = takeFeat('erwin-eisenstrom', 'Skill Expert', { ability: 'con', skill: 'Stealth', expertise: 'Athletics' });
  assert.deepEqual(asiIssues(st), []);
  R = APP.compute(st);
  assert.equal(R.skills.find((s) => s.name === 'Stealth').value, 1 + 2);
  assert.equal(R.skills.find((s) => s.name === 'Athletics').value, 3 + 4);
  st = takeFeat('erwin-eisenstrom', 'Skill Expert', { ability: 'con', skill: 'Athletics', expertise: 'Arcana' });
  assert.ok(asiIssues(st).some((t) => /already proficient in Athletics/.test(t)));
  assert.ok(asiIssues(st).some((t) => /not proficient in Arcana/.test(t)));

  // Martial Weapon Training makes a Wizard proficient with a Longsword.
  st = takeFeat('eldrad', 'Martial Weapon Training', { ability: 'dex' });
  st.extraWeapons = ['Longsword'];
  R = APP.compute(st);
  assert.equal(R.attacks.find((a) => a.name === 'Longsword').prof, true);

  // Medium Armor Master: Dexterity 16 adds 3 in Medium armor.
  st = takeFeat('mortimer-vale', 'Medium Armor Master', { ability: 'dex' });
  assert.ok(asiIssues(st).some((t) => /needs Medium armor training/.test(t)), 'a Rogue lacks Medium armor');
  const fighter = APP.hydrate(APP.BLANK());
  Object.assign(fighter, {
    level: 4, species: 'Human', humanFeat: 'Alert', background: 'Soldier', bgAssign: { two: 'str', one: 'dex' },
    cls: 'Fighter', fightingStyle: 'Archery', abilityMethod: 'array', assign: { str: 1, dex: 0, con: 2, int: 3, wis: 4, cha: 5 },
    armor: 'Breastplate', asiMode: 'feat', asiFeat: 'Medium Armor Master', asiFeatOpts: { ability: 'str' },
  });
  assert.equal(APP.compute(fighter).scores.dex, 16);
  assert.equal(APP.compute(fighter).ac.value, 17, 'Breastplate 14 + Dex 3');
  fighter.asiFeatOpts.ability = 'dex';
  assert.equal(APP.compute(fighter).ac.value, 17, 'Dex 17 still caps at 3');
  fighter.asiFeat = 'Durable'; fighter.asiFeatOpts = { ability: 'con' };
  assert.equal(APP.compute(fighter).ac.value, 16, 'without the feat the cap is 2');

  // Chef and Poisoner add tools.
  st = takeFeat('erwin-eisenstrom', 'Chef', { ability: 'wis' });
  assert.match(APP.compute(st).proficiencies.tools, /Cook's Utensils/);
});

test('spell-granting feats add always-prepared spells with their own save DC', () => {
  const st = takeFeat('kaelen-nightshade', 'Shadow Touched', { ability: 'cha', spell: 'Disguise Self' });
  assert.deepEqual(asiIssues(st), []);
  const R = APP.compute(st);
  assert.equal(R.scores.cha, 18);
  assert.equal(R.caster.dc, 14);
  const block = R.innate.find((b) => b.label === 'Shadow Touched');
  assert.deepEqual([...block.spells], ['Invisibility', 'Disguise Self']);
  assert.equal(block.dc, 14);
  assert.ok(R.sheetSpells.some((x) => x.name === 'Invisibility' && x.source === 'Shadow Touched'));
  const bad = takeFeat('kaelen-nightshade', 'Fey Touched', { ability: 'cha', spell: 'Disguise Self' });
  assert.ok(asiIssues(bad).some((t) => /Disguise Self is not a level 1 Divination or Enchantment spell/.test(t)));

  // Telekinetic does not teach Mage Hand twice to a Wizard who knows it.
  const tk = takeFeat('eldrad', 'Telekinetic', { ability: 'int' });
  assert.deepEqual([...tk.cantrips], fixture('eldrad').sheet.cantrips);
  assert.equal(APP.compute(tk).innate.find((b) => b.label === 'Telekinetic'), undefined);
  assert.deepEqual([...APP.stepIssues(tk, 'spells')].filter((t) => /Mage Hand/.test(t)), []);

  // Ritual Caster holds as many rituals as the Proficiency Bonus.
  const rc = takeFeat('baldwin-eisenstrom', 'Ritual Caster', { ability: 'cha', spells: ['Alarm', 'Detect Magic'] });
  assert.deepEqual(asiIssues(rc), []);
  const at5 = setLevel(rc, 5);
  assert.ok(asiIssues(at5).some((t) => /choose 3 level 1 Ritual spells \(you have 2\)/.test(t)));
});

test('an improvement feat cannot repeat another feat the character holds', () => {
  const st = takeFeat('baldwin-eisenstrom', 'Alert', {});
  assert.ok(asiIssues(st).some((t) => /Alert feat twice/.test(t)));
  const ok = takeFeat('kaelen-nightshade', 'Skilled', {});
  assert.deepEqual(asiIssues(ok), [], 'Skilled is repeatable');
  assert.ok(APP.skillGroups(ok).some((g) => g.id === 'skilled:asi'));
});

test('dropping below level 4 releases the feat and its choices', () => {
  const st = takeFeat('mortimer-vale', 'Speedy', { ability: 'dex' });
  const down = setLevel(st, 3);
  assert.equal(down.asiFeat, '');
  assert.deepEqual({ ...down.asiFeatOpts }, {});
  assert.deepEqual(digest(APP.compute(down)), BASELINE['mortimer-vale']);
});

/* ---------- Fix 3: characters must own what they wear and wield ---------- */

const gearIssues = (st) => [...APP.stepIssues(st, 'equipment')].filter((t) => /do not own it|purchases cost/.test(t));

test('every weapon carries its SRD 5.2.1 cost', () => {
  const expected = {
    Club: 0.1, Dagger: 2, Greatclub: 0.2, Handaxe: 5, Javelin: 0.5, 'Light Hammer': 2, Mace: 5, Quarterstaff: 0.2, Sickle: 1, Spear: 1,
    Dart: 0.05, 'Light Crossbow': 25, Shortbow: 25, Sling: 0.1,
    Battleaxe: 10, Flail: 10, Glaive: 20, Greataxe: 30, Greatsword: 50, Halberd: 20, Lance: 10, Longsword: 15, Maul: 10,
    Morningstar: 15, Pike: 5, Rapier: 25, Scimitar: 25, Shortsword: 10, Trident: 5, Warhammer: 15, 'War Pick': 5, Whip: 2,
    Blowgun: 10, 'Hand Crossbow': 75, 'Heavy Crossbow': 50, Longbow: 50,
  };
  assert.deepEqual(Object.fromEntries(Object.entries(D.WEAPONS).map(([k, w]) => [k, w.cost])), expected);
  assert.equal(D.ARMOR.Breastplate.cost, 400);
  assert.equal(D.ARMOR['Chain Mail'].cost, 75);
  assert.equal(D.SHIELD_COST, 10);
});

for (const [slug, [armor, weapon]] of Object.entries(GEAR_FLAGGED)) {
  test(`${slug}: unowned ${armor} and ${weapon} are flagged`, () => {
    const st = boot(fixture(slug).sheet);
    const list = gearIssues(st);
    assert.equal(list.length, 2);
    assert.match(list[0], new RegExp(`wear ${armor} but do not own it.*costs 400 GP and you have \\d+ GP, so you cannot buy it\\. Wear your package Chain Mail instead`));
    assert.match(list[1], new RegExp(`carry the ${weapon} but do not own it.*Buy it for \\d+ GP`));
    assert.deepEqual([...APP.compute(st).equipment.unowned], [armor, weapon]);
  });
}

test('Baldwin: reverting to package gear gives AC 16, 18 with the Shield; the Greatsword is bought', () => {
  APP.setState(boot(fixture('baldwin-eisenstrom').sheet));
  APP.setGroup('gearBuy', 'Breastplate');
  assert.equal(APP.getState().bought.length, 0, '400 GP is out of reach with 59 GP');
  APP.setGroup('gearDrop', 'Breastplate');
  let R = APP.compute(APP.getState());
  assert.equal(R.ac.armor, 'Chain Mail');
  assert.equal(R.ac.value, 16);
  APP.setGroup('shield', 'yes');
  R = APP.compute(APP.getState());
  assert.equal(R.ac.value, 18);
  assert.equal(R.equipment.gp, 59, 'package gear costs nothing');
  APP.setGroup('gearBuy', 'Greatsword');
  const st = APP.getState();
  R = APP.compute(st);
  assert.equal(R.equipment.gp, 9);
  assert.equal(R.equipment.coin, '9 GP');
  assert.deepEqual(clone(R.equipment.bought.map((b) => [b.name, b.gp])), [['Greatsword', 50]]);
  assert.deepEqual(gearIssues(st), []);
  assert.equal(R.attacks.find((a) => a.name === 'Greatsword').line, '2d6 +3 Slashing');
  assert.match(APP.asText(), /Bought: Greatsword \(50 GP\)/);
  assert.match(APP.asText(), /Coin: 9 GP/);
});

test('Erwin: the Maul is bought for 10 GP, leaving 11 GP; re-choosing the package restores its gear', () => {
  APP.setState(boot(fixture('erwin-eisenstrom').sheet));
  APP.setGroup('gearBuy', 'Maul');
  APP.setGroup('equipChoice', 'A');
  const st = APP.getState();
  const R = APP.compute(st);
  assert.equal(R.ac.value, 18, 'Chain Mail and Shield');
  assert.equal(R.equipment.gp, 11);
  assert.deepEqual(gearIssues(st), []);
});

test('buying on selection: affordable gear is paid for, unaffordable gear is refused, removal refunds', () => {
  APP.setState(boot(fixture('erwin-eisenstrom').sheet));
  APP.setGroup('equipChoice', 'A');
  APP.setGroup('extraWeapons', 'Maul');
  assert.equal(APP.compute(APP.getState()).equipment.gp, 21, 'the Maul was already carried, so unticking it drops it');
  APP.setGroup('extraWeapons', 'Maul');
  assert.equal(APP.compute(APP.getState()).equipment.gp, 11);
  APP.setGroup('extraWeapons', 'Greatsword');
  assert.ok(!APP.getState().extraWeapons.includes('Greatsword'), '50 GP with 11 GP left is refused');
  APP.setGroup('extraWeapons', 'Spear');
  assert.equal(APP.compute(APP.getState()).equipment.gp, 11, 'the Guard kit already holds a Spear');
  APP.setGroup('armor', 'Breastplate');
  assert.equal(APP.getState().armor, 'Chain Mail', 'cannot afford a Breastplate');
  APP.setGroup('armor', 'Leather Armor');
  let R = APP.compute(APP.getState());
  assert.equal(R.ac.armor, 'Leather Armor');
  assert.equal(R.equipment.gp, 1);
  APP.setGroup('armor', 'Chain Mail');
  R = APP.compute(APP.getState());
  assert.equal(R.equipment.gp, 11, 'back in package armor, the Leather Armor is refunded');
  APP.setGroup('extraWeapons', 'Maul');
  assert.equal(APP.compute(APP.getState()).equipment.gp, 21);
  assert.deepEqual([...APP.getState().bought], []);
});

test('Crafter takes 20 percent off, and coin is exact to the copper', () => {
  APP.setState(boot(fixture('kaelen-nightshade').sheet));
  APP.setGroup('extraWeapons', 'Light Crossbow');
  APP.setGroup('extraWeapons', 'Dart');
  const R = APP.compute(APP.getState());
  assert.equal(R.equipment.coin, '23 GP 9 SP 6 CP', '44 GP less 20 GP and 4 CP');
  assert.deepEqual(clone(R.equipment.bought.map((b) => b.price)), ['20 GP', '4 CP']);
});

test('switching to smaller background coin after buying flags the overspend', () => {
  APP.setState(boot(fixture('baldwin-eisenstrom').sheet));
  APP.setGroup('equipChoice', 'A');
  APP.setGroup('gearBuy', 'Greatsword');
  APP.setGroup('bgEquip', 'A');
  const st = APP.getState();
  assert.equal(APP.compute(st).equipment.gp, -29);
  assert.ok(gearIssues(st).some((t) => /purchases cost 50 GP but you only have 21 GP/.test(t)));
});

test('background kits count as owned weapons', () => {
  const st = boot(fixture('erwin-eisenstrom').sheet);
  assert.deepEqual([...APP.kitWeapons(st)], ['Spear', 'Light Crossbow']);
  assert.deepEqual([...APP.kitWeapons(boot(fixture('baldwin-eisenstrom').sheet))], [], 'Baldwin took 50 GP instead');
});

/* ---------- Fix 4: Weapon Mastery only where the class has it ---------- */

function newCharacter(fields) {
  const st = APP.hydrate(APP.BLANK());
  Object.assign(st, { species: 'Human', humanFeat: 'Alert', background: 'Soldier', bgAssign: { two: 'str', one: 'con' },
    abilityMethod: 'array', assign: { str: 0, dex: 2, con: 1, int: 5, wis: 3, cha: 4 } }, fields);
  APP.setState(st);
  APP.normalize();
  return APP.getState();
}

for (const slug of ['eldrad', 'kaelen-nightshade']) {
  test(`${slug}: no Mastery column for a class without Weapon Mastery`, () => {
    const st = boot(fixture(slug).sheet);
    const R = APP.compute(st);
    assert.equal(R.masteryCount, 0);
    assert.equal(R.showMastery, false);
    assert.ok(R.attacks.every((a) => a.mastery === ''));
    assert.doesNotMatch(APP.sheetHTML(), /<th>Mastery<\/th>|Weapon Mastery/);
    assert.doesNotMatch(APP.asText(), /\[(Nick|Topple|Sap|Slow|Vex|Graze|Push|Cleave)\]/);
    assert.deepEqual([...APP.stepIssues(st, 'equipment')].filter((t) => /Mastery/.test(t)), []);
  });
}

for (const slug of MASTERY_OWED) {
  test(`${slug}: Weapon Mastery asks for two kinds and shows only those`, () => {
    const st = boot(fixture(slug).sheet);
    assert.equal(APP.masteryCount(st), 2);
    let R = APP.compute(st);
    assert.equal(R.showMastery, true);
    assert.ok(R.attacks.every((a) => a.mastery === ''), 'nothing chosen yet');
    const [first, second] = R.attacks.map((a) => a.name.replace(/ \(.*$/, ''));
    APP.setGroup('mastery', first);
    APP.setGroup('mastery', second);
    APP.setGroup('mastery', 'Club');
    const after = APP.getState();
    assert.deepEqual([...after.masteries], [first, second], 'a third kind is refused');
    R = APP.compute(after);
    for (const a of R.attacks) {
      assert.equal(a.mastery, [first, second].includes(a.name) ? D.WEAPONS[a.name].mastery : '', a.name);
    }
    assert.deepEqual([...APP.stepIssues(after, 'equipment')].filter((t) => /Mastery/.test(t)), []);
    assert.match(APP.sheetHTML(), /<th>Mastery<\/th>/);
    assert.deepEqual(digest(R), BASELINE[slug], 'mastery changes no number');
  });
}

test('Weapon Mastery follows proficiency and the Barbarian melee rule', () => {
  const rogue = boot(fixture('mortimer-vale').sheet);
  assert.equal(APP.masteryEligible(rogue, 'Rapier'), true, 'Finesse');
  assert.equal(APP.masteryEligible(rogue, 'Longsword'), false, 'a Rogue lacks Longsword proficiency');
  const barb = newCharacter({ cls: 'Barbarian', level: 3, equipChoice: 'A' });
  assert.equal(APP.masteryEligible(barb, 'Greataxe'), true);
  assert.equal(APP.masteryEligible(barb, 'Longbow'), false, 'Simple or Martial Melee only');
  assert.equal(APP.masteryCount(barb), 2);
  assert.equal(APP.masteryCount(setLevel(barb, 4)), 3);
  const fighter = newCharacter({ cls: 'Fighter', level: 4, fightingStyle: 'Defense', masteries: ['Greatsword', 'Flail', 'Javelin', 'Longbow'] });
  assert.equal(APP.masteryCount(fighter), 4);
  assert.deepEqual([...setLevel(fighter, 3).masteries], ['Greatsword', 'Flail', 'Javelin'], 'dropping to 3 trims to three');
  assert.match(APP.compute(fighter).features.find((f) => f.name === 'Weapon Mastery').text, /mastery properties of 3 kinds/);
});

test('the Weapon Master feat adds one kind, even for a Wizard', () => {
  const st = takeFeat('eldrad', 'Weapon Master', { ability: 'dex', weapon: 'Quarterstaff' });
  assert.deepEqual(asiIssues(st), []);
  const R = APP.compute(st);
  assert.equal(R.showMastery, true);
  assert.equal(R.attacks.find((a) => a.name === 'Quarterstaff').mastery, 'Topple');
  assert.equal(R.attacks.find((a) => a.name === 'Dagger').mastery, '');
  assert.match(APP.sheetHTML(), /Quarterstaff \(Topple, Weapon Master\)/);
  const dup = takeFeat('mortimer-vale', 'Weapon Master', { ability: 'dex', weapon: 'Dagger' });
  dup.masteries = ['Dagger', 'Shortbow'];
  assert.ok(asiIssues(dup).some((t) => /already use the Dagger mastery through your class/.test(t)));
});

/* ---------- Fix 5: Hideous Laughter, with the old name aliased on load ---------- */

test('the spell carries its 2024 name and the old name is an alias', () => {
  assert.ok(D.SPELLS.some((sp) => sp.n === 'Hideous Laughter'));
  assert.ok(!D.SPELLS.some((sp) => /Tasha/.test(sp.n)));
  assert.equal(D.SPELL_ALIASES["Tasha's Hideous Laughter"], 'Hideous Laughter');
  assert.ok(D.CLASSES.Warlock.subclasses['Great Old One Patron'].alwaysPrepared.includes('Hideous Laughter'));
});

test('Eldrad saved with the old name loads with the new one and keeps every number', () => {
  const raw = fixture('eldrad').sheet;
  assert.ok(raw.spellbook.includes("Tasha's Hideous Laughter"));
  const st = boot(raw);
  assert.ok(st.spellbook.includes('Hideous Laughter'));
  assert.ok(st.prepared.includes('Hideous Laughter'));
  assert.ok(!JSON.stringify(st).includes('Tasha'));
  assert.deepEqual(unexpectedIssues('eldrad', st), {});
  const R = APP.compute(st);
  assert.ok(R.sheetSpells.some((x) => x.name === 'Hideous Laughter'));
  assert.equal(digest(R).spells.length, fixture('eldrad').printed.spells.length);
  assert.match(APP.sheetHTML(), /Hideous Laughter\.<\/b> Level 1 Enchantment/);
});

test('the old name is migrated wherever a spell name can be stored', () => {
  const old = "Tasha's Hideous Laughter";
  const st = APP.hydrate({
    ...APP.BLANK(), level: 4, cls: 'Warlock', subclass: 'Fiend Patron', prepared: [old],
    mi: { Wizard: { c: [], s: old, a: 'int' } },
    invocations: [{ n: 'Pact of the Tome', t: '', c: [], s: [old] }],
    asiMode: 'feat', asiFeat: 'Fey Touched', asiFeatOpts: { ability: 'cha', spell: old },
    phbSpells: old,
  });
  assert.deepEqual([...st.prepared], ['Hideous Laughter']);
  assert.equal(st.mi.Wizard.s, 'Hideous Laughter');
  assert.deepEqual([...st.invocations[0].s], ['Hideous Laughter']);
  assert.equal(st.asiFeatOpts.spell, 'Hideous Laughter');
  assert.equal(st.phbSpells, 'Hideous Laughter');
});

/* ---------- Fix 6: Export JSON and Import JSON ---------- */

for (const fx of FIXTURES) {
  test(`${fx.slug}: Export JSON then Import JSON restores the exact state`, () => {
    const st = boot(fx.sheet);
    st.step = 4;
    const file = JSON.parse(APP.exportJSON(st));
    assert.equal(file.format, 'character-forge');
    assert.equal(file.version, 1);
    assert.match(file.exportedAt, /^\d{4}-\d\d-\d\dT/);
    assert.deepEqual(file.character, clone(st));
    const r = APP.parseImport(JSON.stringify(file));
    assert.equal(r.ok, true);
    APP.setState(r.state);
    APP.normalize();
    assert.deepEqual(clone(APP.getState()), clone(st));
    assert.deepEqual(digest(APP.compute(APP.getState())), BASELINE[fx.slug]);
  });
}

test('an exported level 4 character with a General feat and purchases survives the trip', () => {
  const st = takeFeat('baldwin-eisenstrom', 'Great Weapon Master', { ability: 'str' });
  APP.setState(st);
  APP.setGroup('gearDrop', 'Breastplate');
  APP.setGroup('gearBuy', 'Greatsword');
  APP.setGroup('mastery', 'Greatsword');
  const before = clone(APP.getState());
  const r = APP.parseImport(APP.exportJSON(APP.getState()));
  APP.setState(r.state);
  APP.normalize();
  assert.deepEqual(clone(APP.getState()), before);
  assert.equal(APP.compute(APP.getState()).equipment.gp, 9);
  assert.equal(APP.exportFileName(before), 'baldwin-eisenstrom-level-4.json');
});

test('Import JSON reads a bare v3 state and a verification fixture, migrating old encodings', () => {
  const raw = readFileSync(new URL('./fixtures/character-forge/kaelen-nightshade.json', import.meta.url), 'utf8');
  const fromFixture = APP.parseImport(raw);
  assert.equal(fromFixture.ok, true);
  assert.deepEqual([...fromFixture.state.skillPicks['skilled:background']], SKILLED['kaelen-nightshade']);
  const bare = APP.parseImport(JSON.stringify(fixture('eldrad').sheet));
  assert.equal(bare.ok, true);
  assert.ok(bare.state.spellbook.includes('Hideous Laughter'));
});

test('Import JSON refuses files it cannot read, with a reason', () => {
  const bad = (text) => APP.parseImport(text);
  assert.match(bad('{nope').error, /not valid JSON/);
  assert.match(bad('{"hello":1}').error, /not a Character Forge file/);
  assert.match(bad(JSON.stringify({ format: 'character-forge', version: 2, character: {} })).error, /newer Character Forge \(format 2\)/);
  assert.match(bad(JSON.stringify({ format: 'character-forge', version: 1, character: { v: 2 } })).error, /state version 2/);
  assert.match(bad(JSON.stringify({ ...fixture('eldrad').sheet, cls: 'Artificer' })).error, /class \(Artificer\)/);
  assert.equal(bad('{"hello":1}').ok, false);
});

/* ---------- Follow-up: the feat note when the feat name changes ---------- */

// Rule (as changed in round 5, see there): a new name always keeps the
// why-note. The same feat (case, spacing, punctuation, or a typo of the same
// PHB feat) keeps the DM status and the link; any other name resets the
// status to pending and drops a link that does not point at the new feat. Two
// different feats the builder knows are never treated as a typo of each other.
const GIANT_LINK = 'https://5e.tools/feats.html#ember%20of%20the%20fire%20giant_bmt';
function noteFor(feat, note, level = 4) {
  const st = setLevel(boot(fixture('baldwin-eisenstrom').sheet), level);
  st.asiMode = 'feat';
  APP.setState(st);
  APP.setImprovementFeat('asi', feat);
  Object.assign(APP.getState().featNotes.asi, note);
  return APP.getState();
}
const asiNote = () => clone(APP.getState().featNotes.asi);

test('fixing a typo in a feat name keeps the note, the status and the link', () => {
  // Round 5: Ember is not a PHB feat, so a typo fix resets the approval.
  noteFor('Ember of the Fire Gaint', { why: 'Her mother was a fire giant.', status: 'approved', link: GIANT_LINK });
  APP.setImprovementFeat('asi', 'Ember of the Fire Giant');
  assert.equal(APP.getState().asiFeat, 'Ember of the Fire Giant');
  assert.deepEqual(asiNote(), { why: 'Her mother was a fire giant.', status: 'pending', link: GIANT_LINK });
  APP.setFeatNote('asi.status', 'approved');
  APP.setImprovementFeat('asi', 'ember of the fire-giant ');
  assert.deepEqual(asiNote(), { why: 'Her mother was a fire giant.', status: 'approved', link: GIANT_LINK });
});

test('a typo fixed into a feat the builder knows keeps the note and gains its link', () => {
  noteFor('Great Weapon Mastr', { why: 'Big swords.', status: 'approved' });
  APP.setImprovementFeat('asi', 'great weapon master');
  assert.equal(APP.getState().asiFeat, 'Great Weapon Master');
  const n = asiNote();
  assert.equal(n.why, 'Big swords.');
  assert.equal(n.status, 'approved');
  assert.match(n.link, /^https:\/\/5e\.tools\/feats\.html#great%20weapon%20master_xphb$/);
});

test('switching to a different feat clears the note, resets the status and drops a stale link', () => {
  noteFor('Ember of the Fire Giant', { why: 'Her mother was a fire giant.', status: 'approved', link: GIANT_LINK });
  APP.setImprovementFeat('asi', 'Moonblade Adept');
  assert.deepEqual(asiNote(), { why: 'Her mother was a fire giant.', status: 'pending', link: '' });
  // A feat the builder links to gets its own link in place of the stale one.
  noteFor('Ember of the Fire Giant', { why: 'x', status: 'approved', link: GIANT_LINK });
  APP.setImprovementFeat('asi', 'Fury of the Frost Giant');
  assert.deepEqual(asiNote(), { why: 'x', status: 'pending', link: 'https://5e.tools/feats.html#fury%20of%20the%20frost%20giant_bgg' });
});

test('a typed link that already points at the new feat survives the switch', () => {
  const frost = 'https://5e.tools/feats.html#moonblade%20adept_hb';
  noteFor('Ember of the Fire Giant', { why: 'x', status: 'approved', link: frost });
  APP.setImprovementFeat('asi', 'Moonblade Adept');
  assert.deepEqual(asiNote(), { why: 'x', status: 'pending', link: frost });
});

test('between two feats the builder knows, the note resets and the link follows', () => {
  noteFor('Alert', { why: 'Always watching.', status: 'approved' });
  assert.match(asiNote().link, /#alert_xphb$/);
  APP.setImprovementFeat('asi', 'Tough');
  const n = asiNote();
  assert.equal(n.why, 'Always watching.');
  assert.equal(n.status, 'pending');
  assert.match(n.link, /#tough_xphb$/);
});

test('no two known feats count as a typo of each other', () => {
  const names = Object.keys(D.GENERAL_FEATS).concat(Object.keys(D.ORIGIN_FEATS), D.FEAT_SUGGESTIONS.map((f) => f[0]));
  for (const a of names) for (const b of names) {
    if (a !== b) assert.equal(APP.sameFeatName(a, b), false, `${a} / ${b}`);
  }
  assert.equal(APP.sameFeatName('Alert', 'alert.'), true);
  assert.equal(APP.sameFeatName('Ember of the Fire Gaint', 'Ember of the Fire Giant'), false);
  assert.equal(APP.sameFeatName('Ember of the Fire Giant', 'Fury of the Frost Giant'), false);
  assert.equal(APP.sameFeatName('Ember of the Fire Giant', ''), false);
});

test('clearing the feat name clears its note', () => {
  noteFor('Ember of the Fire Giant', { why: 'x', status: 'approved', link: GIANT_LINK });
  APP.setImprovementFeat('asi', '');
  assert.deepEqual(asiNote(), { why: '', status: 'pending', link: '' });
});

test('the note is deleted when the level drops, the mode changes, or the class changes', () => {
  noteFor('Ember of the Fire Giant', { why: 'x', status: 'approved' });
  APP.setLevel(3);
  assert.equal(APP.getState().featNotes.asi, undefined);

  noteFor('Ember of the Fire Giant', { why: 'x', status: 'approved' });
  APP.setGroup('asi', 'plus2');
  assert.equal(APP.getState().featNotes.asi, undefined);

  const f = APP.hydrate(APP.BLANK());
  Object.assign(f, {
    level: 6, species: 'Human', humanFeat: 'Alert', background: 'Soldier', bgAssign: { two: 'con', one: 'dex' },
    cls: 'Fighter', fightingStyle: 'Defense', abilityMethod: 'array', assign: { str: 0, dex: 1, con: 2, int: 3, wis: 4, cha: 5 },
    asi2Mode: 'feat', asi2Feat: 'Ember of the Fire Giant', featNotes: { asi2: { why: 'x', status: 'approved', link: '' } },
  });
  APP.setState(f);
  APP.setGroup('cls', 'Wizard');
  assert.equal(APP.getState().featNotes.asi2, undefined);
});

test('a level 4 save from before feat notes existed loads and asks for the note', () => {
  const st = takeFeat('baldwin-eisenstrom', 'Great Weapon Master', { ability: 'str' });
  delete st.featNotes;
  const loaded = boot(clone(st));
  assert.equal(loaded.asiFeat, 'Great Weapon Master');
  const R = APP.compute(loaded);
  const gwm = R.feats.find((f) => f.name === 'Great Weapon Master');
  assert.equal(gwm.status, 'pending');
  assert.equal(gwm.why, '');
  assert.ok(asiIssues(loaded).some((t) => /say why Great Weapon Master fits your character/.test(t)));
});

test('the sheet and the text export carry the note; only http(s) links become links', () => {
  noteFor('Ember of the Fire Giant', { why: 'Her mother\nwas a fire giant.', status: 'approved', link: GIANT_LINK });
  const txt = APP.asText();
  assert.match(txt, /Ember of the Fire Giant \(Level 4 feat\): Not calculated by the builder/);
  assert.match(txt, /\n {4}Status: DM approved\n/);
  assert.match(txt, /\n {4}Why it fits: Her mother was a fire giant\.\n/);
  assert.ok(txt.includes('    Link: ' + GIANT_LINK));
  assert.match(txt, /Level 4 improvement: Feat: Ember of the Fire Giant \(DM approved\)/);
  let html = APP.sheetHTML();
  assert.ok(html.includes('<a href="' + GIANT_LINK + '" target="_blank" rel="noopener noreferrer">'));
  assert.ok(html.includes('<b>Status.</b> DM approved.'));
  APP.setFeatNote('asi.link', 'javascript:alert(1)');
  html = APP.sheetHTML();
  assert.ok(!/href="javascript:/i.test(html));
  assert.ok(html.includes('<b>Link.</b> javascript:alert(1)'));
});

/* ---------- Fix round 3: 2024 PHB names typed loosely ---------- */

// A PHB feat typed with other case, punctuation, hyphens or spacing is the PHB
// feat: it gets its canonical name, its calculation, its prerequisite and the
// duplicate check. Feats whose names differ only in the parenthetical stay
// apart.
function typeFeat(slug, typed, opts = {}, level = 4) {
  const st = setLevel(boot(fixture(slug).sheet), level);
  st.asiMode = 'feat';
  APP.setState(st);
  APP.setImprovementFeat('asi', typed);
  const s = APP.getState();
  s.asiFeatOpts = opts;
  s.featNotes = WHY_NOTES();
  APP.normalize();
  return APP.getState();
}

test('PHB feat names typed with punctuation, hyphens or spacing resolve to the PHB feat', () => {
  const cases = [
    ['Great Weapon Master.', 'Great Weapon Master'], ['great-weapon-master', 'Great Weapon Master'],
    ['GreatWeaponMaster', 'Great Weapon Master'], ['Fey-Touched', 'Fey Touched'], ['Sharp Shooter', 'Sharpshooter'],
    ['  war   caster! ', 'War Caster'], ['Magic Initiate - Wizard', 'Magic Initiate (Wizard)'],
    ['magic initiate (cleric)', 'Magic Initiate (Cleric)'],
  ];
  for (const [typed, canon] of cases) assert.equal(typeFeat('baldwin-eisenstrom', typed).asiFeat, canon, typed);
  // A name that is not one feat is left as typed.
  assert.equal(typeFeat('baldwin-eisenstrom', 'Magic Initiate').asiFeat, 'Magic Initiate');
});

test('no two known feat names collapse into one when normalized', () => {
  const names = Object.keys(D.GENERAL_FEATS).concat(Object.keys(D.ORIGIN_FEATS), D.FEAT_SUGGESTIONS.map((f) => f[0]));
  const key = (n) => n.toLowerCase().replace(/[^a-z0-9]/g, '');
  const seen = new Map();
  for (const n of names) {
    if (seen.has(key(n))) assert.equal(seen.get(key(n)), n, `${n} / ${seen.get(key(n))}`);
    seen.set(key(n), n);
  }
});

test('a loosely typed PHB feat gets its calculation, prerequisite and duplicate checks', () => {
  const gwm = typeFeat('baldwin-eisenstrom', 'Great Weapon Master.', { ability: 'str' });
  assert.deepEqual(asiIssues(gwm), []);
  const R = APP.compute(gwm);
  assert.equal(R.scores.str, 17);
  assert.deepEqual([...R.attacks.find((a) => a.name === 'Greatsword').notes], ['+2 damage on a hit as part of the Attack action (Great Weapon Master)']);
  const prereq = typeFeat('mortimer-vale', 'great-weapon master', { ability: 'str' });
  assert.ok(asiIssues(prereq).some((t) => /needs Strength 13 or higher/.test(t) && t.includes('cannot take it')));
  const dup = typeFeat('baldwin-eisenstrom', 'alert!', {});
  assert.equal(dup.asiFeat, 'Alert');
  assert.ok(asiIssues(dup).some((t) => /Alert feat twice/.test(t)));
  const ft = typeFeat('eldrad', 'Fey-Touched', { ability: 'int' });
  assert.equal(ft.asiFeat, 'Fey Touched');
  assert.ok(APP.compute(ft).feats.some((f) => f.name === 'Fey Touched'));
});

/* ---------- Fix round 3: the typo rule ---------- */

// Superseded in round 5 for the status and note (see there); the resolving
// of typed names below still holds. The round 3 rule: names are compared as
// letters and digits only. A name is
// first matched to the known feat it equals, or is a typo of (up to 1 edit in
// a name of 10 to 15 letters, 2 in 16 or more, none below 10; a swap of two
// neighbouring letters is one edit). If either name
// matches a known feat, they are the same feat only when both match the same
// one. Otherwise two names that differ in a parenthetical are different
// feats, and the rest are the same within that typo allowance. The distance
// is measured against the name the status was last approved for (or the note
// was started for), never against the last edit.
test('a typo that lands on a different known feat is a switch', () => {
  noteFor('Charmer', { why: 'Smooth talker.', status: 'approved', link: 'https://example.com/charmer' });
  APP.setImprovementFeat('asi', 'Charger');
  assert.equal(APP.getState().asiFeat, 'Charger');
  const n = asiNote();
  assert.equal(n.why, 'Smooth talker.');
  assert.equal(n.status, 'pending');
  assert.match(n.link, /#charger_xphb$/);
  assert.equal(APP.sameFeatName('Charmer', 'Charger'), false);
  assert.equal(APP.sameFeatName('Shadow Touchd', 'Fey Touched'), false);
});

test('a different parenthetical is a different feat', () => {
  noteFor('Resilient (Con)', { why: 'Tough as nails.', status: 'approved', link: 'https://example.com/res' });
  APP.setImprovementFeat('asi', 'Resilient (Cha)');
  assert.deepEqual(asiNote(), { why: 'Tough as nails.', status: 'pending', link: '' });
  assert.equal(APP.sameFeatName('Resilient (Con)', 'Resilient (Cha)'), false);
  assert.equal(APP.sameFeatName('Magic Initiate (Cleric)', 'Magic Initiate (Wizard)'), false);
});

test('small edits cannot chain the approval onto a different feat', () => {
  noteFor('Lucky', { why: 'Born lucky.', status: 'approved' });
  for (const step of ['Luckyy', 'Luckyyzz', 'Plucyyzz']) APP.setImprovementFeat('asi', step);
  const n = asiNote();
  assert.equal(n.status, 'pending');
  assert.equal(n.why, 'Born lucky.');
  assert.equal(n.link, '');
  // An unknown feat: three one-letter edits drift too far from the approved name.
  noteFor('Moonblade Adept', { why: 'Elven blade.', status: 'approved' });
  for (const step of ['Moonblade Adepts', 'Moonblade Adeptsx', 'Moonblade Adeptsxy']) APP.setImprovementFeat('asi', step);
  assert.equal(asiNote().status, 'pending');
  assert.equal(asiNote().why, 'Elven blade.');
});

test('the approved name is the anchor: approving again moves it', () => {
  // Round 5: a typo of a feat that is not in the PHB resets the approval;
  // the note stays. Re-approving under the fixed name lets a later case or
  // punctuation edit keep it, also after a save and reload.
  noteFor('Ember of the Fire Gaint', { why: 'Fire.', status: 'approved', link: GIANT_LINK });
  APP.setImprovementFeat('asi', 'Ember of the Fire Giant');
  assert.deepEqual(asiNote(), { why: 'Fire.', status: 'pending', link: GIANT_LINK });
  noteFor('Moonblade Adept', { why: 'Elven blade.', status: 'pending' });
  APP.setFeatNote('asi.status', 'approved');
  APP.setImprovementFeat('asi', 'moonblade adept.');
  assert.equal(asiNote().status, 'approved');
  // The anchor survives a save and reload.
  const loaded = boot(clone(APP.getState()));
  assert.deepEqual(clone(loaded.featNoteFor), { asi: 'Moonblade Adept' });
  APP.setState(loaded);
  APP.setImprovementFeat('asi', 'Moonblade-Adept');
  assert.equal(asiNote().status, 'approved');
  assert.equal(asiNote().why, 'Elven blade.');
  APP.setImprovementFeat('asi', 'Moonblade Adepts');
  assert.deepEqual([asiNote().status, asiNote().why], ['pending', 'Elven blade.']);
});

test('a small typo fix of the same unknown feat keeps the note and status', () => {
  // Round 5: a typo fix of a custom feat keeps the note but resets the
  // approval and drops a typed link that does not name the new feat; a case
  // or punctuation edit keeps all three.
  noteFor('Moonblade Adpet', { why: 'Elven blade.', status: 'approved', link: 'https://example.com/moonblade' });
  APP.setImprovementFeat('asi', 'Moonblade Adept');
  assert.deepEqual(asiNote(), { why: 'Elven blade.', status: 'pending', link: '' });
  Object.assign(APP.getState().featNotes.asi, { status: 'approved', link: 'https://example.com/moonblade' });
  APP.setImprovementFeat('asi', 'moonblade-adept');
  assert.deepEqual(asiNote(), { why: 'Elven blade.', status: 'approved', link: 'https://example.com/moonblade' });
});

/* ---------- Fix round 3: a mouse release that never arrives ---------- */

// The page's own script, run with a stand-in document and window that record
// listeners, so pointer events can be fired without a browser. A redraw that
// runs is a function handed to setTimeout; a held one is not.
function loadWithEvents() {
  const html = readFileSync(new URL('../public/ravenloft-forge/index.html', import.meta.url), 'utf8');
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  const listeners = { document: {}, window: {} };
  const on = (bag) => (type, fn) => { (bag[type] = bag[type] || []).push(fn); };
  const timers = [];
  const document = {
    addEventListener: on(listeners.document), activeElement: null, visibilityState: 'visible', readyState: 'complete',
    getElementById: () => null, querySelector: () => null, querySelectorAll: () => [],
  };
  const window = { addEventListener: on(listeners.window), scrollY: 0, scrollTo() {} };
  const context = vm.createContext({ document, window, setTimeout: (fn) => { timers.push(fn); return timers.length; } });
  vm.runInContext(scripts.join('\n;\n') + '\n;globalThis.RF_APP = RF_APP;', context);
  const fire = (target, type, ev = {}) => (listeners[target][type] || []).forEach((fn) => fn({ type, ...ev }));
  return { APP: context.RF_APP, document, fire, timers };
}
const MOUSE = { pointerType: 'mouse', button: 0, buttons: 1 };

test('a click right after typing still lands: the redraw waits for the release (mouse and touch)', () => {
  for (const kind of [MOUSE, { pointerType: 'touch', button: 0, buttons: 1 }]) {
    const { APP: A, fire, timers } = loadWithEvents();
    fire('document', 'pointerdown', kind);
    A.renderInPlace('x');
    assert.equal(timers.length, 0, `${kind.pointerType}: held while pressed`);
    fire('document', 'pointerup', { ...kind, buttons: 0 });
    assert.equal(timers.length, 1, `${kind.pointerType}: runs on release`);
  }
});

test('a lost mouse release does not hold the next keyboard redraw', () => {
  const lost = [
    ['a right-click menu', (f) => { f('document', 'pointerdown', { ...MOUSE, button: 2, buttons: 2 }); f('document', 'contextmenu'); }],
    ['a context menu after a left press', (f) => { f('document', 'pointerdown', MOUSE); f('document', 'contextmenu'); }],
    ['the window losing focus', (f) => { f('document', 'pointerdown', MOUSE); f('window', 'blur'); }],
    ['the tab being hidden', (f, d) => { f('document', 'pointerdown', MOUSE); d.visibilityState = 'hidden'; f('document', 'visibilitychange'); d.visibilityState = 'visible'; }],
    ['a key pressed after the press', (f) => { f('document', 'pointerdown', MOUSE); f('document', 'keydown', { key: 'Tab' }); }],
    ['the mouse moving with no button down', (f) => { f('document', 'pointerdown', MOUSE); f('document', 'pointermove', { ...MOUSE, buttons: 0 }); }],
  ];
  for (const [why, lose] of lost) {
    const { APP: A, fire, document, timers } = loadWithEvents();
    lose(fire, document);
    A.renderInPlace('x');
    assert.equal(timers.length, 1, `${why}: a keyboard commit redraws at once`);
  }
});

test('a held redraw left by a lost release runs on the next key, not never', () => {
  const { APP: A, fire, timers } = loadWithEvents();
  fire('document', 'pointerdown', MOUSE);
  A.renderInPlace('x');
  assert.equal(timers.length, 0);
  fire('document', 'keydown', { key: 'Enter' });
  assert.equal(timers.length, 1);
});

/* ---------- Fix round 4: typos of 2024 PHB feats ---------- */

// A typo of a 2024 PHB feat resolves to that feat when one known feat is
// clearly the nearest: up to 1 edit (2 from 16 letters), names under 10
// letters must keep their first letter, and no other known feat may be just
// as close. An exact or punctuation-only match always wins, so a known name
// never turns into another known name.
test('a typo of a PHB feat resolves to the nearest PHB feat', () => {
  const cases = [
    ['Great Weapon Mastr', 'Great Weapon Master'], ['Sentinal', 'Sentinel'], ['Alrt', 'Alert'],
    ['Luckey', 'Lucky'], ['great weapn master!', 'Great Weapon Master'], ['Polearm Mastre', 'Polearm Master'],
    ['Magic Initiate (Wizrd)', 'Magic Initiate (Wizard)'], ['Magic Initiate (Clerc)', 'Magic Initiate (Cleric)'],
    ['Magic Initiate (Druud)', 'Magic Initiate (Druid)'],
  ];
  for (const [typed, canon] of cases) assert.equal(typeFeat('baldwin-eisenstrom', typed).asiFeat, canon, typed);
});

test('a known name stays itself, and an unrelated or ambiguous name is left as typed', () => {
  const names = Object.keys(D.GENERAL_FEATS).concat(Object.keys(D.ORIGIN_FEATS), D.FEAT_SUGGESTIONS.map((f) => f[0]));
  for (const n of names) assert.equal(typeFeat('baldwin-eisenstrom', n).asiFeat, n, n);
  // Charmer and Plucky are custom feats one letter from Charger and Lucky,
  // not typos of them; the rest are other books' or homebrew names.
  for (const n of ['Charmer', 'Plucky', 'Moonblade Adept', 'Magic Initiate', 'Resilient (Con)', 'Luckyyzz', 'Tuff']) {
    assert.equal(typeFeat('baldwin-eisenstrom', n).asiFeat, n, n);
  }
});

test('an approved PHB feat with a typo keeps its approval and its calculation, prerequisite and duplicate checks', () => {
  noteFor('Great Weapon Master', { why: 'Big swords.', status: 'approved' });
  APP.setImprovementFeat('asi', 'Great Weapon Mastr');
  const st = APP.getState();
  assert.equal(st.asiFeat, 'Great Weapon Master');
  assert.equal(asiNote().status, 'approved');
  assert.equal(asiNote().why, 'Big swords.');
  const R = APP.compute(st);
  assert.equal(R.feats.find((f) => f.name === 'Great Weapon Master').custom, false);
  const prereq = typeFeat('mortimer-vale', 'Great Weapon Mastr', { ability: 'str' });
  assert.ok(asiIssues(prereq).some((t) => /needs Strength 13 or higher/.test(t)));
  const dup = typeFeat('baldwin-eisenstrom', 'Alrt', {});
  assert.ok(asiIssues(dup).some((t) => /Alert feat twice/.test(t)));
});

/* ---------- Fix round 4: when the note survives a name change ---------- */

// Rule (as changed in round 5, see there): the new name is compared with the
// name the DM approved (while the note is approved), or with the previous
// name. Same feat = equal by letters and digits, or both resolve to the same
// 2024 PHB feat. Same feat keeps the status and a typed link; a different
// feat resets the status to pending and drops a stale link. The note stays.
test('fixing a short PHB name saved with a typo keeps the note, status and link', () => {
  for (const [saved, fixed] of [['Sentinal', 'Sentinel'], ['Alrt', 'Alert'], ['Tuogh', 'Tough']]) {
    const st = setLevel(boot(fixture('baldwin-eisenstrom').sheet), 4);
    Object.assign(st, { asiMode: 'feat', asiFeat: saved, featNotes: { asi: { why: 'Earned it.', status: 'approved', link: 'https://example.com/x' } } });
    APP.setState(st);
    APP.setImprovementFeat('asi', fixed);
    assert.equal(APP.getState().asiFeat, fixed, saved);
    assert.deepEqual(asiNote(), { why: 'Earned it.', status: 'approved', link: 'https://example.com/x' }, saved);
  }
});

test('a never-approved note survives several small edits of the same feat', () => {
  noteFor('Moonblade Adept', { why: 'Elven blade.', status: 'pending', link: 'https://example.com/moonblade' });
  for (const step of ['Moonblade Adepts', 'Moonblade Adeptsx', 'Moonblade Adeptsxy', 'Moonblade Adeptxy']) APP.setImprovementFeat('asi', step);
  // Round 5: the typed link does not name the renamed feat, so it is dropped.
  assert.deepEqual(asiNote(), { why: 'Elven blade.', status: 'pending', link: '' });
});

test('an approval never carries over to a different feat, edit by edit', () => {
  // Pending, then approved mid-way: the approval anchors at the approved name.
  noteFor('Moonblade Adept', { why: 'Elven blade.', status: 'pending' });
  APP.setFeatNote('asi.status', 'approved');
  for (const step of ['Moonblade Adepts', 'Moonblade Adeptsx', 'Moonblade Adeptsxy']) APP.setImprovementFeat('asi', step);
  assert.equal(asiNote().status, 'pending');
  // A typo of a known feat that lands nearer another known feat is a switch.
  noteFor('Charmer', { why: 'Smooth talker.', status: 'approved' });
  APP.setImprovementFeat('asi', 'Chargr');
  assert.equal(APP.getState().asiFeat, 'Charger');
  assert.deepEqual([asiNote().status, asiNote().why], ['pending', 'Smooth talker.']);
  // Known to unknown: Lucky to a custom name one edit away.
  noteFor('Lucky', { why: 'Born lucky.', status: 'approved' });
  APP.setImprovementFeat('asi', 'Plucky');
  assert.deepEqual([asiNote().status, asiNote().why], ['pending', 'Born lucky.']);
});

/* ---------- Fix round 4: saved state at levels 1-3 matches main ---------- */

// The page on origin/main (or the commit this branch started from), when git
// can show it. CI clones shallow, so the comparison is skipped there.
function mainForge() {
  for (const ref of ['origin/main', '6751926']) {
    try {
      const html = execFileSync('git', ['show', `${ref}:public/ravenloft-forge/index.html`], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
      return { ref, ...loadForge(html) };
    } catch { /* try the next ref */ }
  }
  return null;
}
const MAIN = mainForge();
const savedBytes = (A, st) => {
  // What save() writes to localStorage, and the export with its timestamp fixed.
  return { state: A.serializeState ? A.serializeState(st) : JSON.stringify(st), file: A.exportJSON(st).replace(/"exportedAt": "[^"]*"/, '"exportedAt": "T"') };
};
function bytesAt(A, sheet, level) {
  A.setState(sheet ? A.hydrate(clone(sheet)) : A.BLANK());
  A.normalize();
  if (level) A.setLevel(level);
  return savedBytes(A, A.getState());
}

test('BLANK() and a hydrated level 1-3 state carry no feat-note or later-improvement fields', () => {
  const keys = Object.keys(APP.BLANK());
  for (const k of keys) assert.ok(!/^featNote|^asi(8|12|16|19)/.test(k), k);
  for (const fx of FIXTURES) for (const lv of [1, 2, 3]) {
    const st = setLevel(boot(fx.sheet), lv);
    const saved = JSON.parse(APP.serializeState(st));
    for (const k of Object.keys(saved)) assert.ok(!/^featNote|^asi(8|12|16|19)/.test(k), `${fx.slug} ${lv}: ${k}`);
  }
});

test('levels 1-3: saved state and export are byte-identical to main', { skip: !MAIN && 'origin/main not available' }, () => {
  const sheets = [null, ...FIXTURES.map((f) => f.sheet)];
  for (const sheet of sheets) for (const lv of [0, 1, 2, 3]) {
    const a = bytesAt(MAIN.APP, sheet, lv), b = bytesAt(APP, sheet, lv);
    const label = `${sheet ? sheet.name || 'fixture' : 'blank'} level ${lv || 'as saved'}`;
    assert.equal(b.state, a.state, label + ' (saved state)');
    assert.equal(b.file, a.file, label + ' (export)');
  }
});

test('a feat taken at level 4 and released at level 3 saves as main does', { skip: !MAIN && 'origin/main not available' }, () => {
  const sheet = fixture('baldwin-eisenstrom').sheet;
  // main: pick the feat by its select, then drop to level 3.
  MAIN.APP.setState(MAIN.APP.hydrate(clone(sheet))); MAIN.APP.normalize(); MAIN.APP.setLevel(4);
  MAIN.APP.setGroup('asi', 'feat'); MAIN.APP.getState().asiFeat = 'Lucky'; MAIN.APP.setLevel(3);
  const a = savedBytes(MAIN.APP, MAIN.APP.getState());
  // here: type the feat, write and approve the note, then drop to level 3.
  APP.setState(APP.hydrate(clone(sheet))); APP.normalize(); APP.setLevel(4);
  APP.setGroup('asi', 'feat'); APP.setImprovementFeat('asi', 'Lucky');
  APP.setFeatNote('asi.why', 'Born lucky.'); APP.setFeatNote('asi.status', 'approved');
  APP.setLevel(3);
  const b = savedBytes(APP, APP.getState());
  assert.equal(b.state, a.state);
  assert.equal(b.file, a.file);
});

test('older saves and level 4 saves still load with their note, status and anchor', () => {
  // A round-3 level 4 save: featNotes in BLANK order and empty later slots.
  const st = setLevel(boot(fixture('baldwin-eisenstrom').sheet), 4);
  const old = { ...clone(st), asiMode: 'feat', asiFeat: 'Ember of the Fire Giant', featNotes: { asi: { why: 'Fire.', status: 'approved', link: GIANT_LINK } },
    featNoteFor: { asi: 'Ember of the Fire Giant' } };
  for (const s of ['asi8', 'asi12', 'asi16', 'asi19']) Object.assign(old, { [s + 'Mode']: '', [s + 'BumpA']: '', [s + 'BumpB']: '', [s + 'Feat']: '', [s + 'FeatOpts']: {} });
  const loaded = boot(old);
  assert.equal(loaded.asiFeat, 'Ember of the Fire Giant');
  assert.deepEqual(clone(APP.compute(loaded).asiSlots.map((x) => [x.status, x.why, x.link])), [['approved', 'Fire.', GIANT_LINK]]);
  // A level 4 state saved now comes back the same.
  APP.setState(loaded);
  const again = boot(JSON.parse(APP.serializeState(loaded)));
  assert.equal(again.asiFeat, 'Ember of the Fire Giant');
  assert.deepEqual(clone(again.featNotes), { asi: { why: 'Fire.', status: 'approved', link: GIANT_LINK } });
  assert.deepEqual(clone(again.featNoteFor), { asi: 'Ember of the Fire Giant' });
});

test('hydrate keeps featNoteFor only as a plain object of strings', () => {
  const base = setLevel(boot(fixture('baldwin-eisenstrom').sheet), 4);
  assert.equal(APP.hydrate({ ...clone(base), featNoteFor: ['Alert'] }).featNoteFor, undefined);
  assert.equal(APP.hydrate({ ...clone(base), featNoteFor: 'Alert' }).featNoteFor, undefined);
  assert.deepEqual(clone(APP.hydrate({ ...clone(base), featNoteFor: { asi: 'Alert', asi2: 5, x: null } }).featNoteFor), { asi: 'Alert' });
});

/* ---------- Fix round 5: a name change keeps the why-note ---------- */

// Rule: changing the feat name never clears the why-note. The DM status stays
// only when the new name is the same feat: equal by letters and digits (case,
// spacing, punctuation), or both names resolve to the same 2024 PHB feat. Any
// other change resets the status to pending. The link is kept when it names
// the new feat, or when the feat is the same and the link was typed;
// otherwise it becomes the builder's link for the new feat, or '' if it has
// none. The note is deleted only when the feat itself goes: the name is
// cleared, the level drops below the slot, the mode changes or the class
// changes.
test('round 5: a one-letter slip in a PHB feat name keeps the note and resets the status', () => {
  for (const [from, to] of [['Tough', 'Tougj'], ['Lucky', 'Luckt']]) {
    noteFor(from, { why: 'Earned it.', status: 'approved' });
    APP.setImprovementFeat('asi', to);
    assert.equal(APP.getState().asiFeat, to, to);
    assert.deepEqual(asiNote(), { why: 'Earned it.', status: 'pending', link: '' }, to);
  }
});

test('round 5: fixing a custom feat name keeps its pending note', () => {
  noteFor('Gunnr', { why: 'Loves firearms.', status: 'pending' });
  APP.setImprovementFeat('asi', 'Gunner');
  assert.equal(APP.getState().asiFeat, 'Gunner');
  assert.deepEqual(asiNote(), { why: 'Loves firearms.', status: 'pending', link: '' });
});

test('round 5: switching to a different feat keeps the note, resets the status and follows the link', () => {
  noteFor('Charmer', { why: 'Smooth talker.', status: 'approved', link: 'https://example.com/charmer' });
  APP.setImprovementFeat('asi', 'Charger');
  assert.equal(APP.getState().asiFeat, 'Charger');
  const n = asiNote();
  assert.equal(n.why, 'Smooth talker.');
  assert.equal(n.status, 'pending');
  assert.match(n.link, /^https:\/\/5e\.tools\/feats\.html#charger_xphb$/);
  // A typed link that names the new feat is kept.
  const sentinel = 'https://5e.tools/feats.html#sentinel_xphb';
  noteFor('Charmer', { why: 'Smooth talker.', status: 'approved', link: sentinel });
  APP.setImprovementFeat('asi', 'Sentinel');
  assert.deepEqual(asiNote(), { why: 'Smooth talker.', status: 'pending', link: sentinel });
});

test('round 5: only a case, spacing or punctuation change, or a typo of the same PHB feat, keeps the approval', () => {
  noteFor('Great Weapon Master', { why: 'Big swords.', status: 'approved' });
  const gwmLink = asiNote().link;
  APP.setImprovementFeat('asi', 'Great Weapon Mastr');
  assert.equal(APP.getState().asiFeat, 'Great Weapon Master');
  assert.deepEqual(asiNote(), { why: 'Big swords.', status: 'approved', link: gwmLink });
  noteFor('Moonblade Adept', { why: 'Elven blade.', status: 'approved', link: 'https://example.com/moonblade' });
  APP.setImprovementFeat('asi', 'moonblade-adept!');
  assert.deepEqual(asiNote(), { why: 'Elven blade.', status: 'approved', link: 'https://example.com/moonblade' });
  assert.equal(APP.sameFeatName('Great Weapon Mastr', 'Great Weapon Master'), true);
  assert.equal(APP.sameFeatName('Sentinal', 'Sentinel'), true);
  assert.equal(APP.sameFeatName('Moonblade Adept', 'moonblade-adept!'), true);
  // Not the same feat: a slip that is no longer the PHB feat, a typo of a
  // custom or other-book feat, two different feats.
  for (const [a, b] of [['Tough', 'Tougj'], ['Lucky', 'Luckt'], ['Gunnr', 'Gunner'], ['Moonblade Adpet', 'Moonblade Adept'],
    ['Ember of the Fire Gaint', 'Ember of the Fire Giant'], ['Charmer', 'Charger']]) {
    assert.equal(APP.sameFeatName(a, b), false, `${a} / ${b}`);
  }
});

test('round 5: a kept note is still required, and still deleted when the feat goes', () => {
  noteFor('Tough', { why: '', status: 'approved' });
  APP.setImprovementFeat('asi', 'Tougj');
  assert.ok(asiIssues(APP.getState()).some((t) => /say why Tougj fits your character/.test(t)));
  APP.setFeatNote('asi.why', 'Survivor.');
  assert.ok(!asiIssues(APP.getState()).some((t) => /say why/.test(t)));
  APP.setImprovementFeat('asi', 'Tough');
  assert.equal(asiNote().why, 'Survivor.');
  APP.setLevel(3);
  assert.equal(APP.getState().featNotes?.asi, undefined);
  noteFor('Tough', { why: 'Survivor.', status: 'approved' });
  APP.setImprovementFeat('asi', 'Tougj');
  APP.setGroup('asi', 'plus2');
  assert.equal(APP.getState().featNotes?.asi, undefined);
});
