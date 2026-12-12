import { rules } from './forge-rules.js';

const { supports, stats, grants, speciesGrants, features, spells, laterInvocations } = rules;
export { supports };
const weapons = [
  'Club', 'Dagger', 'Greatclub', 'Handaxe', 'Javelin', 'Light Hammer', 'Mace', 'Quarterstaff', 'Sickle',
  'Spear', 'Dart', 'Light Crossbow', 'Shortbow', 'Sling', 'Battleaxe', 'Flail', 'Glaive', 'Greataxe',
  'Greatsword', 'Halberd', 'Lance', 'Longsword', 'Maul', 'Morningstar', 'Pike', 'Rapier', 'Scimitar',
  'Shortsword', 'Trident', 'Warhammer', 'War Pick', 'Whip', 'Blowgun', 'Hand Crossbow', 'Heavy Crossbow', 'Longbow'
];
// The picker can represent a single invocation or an invocation with a
// cantrip target. Origin feats and a Book of Shadows need separate choices.
const invocations = {
  'Armor of Shadows': [1], 'Eldritch Mind': [1], 'Pact of the Blade': [1], 'Pact of the Chain': [1],
  "Devil's Sight": [2], 'Fiendish Vigor': [2], 'Mask of Many Faces': [2], 'Misty Visions': [2],
  'Otherworldly Leap': [2], 'Ascendant Step': [5], 'Eldritch Smite': [5, '', 'Pact of the Blade'],
  'Gaze of Two Minds': [5], 'Gift of the Depths': [5], 'Investment of the Chain Master': [5, '', 'Pact of the Chain'],
  'Master of Myriad Forms': [5], 'One with Shadows': [5], 'Thirsting Blade': [5, '', 'Pact of the Blade'],
  ...laterInvocations
};
// Keep the target in the value the player and DM both review.
function invocationOptions(sheet, level) {
  const held = sheet.invocations || [];
  const known = held.map(i => i.n);
  const options = Object.keys(invocations).filter(n => {
    const [min,, requires] = invocations[n];
    return level >= min && !known.includes(n) && (!requires || known.includes(requires));
  });
  for (const target of sheet.cantrips || []) {
    if (!['Chill Touch','Eldritch Blast','Poison Spray','True Strike'].includes(target)) continue;
    const names = ['Agonizing Blast', 'Repelling Blast'];
    if (['Eldritch Blast','Poison Spray'].includes(target)) names.push('Eldritch Spear');
    for (const name of names) {
      if (!held.some(i => i.n === name && i.t === target)) options.push(name + ' / ' + target);
    }
  }
  return options.sort();
}

function invocationEntry(choice) {
  const [n, t = ''] = choice.split(' / ');
  return { n, t, c: [], s: [] };
}

const fields = ['cantrips', 'spellbook', 'savant', 'prepared', 'masteries', 'invocations', 'arcanum'];
const spellLevel = new Map(spells.map(s => [s.n, s.l]));
// Existing book entries count toward the cap even outside the SRD picker.
spellLevel.set('Cloud of Daggers', 2);

export function progressChanged(before, after) {
  if (!supports(before) && !supports(after)) return false;
  const from = Number(before.level), to = Number(after.level);
  // The original builder can bring the level 3 seed to 4. Thereafter
  // every level change needs the DM. Protect picks even below level 4.
  if (from !== to && !(from === 3 && to === 4)) return true;
  if (['cls', 'subclass', 'species', 'background'].some(k => before[k] !== after[k])) return true;
  if (['lineage', 'legacy'].some(k => before.speciesChoice?.[k] !== after.speciesChoice?.[k])) return true;
  return fields.some(k => JSON.stringify(before[k] || []) !== JSON.stringify(after[k] || [])) ||
    (before.phbSpells || '') !== (after.phbSpells || '');
}

function plan(sheet, level) {
  const { cls, subclass } = sheet;
  const totals = stats(cls, level);
  const top = totals.pactLevel || totals.slots.length;
  const due = {
    cantrips: totals.cantrips, spellbook: totals.spellbook, savant: subclass === 'Evoker' ? top : 0,
    prepared: totals.prepared, masteries: totals.resources.masteries, invocations: totals.resources.invocations,
    arcanum: cls === 'Warlock' ? Math.min(4, Math.max(0, Math.floor((level - 9) / 2))) : 0
  };
  const granted = [cls, subclass].flatMap(name => Object.entries(grants[name] || {})
    .filter(([at]) => Number(at) <= level).flatMap(([, names]) => names));
  granted.push(...speciesGrants(sheet, level).map(g => g.name));
  const needs = {};
  for (const k of fields) {
    if (!due[k]) continue;
    const held = sheet[k] || [];
    const counted = k === 'prepared' || k === 'cantrips' ? held.filter(name => !granted.includes(name)) : held;
    const n = due[k] - counted.length;
    if (n > 0) needs[k] = n;
  }
  const book = [...(sheet.spellbook || []), ...(sheet.savant || [])];
  const options = {};
  for (const key of Object.keys(needs)) {
    if (key === 'masteries') options[key] = weapons.filter(n => !sheet.masteries?.includes(n));
    else if (key === 'invocations') options[key] = invocationOptions(sheet, level);
    else options[key] = spells.filter(({ n, l, s, cl }) => {
      const secrets = cls === 'Bard' && level >= 10 && key === 'prepared' && cl.some(c => ['Cl','Dr','Wi'].includes(c));
      if (!secrets && !cl.includes(cls.slice(0,2))) return false;
      if (sheet[key]?.includes(n)) return false;
      if (key === 'arcanum') return l >= 6 && l <= due.arcanum + 5 && !sheet.arcanum?.some(a => spellLevel.get(a) === l);
      if (key === 'cantrips') return l === 0 && !granted.includes(n);
      if (!l || l > top) return false;
      if (key === 'prepared') return !granted.includes(n);
      return !book.includes(n) && (key !== 'savant' || s === 'Evocation');
    }).map(s => s.n);
  }
  return {
    level, totals, needs, options, book, granted,
    features: [...features[cls], ...features[subclass]].filter(([at]) => at === level)
  };
}

export function progressFor(sheet) {
  const level = Number(sheet.level);
  if (!supports(sheet) || level < 4 || level > 20) return null;
  const current = plan(sheet, level);
  if (Object.keys(current.needs).length) return current;
  return level < 20 ? plan(sheet, level + 1) : null;
}

// Only a server-generated plan defines the writable fields, quantities and names.
// Run this again at decision time against the latest approved character.
export function applyProgress(sheet, body) {
  const p = progressFor(sheet);
  if (!p || !body || body.level !== p.level || Object.keys(body).some(k => k !== 'level' && !Object.hasOwn(p.needs, k))) return null;
  const next = structuredClone(sheet);
  next.level = p.level;
  // Grants free counted choices. A Wizard can still keep a copy in the book.
  for (const k of ['prepared', 'cantrips']) {
    if (next[k]) next[k] = next[k].filter(n => !p.granted.includes(n));
  }
  for (const [key, n] of Object.entries(p.needs)) {
    const picks = body[key];
    if (!Array.isArray(picks) || picks.length !== n || new Set(picks).size !== n || picks.some(x => !p.options[key].includes(x))) return null;
    next[key] = (next[key] || []).concat(key === 'invocations' ? picks.map(invocationEntry) : picks);
  }
  if (sheet.cls === 'Wizard') {
    const book = [...next.spellbook, ...next.savant];
    if (new Set(book).size !== book.length || body.prepared?.some(n => !book.includes(n))) return null;
    for (let l = 2; l <= p.totals.slots.length; l++) {
      if (next.spellbook.filter(n => spellLevel.get(n) >= l).length > 2 * (p.level - (2*l - 1) + 1)) return null;
    }
    if (next.savant.some((n,i) => spellLevel.get(n) > Math.max(2,i+1))) return null;
  }
  if (body.arcanum && new Set(body.arcanum.map(n => spellLevel.get(n))).size !== body.arcanum.length) return null;
  return next;
}
