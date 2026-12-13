import catalog from '../../../public/ravenloft-forge/items.json' with { type: 'json' };
import { progressFor, applyProgress, progressChanged, supports } from '../../../src/lib/forge-progress.js';
import {
  parseScoreEdit, applyScoreEdit, parseSpellEdit, applySpellEdit, scoreAdjustIn, scoreAdjustProblem,
  sniffImage, portraitNote, PORTRAIT_MAX_BYTES, PORTRAIT_TYPES,
} from '../../../src/lib/forge-edits.js';

// Pages Function: the Barovia party's shared Character Forge sheets.
//
//   GET  /api/forge/health                 -> { ok }                      public
//   GET  /api/forge/party                  -> { role, characters[] }      public
//   GET  /api/forge/c/:slug                -> { slug, sheet, sheetVersion, feats[], role }
//   PUT  /api/forge/c/:slug/sheet          body { sheet, expectedVersion }  character or DM
//        -> { sheetVersion, feats[] } | 409 { sheetVersion } when expectedVersion is stale
//   POST /api/forge/c/:slug/inventory      body { op, ... }  character or DM: loot, coin, used-up starting gear
//        -> { sheetVersion, inventory } (see the inventory section; sheet saves keep it)
//   POST /api/forge/c/:slug/feat/:slot     body { status, signature }     DM only
//        (signature: the 64-hex-digit one from the loaded feats[])
//        -> { feat } | 409 when the choice is no longer the one the DM saw
//   GET  /api/forge/c/:slug/live           -> { slug, level, hitDie, hitDice, live, clock }
//   POST /api/forge/c/:slug/live           body { op, ...args, expectedRev? }  character or DM
//        -> { slug, live } | 409 { error, live } (no slot or hit die left, a Long
//        Rest at 0 HP, stale expectedRev)
//   GET  /api/forge/poll?since=<clock>     -> { clock, live[], sheets[] }
//   GET  /api/forge/initiative             -> { initiative, role } or { initiative } for background polls
//   POST /api/forge/initiative             body { round, turn, order[] }  DM only
//        -> { initiative }   (migrations/0003_initiative.sql, 503 until applied)
//   GET  /api/forge/c/:slug/levelup        -> { slug, level, slots[], scores }  that character or DM
//   POST /api/forge/c/:slug/levelup/:slot  body { mode, a?, b?, feat?, link? }  that character or DM
//        -> { pick }  (pending: nothing on the sheet changes)
//   POST /api/forge/c/:slug/levelup/:slot/decide  body { status, rev }  DM only
//        -> { pick, sheetVersion? }  approved writes the pick onto the sheet
//        (migrations/0004_level_up.sql, 503 until applied)
//   POST /api/forge/c/:slug/scores         body { expectedVersion, changes: [{ ability, from, to, adjust }] }
//        character or DM -> { sheetVersion }  (moves sheet.scoreAdjust; applied at once)
//   POST /api/forge/c/:slug/spells         body { op: add|remove, list, spell }  character or DM
//        -> { sheetVersion }  (409 while a level-up proposal waits for the DM)
//   GET  /api/forge/c/:slug/portrait?v=    -> the uploaded image (404: use the default one)
//   PUT  /api/forge/c/:slug/portrait       raw png/jpeg/webp body  character or DM -> { portrait }
//   DELETE /api/forge/c/:slug/portrait     character or DM -> { portrait: null }
//   GET  /api/forge/changes?c=&limit=      -> { changes[] } newest first  DM only
//        Every edit above writes change_log rows in the same batch as the
//        change (migrations/0006_player_edits.sql, 503 until applied). The
//        portrait image is a BLOB in D1 (portraits.image, at most 1 MB); only
//        GET c/:slug/portrait reads it, so sheet loads and polls stay light.
//
// Live play state (migrations/0002_live.sql) stores only what has been used:
// damage taken, temp HP, slots used per level (Pact Magic as "pact"), hit
// dice spent, death saves. Maximums are never stored: the page computes them
// from the sheet with the Forge's compute() and sends max HP / slot maximums
// with each operation, and the server knows hit dice from the sheet's level
// and class. Every write is one SQL UPDATE (atomic: two players' damage is
// summed) that bumps rev, a party-wide clock the poll route reads.
//
// The same handler is mounted at /ravenloft-forge/api/forge/* because
// forge.accoworks.dev is a Cloudflare URL rewrite onto /ravenloft-forge/*.
//
// Public, honor-system table. The browser declares x-forge-actor as a
// character slug or "dm". This scopes writes, not identity: anyone can
// select any actor. Only the DM choice can decide feats or update initiative.
// Ordinary reads, sheet/feat writes and live writes retain separate budgets.

export const LIMITS = {
  maxBodyBytes: 64 * 1024,
  writes: { max: 60, windowSeconds: 10 * 60 },
  reads: { max: 600, windowSeconds: 10 * 60 },
  // Table play: a round of combat is a burst of damage, slots and heals, and
  // a whole table often shares one address.
  liveWrites: { max: 300, windowSeconds: 10 * 60 },
  // Loot, coin and used-up gear (POST inventory): its own budget, so a busy
  // looting session at one address never blocks sheet saves or level-ups.
  inventoryWrites: { max: 120, windowSeconds: 10 * 60 },
  // Portrait uploads and removals: up to 1 MB each, so a small budget.
  portraitWrites: { max: 20, windowSeconds: 10 * 60 },
};

// Hit die per class (CLASSES[cls].hd in index.html; tests/forge-live.test.mjs
// checks they agree). Hit dice = the sheet's level (one class per sheet).
export const HIT_DIE = {
  Barbarian: 12, Bard: 8, Cleric: 8, Druid: 8, Fighter: 10, Monk: 8,
  Paladin: 10, Ranger: 10, Rogue: 8, Sorcerer: 6, Warlock: 8, Wizard: 6,
};

const SLUG_RE = /^[a-z0-9-]{1,40}$/;
const SLOT_RE = /^asi\d{0,2}$/;
const STATUSES = ['pending', 'approved', 'rejected'];
const ASI_MODES = ['plus2', 'plus1plus1', 'feat'];
const ABILITY_RE = /^(str|dex|con|int|wis|cha)$/;
const MAX_LEVEL = 20;
const ABILITIES = ['str', 'dex', 'con', 'int', 'wis', 'cha'];
const MAX_FEAT_NAME = 120;

// The improvement slots the Forge uses (IMPROVEMENT_SLOTS in index.html) and
// the level each arrives at (D.ASI_LEVELS). "asi2" is the class extra: its
// level is the class's extraASI (CLASS_EXTRA_ASI). Same test as SHEET_SHAPE.
export const IMPROVEMENT_SLOT_LEVELS = { asi: 4, asi8: 8, asi12: 12, asi16: 16, asi19: 19, asi2: null };
export const CLASS_EXTRA_ASI = { Fighter: 6 };
const isSlot = (slot) => Object.prototype.hasOwnProperty.call(IMPROVEMENT_SLOT_LEVELS, slot);

// The Forge v3 state's fields and their JSON types: BLANK() in
// public/ravenloft-forge/index.html (tests/forge-api.test.mjs checks they agree).
export const SHEET_SHAPE = {
  v: 'number', step: 'number', level: 'number',
  species: 'string', speciesChoice: 'object', speciesAbility: 'string', humanFeat: 'string',
  background: 'string', bgMode: 'string', bgAssign: 'object', bgEquip: 'string',
  cls: 'string', classChoice: 'object', subclass: 'string', subChoice: 'object',
  fightingStyle: 'string', blessedWarrior: 'array', druidicWarrior: 'array',
  metamagic: 'array', invocations: 'array', maneuvers: 'array',
  abilityMethod: 'string', rolls: 'array', assign: 'object', pointBuy: 'object',
  skillPicks: 'object', expertise: 'object', hpMode: 'string', hpRolls: 'array',
  equipChoice: 'string', armor: 'string', shield: 'boolean', extraWeapons: 'array', bought: 'array',
  masteries: 'array', cantrips: 'array', prepared: 'array', spellbook: 'array', savant: 'array', discoveries: 'array',
  phbSpells: 'string', mi: 'object',
  asiMode: 'string', asiBumpA: 'string', asiBumpB: 'string', asiFeat: 'string',
  asi2Mode: 'string', asi2BumpA: 'string', asi2BumpB: 'string', asi2Feat: 'string',
  asiFeatOpts: 'object', asi2FeatOpts: 'object',
  name: 'string', pronouns: 'string', alignment: 'string', appearance: 'string',
  trait: 'string', ideal: 'string', bond: 'string', flaw: 'string',
};
// The improvements past level 4 ("asi8Mode"...) and the feat step's notes.
const LATER_SLOT_FIELD_RE = /^asi(8|12|16|19)(Mode|BumpA|BumpB|Feat|FeatOpts)$/;
const SLOT_FIELD_RE = /^(asi(?:2|8|12|16|19)?)(Mode|BumpA|BumpB|Feat|FeatOpts)$/;
// Lists the Forge's own data names (RF_DATA in index.html); same test.
export const FORGE_LISTS = {
  cls: ['Barbarian', 'Bard', 'Cleric', 'Druid', 'Fighter', 'Monk', 'Paladin', 'Ranger', 'Rogue', 'Sorcerer', 'Warlock', 'Wizard'],
  species: ['Aasimar', 'Dragonborn', 'Dwarf', 'Elf', 'Gnome', 'Goliath', 'Halfling', 'Human', 'Orc', 'Tiefling'],
  background: ['Acolyte', 'Artisan', 'Charlatan', 'Criminal', 'Entertainer', 'Farmer', 'Guard', 'Guide', 'Hermit',
    'Merchant', 'Noble', 'Sage', 'Sailor', 'Scribe', 'Soldier', 'Wayfarer'],
};
const ABILITY_METHODS = ['array', 'pointbuy', 'roll'];
const HP_MODES = ['average', 'roll'];
// Arrays whose entries are not plain names.
const NUMBER_ARRAYS = ['rolls', 'hpRolls'];

// The nested values, in the shapes the Forge's hydrate()/normalize() and the
// sheet read (see BLANK(), miEntry(), invEntry() and featChoicesHTML() in
// index.html): anything else is refused, so one save cannot leave a sheet
// that throws in every party member's browser.
const MAX_KEYS = 50;
const isText = (v, max = 200) => typeof v === 'string' && v.length <= max;
const textList = (v) => Array.isArray(v) && v.length <= 200 && v.every((x) => isText(x));
const abilityOrBlank = (v) => v === '' || (typeof v === 'string' && ABILITY_RE.test(v));
const onlyKeys = (o, keys) => Object.keys(o).every((k) => keys.includes(k));
const mapOf = (v, ok) => isObj(v) && Object.keys(v).length <= MAX_KEYS && Object.entries(v).every(([k, x]) => k.length <= 80 && ok(x));
// A General feat's own choices (featChoicesHTML): +1 ability, skill,
// expertise, spell, rituals, damage type, weapon.
const FEAT_OPT_KEYS = ['ability', 'skill', 'expertise', 'spell', 'spells', 'damage', 'weapon'];
const featOptsOk = (v) => isObj(v) && onlyKeys(v, FEAT_OPT_KEYS) &&
  Object.entries(v).every(([k, x]) => (k === 'spells' ? textList(x) : k === 'ability' ? abilityOrBlank(x) : isText(x)));
const NESTED = {
  speciesChoice: (v) => mapOf(v, isText),
  classChoice: (v) => mapOf(v, isText),
  subChoice: (v) => mapOf(v, isText),
  bgAssign: (v) => onlyKeys(v, ['two', 'one']) && Object.values(v).every(abilityOrBlank),
  skillPicks: (v) => mapOf(v, textList),
  expertise: (v) => mapOf(v, textList),
  // Magic Initiate, per spell list: { c: cantrips, s: spell, a: ability }.
  mi: (v) => mapOf(v, (e) => isObj(e) && onlyKeys(e, ['c', 's', 'a']) && textList(e.c) && isText(e.s) && abilityOrBlank(e.a)),
  // Eldritch Invocations: { n: name, t: target, c: cantrips, s: spells }.
  invocations: (v) => v.length <= 50 && v.every((e) => isObj(e) && onlyKeys(e, ['n', 't', 'c', 's']) &&
    isText(e.n) && (e.t === undefined || isText(e.t)) && textList(e.c) && textList(e.s)),
  featNoteFor: (v) => mapOf(v, isText) && Object.keys(v).every(isSlot),
};

// Object.prototype's own names (constructor, toString, __proto__...). The
// Forge looks names up in plain objects (D.FEATS[name], has(), add()), so one
// of these as a name, list entry, choice value or map key reaches a function
// or Object.prototype and throws on every party member's page. Refused
// anywhere in the sheet except the prose fields, also inside parentheses
// ("Magic Initiate (toString)"), whitespace ignored.
const PROTO_NAMES = new Set(Object.getOwnPropertyNames(Object.prototype));
const PROSE_FIELDS = ['name', 'pronouns', 'appearance', 'trait', 'ideal', 'bond', 'flaw', 'featNotes'];
const isProtoName = (text) => {
  const t = String(text).trim();
  if (PROTO_NAMES.has(t)) return true;
  for (const m of t.matchAll(/\(([^()]*)\)/g)) if (PROTO_NAMES.has(m[1].trim())) return true;
  return false;
};
function protoNameIn(v) {
  if (typeof v === 'string') return isProtoName(v);
  if (Array.isArray(v)) return v.some(protoNameIn);
  if (isObj(v)) return Object.keys(v).some((k) => isProtoName(k) || protoNameIn(v[k]));
  return false;
}

const HEADERS = {
  'content-type': 'application/json; charset=utf-8',
  'cache-control': 'no-store',
  'x-content-type-options': 'nosniff',
  'x-robots-tag': 'noindex, nofollow',
};

function json(data, status = 200, extra = {}) {
  return new Response(JSON.stringify(data), { status, headers: { ...HEADERS, ...extra } });
}
const fail = (status, error, extra = {}, more = {}) => json({ error, ...more }, status, extra);

const nowIso = () => new Date().toISOString();
const nowSec = () => Math.floor(Date.now() / 1000);

/* ---------- routing ---------- */

// Segments after "/api/forge", whichever mount the request came through.
function segments(url) {
  const path = new URL(url).pathname;
  const at = path.indexOf('/api/forge');
  if (at === -1) return null;
  const rest = path.slice(at + '/api/forge'.length);
  if (rest && !rest.startsWith('/')) return null;
  return rest.split('/').filter(Boolean);
}

function route(seg) {
  if (!seg) return null;
  if (seg.length === 1 && seg[0] === 'health') return { name: 'health', methods: ['GET'] };
  if (seg.length === 1 && seg[0] === 'party') return { name: 'party', methods: ['GET'] };
  if (seg.length === 1 && seg[0] === 'poll') return { name: 'poll', methods: ['GET'] };
  if (seg.length === 1 && seg[0] === 'initiative') return { name: 'initiative', methods: ['GET', 'POST'] };
  if (seg.length === 1 && seg[0] === 'magic') return { name: 'magic', methods: ['GET', 'POST'] };
  if (seg.length === 1 && seg[0] === 'changes') return { name: 'changes', methods: ['GET'] };
  if (seg[0] !== 'c' || !SLUG_RE.test(seg[1] || '')) return null;
  if (seg.length === 2) return { name: 'character', slug: seg[1], methods: ['GET'] };
  if (seg.length === 3 && seg[2] === 'live') return { name: 'live', slug: seg[1], methods: ['GET', 'POST'] };
  if (seg.length === 3 && seg[2] === 'sheet') return { name: 'sheet', slug: seg[1], methods: ['PUT'] };
  if (seg.length === 3 && seg[2] === 'inventory') return { name: 'inventory', slug: seg[1], methods: ['POST'] };
  if (seg.length === 3 && seg[2] === 'scores') return { name: 'scores', slug: seg[1], methods: ['POST'] };
  if (seg.length === 3 && seg[2] === 'spells') return { name: 'spells', slug: seg[1], methods: ['POST'] };
  if (seg.length === 3 && seg[2] === 'portrait') return { name: 'portrait', slug: seg[1], methods: ['GET', 'PUT', 'DELETE'] };
  if (seg.length === 4 && seg[2] === 'feat' && SLOT_RE.test(seg[3])) return { name: 'feat', slug: seg[1], slot: seg[3], methods: ['POST'] };
  if (seg.length === 3 && seg[2] === 'levelup') return { name: 'levelup', slug: seg[1], methods: ['GET'] };
  if (seg.length === 4 && seg[2] === 'levelup' && (seg[3] === 'progress' || SLOT_RE.test(seg[3]))) return { name: 'levelup-pick', slug: seg[1], slot: seg[3], methods: ['POST'] };
  if (seg.length === 5 && seg[2] === 'levelup' && (seg[3] === 'progress' || SLOT_RE.test(seg[3])) && seg[4] === 'decide') {
    return { name: 'levelup-decide', slug: seg[1], slot: seg[3], methods: ['POST'] };
  }
  return null;
}

/* ---------- hashing ---------- */

const enc = new TextEncoder();
async function sha256(text) {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(text)));
}

/* ---------- rate limits (D1, fixed window per hashed address) ---------- */

// An IPv6 address's /64 (the first four groups, written out in full), so a
// client cannot get fresh buckets by rotating through its own subnet.
export function addressBucket(ip) {
  if (!ip.includes(':')) return ip;
  const zone = ip.split('%')[0];
  const [head, tail = ''] = zone.split('::');
  const h = head ? head.split(':') : [];
  const t = tail ? tail.split(':') : [];
  if (t.length && t[t.length - 1].includes('.')) t.splice(-1, 1, '0', '0'); // embedded IPv4: two groups
  const groups = zone.includes('::') ? [...h, ...Array(Math.max(0, 8 - h.length - t.length)).fill('0'), ...t] : h;
  return groups.slice(0, 4).map((g) => (g || '0').toLowerCase().padStart(4, '0')).join(':') + '::/64';
}

async function clientKey(request) {
  const ip = request.headers.get('cf-connecting-ip') || 'none';
  const h = await sha256('forge-rl:' + addressBucket(ip));
  return [...h.slice(0, 12)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function hit(DB, bucket, who, windowSeconds) {
  const now = nowSec();
  const row = await DB.prepare(
    `INSERT INTO rate_limits (key, count, reset_at) VALUES (?1, 1, ?2)
     ON CONFLICT(key) DO UPDATE SET
       count = CASE WHEN rate_limits.reset_at <= ?3 THEN 1 ELSE rate_limits.count + 1 END,
       reset_at = CASE WHEN rate_limits.reset_at <= ?3 THEN ?2 ELSE rate_limits.reset_at END
     RETURNING count, reset_at`,
  ).bind(`${bucket}:${who}`, now + windowSeconds, now).first();
  if (Math.random() < 0.02) await DB.prepare('DELETE FROM rate_limits WHERE reset_at <= ?1').bind(now).run();
  return row;
}

const tooMany = (seconds) => fail(429, 'Too many requests from this connection. Try again later.', { 'retry-after': String(Math.max(1, seconds)) });

/* ---------- sheets and feat choices ---------- */

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

// A Forge v3 state as far as the server can check it without the engine; the
// page runs every stored sheet through its own parseImport()/hydrate() on load.
function sheetProblem(sheet) {
  if (!isObj(sheet)) return 'The sheet must be a Character Forge character.';
  if (sheet.v !== 3) return 'The sheet must be a Character Forge v3 state.';
  const level = Number(sheet.level);
  if (!Number.isInteger(level) || level < 1 || level > MAX_LEVEL) return `The level must be 1 to ${MAX_LEVEL}.`;
  if (level > 6 && !supports(sheet)) return 'This path supports levels 1 to 6.';
  if (typeof sheet.name !== 'string' || !sheet.name.trim() || sheet.name.length > 120) return 'The character needs a name.';
  const shapeProblem = sheetShapeProblem(sheet, level);
  if (shapeProblem) return shapeProblem;
  if (sheet.featNotes !== undefined) {
    if (!isObj(sheet.featNotes)) return 'featNotes must be an object.';
    for (const [slot, n] of Object.entries(sheet.featNotes)) {
      if (!isSlot(slot) || !isObj(n)) return 'featNotes holds an unknown slot.';
      const link = n.link ?? '', why = n.why ?? '';
      if (typeof link !== 'string' || link.length > 500 || (link && !/^https?:\/\//i.test(link))) return 'A feat link must be an http(s) address.';
      if (typeof why !== 'string' || why.length > 4000) return 'A feat note is too long.';
    }
  }
  return '';
}

const kindOf = (v) => (Array.isArray(v) ? 'array' : v === null ? 'null' : typeof v);
const intIn = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi;

// Every field the Forge hydrates has the type BLANK() gives it, and the
// fields the page writes into its markup as numbers hold only numbers.
function sheetShapeProblem(sheet, level) {
  for (const [k, val] of Object.entries(sheet)) {
    if (val === undefined) continue;
    if (!PROSE_FIELDS.includes(k) && protoNameIn(val)) return `The sheet field ${k} holds a name the Forge cannot use.`;
    let want = k === 'arcanum' ? 'array' : SHEET_SHAPE[k];
    if (!want && LATER_SLOT_FIELD_RE.test(k)) want = k.endsWith('FeatOpts') ? 'object' : 'string';
    if (!want && (k === 'featNotes' || k === 'featNoteFor' || k === 'scoreAdjust')) want = 'object';
    if (!want) return `The sheet has a field the Forge does not know (${k.slice(0, 40)}).`;
    if (kindOf(val) !== want) return `The sheet field ${k} must be ${want === 'array' ? 'a list' : want === 'object' ? 'an object' : want}.`;
    if (want === 'array' && val.length > 200) return `The sheet field ${k} is too long.`;
    if (want === 'string' && val.length > 8000) return `The sheet field ${k} is too long.`;
    if (want === 'array' && !NUMBER_ARRAYS.includes(k) && !NESTED[k]) {
      if (!val.every((x) => isText(x))) return `The sheet field ${k} holds an entry of the wrong kind.`;
    }
    if (k === 'scoreAdjust') {
      const p = scoreAdjustProblem(val);
      if (p) return p;
    }
    const nested = k.endsWith('FeatOpts') ? featOptsOk : NESTED[k];
    if (nested && !nested(val)) return `The sheet field ${k} holds a value the Forge does not use.`;
    const slotField = SLOT_FIELD_RE.exec(k);
    if (slotField) {
      const [, , part] = slotField;
      if (part === 'Mode' && val !== '' && !ASI_MODES.includes(val)) return `${k} is not a choice the Forge uses.`;
      if ((part === 'BumpA' || part === 'BumpB') && !abilityOrBlank(val)) return `${k} is not an ability.`;
      if (part === 'Feat') {
        const name = val.replace(/\s+/g, ' ').trim();
        if (name.length > MAX_FEAT_NAME) return `A feat name can be at most ${MAX_FEAT_NAME} characters.`;
        if (name && !featKey(name)) return 'A feat name needs at least one letter or digit.';
      }
    }
  }
  const rolls = sheet.rolls ?? [];
  if (rolls.length > 6 || !rolls.every((x) => intIn(x, 3, 18))) return 'Rolled scores must be up to six whole numbers from 3 to 18.';
  const hpRolls = sheet.hpRolls ?? [];
  if (hpRolls.length > level - 1 || !hpRolls.every((x) => intIn(x, 1, 12))) return `Hit point rolls must be up to ${level - 1} whole numbers from 1 to 12.`;
  for (const k of ['pointBuy', 'assign']) {
    if (sheet[k] === undefined) continue;
    for (const [a, x] of Object.entries(sheet[k])) {
      if (!ABILITIES.includes(a)) return `${k} holds an unknown ability.`;
      // pointBuy is a score; assign is an index into the six scores, as a number,
      // the select's text ("0".."5") or "" when unassigned.
      const ok = k === 'pointBuy' ? intIn(x, 3, 20) : x === '' || intIn(x, 0, 5) || /^[0-5]$/.test(x);
      if (!ok) return `${k}.${a} is not a value the Forge uses.`;
    }
  }
  // Lineage casting (Elf, Gnome, Tiefling) reads the ability it names.
  if (sheet.speciesAbility !== undefined && !abilityOrBlank(sheet.speciesAbility)) return 'speciesAbility is not an ability.';
  if (sheet.abilityMethod !== undefined && !ABILITY_METHODS.includes(sheet.abilityMethod)) return 'Unknown ability score method.';
  if (sheet.hpMode !== undefined && !HP_MODES.includes(sheet.hpMode)) return 'Unknown hit point method.';
  for (const k of ['cls', 'species', 'background']) {
    if (sheet[k] && !FORGE_LISTS[k].includes(sheet[k])) return `The Forge does not know that ${k === 'cls' ? 'class' : k}.`;
  }
  return '';
}

// The level a slot arrives at for this sheet's class, or null if never.
function slotLevel(sheet, slot) {
  if (slot === 'asi2') return CLASS_EXTRA_ASI[sheet.cls] || null;
  return IMPROVEMENT_SLOT_LEVELS[slot];
}

// A feat name as one key: whitespace and case folded, every Unicode letter,
// mark and digit kept, nothing cut. '' when it has none (see featSignature).
function featKey(name) {
  return String(name || '').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, '');
}

// The same value whatever order its keys or list entries came in, without
// blank entries, so only a real change counts as one.
function canonical(v) {
  if (Array.isArray(v)) return v.map(canonical).sort((a, b) => (JSON.stringify(a) < JSON.stringify(b) ? -1 : 1));
  if (isObj(v)) {
    const out = {};
    for (const k of Object.keys(v).sort()) {
      const x = canonical(v[k]);
      if (x === '' || x === null || x === undefined || (Array.isArray(x) && !x.length) || (isObj(x) && !Object.keys(x).length)) continue;
      out[k] = x;
    }
    return out;
  }
  return v;
}

// What the DM approves for a feat: the whole name (featKey) and every choice
// that comes with it: the slot's FeatOpts (ability, skill, spells...), the
// Magic Initiate entry for the list the name gives, and Skilled's picks. A
// change to any of them is a new choice; a missing part is the same as an
// empty one. A name with no letters or digits (refused on save) never
// matches, not even itself. The text is hashed (see signatureOf).
function featSignature(sheet, slot, name) {
  const key = featKey(name);
  if (!key) return 'feat-unkeyed:' + crypto.randomUUID();
  const own = (o, k) => (isObj(o) && Object.prototype.hasOwnProperty.call(o, k) ? o[k] : undefined);
  const list = name.startsWith('Magic Initiate') ? /\(([^)]+)\)/.exec(name) : null;
  const parts = {
    name: key,
    opts: sheet[slot + 'FeatOpts'],
    mi: list ? own(sheet.mi, list[1]) : undefined,
    skilled: own(sheet.skillPicks, 'skilled:' + slot),
  };
  return 'feat:' + JSON.stringify(canonical(parts));
}

// A signature as the DM sees and sends it: the SHA-256 of its text in hex,
// so a long choice (many long spell names) still fits a decision.
const SIGNATURE_RE = /^[0-9a-f]{64}$/;
async function signatureOf(text) {
  return [...(await sha256(text))].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// The improvement slots the sheet has reached and spent, with the choice and
// the note. Slots the Forge does not use, or above the sheet's level, are
// not choices.
async function featChoicesOf(sheet) {
  const notes = isObj(sheet.featNotes) ? sheet.featNotes : {};
  const level = Number(sheet.level);
  const out = [];
  for (const slot of Object.keys(IMPROVEMENT_SLOT_LEVELS)) {
    const at = slotLevel(sheet, slot);
    const mode = sheet[slot + 'Mode'];
    if (!at || at > level || !ASI_MODES.includes(mode)) continue;
    const a = String(sheet[slot + 'BumpA'] || ''), b = String(sheet[slot + 'BumpB'] || '');
    let kind, featName, signature;
    if (mode === 'feat') {
      featName = String(sheet[slot + 'Feat'] || '').replace(/\s+/g, ' ').trim();
      if (!featName) continue;
      kind = 'feat';
      signature = featSignature(sheet, slot, featName);
    } else if (mode === 'plus2') {
      if (!ABILITY_RE.test(a)) continue;
      kind = 'asi'; featName = `+2 ${a.toUpperCase()}`; signature = 'plus2:' + a;
    } else {
      if (!ABILITY_RE.test(a) || !ABILITY_RE.test(b)) continue;
      kind = 'asi'; featName = `+1 ${a.toUpperCase()}, +1 ${b.toUpperCase()}`; signature = 'plus1plus1:' + [a, b].sort().join(',');
    }
    const n = isObj(notes[slot]) ? notes[slot] : {};
    signature = await signatureOf(signature);
    out.push({ slot, level: at, kind, featName, signature, link: String(n.link || ''), why: String(n.why || '') });
  }
  return out.sort((x, y) => x.slot.localeCompare(y.slot));
}

// The stored sheet never carries a status: the server's feat_choices row does.
function storable(sheet) {
  const copy = structuredClone(sheet);
  copy.level = Number(copy.level);
  // featNoteFor is the feat step's record of the feat name the DM approved;
  // the server rebuilds it from feat_choices on every read.
  delete copy.featNoteFor;
  // The builder page each player is on is theirs, not the party's.
  delete copy.step;
  if (isObj(copy.featNotes)) {
    for (const n of Object.values(copy.featNotes)) n.status = 'pending';
  }
  return copy;
}

function featOut(r) {
  return {
    slot: r.slot, level: r.level, kind: r.kind, featName: r.feat_name, link: r.link, why: r.why,
    status: r.status, decidedAt: r.decided_at, updatedAt: r.updated_at,
    // The DM sends this back with a decision: it must still be the choice on the sheet.
    signature: r.signature,
  };
}

async function featRows(DB, characterId) {
  const { results } = await DB.prepare('SELECT * FROM feat_choices WHERE character_id = ?1 ORDER BY slot').bind(characterId).all();
  return results;
}

// What the page loads: the stored sheet with the server's status on each
// note. A note reads approved only while the sheet still holds the choice the
// DM approved (same signature), whatever the feat_choices row says.
async function withStatuses(sheet, rows) {
  delete sheet.featNoteFor;
  const onSheet = Object.fromEntries((await featChoicesOf(sheet)).map((c) => [c.slot, c.signature]));
  const anchors = {};
  for (const r of rows) {
    if (r.kind !== 'feat') continue;
    if (!isObj(sheet.featNotes)) sheet.featNotes = {};
    const n = isObj(sheet.featNotes[r.slot]) ? sheet.featNotes[r.slot] : (sheet.featNotes[r.slot] = { link: r.link, why: r.why });
    const approved = r.status === 'approved' && onSheet[r.slot] === r.signature;
    n.status = approved ? 'approved' : 'pending';
    if (approved) anchors[r.slot] = r.feat_name;
  }
  if (Object.keys(anchors).length) sheet.featNoteFor = anchors;
  return sheet;
}

async function readBody(request) {
  const declared = Number(request.headers.get('content-length') || 0);
  if (declared > LIMITS.maxBodyBytes) return { error: fail(413, 'Request too large.') };
  const raw = await request.text();
  if (enc.encode(raw).length > LIMITS.maxBodyBytes) return { error: fail(413, 'Request too large.') };
  try {
    return { body: JSON.parse(raw) };
  } catch {
    return { error: fail(400, 'Bad request body.') };
  }
}

/* ---------- handlers ---------- */

async function getParty(DB, role) {
  const { results } = await DB.prepare(
    `SELECT c.*,
            (SELECT COUNT(*) FROM feat_choices f WHERE f.character_id = c.id AND f.status = 'pending') AS pending
     FROM characters c ORDER BY c.name`,
  ).all();
  const characters = results.map((r) => {
    let s = {};
    try { s = JSON.parse(r.sheet_json); } catch { /* listed without details */ }
    return {
      slug: r.slug, name: r.name, level: Number(s.level) || null, cls: s.cls || '', subclass: s.subclass || '',
      sheetVersion: r.sheet_version, updatedAt: r.updated_at, pendingChoices: r.pending,
    };
  });
  const portraits = await portraitVersions(DB);
  for (const c of characters) c.portrait = portraits[c.slug] || null;
  // Level-up picks waiting for the DM, when migration 0004 is applied.
  try {
    const { results: lp } = await DB.prepare(
      `SELECT c.slug, COUNT(*) AS n FROM level_picks p JOIN characters c ON c.id = p.character_id WHERE p.status = 'pending' GROUP BY c.slug`,
    ).all();
    const n = Object.fromEntries(lp.map((x) => [x.slug, x.n]));
    for (const [i, c] of characters.entries()) {
      c.pendingLevelUps = (n[c.slug] || 0) + Number(JSON.parse(results[i].progress_pick || '{}').status === 'pending');
    }
  } catch (err) {
    if (!LEVELUP_MISSING_RE.test(String(err && err.message))) throw err;
  }
  return json({ role, characters });
}

async function getCharacter(DB, role, slug) {
  const row = await DB.prepare('SELECT * FROM characters WHERE slug = ?1').bind(slug).first();
  if (!row) return fail(404, 'No such character.');
  const rows = await featRows(DB, row.id);
  const sheet = await withStatuses(JSON.parse(row.sheet_json), rows);
  const portrait = (await portraitVersions(DB))[row.slug] || null;
  return json({ slug: row.slug, name: row.name, role, sheet, sheetVersion: row.sheet_version, updatedAt: row.updated_at, feats: rows.map(featOut), portrait });
}

async function putSheet(DB, role, slug, request) {
  const { body, error } = await readBody(request);
  if (error) return error;
  if (!isObj(body)) return fail(400, 'Bad request body.');
  if (!Number.isInteger(body.expectedVersion) || body.expectedVersion < 1) return fail(400, 'expectedVersion is required.');
  const problem = sheetProblem(body.sheet);
  if (problem) return fail(400, problem);

  const fresh = storable(body.sheet);
  if (enc.encode(JSON.stringify(fresh)).length > LIMITS.maxBodyBytes) return fail(413, 'Request too large.');
  // A loot or coin change can land between the read and the swap below;
  // then the save is checked again against the newer sheet (a few times).
  for (let attempt = 0; attempt < 3; attempt++) {
    const done = await saveSheetOnce(DB, role, slug, body, structuredClone(fresh));
    if (done) return done;
  }
  const now = await DB.prepare('SELECT sheet_version FROM characters WHERE slug = ?1').bind(slug).first();
  return fail(409, 'Someone saved this character after you opened it.', {}, { sheetVersion: now ? now.sheet_version : null });
}

// One try: a Response, or null when the compare-and-swap missed and the
// save should be checked again.
async function saveSheetOnce(DB, role, slug, body, sheet) {
  const at = nowIso();
  const cur = await DB.prepare('SELECT * FROM characters WHERE slug = ?1').bind(slug).first();
  if (!cur) return fail(404, 'No such character.');
  const id = cur.id, from = cur.sheet_version, version = from + 1;
  const stale = () => DB.prepare('SELECT sheet_version FROM characters WHERE id = ?1').bind(id).first()
    .then((now) => fail(409, 'Someone saved this character after you opened it.', {}, { sheetVersion: now.sheet_version }));
  // Loot and coin changes (POST inventory) bump the version too. A save
  // from an older copy still goes through when every version since that
  // copy changed nothing but the inventory, which the save keeps (below).
  if (!(await sameSheetSince(DB, cur, body.expectedVersion))) return stale();
  // The inventory is the server's: a save keeps the stored one (it has its
  // own size budget, so it never makes a save too large), and records that
  // the sheet itself changed at this version. So are the hub's score
  // adjustments: only the logged edit route (POST scores) changes them.
  let kept = {};
  try { kept = JSON.parse(cur.sheet_json); } catch { /* nothing to keep */ }
  if (isObj(kept) && isObj(kept.inventory)) sheet.inventory = { ...kept.inventory, base: version };
  const adjust = scoreAdjustIn(isObj(kept) ? kept.scoreAdjust : null);
  if (Object.keys(adjust).length) sheet.scoreAdjust = adjust; else delete sheet.scoreAdjust;
  const sheetJson = JSON.stringify(sheet);
  // Players spend improvements on the level-up screen, and the DM approves
  // them there; a save by a character (not the DM) may not change them. The compare-and-swap
  // below makes sure the stored sheet this was checked against is the one
  // the save replaces.
  if (role === 'party' && (await levelUpReady(DB))) {
    let stored = {};
    try { stored = JSON.parse(cur.sheet_json); } catch { /* every field reads as blank */ }
    if (cur.progress_pick != null && progressChanged(stored, sheet)) return fail(400, 'Use Level up to send your level and spell choices to the DM.');
    if (improvementFieldsChanged(stored, sheet)) {
      return fail(400, 'Ability Score Increases and feats are chosen with the Level up button on your sheet, and the DM approves them there. Press Reload to undo the change here.');
    }
  }

  // One batch, one transaction: the compare-and-swap on the version, the
  // history row and the feat_choices sync. Each later statement runs only if
  // this save's own update landed (same version, time and sheet), so a lost
  // race or a failure can never leave the sheet and its choices out of step.
  // Two saves of the same sheet at the same version in the same millisecond
  // both pass that check: the loser's history row is skipped (DO NOTHING),
  // its feat_choices writes repeat the winner's exactly, and it gets 409.
  const ours = 'EXISTS (SELECT 1 FROM characters WHERE id = ?1 AND sheet_version = ?2 AND updated_at = ?3 AND sheet_json = ?4)';
  const choices = await featChoicesOf(sheet);
  const results = await DB.batch([
    DB.prepare(
      `UPDATE characters SET sheet_json = ?1, name = ?2, sheet_version = sheet_version + 1, updated_at = ?3
       WHERE id = ?4 AND sheet_version = ?5 RETURNING sheet_version`,
    ).bind(sheetJson, sheet.name.trim(), at, id, from),
    DB.prepare(`INSERT INTO sheet_versions (character_id, version, sheet_json, saved_by, created_at)
      SELECT ?1, ?2, ?4, ?5, ?3 WHERE ${ours}
      ON CONFLICT(character_id, version) DO NOTHING`).bind(id, version, at, sheetJson, role),
    DB.prepare(`DELETE FROM feat_choices WHERE character_id = ?1 AND slot NOT IN (SELECT value FROM json_each(?5)) AND ${ours}`)
      .bind(id, version, at, sheetJson, JSON.stringify(choices.map((c) => c.slot))),
    ...choices.map((c) => DB.prepare(
      // A save keeps the DM's decision only while the choice is unchanged.
      `INSERT INTO feat_choices (character_id, slot, level, kind, feat_name, signature, link, why, status, decided_at, updated_at)
       SELECT ?1, ?5, ?6, ?7, ?8, ?9, ?10, ?11, 'pending', NULL, ?3 WHERE ${ours}
       ON CONFLICT(character_id, slot) DO UPDATE SET
         level = excluded.level, kind = excluded.kind, feat_name = excluded.feat_name,
         link = excluded.link, why = excluded.why,
         status = CASE WHEN feat_choices.signature = excluded.signature THEN feat_choices.status ELSE 'pending' END,
         decided_at = CASE WHEN feat_choices.signature = excluded.signature THEN feat_choices.decided_at ELSE NULL END,
         signature = excluded.signature, updated_at = excluded.updated_at`,
    ).bind(id, version, at, sheetJson, c.slot, c.level, c.kind, c.featName, c.signature, c.link, c.why)),
  ]);
  if (!(results[0].results || []).length) return null;
  return json({ slug, sheetVersion: version, updatedAt: at, feats: (await featRows(DB, id)).map(featOut) });
}

async function postFeat(DB, slug, slot, request) {
  const { body, error } = await readBody(request);
  if (error) return error;
  const status = isObj(body) ? body.status : undefined;
  if (!STATUSES.includes(status)) return fail(400, 'status must be pending, approved or rejected.');
  // The signature of the choice the DM was looking at: the decision applies
  // only while that is still the choice on the sheet.
  const signature = body.signature;
  if (typeof signature !== 'string' || !SIGNATURE_RE.test(signature)) {
    return fail(400, 'signature is required: reload the sheet and decide again.');
  }
  const where = 'character_id = (SELECT id FROM characters WHERE slug = ?1) AND slot = ?2';
  const row = await DB.prepare(
    `UPDATE feat_choices SET status = ?3, decided_at = ?4, updated_at = ?5 WHERE ${where} AND signature = ?6 RETURNING *`,
  ).bind(slug, slot, status, status === 'pending' ? null : nowIso(), nowIso(), signature).first();
  if (row) return json({ slug, feat: featOut(row) });
  const now = await DB.prepare(`SELECT * FROM feat_choices WHERE ${where}`).bind(slug, slot).first();
  if (!now) return fail(404, 'That character has no choice in this slot.');
  return fail(409, 'The player changed this choice after you opened it. Reload to see it, then decide again.', {}, { feat: featOut(now) });
}

/* ---------- level-up picks (migrations/0004_level_up.sql) ---------- */

// The campaign's rule: an Ability Score Increase or a feat comes only at
// levels 4, 8, 12, 16 and 19 (no class extras such as a Fighter's level 6).
export const LEVELUP_SLOTS = { asi: 4, asi8: 8, asi12: 12, asi16: 16, asi19: 19 };
const LEVELUP_MODES = ['plus2', 'plus1plus1', 'feat'];
const MAX_SCORE = 20;
const MAX_LINK = 500;
const IMPROVEMENT_PARTS = ['Mode', 'BumpA', 'BumpB', 'Feat'];

// The three abilities each background can raise (BACKGROUNDS in index.html;
// tests/forge-levelup.test.mjs checks they agree).
export const BG_ABILITIES = {
  Acolyte: ['int', 'wis', 'cha'], Artisan: ['str', 'dex', 'int'], Charlatan: ['dex', 'con', 'cha'], Criminal: ['dex', 'con', 'int'],
  Entertainer: ['str', 'dex', 'cha'], Farmer: ['str', 'con', 'wis'], Guard: ['str', 'int', 'wis'], Guide: ['dex', 'con', 'wis'],
  Hermit: ['con', 'wis', 'cha'], Merchant: ['con', 'int', 'cha'], Noble: ['str', 'int', 'cha'], Sage: ['con', 'int', 'wis'],
  Sailor: ['str', 'dex', 'wis'], Scribe: ['dex', 'int', 'wis'], Soldier: ['str', 'dex', 'con'], Wayfarer: ['dex', 'wis', 'cha'],
};
const STANDARD_ARRAY = [15, 14, 13, 12, 10, 8];

// Did a save change an improvement choice? Blank and missing are the same.
// A slot the new sheet reaches must hold what was stored. A slot it does not
// reach (a lower level, another class) may be left as stored or cleared (the
// Forge clears it on load), but never set to something new: otherwise a save
// at a lower level followed by one at the real level would slip a choice
// past the DM.
function improvementFieldsChanged(before, after) {
  const level = Number(after.level);
  return Object.keys(IMPROVEMENT_SLOT_LEVELS).some((slot) => {
    const at = slotLevel(after, slot);
    const reached = !!at && at <= level;
    return IMPROVEMENT_PARTS.some((p) => {
      const was = String(before[slot + p] ?? ''), now = String(after[slot + p] ?? '');
      return was !== now && (reached || now !== '');
    });
  });
}

// The six scores with every improvement on the sheet except skipSlot's: the
// Forge's baseScores + bgBonuses + asiIncreases (index.html), not capped, so
// the cap of 20 is checked on what the pick would make. A General feat's +1
// is counted whenever its options name an ability (the Forge also checks the
// feat allows it), so the server is never looser than the sheet.
export function scoresWithout(sheet, skipSlot) {
  const out = {};
  const method = sheet.abilityMethod;
  for (const a of ABILITIES) {
    if (method === 'pointbuy') { out[a] = Number(isObj(sheet.pointBuy) && sheet.pointBuy[a]) || 8; continue; }
    const pool = method === 'roll' ? (Array.isArray(sheet.rolls) ? sheet.rolls : []) : STANDARD_ARRAY;
    const idx = isObj(sheet.assign) ? sheet.assign[a] : '';
    const v = idx !== '' && idx != null ? pool[Number(idx)] : undefined;
    out[a] = Number.isInteger(v) ? v : 0;
  }
  const bg = BG_ABILITIES[sheet.background];
  if (bg) {
    if (sheet.bgMode === '1-1-1') bg.forEach((a) => { out[a] += 1; });
    else {
      const two = isObj(sheet.bgAssign) ? sheet.bgAssign.two : '', one = isObj(sheet.bgAssign) ? sheet.bgAssign.one : '';
      if (two && bg.includes(two)) out[two] += 2;
      if (one && bg.includes(one) && one !== two) out[one] += 1;
    }
  }
  const level = Number(sheet.level);
  for (const slot of Object.keys(IMPROVEMENT_SLOT_LEVELS)) {
    const at = slotLevel(sheet, slot);
    if (slot === skipSlot || !at || at > level) continue;
    const mode = sheet[slot + 'Mode'], a = sheet[slot + 'BumpA'], b = sheet[slot + 'BumpB'];
    if (mode === 'plus2' && ABILITIES.includes(a)) out[a] += 2;
    else if (mode === 'plus1plus1') {
      if (ABILITIES.includes(a)) out[a] += 1;
      if (ABILITIES.includes(b) && b !== a) out[b] += 1;
    } else if (mode === 'feat') {
      const opt = isObj(sheet[slot + 'FeatOpts']) ? sheet[slot + 'FeatOpts'].ability : '';
      if (ABILITIES.includes(opt)) out[opt] += 1;
    }
  }
  return out;
}

// The lock on improvements needs the level-up screen to pick them with: until
// migration 0004 is applied, party saves change them as before.
async function levelUpReady(DB) {
  try {
    await DB.prepare('SELECT 1 FROM level_picks LIMIT 1').first();
    return true;
  } catch (err) {
    if (LEVELUP_MISSING_RE.test(String(err && err.message))) return false;
    throw err;
  }
}

// Each improvement slot the sheet has reached: open until the DM has
// approved the choice the sheet holds. Approved means either the feat
// review approved this exact choice (feat_choices, same signature), or a
// level-up pick the DM approved still matches the sheet's slot fields. The
// second keeps a slot closed when the player only sets the feat's own
// options afterwards: those go to the DM through the feat review instead.
function pickOnSheet(sheet, slot, p) {
  return !!p && p.status === 'approved' &&
    String(sheet[slot + 'Mode'] ?? '') === p.mode &&
    String(sheet[slot + 'BumpA'] ?? '') === p.ability_a &&
    String(sheet[slot + 'BumpB'] ?? '') === p.ability_b &&
    featKey(sheet[slot + 'Feat']) === featKey(p.feat_name);
}
async function levelUpSlots(sheet, featRowsList, picks = []) {
  const level = Number(sheet.level);
  const onSheet = Object.fromEntries((await featChoicesOf(sheet)).map((c) => [c.slot, c]));
  return Object.entries(LEVELUP_SLOTS).filter(([, at]) => at <= level).map(([slot, at]) => {
    const c = onSheet[slot];
    const row = featRowsList.find((r) => r.slot === slot);
    // A DM rejection in the feat review reopens the level, whatever pick led to it.
    const approved = !(row && row.status === 'rejected') &&
      ((!!c && !!row && row.status === 'approved' && row.signature === c.signature) || pickOnSheet(sheet, slot, picks.find((p) => p.slot === slot)));
    return { slot, level: at, open: !approved, onSheet: c ? c.featName : '', onSheetApproved: approved };
  });
}

const pickLabel = (p) => (p.mode === 'feat' ? p.feat_name
  : p.mode === 'plus2' ? `+2 ${p.ability_a.toUpperCase()}` : `+1 ${p.ability_a.toUpperCase()}, +1 ${p.ability_b.toUpperCase()}`);
function pickOut(p) {
  if (!p) return null;
  return {
    slot: p.slot, level: p.level, mode: p.mode, a: p.ability_a, b: p.ability_b, featName: p.feat_name, link: p.link,
    label: pickLabel(p), status: p.status, rev: p.rev, createdAt: p.created_at, decidedAt: p.decided_at,
  };
}

// A pick as the client sent it, checked to the letter, or { error }.
function parsePick(body, scores) {
  if (!isObj(body)) return { error: 'Send { mode, a, b } or { mode: "feat", feat, link }.' };
  const mode = body.mode;
  if (!LEVELUP_MODES.includes(mode)) return { error: 'mode must be plus2, plus1plus1 or feat.' };
  const blank = (v) => v === undefined || v === '';
  if (mode === 'feat') {
    if (!onlyKeys(body, ['mode', 'feat', 'link'])) return { error: 'A feat pick is { mode, feat, link }.' };
    if (typeof body.feat !== 'string' || body.feat.length > 400) return { error: 'The feat needs a name.' };
    const name = body.feat.replace(/\s+/g, ' ').trim();
    if (!name || !featKey(name)) return { error: 'The feat needs a name with at least one letter or digit.' };
    if (name.length > MAX_FEAT_NAME) return { error: `A feat name can be at most ${MAX_FEAT_NAME} characters.` };
    if (isProtoName(name)) return { error: 'That feat name cannot be used.' };
    const link = body.link === undefined ? '' : body.link;
    if (typeof link !== 'string') return { error: 'The link must be text.' };
    const l = link.trim();
    if (l.length > MAX_LINK || (l && !/^https?:\/\/[^\s]+$/i.test(l))) return { error: `The link must be an http(s) address of at most ${MAX_LINK} characters.` };
    return { pick: { mode, a: '', b: '', feat: name, link: l } };
  }
  if (!onlyKeys(body, ['mode', 'a', 'b', 'feat', 'link']) || !blank(body.feat) || !blank(body.link)) {
    return { error: 'An Ability Score Increase is { mode, a, b }.' };
  }
  const a = body.a, b = mode === 'plus2' ? (body.b ?? '') : body.b;
  if (typeof a !== 'string' || !ABILITIES.includes(a)) return { error: 'Choose an ability.' };
  if (mode === 'plus2') {
    if (b !== '') return { error: '+2 goes to one ability.' };
    if (scores[a] + 2 > MAX_SCORE) return { error: `${a.toUpperCase()} would go above ${MAX_SCORE}.` };
    return { pick: { mode, a, b: '', feat: '', link: '' } };
  }
  if (typeof b !== 'string' || !ABILITIES.includes(b) || b === a) return { error: '+1 / +1 goes to two different abilities.' };
  for (const x of [a, b]) if (scores[x] + 1 > MAX_SCORE) return { error: `${x.toUpperCase()} would go above ${MAX_SCORE}.` };
  return { pick: { mode, a, b, feat: '', link: '' } };
}

const LEVELUP_MISSING_RE = /no such table:?\s*level_picks/i;
const levelUpNotSetUp = () => fail(503, 'Level-ups are not set up yet: the DM has to apply the level-up migration.');
async function levelUpGuard(run) {
  try {
    return await run();
  } catch (err) {
    if (LEVELUP_MISSING_RE.test(String(err && err.message))) {
      console.error('forge api: level_picks table missing (apply migrations/0004_level_up.sql)');
      return levelUpNotSetUp();
    }
    throw err;
  }
}

async function levelUpContext(DB, slug) {
  const row = await DB.prepare('SELECT * FROM characters WHERE slug = ?1').bind(slug).first();
  if (!row) return null;
  const sheet = JSON.parse(row.sheet_json);
  const [fr, picks] = await Promise.all([
    featRows(DB, row.id),
    DB.prepare('SELECT * FROM level_picks WHERE character_id = ?1').bind(row.id).all().then((x) => x.results),
  ]);
  return { row, sheet, featRowsList: fr, picks, slots: await levelUpSlots(sheet, fr, picks) };
}

async function getLevelUp(DB, role, slug) {
  const ctx = await levelUpContext(DB, slug);
  if (!ctx) return fail(404, 'No such character.');
  const { sheet, slots, picks } = ctx;
  const progress = ctx.row.progress_pick == null ? null : progressFor(sheet);
  const previous = JSON.parse(ctx.row.progress_pick || '{}');
  // Keep stale pending requests visible so the DM can reject them.
  const rejectedHere = previous.status === 'rejected' && previous.from === Number(sheet.level);
  const progressPick = previous.status === 'pending' || rejectedHere ? previous : null;
  const scores = {};
  for (const s of slots) scores[s.slot] = scoresWithout(sheet, s.slot);
  return json({
    slug, role, level: Number(sheet.level), sheetVersion: ctx.row.sheet_version, maxScore: MAX_SCORE,
    slots: slots.map((s) => ({ ...s, pick: pickOut(picks.find((p) => p.slot === s.slot)) })),
    scores, progress, progressPick,
  });
}

// One outstanding proposal per hero. The old JSON is also the compare-and-swap
// token, so a racing replacement or decision cannot overwrite a newer pick.
async function postProgress(DB, slug, decision, request) {
  const { body, error } = await readBody(request);
  if (error) return error;
  const ctx = await levelUpContext(DB, slug);
  if (!ctx) return fail(404, 'No such character.');
  const { row, sheet } = ctx;
  if (row.progress_pick == null) return fail(503, 'Progression needs migration 0005.');
  const old = JSON.parse(row.progress_pick);
  const stale = () => fail(409, 'The sheet or pick changed. Reload and check the choices again.');
  let pick, next;
  if (decision) {
    if (!isObj(body) || !['approved','rejected'].includes(body.status) || !Number.isSafeInteger(body.rev)) return fail(400, 'Choose a decision and revision.');
    if (old.status !== 'pending' || old.rev !== body.rev) return stale();
    pick = { ...old, status: body.status };
    if (body.status === 'approved') {
      next = applyProgress(sheet, old.choices);
      if (!next || sheet.cls !== old.cls || sheet.subclass !== old.subclass || sheet.level !== old.from) return stale();
    }
  } else {
    if (!isObj(body) || !applyProgress(sheet, body)) return fail(400, 'Choose exactly the available options for this level.');
    pick = { rev: (old.rev || 0) + 1, status: 'pending', choices: body, from: sheet.level, cls: sheet.cls, subclass: sheet.subclass };
  }
  const encoded = JSON.stringify(pick);
  if (!next) {
    const saved = await DB.prepare(`UPDATE characters SET progress_pick = ?1
      WHERE id = ?2 AND sheet_version = ?3 AND progress_pick = ?4 RETURNING id`)
      .bind(encoded, row.id, row.sheet_version, row.progress_pick).first();
    return saved ? json({ slug, pick }) : stale();
  }
  const { inventory, ...checked } = next;
  const problem = sheetProblem(checked);
  if (problem) return fail(409, problem);
  const version = row.sheet_version + 1, at = nowIso();
  if (inventory) inventory.base = version;
  const saved = JSON.stringify(storable(next));
  const [updated] = await DB.batch([
    DB.prepare(`UPDATE characters SET progress_pick = ?1, sheet_json = ?2, sheet_version = sheet_version + 1, updated_at = ?3
      WHERE id = ?4 AND sheet_version = ?5 AND progress_pick = ?6 RETURNING id`)
      .bind(encoded, saved, at, row.id, row.sheet_version, row.progress_pick),
    DB.prepare(`INSERT INTO sheet_versions (character_id, version, sheet_json, saved_by, created_at)
      SELECT id, sheet_version, sheet_json, 'dm', updated_at FROM characters
      WHERE id = ?1 AND sheet_version = ?2 AND progress_pick = ?3 AND updated_at = ?4
      ON CONFLICT(character_id, version) DO NOTHING`).bind(row.id, version, encoded, at)
  ]);
  return updated.results.length ? json({ slug, pick, sheetVersion: version }) : stale();
}

async function postLevelUpPick(DB, slug, slot, request) {
  if (!Object.prototype.hasOwnProperty.call(LEVELUP_SLOTS, slot)) {
    return fail(400, 'Ability Score Increases and feats come only at levels 4, 8, 12, 16 and 19.');
  }
  const { body, error } = await readBody(request);
  if (error) return error;
  const ctx = await levelUpContext(DB, slug);
  if (!ctx) return fail(404, 'No such character.');
  const s = ctx.slots.find((x) => x.slot === slot);
  if (!s) return fail(409, `This character has not reached level ${LEVELUP_SLOTS[slot]} yet.`);
  if (!s.open) return fail(409, 'The DM has already approved this level\'s choice.');
  const { pick, error: bad } = parsePick(body, scoresWithout(ctx.sheet, slot));
  if (bad) return fail(400, bad);
  const prev = ctx.picks.find((x) => x.slot === slot);
  const at = nowIso();
  // One row per slot: a new pick replaces a pending or rejected one and
  // goes back to pending. An approved row is replaced only when the slot is
  // open again (the DM changed the sheet since), which was checked above.
  const row = await DB.prepare(
    `INSERT INTO level_picks (character_id, slot, level, mode, ability_a, ability_b, feat_name, link, status, rev, created_at, decided_at)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, 'pending', 1, ?9, NULL)
     ON CONFLICT(character_id, slot) DO UPDATE SET
       level = excluded.level, mode = excluded.mode, ability_a = excluded.ability_a, ability_b = excluded.ability_b,
       feat_name = excluded.feat_name, link = excluded.link, status = 'pending', rev = level_picks.rev + 1,
       created_at = excluded.created_at, decided_at = NULL
     WHERE level_picks.rev = ?10 AND level_picks.status = ?11
     RETURNING *`,
  ).bind(ctx.row.id, slot, LEVELUP_SLOTS[slot], pick.mode, pick.a, pick.b, pick.feat, pick.link, at,
    prev ? prev.rev : -1, prev ? prev.status : '').first();
  // The row changed after it was read (a DM decision or another pick landed
  // in between): nothing is written.
  if (!row) return fail(409, 'This pick changed while you sent yours. Reload, then pick again.');
  return json({ slug, pick: pickOut(row) });
}

async function decideLevelUp(DB, slug, slot, request) {
  if (!Object.prototype.hasOwnProperty.call(LEVELUP_SLOTS, slot)) return fail(400, 'No such level-up slot.');
  const { body, error } = await readBody(request);
  if (error) return error;
  if (!isObj(body) || !['approved', 'rejected'].includes(body.status)) return fail(400, 'status must be approved or rejected.');
  if (!wholeIn(body.rev, 1, Number.MAX_SAFE_INTEGER)) return fail(400, 'rev is required: reload and decide again.');
  const ctx = await levelUpContext(DB, slug);
  if (!ctx) return fail(404, 'No such character.');
  const p = ctx.picks.find((x) => x.slot === slot);
  if (!p) return fail(404, 'There is no pick for this level.');
  const changed = () => fail(409, 'The player changed this pick after you opened it. Reload to see it, then decide again.', {}, { pick: pickOut(p) });
  if (p.rev !== body.rev || p.status !== 'pending') return changed();
  const at = nowIso();
  const pickWhere = 'character_id = ?1 AND slot = ?2 AND rev = ?3 AND status = \'pending\'';

  if (body.status === 'rejected') {
    const row = await DB.prepare(`UPDATE level_picks SET status = 'rejected', decided_at = ?4 WHERE ${pickWhere} RETURNING *`)
      .bind(ctx.row.id, slot, body.rev, at).first();
    return row ? json({ slug, pick: pickOut(row) }) : changed();
  }

  // Approve: check the pick again against the sheet as it is now, then write
  // it onto the sheet. Nothing is assigned the player did not pick.
  const s = ctx.slots.find((x) => x.slot === slot);
  if (!s || !s.open) return fail(409, 'This level\'s choice is no longer open on the sheet. Reload.');
  const recheck = parsePick(p.mode === 'feat' ? { mode: 'feat', feat: p.feat_name, link: p.link }
    : { mode: p.mode, a: p.ability_a, b: p.ability_b }, scoresWithout(ctx.sheet, slot));
  if (recheck.error) return fail(409, 'This pick no longer fits the sheet: ' + recheck.error);

  const sheet = structuredClone(ctx.sheet);
  sheet[slot + 'Mode'] = p.mode;
  sheet[slot + 'BumpA'] = p.ability_a;
  sheet[slot + 'BumpB'] = p.ability_b;
  sheet[slot + 'Feat'] = p.feat_name;
  sheet[slot + 'FeatOpts'] = {};
  if (!isObj(sheet.featNotes)) sheet.featNotes = {};
  // A note the player already wrote for this slot keeps its reason.
  const old = isObj(sheet.featNotes[slot]) ? sheet.featNotes[slot] : {};
  if (p.mode === 'feat') sheet.featNotes[slot] = { link: p.link, why: typeof old.why === 'string' ? old.why : '', status: 'pending' };
  else delete sheet.featNotes[slot];
  const { inventory: _inventory, ...checked } = sheet;
  const problem = sheetProblem(checked);
  if (problem) return fail(409, 'This pick cannot be written onto the sheet: ' + problem);
  const stored = storable(sheet);
  const id = ctx.row.id, from = ctx.row.sheet_version, version = from + 1;
  if (isObj(stored.inventory)) stored.inventory = { ...stored.inventory, base: version };
  const sheetJson = JSON.stringify(stored);
  const choices = await featChoicesOf(stored);
  const mine = choices.find((c) => c.slot === slot);
  if (!mine) return fail(409, 'This pick cannot be written onto the sheet.');

  // One batch, one transaction. The sheet update runs only while the sheet
  // is the version read above and the pick is the rev the DM decided on;
  // every later statement runs only if that update landed.
  const ours = 'EXISTS (SELECT 1 FROM characters WHERE id = ?1 AND sheet_version = ?2 AND updated_at = ?3 AND sheet_json = ?4)';
  const results = await DB.batch([
    DB.prepare(
      `UPDATE characters SET sheet_json = ?1, sheet_version = sheet_version + 1, updated_at = ?2
       WHERE id = ?3 AND sheet_version = ?4
         AND EXISTS (SELECT 1 FROM level_picks WHERE character_id = ?3 AND slot = ?5 AND rev = ?6 AND status = 'pending')
       RETURNING sheet_version`,
    ).bind(sheetJson, at, id, from, slot, body.rev),
    DB.prepare(`INSERT INTO sheet_versions (character_id, version, sheet_json, saved_by, created_at)
      SELECT ?1, ?2, ?4, 'dm', ?3 WHERE ${ours}
      ON CONFLICT(character_id, version) DO NOTHING`).bind(id, version, at, sheetJson),
    DB.prepare(`DELETE FROM feat_choices WHERE character_id = ?1 AND slot NOT IN (SELECT value FROM json_each(?5)) AND ${ours}`)
      .bind(id, version, at, sheetJson, JSON.stringify(choices.map((c) => c.slot))),
    ...choices.map((c) => DB.prepare(
      // This slot is approved by this decision; the others keep theirs while unchanged.
      `INSERT INTO feat_choices (character_id, slot, level, kind, feat_name, signature, link, why, status, decided_at, updated_at)
       SELECT ?1, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?3 WHERE ${ours}
       ON CONFLICT(character_id, slot) DO UPDATE SET
         level = excluded.level, kind = excluded.kind, feat_name = excluded.feat_name,
         link = excluded.link, why = excluded.why,
         status = CASE WHEN ?12 = 'approved' THEN 'approved' WHEN feat_choices.signature = excluded.signature THEN feat_choices.status ELSE 'pending' END,
         decided_at = CASE WHEN ?12 = 'approved' THEN ?3 WHEN feat_choices.signature = excluded.signature THEN feat_choices.decided_at ELSE NULL END,
         signature = excluded.signature, updated_at = excluded.updated_at`,
    ).bind(id, version, at, sheetJson, c.slot, c.level, c.kind, c.featName, c.signature, c.link, c.why,
      c.slot === slot ? 'approved' : 'pending', c.slot === slot ? at : null)),
    DB.prepare(`UPDATE level_picks SET status = 'approved', decided_at = ?3
      WHERE character_id = ?1 AND slot = ?5 AND rev = ?6 AND status = 'pending' AND ${ours} RETURNING *`)
      .bind(id, version, at, sheetJson, slot, body.rev),
  ]);
  if (!(results[0].results || []).length) {
    const now = await DB.prepare('SELECT * FROM level_picks WHERE character_id = ?1 AND slot = ?2').bind(id, slot).first();
    if (now && (now.rev !== body.rev || now.status !== 'pending')) return fail(409, 'The player changed this pick after you opened it. Reload to see it, then decide again.', {}, { pick: pickOut(now) });
    return fail(409, 'Someone saved this character while you decided. Reload, then decide again.');
  }
  const done = results[results.length - 1].results[0];
  return json({ slug, pick: pickOut(done), sheetVersion: version });
}

/* ---------- live play state (migrations/0002_live.sql) ---------- */

// Until migration 0002 is applied, the live routes say so instead of a 500,
// and the rest of party mode keeps working.
const LIVE_MISSING_RE = /no such table:?\s*live_state/i;
const liveNotSetUp = () => fail(503, 'Live state is not set up yet: the DM has to apply the live state migration.');
async function liveGuard(run) {
  try {
    return await run();
  } catch (err) {
    if (LIVE_MISSING_RE.test(String(err && err.message))) {
      console.error('forge api: live_state table missing (apply migrations/0002_live.sql)');
      return liveNotSetUp();
    }
    throw err;
  }
}

const LIVE_OPS = ['damage', 'heal', 'temp', 'slot_use', 'slot_restore', 'hitdie', 'short_rest', 'long_rest', 'death_save', 'death_clear'];
const SLOT_KEY_RE = /^([1-9]|pact)$/;
const LIVE_BOUNDS = { amount: 9999, maxHp: 999, temp: 999, slots: 4, dice: 20, conMin: -5, conMax: 10 };

const EMPTY_LIVE = Object.freeze({ hpDamage: 0, tempHp: 0, hitDiceUsed: 0, rev: 0, updatedAt: null });
function liveOut(r) {
  if (!r || r.rev === null || r.rev === undefined) {
    return { ...EMPTY_LIVE, slotsUsed: {}, deathSaves: { successes: 0, failures: 0 } };
  }
  let raw = {};
  try { raw = JSON.parse(r.slots_used); } catch { /* treated as nothing used */ }
  const slotsUsed = {};
  if (isObj(raw)) {
    for (const [k, n] of Object.entries(raw)) if (SLOT_KEY_RE.test(k) && Number.isInteger(n) && n > 0) slotsUsed[k] = n;
  }
  return {
    hpDamage: r.hp_damage, tempHp: r.temp_hp, slotsUsed, hitDiceUsed: r.hit_dice_used,
    deathSaves: { successes: r.death_successes, failures: r.death_failures }, rev: r.rev, updatedAt: r.updated_at,
  };
}

// The character with its live row (if any) and the party-wide clock, in one
// statement so they are one consistent read.
async function liveRow(DB, slug) {
  return DB.prepare(
    `SELECT c.id AS cid, c.slug, c.sheet_json, l.*, (SELECT COALESCE(MAX(rev), 0) FROM live_state) AS clock
     FROM characters c LEFT JOIN live_state l ON l.character_id = c.id WHERE c.slug = ?1`,
  ).bind(slug).first();
}

function sheetFacts(sheetJson) {
  let s = {};
  try { s = JSON.parse(sheetJson); } catch { /* no facts */ }
  const level = Number(s.level);
  return { level: Number.isInteger(level) && level > 0 ? level : 0, hitDie: HIT_DIE[s.cls] || null };
}

async function getLive(DB, slug) {
  const row = await liveRow(DB, slug);
  if (!row) return fail(404, 'No such character.');
  const { level, hitDie } = sheetFacts(row.sheet_json);
  return json({ slug, level, hitDie, hitDice: level, live: liveOut(row), clock: row.clock });
}

async function getPoll(DB, url) {
  const since = new URL(url).searchParams.get('since');
  if (!/^\d{1,15}$/.test(since || '')) return fail(400, 'since must be a whole number.');
  // Every character's row in one statement: the six sheet versions (so a
  // page can tell a newer sheet was saved) and the live rows newer than since.
  const { results } = await DB.prepare(
    `SELECT c.slug, c.sheet_version, l.*,
            CASE WHEN json_valid(c.sheet_json) THEN json_extract(c.sheet_json, '$.inventory.base') END AS edit_version
     FROM characters c LEFT JOIN live_state l ON l.character_id = c.id ORDER BY c.slug`,
  ).all();
  const from = Number(since);
  let clock = 0;
  const live = [];
  for (const r of results) {
    if (r.rev !== null && r.rev !== undefined) {
      clock = Math.max(clock, r.rev);
      if (r.rev > from) live.push({ slug: r.slug, ...liveOut(r) });
    }
  }
  // editVersion: the last version that changed the sheet itself (loot and
  // coin changes bump sheetVersion only), so a builder can ignore the rest.
  return json({
    clock, live,
    sheets: results.map((r) => ({
      slug: r.slug, sheetVersion: r.sheet_version,
      editVersion: Number.isInteger(r.edit_version) && r.edit_version <= r.sheet_version ? r.edit_version : r.sheet_version,
    })),
  });
}

const wholeIn = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi;

// The operation as SQL: SET clauses, an extra WHERE condition, its
// parameters (from ?4; ?1 = character, ?2 = time, ?3 = expectedRev) and the
// 409 message when the condition fails. Returns { error } for a bad request.
function liveOp(body, { level, hitDie }) {
  const op = body.op;
  if (!LIVE_OPS.includes(op)) return { error: 'op must be one of: ' + LIVE_OPS.join(', ') + '.' };
  const B = LIVE_BOUNDS;
  const needMaxHp = () => (wholeIn(body.maxHp, 1, B.maxHp) ? '' : `maxHp must be a whole number from 1 to ${B.maxHp}.`);
  const slotPath = () => (typeof body.level === 'string' && SLOT_KEY_RE.test(body.level) ? `$."${body.level}"` : '');
  const clearDeath = (heal) => `death_successes = CASE WHEN ${heal} > 0 THEN 0 ELSE death_successes END,
    death_failures = CASE WHEN ${heal} > 0 THEN 0 ELSE death_failures END`;

  // Spending hit dice: each heals its roll, or the die's fixed average
  // (die / 2 + 1, the Forge's own level-up average), plus Con, never below 0.
  const dice = (min) => {
    const count = body.count ?? 0;
    if (!wholeIn(count, min, B.dice)) return { error: `count must be a whole number from ${min} to ${B.dice}.` };
    if (!wholeIn(body.con, B.conMin, B.conMax)) return { error: `con must be a whole number from ${B.conMin} to ${B.conMax}.` };
    const m = needMaxHp();
    if (m) return { error: m };
    if (count && !hitDie) return { error: 'This sheet has no class, so it has no hit dice.' };
    const rolls = body.rolls;
    if (rolls !== undefined && !(Array.isArray(rolls) && rolls.length === count && rolls.every((x) => wholeIn(x, 1, hitDie || 1)))) {
      return { error: `rolls must be ${count} whole numbers from 1 to the hit die.` };
    }
    let heal = 0;
    for (let i = 0; i < count; i++) heal += Math.max(0, (rolls ? rolls[i] : hitDie / 2 + 1) + body.con);
    return { count, heal };
  };

  switch (op) {
    case 'damage':
    case 'heal': {
      if (!wholeIn(body.amount, 1, B.amount)) return { error: `amount must be a whole number from 1 to ${B.amount}.` };
      const m = needMaxHp();
      if (m) return { error: m };
      if (op === 'damage') {
        // Temp HP soaks damage first; HP stops at 0 (the rest is lost).
        return {
          set: `temp_hp = temp_hp - MIN(temp_hp, ?4),
                hp_damage = MIN(?5, MIN(hp_damage, ?5) + ?4 - MIN(temp_hp, ?4))`,
          params: [body.amount, body.maxHp],
        };
      }
      // Healing counts up from the current HP (never from below 0) to max,
      // and any HP above 0 resets the death saves.
      return { set: `hp_damage = MAX(0, MIN(hp_damage, ?5) - ?4), ${clearDeath('?4')}`, params: [body.amount, body.maxHp] };
    }
    case 'temp':
      // Temporary HP do not stack: the new value replaces the old one (0 clears).
      if (!wholeIn(body.amount, 0, B.temp)) return { error: `amount must be a whole number from 0 to ${B.temp}.` };
      return { set: 'temp_hp = ?4', params: [body.amount] };
    case 'slot_use': {
      const path = slotPath();
      if (!path) return { error: 'level must be 1 to 9, or "pact" for Pact Magic.' };
      if (!wholeIn(body.max, 0, B.slots)) return { error: `max must be a whole number from 0 to ${B.slots}.` };
      return {
        set: 'slots_used = json_set(slots_used, ?4, COALESCE(json_extract(slots_used, ?4), 0) + 1)',
        where: 'COALESCE(json_extract(slots_used, ?4), 0) < ?5',
        params: [path, body.max],
        refused: body.level === 'pact' ? 'No Pact Magic slot left.' : `No level ${body.level} slot left.`,
      };
    }
    case 'slot_restore': {
      const path = slotPath();
      if (!path) return { error: 'level must be 1 to 9, or "pact" for Pact Magic.' };
      return { set: 'slots_used = json_set(slots_used, ?4, MAX(0, COALESCE(json_extract(slots_used, ?4), 0) - 1))', params: [path] };
    }
    case 'hitdie':
    case 'short_rest': {
      const d = dice(op === 'hitdie' ? 1 : 0);
      if (d.error) return d;
      // A Short Rest also brings Warlock Pact Magic slots back.
      const pact = op === 'short_rest' ? `slots_used = json_remove(slots_used, '$.pact'),` : '';
      return {
        set: `${pact} hit_dice_used = hit_dice_used + ?4, hp_damage = MAX(0, MIN(hp_damage, ?6) - ?5), ${clearDeath('?5')}`,
        where: '(?4 = 0 OR hit_dice_used + ?4 <= ?7)',
        params: [d.count, d.heal, body.maxHp, level],
        refused: 'Not enough hit dice left.',
      };
    }
    case 'long_rest': {
      // 2024 rules: all lost HP, all spent hit dice and all slots come back;
      // temp HP end; death saves reset. A character needs at least 1 HP to
      // take one, so a Long Rest at 0 HP is refused and changes nothing.
      const m = needMaxHp();
      if (m) return { error: m };
      return {
        set: `hp_damage = 0, temp_hp = 0, slots_used = '{}', hit_dice_used = 0, death_successes = 0, death_failures = 0`,
        where: 'MIN(hp_damage, ?4) < ?4',
        params: [body.maxHp],
        refused: 'A Long Rest needs at least 1 HP. At 0 HP, heal first (a Short Rest or hit dice still work).',
      };
    }
    case 'death_save': {
      if (body.result !== 'success' && body.result !== 'failure') return { error: 'result must be success or failure.' };
      const s = body.result === 'success' ? 1 : 0;
      return { set: 'death_successes = MIN(3, death_successes + ?4), death_failures = MIN(3, death_failures + ?5)', params: [s, 1 - s] };
    }
    default: // death_clear
      return { set: 'death_successes = 0, death_failures = 0', params: [] };
  }
}

async function postLive(DB, slug, request) {
  const { body, error } = await readBody(request);
  if (error) return error;
  if (!isObj(body)) return fail(400, 'Bad request body.');
  const expected = body.expectedRev ?? null;
  if (expected !== null && !wholeIn(expected, 0, Number.MAX_SAFE_INTEGER)) return fail(400, 'expectedRev must be a whole number.');
  const row = await liveRow(DB, slug);
  if (!row) return fail(404, 'No such character.');
  const plan = liveOp(body, sheetFacts(row.sheet_json));
  if (plan.error) return fail(400, plan.error);

  // One batch: make sure the row exists, then one UPDATE that applies the
  // operation to whatever is stored now (so concurrent operations add up)
  // and takes the next party-wide rev.
  const id = row.cid;
  const [, upd] = await DB.batch([
    DB.prepare('INSERT INTO live_state (character_id) VALUES (?1) ON CONFLICT(character_id) DO NOTHING').bind(id),
    DB.prepare(
      `UPDATE live_state SET ${plan.set}, rev = (SELECT COALESCE(MAX(rev), 0) + 1 FROM live_state), updated_at = ?2
       WHERE character_id = ?1 AND (?3 IS NULL OR rev = ?3)${plan.where ? ' AND ' + plan.where : ''} RETURNING *`,
    ).bind(id, nowIso(), expected, ...plan.params),
  ]);
  const done = (upd.results || [])[0];
  if (done) return json({ slug, live: liveOut(done) });
  const now = liveOut(await DB.prepare('SELECT * FROM live_state WHERE character_id = ?1').bind(id).first());
  const stale = expected !== null && now.rev !== expected;
  return fail(409, stale ? 'Someone changed this character at the table after you loaded it.' : plan.refused || 'Not changed.', {}, { live: now });
}

/* ---------- inventory: loot, rewards and coin (the play-sheet hub) ---------- */

// Stored on the sheet as sheet.inventory, owned by the server like a feat's
// status: only POST /c/:slug/inventory writes it, a sheet save (PUT) can
// never set it and always carries the stored one over, and the builder's
// hydrate() drops it, so no builder save can wipe it. Every change bumps
// sheet_version (and writes history), so other pages pick it up from the
// poll like any save.
//   { items: [{ id, name, qty, note }], next, coins: null | { pp, gp, ep, sp, cp },
//     used: ['class:<item>' | 'bg:<item>'], log: [{ at, by, text, reason }] (newest first),
//     base: the last version that changed the sheet itself, not the inventory }
// coins stays null until the first coin change, which seeds it from the
// starting coin the page computes from the sheet (start, bounded to what a
// starting package can give, and logged). The inventory has its own size
// budget (INVENTORY_BYTES), apart from the sheet's.
export const INVENTORY_LIMITS = {
  items: 60, name: 60, note: 80, reason: 80, qty: 9999, used: 60, log: 30,
  coinOp: 99999, coinMax: 999999,
};
// The most coin a starting package and background give (Fighter C 155 GP + 50).
const START_MAX = { pp: 0, gp: 300, ep: 0, sp: 9, cp: 9 };
export const INVENTORY_BYTES = 32 * 1024;
export const DENOMS = ['pp', 'gp', 'ep', 'sp', 'cp'];
const ITEM_ID_RE = /^i\d{1,6}$/;
const PKG_ITEM_RE = /^(class|bg):(.+)$/s;
const CONTROL_RE = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/;
const INVENTORY_OPS = {
  item_add: ['op', 'name', 'qty', 'note', 'reason'],
  item_qty: ['op', 'id', 'delta', 'reason'],
  item_remove: ['op', 'id', 'expectedQty', 'reason'],
  coin: ['op', 'change', 'coins', 'start', 'reason'],
  pkg_used: ['op', 'item', 'used', 'reason'],
};

// One line of text: whitespace runs become one space, no control
// characters, at most max long, never an Object.prototype name.
function lineOf(v, max, label, required) {
  if (v === undefined || v === null || v === '') {
    return required ? { error: `${label} is required.` } : { value: '' };
  }
  if (typeof v !== 'string' || v.length > max * 4) return { error: `${label} must be text of at most ${max} characters.` };
  if (CONTROL_RE.test(v.replace(/[\t\n\r]/g, ' '))) return { error: `${label} holds a character that is not allowed.` };
  const t = v.replace(/\s+/g, ' ').trim();
  if (!t) return required ? { error: `${label} is required.` } : { value: '' };
  if (t.length > max) return { error: `${label} must be at most ${max} characters.` };
  if (isProtoName(t)) return { error: `${label} cannot be that name.` };
  return { value: t };
}
function coinsOf(v, max, label) {
  if (!isObj(v) || !onlyKeys(v, DENOMS)) return { error: `${label} must name only pp, gp, ep, sp and cp.` };
  const out = {};
  for (const d of DENOMS) {
    const n = v[d] ?? 0;
    const top = typeof max === 'number' ? max : max[d];
    if (!wholeIn(n, 0, top)) return { error: `${label}: ${d} must be a whole number from 0 to ${top}.` };
    out[d] = n;
  }
  return { value: out };
}
const coinText = (c) => DENOMS.filter((d) => c[d]).map((d) => `${c[d]} ${d.toUpperCase()}`).join(', ');

// The request, checked: unknown ops and keys, wrong types, lengths and
// bounds are refused before anything is read.
export function parseInventoryOp(body) {
  if (!isObj(body) || typeof body.op !== 'string' || !Object.prototype.hasOwnProperty.call(INVENTORY_OPS, body.op)) {
    return { error: 'Unknown inventory change.' };
  }
  if (!onlyKeys(body, INVENTORY_OPS[body.op])) return { error: 'The request has a field this change does not use.' };
  const L = INVENTORY_LIMITS;
  const reason = lineOf(body.reason, L.reason, 'The reason', false);
  if (reason.error) return reason;
  const op = { op: body.op, reason: reason.value };
  if (body.op === 'item_add') {
    const name = lineOf(body.name, L.name, 'The item name', true);
    if (name.error) return name;
    const note = lineOf(body.note, L.note, 'The note', false);
    if (note.error) return note;
    const qty = body.qty === undefined ? 1 : body.qty;
    if (!wholeIn(qty, 1, L.qty)) return { error: `Quantity must be a whole number from 1 to ${L.qty}.` };
    return { op: { ...op, name: name.value, note: note.value, qty } };
  }
  if (body.op === 'item_qty' || body.op === 'item_remove') {
    if (typeof body.id !== 'string' || !ITEM_ID_RE.test(body.id)) return { error: 'Unknown item.' };
    // A change by (not to) a number, so two players' changes add up; a
    // removal names the quantity the player saw.
    if (body.op === 'item_qty') {
      if (!wholeIn(body.delta, -L.qty, L.qty) || body.delta === 0) return { error: `delta must be a whole number from -${L.qty} to ${L.qty}, not 0.` };
      return { op: { ...op, id: body.id, delta: body.delta } };
    }
    if (!wholeIn(body.expectedQty, 1, L.qty)) return { error: 'expectedQty must be the quantity shown.' };
    return { op: { ...op, id: body.id, expectedQty: body.expectedQty } };
  }
  if (body.op === 'coin') {
    if (body.change !== 'add' && body.change !== 'spend') return { error: 'change must be add or spend.' };
    const coins = coinsOf(body.coins, L.coinOp, 'Coins');
    if (coins.error) return coins;
    if (!DENOMS.some((d) => coins.value[d] > 0)) return { error: 'Give an amount of at least 1.' };
    let start = null;
    if (body.start !== undefined) {
      const s = coinsOf(body.start, START_MAX, 'Starting coin');
      if (s.error) return s;
      start = s.value;
    }
    return { op: { ...op, change: body.change, coins: coins.value, start } };
  }
  // pkg_used
  const m = typeof body.item === 'string' ? PKG_ITEM_RE.exec(body.item) : null;
  if (!m) return { error: 'Unknown starting gear item.' };
  const item = lineOf(m[2], 120, 'The starting gear item', true);
  if (item.error) return item;
  if (typeof body.used !== 'boolean') return { error: 'used must be true or false.' };
  return { op: { ...op, item: `${m[1]}:${item.value}`, used: body.used } };
}

// The stored inventory, defensively: anything malformed reads as empty.
export function inventoryIn(v) {
  const inv = { items: [], next: 1, coins: null, used: [], log: [] };
  if (!isObj(v)) return inv;
  if (Array.isArray(v.items)) {
    inv.items = v.items.filter((x) => isObj(x) && typeof x.id === 'string' && ITEM_ID_RE.test(x.id) &&
      typeof x.name === 'string' && wholeIn(x.qty, 1, INVENTORY_LIMITS.qty) && (x.note === undefined || typeof x.note === 'string'))
      .slice(0, INVENTORY_LIMITS.items).map((x) => ({ id: x.id, name: x.name, qty: x.qty, note: x.note || '', ...(x.bankId ? { bankId: x.bankId } : {}), ...(x.magic === true ? { magic: true } : {}) }));
  }
  if (wholeIn(v.next, 1, 999999)) inv.next = v.next;
  if (wholeIn(v.base, 1, Number.MAX_SAFE_INTEGER)) inv.base = v.base;
  for (const x of inv.items) inv.next = Math.max(inv.next, Number(x.id.slice(1)) + 1);
  if (v.coins !== null && v.coins !== undefined) {
    const c = coinsOf(v.coins, INVENTORY_LIMITS.coinMax, 'coins');
    if (!c.error) inv.coins = c.value;
  }
  if (Array.isArray(v.used)) inv.used = v.used.filter((x) => typeof x === 'string' && PKG_ITEM_RE.test(x)).slice(0, INVENTORY_LIMITS.used);
  if (Array.isArray(v.log)) {
    inv.log = v.log.filter((x) => isObj(x) && typeof x.at === 'string' && typeof x.by === 'string' && typeof x.text === 'string')
      .slice(0, INVENTORY_LIMITS.log).map((x) => ({ at: x.at, by: x.by, text: x.text, reason: typeof x.reason === 'string' ? x.reason : '' }));
  }
  return inv;
}

const sameName = (a, b) => a.toLowerCase() === b.toLowerCase();
const pkgLabel = (key) => key.replace(/^class:/, '').replace(/^bg:/, '') + (key.startsWith('class:') ? ' (class gear)' : ' (background gear)');

// Applies one checked change to a copy. { inv } or { error, status }.
export function applyInventoryOp(stored, op, by, at, customNames = new Set()) {
  const inv = structuredClone(stored), L = INVENTORY_LIMITS;
  let text, itemId = op.id;
  if (op.op === 'item_add') {
    const magic = op.bankId ? op.magic : isMagicName(op.name, customNames);
    const same = inv.items.find((x) => op.bankId
      ? x.bankId === op.bankId && x.name === op.name && x.note === op.note
      : !x.bankId && sameName(x.name, op.name));
    if (by !== 'dm' && (magic || same?.magic)) return { error: 'Only the DM can grant magic items.', status: 403 };
    itemId = same?.id || 'i' + inv.next;
    if (same) {
      if (same.qty + op.qty > L.qty) return { error: `${same.name} would go past ${L.qty}.`, status: 409 };
      same.qty += op.qty;
      if (magic) same.magic = true;
      if (op.note && !same.note) same.note = op.note;
    } else {
      if (inv.items.length >= L.items) return { error: `The pack is full: at most ${L.items} added items. Remove one first.`, status: 409 };
      inv.items.push({ id: itemId, name: op.name, qty: op.qty, note: op.note,
        ...(op.bankId ? { bankId: op.bankId } : {}), ...(magic ? { magic: true } : {}) });
      inv.next += 1;
    }
    text = `Added ${op.qty} ${op.name}`;
  } else if (op.op === 'item_qty' || op.op === 'item_remove') {
    const i = inv.items.findIndex((x) => x.id === op.id);
    if (i === -1) return { error: 'That item is no longer in the pack. Reload.', status: 409 };
    const it = inv.items[i];
    if (by !== 'dm' && (it.magic || isMagicName(it.name, customNames))) {
      return { error: 'Only the DM can change magic items.', status: 403 };
    }
    if (op.op === 'item_remove') {
      if (it.qty !== op.expectedQty) return { error: `${it.name} changed to ${it.qty} since you looked. Check it, then remove it again.`, status: 409 };
      inv.items.splice(i, 1);
      text = `Removed ${it.qty} ${it.name}`;
    } else {
      const next = it.qty + op.delta;
      if (next < 1) return { error: `${it.name} would drop below 1. Remove it instead.`, status: 409 };
      if (next > L.qty) return { error: `${it.name} would go past ${L.qty}.`, status: 409 };
      text = `${it.name}: ${it.qty} to ${next}`;
      it.qty = next;
    }
  } else if (op.op === 'coin') {
    let seeded = '';
    if (!inv.coins) {
      if (!op.start) return { error: 'The first coin change needs the starting coin.', status: 400 };
      inv.coins = { ...op.start };
      seeded = ` (purse started at ${coinText(op.start) || '0 GP'})`;
    }
    for (const d of DENOMS) {
      const next = inv.coins[d] + (op.change === 'add' ? op.coins[d] : -op.coins[d]);
      if (next < 0) return { error: `Not enough ${d.toUpperCase()}: there ${inv.coins[d] === 1 ? 'is' : 'are'} ${inv.coins[d]}.`, status: 409 };
      if (next > L.coinMax) return { error: `${d.toUpperCase()} would go past ${L.coinMax}.`, status: 409 };
    }
    for (const d of DENOMS) inv.coins[d] += op.change === 'add' ? op.coins[d] : -op.coins[d];
    text = `${op.change === 'add' ? 'Added' : 'Spent'} ${coinText(op.coins)}${seeded}`;
  } else {
    const has = inv.used.includes(op.item);
    if (has === op.used) return { error: 'Not changed.', status: 409 };
    if (op.used) {
      if (inv.used.length >= L.used) return { error: `At most ${L.used} starting items can be marked used up.`, status: 409 };
      inv.used.push(op.item);
    } else inv.used = inv.used.filter((x) => x !== op.item);
    text = `${op.used ? 'Used up' : 'Back in the pack'}: ${pkgLabel(op.item)}`;
  }
  inv.log.unshift({ at, by, text: text.slice(0, 200), reason: op.reason });
  inv.log = inv.log.slice(0, L.log);
  return { inv, itemId };
}

const MAGIC_LIMIT = 200;
// Compare compact keys so punctuation or invisible separators cannot disguise
// a name. Keep the plus sign, which distinguishes a bonus from a quantity.
const magicName = name => name.normalize('NFKC').toLowerCase()
  .replace(/[\p{Default_Ignorable_Code_Point}\p{Cf}\p{P}\s]/gu, '');
const reservedNames = new Set(catalog.filter(x => x.category === 'magic').map(x => magicName(x.name)));
const mundaneNames = new Set(catalog.filter(x => x.category !== 'magic').map(x => magicName(x.name)));
const bonusItems = new Set([
  ...catalog.filter(x => x.category === 'weapon' || x.category === 'armor').map(x => magicName(x.name)),
  'weapon', 'armor', 'ammunition', 'arrow', 'arrows', 'bolt', 'bolts', 'crossbowbolt', 'crossbowbolts',
  'bullet', 'bullets', 'slingbullet', 'slingbullets', 'needle', 'needles', 'blowgunneedle', 'blowgunneedles',
  'wandofthewarmage',
]);

function isMagicName(name, customNames) {
  const key = magicName(name);
  if (reservedNames.has(key) || customNames.has(key)) return true;
  if (/^(?:potions?of|spellscroll|iounstone|beltof|figurineof)/.test(key)) return true;
  const bonus = key.match(/^(?:\+[123](.+)|(.+)\+[123])$/);
  return !!bonus && bonusItems.has(bonus[1] || bonus[2]);
}

export function inventoryNote(stats) {
  // The pack counts UTF-16 units. Never split a supplementary character.
  return stats.slice(0, INVENTORY_LIMITS.note).replace(/[\uD800-\uDBFF]$/, '');
}

const rarities = ['Common', 'Uncommon', 'Rare', 'Very Rare', 'Legendary', 'Artifact'];
const customId = (id) => typeof id === 'string' && /^dm-[a-f0-9-]{36}$/.test(id);

async function magicItems(DB, request) {
  if (request.method === 'GET') {
    const { results } = await DB.prepare('SELECT definition, revision FROM magic_items ORDER BY rowid DESC LIMIT ?')
      .bind(MAGIC_LIMIT).all();
    return json({ items: results.map(row => ({ ...JSON.parse(row.definition), revision: row.revision })) });
  }
  const { body, error } = await readBody(request);
  if (error) return error;
  if (!isObj(body) || ('id' in body && !customId(body.id))) return fail(400, 'Invalid magic item.');
  const revision = body.revision;
  if ('revision' in body && (!body.id || !wholeIn(revision, 1, Number.MAX_SAFE_INTEGER))) {
    return fail(400, 'Invalid revision.');
  }
  delete body.revision;
  const remove = body.remove === true;
  const id = body.id || 'dm-' + crypto.randomUUID();
  const fields = { name: 60, who: 80, description: 400, properties: 160 };
  if (remove) {
    if (!body.id || !onlyKeys(body, ['id', 'remove'])) return fail(400, 'Invalid deletion.');
  } else {
    if (!onlyKeys(body, ['id', 'rarity', 'attunement', ...Object.keys(fields)]) ||
        !rarities.includes(body.rarity) || typeof body.attunement !== 'boolean' ||
        (!body.attunement && body.who)) return fail(400, 'Check rarity and attunement.');
    for (const [key, max] of Object.entries(fields)) {
      const value = body[key] === undefined ? '' : body[key];
      if (typeof value !== 'string' || value.length > max || CONTROL_RE.test(value) || /[<>\uD800-\uDFFF]/u.test(value) ||
          (!value.trim() && ['name', 'description'].includes(key))) return fail(400, 'Check ' + key + ' (plain text, max ' + max + ').');
      body[key] = value.trim();
    }
    const key = magicName(body.name);
    if (!key) return fail(400, 'Choose a name with visible characters.');
    if (mundaneNames.has(key)) return fail(400, 'That name belongs to a mundane catalog item. Choose another name.');
  }
  const old = body.id && await DB.prepare('SELECT definition, revision FROM magic_items WHERE id = ?').bind(id).first();
  if (body.id && !old) return fail(404, 'Item no longer exists.');
  if (revision !== undefined && revision !== old.revision) return fail(409, 'Item changed. Reload.');
  const next = remove ? '' : JSON.stringify({ ...body, id });
  if (next.length > 2000) return fail(400, 'Magic item is too large.');

  // Check the same precondition for both statements in one D1 transaction.
  // Logging first also lets a delete prove the exact definition still exists.
  const match = 'id = ?1 AND revision = ?2 AND definition = ?3';
  const room = '(SELECT COUNT(*) FROM magic_items) < ?1';
  const ours = old ? `EXISTS (SELECT 1 FROM magic_items WHERE ${match})` : room;
  const args = old ? [id, old.revision, old.definition] : [MAGIC_LIMIT];
  const note = remove ? 'Deleted ' + JSON.parse(old.definition).name : (old ? 'Edited ' : 'Created ') + body.name;
  const mutation = remove ? DB.prepare(`DELETE FROM magic_items WHERE ${match}`).bind(...args)
    : old ? DB.prepare(`UPDATE magic_items SET definition = ?4, revision = revision + 1 WHERE ${match}`).bind(...args, next)
      : DB.prepare(`INSERT INTO magic_items (id, definition) SELECT ?2, ?3 WHERE ${room}`).bind(...args, id, next);
  const [, result] = await DB.batch([
    DB.prepare(`WITH eligible AS (SELECT 1 WHERE ${ours})
      INSERT INTO change_log (actor, field, old_value, new_value, note, created_at)
      SELECT 'dm', 'magic', ?, ?, ?, ? FROM eligible`)
      .bind(...args, old?.definition || '', next, note, nowIso()),
    mutation,
  ]);
  if (!result.meta.changes) return fail(409, old ? 'Item changed. Reload.' : 'The magic library is full.');
  return json({ id, revision: (old?.revision || 0) + 1 });
}

async function bankAdd(DB, role, body) {
  if (!onlyKeys(body, ['op', 'id', 'qty']) || typeof body.id !== 'string' || !wholeIn(body.qty, 1, INVENTORY_LIMITS.qty)) {
    return { error: 'Choose an item and quantity.' };
  }
  let item = catalog.find(x => x.id === body.id);
  if (customId(body.id)) {
    if (role !== 'dm') return { status: 403, error: 'Only the DM can grant magic items.' };
    const row = await DB.prepare('SELECT definition FROM magic_items WHERE id = ?').bind(body.id).first();
    if (row) {
      const x = JSON.parse(row.definition);
      item = { ...x, category: 'magic', stats: [x.rarity, x.attunement && ('Attunement ' + x.who), x.description, x.properties].filter(Boolean).join(' · ') };
    }
  }
  if (!item) return { error: 'Unknown item.' };
  const magic = item.category === 'magic';
  if (magic && role !== 'dm') return { status: 403, error: 'Only the DM can grant magic items.' };
  return { op: { op: 'item_add', bankId: item.id, magic, name: item.name, qty: body.qty, note: inventoryNote(item.stats), reason: '' } };
}

async function postInventory(DB, role, actor, slug, request) {
  const { body, error } = await readBody(request);
  if (error) return error;
  const bank = body?.op === 'bank_add';
  const parsed = bank ? await bankAdd(DB, role, body) : parseInventoryOp(body);
  if (parsed.error) return fail(parsed.status || 400, parsed.error);
  // Probe once per item request so a live rollout never disables legacy loot.
  const audit = parsed.op.op.startsWith('item_') &&
    await DB.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'magic_items'").first();
  if (bank && !audit) return fail(503, 'Item bank needs migration 0007.');
  const customNames = new Set();
  if (audit && !bank && (parsed.op.op === 'item_add' || role !== 'dm')) {
    // SQLite lower() only handles ASCII. Use the same Unicode keys as the catalog.
    const { results } = await DB.prepare("SELECT json_extract(definition, '$.name') AS name FROM magic_items").all();
    for (const row of results) customNames.add(magicName(row.name));
  }
  const by = role === 'dm' ? 'dm' : actor;
  // Read, apply, compare-and-swap on sheet_version. A save or another change
  // in between makes the swap miss; the change is then applied again to the
  // newer sheet, so two players' loot adds up and nothing is lost.
  for (let attempt = 0; attempt < 4; attempt++) {
    const cur = await DB.prepare('SELECT id, sheet_version, sheet_json FROM characters WHERE slug = ?1').bind(slug).first();
    if (!cur) return fail(404, 'No such character.');
    let sheet;
    try { sheet = JSON.parse(cur.sheet_json); } catch { return fail(409, 'This sheet cannot be read. Ask the DM to restore an earlier version.'); }
    if (!isObj(sheet)) return fail(409, 'This sheet cannot be read. Ask the DM to restore an earlier version.');
    const before = inventoryIn(sheet.inventory);
    const at = nowIso();
    const done = applyInventoryOp(before, parsed.op, by, at, customNames);
    if (done.error) return fail(done.status, done.error, {}, { inventory: before, sheetVersion: cur.sheet_version });
    // The sheet itself last changed at base: an inventory change keeps it.
    done.inv.base = before.base || cur.sheet_version;
    // Only growth is refused past the budget, so removing always works.
    const size = enc.encode(JSON.stringify(done.inv)).length;
    if (size > INVENTORY_BYTES && size > enc.encode(JSON.stringify(before)).length) {
      return fail(409, 'The pack has no room for more. Remove something first.', {}, { inventory: before, sheetVersion: cur.sheet_version });
    }
    sheet.inventory = done.inv;
    const sheetJson = JSON.stringify(sheet);
    const version = cur.sheet_version + 1;
    const ours = 'EXISTS (SELECT 1 FROM characters WHERE id = ?1 AND sheet_version = ?2 AND updated_at = ?3 AND sheet_json = ?4)';
    const quantity = pack => String(pack.items.find(item => item.id === done.itemId)?.qty ?? 0);
    const [upd] = await DB.batch([
      DB.prepare(`UPDATE characters SET sheet_json = ?1, sheet_version = sheet_version + 1, updated_at = ?2
        WHERE id = ?3 AND sheet_version = ?4 RETURNING sheet_version`).bind(sheetJson, at, cur.id, cur.sheet_version),
      ...(audit ? [
        DB.prepare(`INSERT INTO change_log (character_id, actor, field, old_value, new_value, note, created_at)
          SELECT ?1, ?5, 'inventory', ?6, ?7, ?8, ?3 WHERE ${ours}`)
          .bind(cur.id, version, at, sheetJson, by, quantity(before), quantity(done.inv), done.inv.log[0].text),
      ] : []),
      DB.prepare(`INSERT INTO sheet_versions (character_id, version, sheet_json, saved_by, created_at)
        SELECT ?1, ?2, ?4, ?5, ?3 WHERE ${ours}
        ON CONFLICT(character_id, version) DO NOTHING`).bind(cur.id, version, at, sheetJson, role),
    ]);
    if ((upd.results || []).length) return json({ slug, sheetVersion: version, inventory: done.inv });
  }
  return fail(409, 'This sheet kept changing. Try again.');
}

// Is the stored sheet (cur) the one the client loaded at expectedVersion, or
// has every version since changed only the inventory?
async function sameSheetSince(DB, cur, expectedVersion) {
  if (cur.sheet_version === expectedVersion) return true;
  if (expectedVersion > cur.sheet_version) return false;
  const then = await DB.prepare('SELECT sheet_json FROM sheet_versions WHERE character_id = ?1 AND version = ?2')
    .bind(cur.id, expectedVersion).first();
  const was = then && withoutInventory(then.sheet_json);
  return !!was && was === withoutInventory(cur.sheet_json);
}

// The stored sheet as JSON text without its inventory, to tell whether
// anything but loot and coin changed between two versions.
function withoutInventory(sheetJson) {
  try {
    const s = JSON.parse(sheetJson);
    if (isObj(s)) delete s.inventory;
    return JSON.stringify(s);
  } catch { return null; }
}

/* ---------- player edits: scores, spells, portrait (migrations/0006_player_edits.sql) ---------- */

// Until migration 0006 is applied the edit routes say so, and no sheet
// changes: the change_log insert is in the same batch as the change, so a
// missing table rolls the whole edit back.
// Also a portraits table from an earlier draft of 0006, without the image column.
const EDITS_MISSING_RE = /no such table:?\s*(change_log|portraits)|no such column:?\s*(p\.)?image|table portraits has no column named image/i;
async function editsGuard(run) {
  try {
    return await run();
  } catch (err) {
    if (/no such table:?\s*magic_items\b/i.test(String(err))) {
      console.error('forge api: missing item bank migration', err);
      return fail(503, 'Item bank needs migration 0007.');
    }
    if (EDITS_MISSING_RE.test(String(err && err.message))) {
      console.error('forge api: change_log/portraits table missing (apply migrations/0006_player_edits.sql)');
      return fail(503, 'Player edits are not set up yet: the DM has to apply the player edits migration.');
    }
    throw err;
  }
}

const actorOf = (role, actor) => (role === 'dm' ? 'dm' : actor);
const PORTRAIT_VERSION_LEN = 16;
const portraitVersion = (row) => (row ? String(row.sha256).slice(0, PORTRAIT_VERSION_LEN) : null);

// Portrait versions per slug, for the roster and the sheet; {} until 0006.
async function portraitVersions(DB) {
  try {
    const { results } = await DB.prepare('SELECT c.slug, p.sha256 FROM portraits p JOIN characters c ON c.id = p.character_id').all();
    return Object.fromEntries(results.map((r) => [r.slug, portraitVersion(r)]));
  } catch (err) {
    if (EDITS_MISSING_RE.test(String(err && err.message))) return {};
    throw err;
  }
}

// Writes an edited sheet: compare-and-swap on the version read (and on the
// level-up proposal, when one is stored), the history row, and one
// change_log row per entry, all in one batch. Each statement after the
// first runs only if this edit's own update landed. null when the swap missed.
async function writeEdit(DB, cur, sheet, log, by, savedBy) {
  const at = nowIso();
  const version = cur.sheet_version + 1;
  if (isObj(sheet.inventory)) sheet.inventory = { ...sheet.inventory, base: version };
  const { inventory: _inv, ...checked } = sheet;
  const problem = sheetProblem(checked);
  if (problem) return fail(409, 'This edit cannot be written onto the sheet: ' + problem);
  const sheetJson = JSON.stringify(sheet);
  if (enc.encode(sheetJson).length > LIMITS.maxBodyBytes + 64 * 1024) return fail(413, 'This sheet is too large.');
  const pickGuard = cur.progress_pick != null ? ' AND progress_pick = ?6' : '';
  const ours = 'EXISTS (SELECT 1 FROM characters WHERE id = ?1 AND sheet_version = ?2 AND updated_at = ?3 AND sheet_json = ?4)';
  const update = DB.prepare(`UPDATE characters SET sheet_json = ?1, sheet_version = sheet_version + 1, updated_at = ?2
    WHERE id = ?3 AND sheet_version = ?4${pickGuard.replace('?6', '?5')} RETURNING sheet_version`);
  const results = await DB.batch([
    cur.progress_pick != null
      ? update.bind(sheetJson, at, cur.id, cur.sheet_version, cur.progress_pick)
      : update.bind(sheetJson, at, cur.id, cur.sheet_version),
    DB.prepare(`INSERT INTO sheet_versions (character_id, version, sheet_json, saved_by, created_at)
      SELECT ?1, ?2, ?4, ?5, ?3 WHERE ${ours}
      ON CONFLICT(character_id, version) DO NOTHING`).bind(cur.id, version, at, sheetJson, savedBy),
    ...log.map((e) => DB.prepare(`INSERT INTO change_log (character_id, actor, field, old_value, new_value, note, created_at)
      SELECT ?1, ?5, ?6, ?7, ?8, ?9, ?3 WHERE ${ours}`)
      .bind(cur.id, version, at, sheetJson, by, e.field, e.oldValue, e.newValue, e.note || '')),
  ]);
  if (!(results[0].results || []).length) return null;
  return json({ slug: cur.slug, sheetVersion: version, updatedAt: at });
}

async function readSheetRow(DB, slug) {
  const cur = await DB.prepare('SELECT * FROM characters WHERE slug = ?1').bind(slug).first();
  if (!cur) return { error: fail(404, 'No such character.') };
  let sheet;
  try { sheet = JSON.parse(cur.sheet_json); } catch { sheet = null; }
  if (!isObj(sheet)) return { error: fail(409, 'This sheet cannot be read. Ask the DM to restore an earlier version.') };
  return { cur, sheet };
}

async function postScores(DB, role, actor, slug, request) {
  const { body, error } = await readBody(request);
  if (error) return error;
  const parsed = parseScoreEdit(body);
  if (parsed.error) return fail(400, parsed.error);
  const { expectedVersion, changes } = parsed.edit;
  for (let attempt = 0; attempt < 3; attempt++) {
    const { cur, sheet, error: bad } = await readSheetRow(DB, slug);
    if (bad) return bad;
    // "from" is what the page computed from the sheet it loaded: the edit
    // applies only to that sheet (loot changes since then do not count).
    if (!(await sameSheetSince(DB, cur, expectedVersion))) {
      return fail(409, 'This sheet changed after you opened it. Reload and edit again.', {}, { sheetVersion: cur.sheet_version });
    }
    const done = applyScoreEdit(sheet, changes);
    if (done.error) return fail(done.status, done.error, {}, { sheetVersion: cur.sheet_version });
    const res = await writeEdit(DB, cur, done.sheet, done.log, actorOf(role, actor), role);
    if (res) return res;
  }
  return fail(409, 'This sheet kept changing. Reload and try again.');
}

async function postSpells(DB, role, actor, slug, request) {
  const { body, error } = await readBody(request);
  if (error) return error;
  const parsed = parseSpellEdit(body);
  if (parsed.error) return fail(400, parsed.error);
  for (let attempt = 0; attempt < 3; attempt++) {
    const { cur, sheet, error: bad } = await readSheetRow(DB, slug);
    if (bad) return bad;
    // A level-up proposal was planned against the current lists: they stay
    // as they are until the DM decides (writeEdit also swaps on it).
    let pick = {};
    try { pick = JSON.parse(cur.progress_pick || '{}'); } catch { /* none */ }
    if (isObj(pick) && pick.status === 'pending') {
      return fail(409, 'A level-up is waiting for the DM. Spell edits open again once the DM decides.');
    }
    const done = applySpellEdit(sheet, parsed.edit);
    if (done.error) return fail(done.status, done.error, {}, { sheetVersion: cur.sheet_version });
    const res = await writeEdit(DB, cur, done.sheet, done.log, actorOf(role, actor), role);
    if (res) return res;
  }
  return fail(409, 'This sheet kept changing. Reload and try again.');
}

const PORTRAIT_HEADERS = {
  'x-content-type-options': 'nosniff',
  'content-security-policy': "default-src 'none'; sandbox",
  'cross-origin-resource-policy': 'same-site',
  'x-robots-tag': 'noindex, nofollow',
};

// A BLOB as D1 hands it back (ArrayBuffer, a typed array, or an array of
// byte numbers, depending on the runtime) as a Uint8Array.
function blobBytes(v) {
  if (v instanceof Uint8Array) return v;
  if (v instanceof ArrayBuffer) return new Uint8Array(v);
  if (ArrayBuffer.isView(v)) return new Uint8Array(v.buffer, v.byteOffset, v.byteLength);
  if (Array.isArray(v)) return Uint8Array.from(v);
  return null;
}

// The only route that reads the image bytes.
async function getPortrait(DB, slug, url) {
  const row = await DB.prepare(
    'SELECT p.content_type, p.sha256, p.image FROM portraits p JOIN characters c ON c.id = p.character_id WHERE c.slug = ?1',
  ).bind(slug).first();
  if (!row) return fail(404, 'No uploaded portrait.');
  const bytes = blobBytes(row.image);
  // A row that exists but cannot be served is a server fault, said loudly.
  if (!bytes || !bytes.length || !PORTRAIT_TYPES[row.content_type]) {
    console.error('forge api: stored portrait unreadable', slug, typeof row.image);
    return fail(500, 'This portrait could not be read.');
  }
  const current = new URL(url).searchParams.get('v') === portraitVersion(row);
  return new Response(bytes, {
    status: 200,
    headers: {
      ...PORTRAIT_HEADERS,
      // The type the server found in the bytes at upload, never the client's.
      'content-type': row.content_type,
      'content-disposition': `inline; filename="portrait.${PORTRAIT_TYPES[row.content_type]}"`,
      'content-length': String(bytes.length),
      // A versioned address never changes; anything else is checked each time.
      'cache-control': current ? 'public, max-age=31536000, immutable' : 'no-cache',
    },
  });
}

// The request body as bytes, or null once it passes max.
async function readCapped(request, max) {
  if (!request.body) return new Uint8Array(0);
  const reader = request.body.getReader();
  const parts = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > max) { await reader.cancel().catch(() => {}); return null; }
    parts.push(value);
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const part of parts) { out.set(part, at); at += part.length; }
  return out;
}

const hex = (u8) => [...u8].map((b) => b.toString(16).padStart(2, '0')).join('');

const portraitTooLarge = () => fail(413, `A portrait can be at most ${PORTRAIT_MAX_BYTES / 1024 / 1024} MB.`);

// The current portrait as the change log describes it (portraitNote in
// src/lib/forge-edits.js, same text), read inside the batch that replaces it.
const PORTRAIT_NOTE_SQL = `COALESCE((SELECT content_type || ', ' || MAX(1, CAST(ROUND(bytes / 1024.0) AS INTEGER)) || ' KB, sha256 ' || substr(sha256, 1, 16)
  FROM portraits WHERE character_id = ?1), 'default portrait')`;

async function putPortrait(DB, role, actor, slug, request) {
  const declared = Number(request.headers.get('content-length') || 0);
  if (declared > PORTRAIT_MAX_BYTES) return portraitTooLarge();
  // Read with a cap, so a body without a length (chunked) cannot run past it.
  const bytes = await readCapped(request, PORTRAIT_MAX_BYTES);
  if (!bytes) return portraitTooLarge();
  if (!bytes.length) return fail(400, 'Send the image as the request body.');
  const type = sniffImage(bytes);
  if (!type) return fail(415, 'A portrait must be a PNG, JPEG or WebP image.');
  const cur = await DB.prepare('SELECT id FROM characters WHERE slug = ?1').bind(slug).first();
  if (!cur) return fail(404, 'No such character.');
  const sha = hex(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)));
  const meta = { content_type: type, bytes: bytes.length, sha256: sha };
  const at = nowIso();
  // One batch: the log row (naming the portrait it replaces, read in the
  // same transaction, so racing uploads each log what they really replaced)
  // and the image row itself. One row per character, so a replaced image
  // goes with it; nothing is left behind.
  await DB.batch([
    DB.prepare(`INSERT INTO change_log (character_id, actor, field, old_value, new_value, note, created_at)
      VALUES (?1, ?2, 'portrait', ${PORTRAIT_NOTE_SQL}, ?3, 'uploaded', ?4)`)
      .bind(cur.id, actorOf(role, actor), portraitNote(meta), at),
    DB.prepare(`INSERT INTO portraits (character_id, content_type, bytes, sha256, image, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6)
      ON CONFLICT(character_id) DO UPDATE SET content_type = excluded.content_type, bytes = excluded.bytes,
        sha256 = excluded.sha256, image = excluded.image, updated_at = excluded.updated_at`)
      .bind(cur.id, type, bytes.length, sha, bytes, at),
  ]);
  return json({ slug, portrait: { v: portraitVersion(meta), type, bytes: bytes.length } });
}

async function deletePortrait(DB, role, actor, slug) {
  const cur = await DB.prepare('SELECT id FROM characters WHERE slug = ?1').bind(slug).first();
  if (!cur) return fail(404, 'No such character.');
  const old = await DB.prepare('SELECT content_type, bytes, sha256 FROM portraits WHERE character_id = ?1').bind(cur.id).first();
  if (!old) return fail(404, 'This character already has the default portrait.');
  // Delete only the portrait read above (same hash), with its log row: a
  // racing upload in between makes this a 409, not a silent removal.
  const [, gone] = await DB.batch([
    DB.prepare(`INSERT INTO change_log (character_id, actor, field, old_value, new_value, note, created_at)
      SELECT ?1, ?2, 'portrait', ?3, ?4, 'removed', ?5 WHERE EXISTS (SELECT 1 FROM portraits WHERE character_id = ?1 AND sha256 = ?6)`)
      .bind(cur.id, actorOf(role, actor), portraitNote(old), portraitNote(null), nowIso(), old.sha256),
    DB.prepare('DELETE FROM portraits WHERE character_id = ?1 AND sha256 = ?2 RETURNING character_id').bind(cur.id, old.sha256),
  ]);
  if (!(gone.results || []).length) return fail(409, 'The portrait changed while you removed it. Reload and try again.');
  return json({ slug, portrait: null });
}

async function getChanges(DB, url) {
  const q = new URL(url).searchParams;
  const slug = q.get('c');
  if (slug !== null && !SLUG_RE.test(slug)) return fail(400, 'c must be a character slug.');
  const limitText = q.get('limit');
  const limit = limitText === null ? 100 : Number(limitText);
  if (!/^\d{1,3}$/.test(limitText ?? '100') || limit < 1 || limit > 200) return fail(400, 'limit must be a whole number from 1 to 200.');
  const { results } = await DB.prepare(
    `SELECT l.*, c.slug, c.name FROM change_log l LEFT JOIN characters c ON c.id = l.character_id
     WHERE (?1 IS NULL OR c.slug = ?1) ORDER BY l.id DESC LIMIT ?2`,
  ).bind(slug, limit).all();
  return json({
    changes: results.map((r) => ({
      id: r.id, slug: r.slug, name: r.name, actor: r.actor, field: r.field,
      oldValue: r.old_value, newValue: r.new_value, note: r.note, at: r.created_at,
    })),
  });
}

/* ---------- initiative (migrations/0003_initiative.sql) ---------- */

// One row (id 1): the party's current fight. Only the DM changes it.
const INIT_MISSING_RE = /no such table:?\s*initiative/i;
async function initGuard(run) {
  try {
    return await run();
  } catch (err) {
    if (INIT_MISSING_RE.test(String(err && err.message))) {
      console.error('forge api: initiative table missing (apply migrations/0003_initiative.sql)');
      return fail(503, 'Initiative is not set up yet: the DM has to apply the initiative migration.');
    }
    throw err;
  }
}
const INIT_BOUNDS = { rows: 40, name: 40, initMin: -20, initMax: 99, round: 9999 };
function initOut(r) {
  if (!r) return { round: 1, turn: 0, order: [], rev: 0, updatedAt: null };
  let order = [];
  try { order = JSON.parse(r.order_json); } catch { /* shown empty */ }
  return { round: r.round, turn: r.turn, order: Array.isArray(order) ? order : [], rev: r.rev, updatedAt: r.updated_at };
}
const readInit = async (DB) => initOut(await DB.prepare('SELECT * FROM initiative WHERE id = 1').first());

async function postInit(DB, request) {
  const { body, error } = await readBody(request);
  if (error) return error;
  if (!isObj(body) || !Array.isArray(body.order)) return fail(400, 'Send { round, turn, order[] }.');
  if (body.order.length > INIT_BOUNDS.rows) return fail(400, `At most ${INIT_BOUNDS.rows} rows.`);
  const order = [];
  for (const row of body.order) {
    if (!isObj(row) || !onlyKeys(row, ['name', 'init']) || typeof row.name !== 'string') return fail(400, 'Each row is { name, init }.');
    const name = row.name.trim();
    if (!name || name.length > INIT_BOUNDS.name) return fail(400, `A name is 1 to ${INIT_BOUNDS.name} characters.`);
    if (!wholeIn(row.init, INIT_BOUNDS.initMin, INIT_BOUNDS.initMax)) return fail(400, `Initiative is a whole number from ${INIT_BOUNDS.initMin} to ${INIT_BOUNDS.initMax}.`);
    order.push({ name, init: row.init });
  }
  if (!wholeIn(body.round, 1, INIT_BOUNDS.round)) return fail(400, `Round is a whole number from 1 to ${INIT_BOUNDS.round}.`);
  if (!wholeIn(body.turn, 0, Math.max(order.length - 1, 0))) return fail(400, 'Turn must point at a row.');
  const row = await DB.prepare(
    `INSERT INTO initiative (id, round, turn, order_json, rev, updated_at) VALUES (1, ?1, ?2, ?3, 1, ?4)
     ON CONFLICT(id) DO UPDATE SET round = ?1, turn = ?2, order_json = ?3, rev = initiative.rev + 1, updated_at = ?4
     RETURNING *`,
  ).bind(body.round, body.turn, JSON.stringify(order), nowIso()).first();
  return json({ initiative: initOut(row) });
}

export async function onRequest(context) {
  const { request, env } = context;
  try {
    const r = route(segments(request.url));
    if (!r) return fail(404, 'Not found.');
    if (!r.methods.includes(request.method)) return fail(405, 'Method not allowed.', { allow: r.methods.join(', ') });
    if (r.name === 'health') return json({ ok: true });

    const DB = env.DB;
    if (!DB) return fail(503, 'The party database is not set up.');

    const actor = request.headers.get('x-forge-actor');
    const role = actor === 'dm' ? 'dm' : 'party';
    if (request.method !== 'GET' && role !== 'dm') {
      if (r.name === 'feat') return fail(403, 'Only the DM can approve or reject a choice.');
      if (r.name === 'levelup-decide') return fail(403, 'Only the DM can approve or reject a level-up pick.');
      if (r.name === 'initiative') return fail(403, 'Only the DM can change initiative.');
      if (!actor || actor !== r.slug) return fail(403, 'Select this character before making changes.');
    }

    if (r.name === 'magic' && role !== 'dm') return fail(403, 'Only the DM can manage magic items.');
    if (r.name === 'changes' && role !== 'dm') return fail(403, 'Only the DM can read the change log.');

    // A level-up screen is the character's own: only that character or the DM
    // reads it (its picks), as only they can write it.
    if (r.name === 'levelup' && role !== 'dm' && actor !== r.slug) return fail(403, 'Select this character to see its level-up.');

    // Background GETs were counter-free and remain so. This marker is
    // public and has no effect on any write or general sheet read.
    if (request.method === 'GET' && request.headers.get('x-forge-poll') === '1') {
      if (r.name === 'poll') return await liveGuard(() => getPoll(DB, request.url));
      if (r.name === 'initiative') return await initGuard(async () => json({ initiative: await readInit(DB) }));
    }

    const who = await clientKey(request);
    const [bucket, limit] = request.method === 'GET' ? ['read', LIMITS.reads]
      : r.name === 'live' || r.name === 'initiative' ? ['live', LIMITS.liveWrites]
      : r.name === 'inventory' ? ['inventory', LIMITS.inventoryWrites]
      : r.name === 'portrait' ? ['portrait', LIMITS.portraitWrites] : ['write', LIMITS.writes];
    const used = await hit(DB, bucket, who, limit.windowSeconds);
    if (used && used.count > limit.max) return tooMany(used.reset_at - nowSec());

    if (r.name === 'party') return await getParty(DB, role);
    if (r.name === 'character') return await getCharacter(DB, role, r.slug);
    if (r.name === 'poll') return await liveGuard(() => getPoll(DB, request.url));
    if (r.name === 'live') {
      return await liveGuard(() => (request.method === 'GET' ? getLive(DB, r.slug) : postLive(DB, r.slug, request)));
    }
    if (r.name === 'initiative') {
      return await initGuard(async () => (request.method === 'GET'
        ? json({ initiative: await readInit(DB), role })
        : postInit(DB, request)));
    }
    if (r.name === 'levelup') return await levelUpGuard(() => getLevelUp(DB, role, r.slug));
    if (r.slot === 'progress') return await levelUpGuard(() => postProgress(DB, r.slug, r.name === 'levelup-decide', request));
    if (r.name === 'levelup-pick') return await levelUpGuard(() => postLevelUpPick(DB, r.slug, r.slot, request));
    if (r.name === 'levelup-decide') return await levelUpGuard(() => decideLevelUp(DB, r.slug, r.slot, request));
    if (r.name === 'sheet') return await putSheet(DB, role, r.slug, request);
    if (r.name === 'inventory') return await editsGuard(() => postInventory(DB, role, actor, r.slug, request));
    if (r.name === 'magic') return await editsGuard(() => magicItems(DB, request));
    if (r.name === 'scores') return await editsGuard(() => postScores(DB, role, actor, r.slug, request));
    if (r.name === 'spells') return await editsGuard(() => postSpells(DB, role, actor, r.slug, request));
    if (r.name === 'changes') return await editsGuard(() => getChanges(DB, request.url));
    if (r.name === 'portrait') {
      // Before migration 0006 a read is just "no upload" (the page shows the default).
      if (request.method === 'GET') {
        return await editsGuard(() => getPortrait(DB, r.slug, request.url)).then((res) => (res.status === 503 ? fail(404, 'No uploaded portrait.') : res));
      }
      if (request.method === 'PUT') return await editsGuard(() => putPortrait(DB, role, actor, r.slug, request));
      return await editsGuard(() => deletePortrait(DB, role, actor, r.slug));
    }
    return await postFeat(DB, r.slug, r.slot, request);
  } catch (err) {
    console.error('forge api: request failed', err && err.message);
    return fail(500, 'Server error.');
  }
}
