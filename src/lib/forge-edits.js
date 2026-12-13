// Player edits on the play-sheet hub (functions/api/forge, POST c/:slug/scores,
// POST c/:slug/spells, PUT c/:slug/portrait): the request checks and the
// changes they make to a stored sheet, kept apart from the routing so they
// can be tested on their own (tests/forge-edits.test.mjs).
//
// Only whitelisted fields are ever written: the six ability adjustments
// (sheet.scoreAdjust) and the three spell lists. Nothing from the request is
// merged into the sheet, so species, class, subclass, background and level
// cannot change here.
import { rules } from './forge-rules.js';

export const ABILITIES = ['str', 'dex', 'con', 'int', 'wis', 'cha'];
export const SCORE_MIN = 1;
export const SCORE_MAX = 30;
// The adjustment that takes any computed score (0 to 30) to any edited one.
export const ADJUST_MAX = 29;
export const SPELL_LISTS = ['cantrips', 'prepared', 'spellbook'];
export const SPELL_LIST_MAX = 60;
const SPELL_NAME_MAX = 80;
const LOG_VALUE_MAX = 2000;
// 1 MB: well inside D1's 2,000,000-byte limit for one BLOB or row. The hub
// shrinks images to at most 768 px (WebP or JPEG) first, usually far below.
export const PORTRAIT_MAX_BYTES = 1024 * 1024;
export const PORTRAIT_TYPES = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' };

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const onlyKeys = (o, keys) => Object.keys(o).every((k) => keys.includes(k));
const wholeIn = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi;
const signed = (n) => (n > 0 ? '+' + n : String(n));
const CONTROL_RE = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/;

/* ---------- spell data ---------- */

// The spells the Forge engine knows that the #39 rules list does not carry
// (the engine's own SPELLS in public/ravenloft-forge/index.html). Names and
// levels only. tests/forge-edits.test.mjs checks the union is exactly the
// engine's list, so a spell added there must be added here too.
const ENGINE_ONLY = [
  ['Blade Ward', 0], ['Friends', 0], ['Mind Sliver', 0], ['Sorcerous Burst', 0], ['Thorn Whip', 0], ['Thunderclap', 0],
  ['Toll the Dead', 0], ['Word of Radiance', 0], ['Armor of Agathys', 1], ['Arms of Hadar', 1], ['Compelled Duel', 1],
  ['Ensnaring Strike', 1], ['Hail of Thorns', 1], ["Hunter's Mark", 1], ["Tenser's Floating Disk", 1], ['Thunderous Smite', 1],
  ['Witch Bolt', 1], ['Wrathful Smite', 1], ['Arcane Vigor', 2], ['Beast Sense', 2], ['Cloud of Daggers', 2],
  ['Cordon of Arrows', 2], ['Crown of Madness', 2], ["Melf's Acid Arrow", 2], ["Nystul's Magic Aura", 2],
  ['Phantasmal Force', 2], ['Summon Beast', 2], ['Aura of Vitality', 3], ['Blinding Smite', 3], ['Conjure Barrage', 3],
  ["Crusader's Mantle", 3], ['Elemental Weapon', 3], ['Feign Death', 3], ['Hunger of Hadar', 3], ["Leomund's Tiny Hut", 3],
  ['Lightning Arrow', 3], ['Summon Fey', 3], ['Summon Undead', 3],
];
// Old spell names the engine renames on load (SPELL_ALIASES in index.html;
// tests/forge-edits.test.mjs checks they agree).
export const SPELL_ALIASES = { "Tasha's Hideous Laughter": 'Hideous Laughter' };
const currentName = (n) => (Object.prototype.hasOwnProperty.call(SPELL_ALIASES, n) ? SPELL_ALIASES[n] : n);

export const KNOWN_SPELLS = new Map([...rules.spells.map((s) => [s.n, s.l]), ...ENGINE_ONLY]);

/* ---------- ability scores ---------- */

// The stored adjustments, defensively: only abilities, only whole non-zero
// numbers in range.
export function scoreAdjustIn(v) {
  const out = {};
  if (!isObj(v)) return out;
  for (const a of ABILITIES) if (wholeIn(v[a], -ADJUST_MAX, ADJUST_MAX) && v[a] !== 0) out[a] = v[a];
  return out;
}
export function scoreAdjustProblem(v) {
  if (!isObj(v)) return 'scoreAdjust must be an object.';
  for (const [k, n] of Object.entries(v)) {
    if (!ABILITIES.includes(k)) return 'scoreAdjust holds an unknown ability.';
    if (!wholeIn(n, -ADJUST_MAX, ADJUST_MAX)) return `scoreAdjust.${k} must be a whole number from -${ADJUST_MAX} to ${ADJUST_MAX}.`;
  }
  return '';
}

// { expectedVersion, changes: [{ ability, from, to, adjust, base? }] }: from
// is the score the page showed (the engine's compute() of that sheet
// version), to the score the player wants, adjust the stored adjustment the
// page saw, base the score before the adjustment (compute()'s scoreBase).
// base matters when from was clamped to 1..30; without it, base = from - adjust.
export function parseScoreEdit(body) {
  const shape = 'Send { expectedVersion, changes: [{ ability, from, to, adjust }] }.';
  if (!isObj(body) || !onlyKeys(body, ['expectedVersion', 'changes'])) return { error: shape };
  if (!wholeIn(body.expectedVersion, 1, Number.MAX_SAFE_INTEGER)) return { error: 'expectedVersion is required: reload the sheet.' };
  const list = body.changes;
  if (!Array.isArray(list) || !list.length || list.length > ABILITIES.length) return { error: shape };
  const seen = new Set();
  const changes = [];
  for (const c of list) {
    if (!isObj(c) || !onlyKeys(c, ['ability', 'from', 'to', 'adjust', 'base'])) return { error: shape };
    if (typeof c.ability !== 'string' || !ABILITIES.includes(c.ability)) return { error: 'Only the six ability scores can be edited.' };
    if (seen.has(c.ability)) return { error: 'Each ability once per edit.' };
    seen.add(c.ability);
    if (!wholeIn(c.to, SCORE_MIN, SCORE_MAX)) return { error: `A score must be a whole number from ${SCORE_MIN} to ${SCORE_MAX}.` };
    if (!wholeIn(c.from, 0, SCORE_MAX)) return { error: 'from must be the score shown on the sheet.' };
    if (!wholeIn(c.adjust, -ADJUST_MAX, ADJUST_MAX)) return { error: 'adjust must be the adjustment shown on the sheet.' };
    if (c.base !== undefined && !wholeIn(c.base, 0, SCORE_MAX)) return { error: 'base must be the score before the adjustment.' };
    const change = { ability: c.ability, from: c.from, to: c.to, adjust: c.adjust };
    if (c.base !== undefined) change.base = c.base;
    changes.push(change);
  }
  return { edit: { expectedVersion: body.expectedVersion, changes } };
}

// A copy of the sheet with the adjustments moved, and one log entry per
// changed ability; or { error, status }.
export function applyScoreEdit(sheet, changes) {
  const next = structuredClone(sheet);
  const adj = scoreAdjustIn(sheet.scoreAdjust);
  const log = [];
  for (const c of changes) {
    if ((adj[c.ability] || 0) !== c.adjust) {
      return { error: `${c.ability.toUpperCase()} was changed after you opened the sheet. Reload and try again.`, status: 409 };
    }
    if (c.from === c.to) continue;
    const base = c.base !== undefined ? c.base : c.from - c.adjust;
    const now = c.to - base;
    if (!wholeIn(now, -ADJUST_MAX, ADJUST_MAX)) return { error: `${c.ability.toUpperCase()} cannot be set to ${c.to}.`, status: 400 };
    if (now) adj[c.ability] = now; else delete adj[c.ability];
    log.push({
      field: c.ability, oldValue: String(c.from), newValue: String(c.to),
      note: `manual adjustment ${signed(c.adjust)} to ${signed(now)}`,
    });
  }
  if (!log.length) return { error: 'Nothing changed.', status: 400 };
  if (Object.keys(adj).length) next.scoreAdjust = adj; else delete next.scoreAdjust;
  return { sheet: next, log };
}

/* ---------- spells ---------- */

// { op: 'add' | 'remove', list: 'cantrips' | 'prepared' | 'spellbook', spell }.
export function parseSpellEdit(body) {
  const shape = 'Send { op: "add" or "remove", list, spell }.';
  if (!isObj(body) || !onlyKeys(body, ['op', 'list', 'spell'])) return { error: shape };
  if (body.op !== 'add' && body.op !== 'remove') return { error: shape };
  if (!SPELL_LISTS.includes(body.list)) return { error: 'list must be cantrips, prepared or spellbook.' };
  const spell = body.spell;
  if (typeof spell !== 'string' || !spell || spell.length > SPELL_NAME_MAX || CONTROL_RE.test(spell)) return { error: 'Name a spell.' };
  if (body.op === 'add' && !KNOWN_SPELLS.has(spell)) return { error: 'The Forge does not know that spell.' };
  return { edit: { op: body.op, list: body.list, spell } };
}

const listText = (list) => {
  const t = list.join(', ') || '(none)';
  return t.length > LOG_VALUE_MAX ? t.slice(0, LOG_VALUE_MAX - 1) + '…' : t;
};

// A copy of the sheet with the one spell added or removed, and its log
// entry; or { error, status }. Class slot caps are not enforced (players may
// adjust freely); the hub warns first when the Forge would drop the spell.
export function applySpellEdit(sheet, edit) {
  const { op, list, spell } = edit;
  if (list === 'spellbook' && sheet.cls !== 'Wizard') return { error: 'Only a Wizard keeps a spellbook.', status: 400 };
  // Lists as the Forge reads them: old names under their current ones, once.
  const current = (l) => [...new Set((Array.isArray(l) ? l : []).filter((x) => typeof x === 'string').map(currentName))];
  const held = current(sheet[list]);
  const next = structuredClone(sheet);
  for (const k of SPELL_LISTS) if (Array.isArray(next[k])) next[k] = current(next[k]);
  let note;
  if (op === 'add') {
    const level = KNOWN_SPELLS.get(spell);
    if (list === 'cantrips' && level !== 0) return { error: `${spell} is not a cantrip.`, status: 400 };
    if (list !== 'cantrips' && !(level >= 1)) return { error: `${spell} is a cantrip: add it to the cantrips.`, status: 400 };
    if (held.includes(spell)) return { error: `${spell} is already on the list.`, status: 409 };
    if (list === 'spellbook' && current(sheet.savant).includes(spell)) return { error: `${spell} is already one of your free savant spells.`, status: 409 };
    if (held.length >= SPELL_LIST_MAX) return { error: `At most ${SPELL_LIST_MAX} spells on one list.`, status: 409 };
    if (list === 'prepared' && sheet.cls === 'Wizard') {
      const book = [...current(sheet.spellbook), ...current(sheet.savant)];
      if (!book.includes(spell)) return { error: 'A Wizard prepares spells from the spellbook: add it to the book first.', status: 400 };
    }
    next[list] = [...held, spell];
    note = `added ${spell}`;
  } else {
    if (!held.includes(spell)) return { error: `${spell} is not on the list.`, status: 409 };
    next[list] = held.filter((x) => x !== spell);
    note = `removed ${spell}`;
    // A spell that leaves the book cannot stay prepared (the Forge drops it too).
    if (list === 'spellbook' && Array.isArray(next.prepared) && next.prepared.includes(spell) && !(next.savant || []).includes(spell)) {
      next.prepared = next.prepared.filter((x) => x !== spell);
      note += ' (also unprepared)';
    }
  }
  return { sheet: next, log: [{ field: list, oldValue: listText(held), newValue: listText(next[list]), note: note.slice(0, 200) }] };
}

/* ---------- portraits ---------- */

// The image type from its first bytes, never from a declared type or a file
// name: PNG, JPEG or WebP, else null (SVG, HTML, GIF and the rest).
export function sniffImage(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || []);
  const at = (i, list) => list.every((x, j) => b[i + j] === x);
  if (b.length >= 24 && at(0, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]) && at(12, [0x49, 0x48, 0x44, 0x52])) return 'image/png';
  if (b.length >= 12 && at(0, [0xff, 0xd8, 0xff])) return 'image/jpeg';
  if (b.length >= 16 && at(0, [0x52, 0x49, 0x46, 0x46]) && at(8, [0x57, 0x45, 0x42, 0x50]) &&
    (at(12, [0x56, 0x50, 0x38, 0x20]) || at(12, [0x56, 0x50, 0x38, 0x4c]) || at(12, [0x56, 0x50, 0x38, 0x58]))) return 'image/webp';
  return null;
}

// What the change log says about a portrait: type, size and hash, never bytes.
export function portraitNote(p) {
  if (!p) return 'default portrait';
  return `${p.content_type}, ${Math.max(1, Math.round(p.bytes / 1024))} KB, sha256 ${String(p.sha256).slice(0, 16)}`;
}
