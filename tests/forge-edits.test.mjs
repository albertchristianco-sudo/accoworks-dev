// Player edits on the play-sheet hub: ability scores, spells and portrait,
// applied at once and recorded in the DM's change log (migrations/0006).
// The API runs against the in-memory D1 (real migrations, real seed); the
// portrait image is a BLOB in D1 (portraits.image), no other storage.
import assert from 'node:assert/strict';
import test from 'node:test';

import { onRequest } from '../functions/api/forge/[[path]].js';
import {
  sniffImage, KNOWN_SPELLS, PORTRAIT_MAX_BYTES, parseScoreEdit, applyScoreEdit, parseSpellEdit, applySpellEdit,
} from '../src/lib/forge-edits.js';
import { buildSeedSQL } from '../scripts/forge-seed.mjs';
import { createD1 } from './support/d1-fake.mjs';
import { loadForge, clone } from './support/load-forge.mjs';

const PLAYER = 'kaelen-nightshade';
const OTHER = 'silas-crane';
const WIZARD = 'eldrad-eldradsson';
const DM = 'dm';

/* ---------- fakes ---------- */

function setup() {
  const DB = createD1();
  DB.raw.exec(buildSeedSQL());
  return { DB };
}
const portraitCount = (env) => env.DB.raw.prepare('SELECT COUNT(*) AS n FROM portraits').get().n;

let ip = 0;
async function call(env, method, path, { actor, body, raw, headers = {} } = {}) {
  const h = { 'cf-connecting-ip': `198.51.100.${(ip++ % 250) + 1}`, ...headers };
  if (actor !== undefined) h['x-forge-actor'] = actor;
  let payload;
  if (raw !== undefined) payload = raw;
  else if (body !== undefined) { payload = JSON.stringify(body); h['content-type'] = 'application/json'; }
  const request = new Request('https://accoworks.dev/api/forge' + path, { method, headers: h, body: payload });
  const res = await onRequest({ request, env, params: {} });
  const buf = new Uint8Array(await res.arrayBuffer());
  let json = null;
  try { json = JSON.parse(new TextDecoder().decode(buf)); } catch { /* not json */ }
  return { status: res.status, headers: res.headers, json, bytes: buf };
}

const logRows = (env) => env.DB.raw.prepare('SELECT * FROM change_log ORDER BY id').all().map((r) => ({ ...r }));
const storedSheet = (env, slug) => JSON.parse(env.DB.raw.prepare('SELECT sheet_json FROM characters WHERE slug = ?').get(slug).sheet_json);
const version = (env, slug) => env.DB.raw.prepare('SELECT sheet_version FROM characters WHERE slug = ?').get(slug).sheet_version;

// The scores a hub shows for a stored sheet: the engine's compute().
const { D, APP } = loadForge();
function engineScores(sheet) {
  const parsed = APP.parseImport(JSON.stringify(sheet));
  assert.ok(parsed.ok, parsed.error);
  APP.setState(parsed.state);
  APP.normalize();
  return APP.compute(APP.getState());
}

async function scoreEdit(env, slug, actor, edits, extra = {}) {
  const got = await call(env, 'GET', '/c/' + slug, { actor });
  const R = engineScores(got.json.sheet);
  const adj = got.json.sheet.scoreAdjust || {};
  const changes = Object.entries(edits).map(([ability, to]) => ({ ability, from: R.scores[ability], to, adjust: adj[ability] || 0 }));
  return call(env, 'POST', `/c/${slug}/scores`, { actor, body: { expectedVersion: got.json.sheetVersion, changes, ...extra } });
}

/* ---------- images ---------- */

const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0]);
const JPEG = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0]);
const WEBP = Uint8Array.from([0x52, 0x49, 0x46, 0x46, 26, 0, 0, 0, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x20, 14, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
const text = (s) => new TextEncoder().encode(s);

test('sniffImage knows png, jpeg and webp by their bytes and nothing else', () => {
  assert.equal(sniffImage(PNG), 'image/png');
  assert.equal(sniffImage(JPEG), 'image/jpeg');
  assert.equal(sniffImage(WEBP), 'image/webp');
  for (const bad of [
    text('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'),
    text('<!doctype html><html><script>alert(1)</script>'),
    text('GIF89a\x01\x00\x01\x00'),
    Uint8Array.from([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x41, 0x56, 0x49, 0x20, 0, 0, 0, 0]), // RIFF but AVI
    PNG.slice(0, 4),
    new Uint8Array(0),
    Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0b, 0, 0, 0, 0]), // one byte off
  ]) assert.equal(sniffImage(bad), null);
  assert.equal(PORTRAIT_MAX_BYTES, 1024 * 1024, 'the D1 cap (AC, follow-up on PR #40)');
});

/* ---------- spell data ---------- */

test('KNOWN_SPELLS is exactly the spell list the Forge engine knows, with levels', () => {
  const engine = new Map(D.SPELLS.map((s) => [s.n, s.l]));
  assert.equal(KNOWN_SPELLS.size, engine.size);
  for (const [n, l] of engine) assert.equal(KNOWN_SPELLS.get(n), l, n);
});

/* ---------- engine: scoreAdjust drives every derived number ---------- */

test('the engine adds scoreAdjust to the score, and every derived value follows', () => {
  const env = setup();
  const sheet = storedSheet(env, PLAYER);
  const before = engineScores(sheet);
  const edited = clone(sheet);
  edited.scoreAdjust = { con: 4, dex: 2, wis: 2, cha: 2 };
  const after = engineScores(edited);
  assert.equal(after.scores.con, before.scores.con + 4);
  assert.equal(after.mods.con, before.mods.con + 2);
  assert.equal(after.hp.max, before.hp.max + 2 * before.level, 'HP follows the CON modifier');
  assert.equal(after.initiative, before.initiative + 1, 'initiative follows DEX');
  assert.equal(after.passivePerception, before.passivePerception + 1, 'passive Perception follows WIS');
  assert.equal(after.saves.cha.value, before.saves.cha.value + 1, 'saves follow');
  assert.equal(after.caster.dc, before.caster.dc + 1, 'spell save DC follows (Warlock: CHA)');
  assert.equal(after.caster.attack, before.caster.attack + 1, 'spell attack follows');
  const stealth = (R) => R.skills.find((s) => s.name === 'Stealth').value;
  assert.equal(stealth(after), stealth(before) + 1, 'skills follow');
});

test('scores stay within 1 to 30 and a sheet without scoreAdjust computes as before', () => {
  const env = setup();
  const sheet = storedSheet(env, PLAYER);
  const plain = engineScores(sheet);
  assert.deepEqual(engineScores({ ...clone(sheet), scoreAdjust: {} }).scores, plain.scores);
  const high = engineScores({ ...clone(sheet), scoreAdjust: { str: 29 } });
  assert.equal(high.scores.str, 30);
  const low = engineScores({ ...clone(sheet), scoreAdjust: { str: -29 } });
  assert.equal(low.scores.str, 1);
});

test('the builder keeps scoreAdjust through hydrate and does not write an empty one', () => {
  const env = setup();
  const sheet = { ...storedSheet(env, PLAYER), scoreAdjust: { str: 2 } };
  const parsed = APP.parseImport(JSON.stringify(sheet));
  APP.setState(parsed.state);
  APP.normalize();
  assert.deepEqual({ ...APP.getState().scoreAdjust }, { str: 2 });
  const blank = APP.parseImport(JSON.stringify({ ...sheet, scoreAdjust: {} }));
  APP.setState(blank.state);
  assert.equal(Object.prototype.hasOwnProperty.call(JSON.parse(APP.serializeState(APP.getState())), 'scoreAdjust'), false);
});

/* ---------- pure validators ---------- */

test('parseScoreEdit takes only whole scores 1 to 30 for known abilities, once each', () => {
  const ok = { expectedVersion: 3, changes: [{ ability: 'str', from: 10, to: 12, adjust: 0 }] };
  assert.ok(parseScoreEdit(ok).edit);
  const bad = [
    null, [], 'x', {},
    { ...ok, expectedVersion: 0 },
    { ...ok, changes: [] },
    { ...ok, changes: [{ ability: 'luck', from: 10, to: 12, adjust: 0 }] },
    { ...ok, changes: [{ ability: 'str', from: 10, to: 31, adjust: 0 }] },
    { ...ok, changes: [{ ability: 'str', from: 10, to: 0, adjust: 0 }] },
    { ...ok, changes: [{ ability: 'str', from: 10, to: 12.5, adjust: 0 }] },
    { ...ok, changes: [{ ability: 'str', from: 10, to: '12', adjust: 0 }] },
    { ...ok, changes: [{ ability: 'str', from: 10, to: 12, adjust: 0, level: 20 }] },
    { ...ok, changes: [{ ability: 'str', from: 10, to: 12, adjust: 0 }, { ability: 'str', from: 10, to: 14, adjust: 0 }] },
    { ...ok, cls: 'Wizard' },
    { ...ok, sheet: { level: 20 } },
  ];
  for (const b of bad) assert.ok(parseScoreEdit(b).error, JSON.stringify(b));
});

test('applyScoreEdit moves the adjustment by the difference and refuses a stale one', () => {
  const sheet = { scoreAdjust: { dex: 1 } };
  const done = applyScoreEdit(sheet, [{ ability: 'dex', from: 15, to: 13, adjust: 1 }, { ability: 'str', from: 8, to: 10, adjust: 0 }]);
  assert.deepEqual(done.sheet.scoreAdjust, { dex: -1, str: 2 });
  assert.deepEqual(done.log.map((l) => [l.field, l.oldValue, l.newValue]), [['dex', '15', '13'], ['str', '8', '10']]);
  assert.deepEqual(sheet.scoreAdjust, { dex: 1 }, 'the input is not changed');
  assert.equal(applyScoreEdit(sheet, [{ ability: 'dex', from: 15, to: 13, adjust: 0 }]).status, 409);
  const back = applyScoreEdit({ scoreAdjust: { dex: 2 } }, [{ ability: 'dex', from: 16, to: 14, adjust: 2 }]);
  assert.equal(back.sheet.scoreAdjust, undefined, 'a zero adjustment leaves no field');
  assert.ok(applyScoreEdit({}, [{ ability: 'str', from: 10, to: 10, adjust: 0 }]).error, 'nothing changed');
});

test('parseSpellEdit and applySpellEdit accept only known spells in a list that fits them', () => {
  assert.ok(parseSpellEdit({ op: 'add', list: 'prepared', spell: 'Shield' }).edit);
  for (const b of [
    { op: 'add', list: 'prepared', spell: 'Wish Fulfilment' },
    { op: 'add', list: 'prepared', spell: '<img src=x onerror=alert(1)>' },
    { op: 'add', list: 'level', spell: 'Shield' },
    { op: 'add', list: 'prepared', spell: 'Shield', level: 20 },
    { op: 'swap', list: 'prepared', spell: 'Shield' },
    { op: 'add', list: 'prepared', spell: 'x'.repeat(500) },
    { op: 'add', list: 'prepared', spell: 42 },
  ]) assert.ok(parseSpellEdit(b).error, JSON.stringify(b));
  const sheet = { cls: 'Warlock', cantrips: ['Eldritch Blast'], prepared: ['Hex'], spellbook: [] };
  const added = applySpellEdit(sheet, { op: 'add', list: 'prepared', spell: 'Shield' });
  assert.deepEqual(added.sheet.prepared, ['Hex', 'Shield']);
  assert.equal(added.log[0].field, 'prepared');
  assert.equal(applySpellEdit(sheet, { op: 'add', list: 'prepared', spell: 'Fire Bolt' }).status, 400, 'a cantrip is not a prepared spell');
  assert.equal(applySpellEdit(sheet, { op: 'add', list: 'cantrips', spell: 'Shield' }).status, 400, 'a levelled spell is not a cantrip');
  assert.equal(applySpellEdit(sheet, { op: 'add', list: 'prepared', spell: 'Hex' }).status, 409);
  assert.equal(applySpellEdit(sheet, { op: 'remove', list: 'prepared', spell: 'Shield' }).status, 409);
  assert.equal(applySpellEdit(sheet, { op: 'add', list: 'spellbook', spell: 'Shield' }).status, 400, 'only a Wizard has a spellbook');
  const wiz = { cls: 'Wizard', cantrips: [], prepared: ['Magic Missile'], spellbook: ['Magic Missile'] };
  assert.equal(applySpellEdit(wiz, { op: 'add', list: 'prepared', spell: 'Shield' }).status, 400, 'a Wizard prepares from the book');
  const dropped = applySpellEdit(wiz, { op: 'remove', list: 'spellbook', spell: 'Magic Missile' });
  assert.deepEqual(dropped.sheet.prepared, [], 'leaving the book unprepares it');
});

/* ---------- API: scores ---------- */

test('a player edits their own scores: applied at once, logged with who, what, old and new', async () => {
  const env = setup();
  const v0 = version(env, PLAYER);
  const r = await scoreEdit(env, PLAYER, PLAYER, { con: 16, cha: 18 });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.sheetVersion, v0 + 1);
  const stored = storedSheet(env, PLAYER);
  const R = engineScores(stored);
  assert.equal(R.scores.con, 16);
  assert.equal(R.scores.cha, 18);
  const rows = logRows(env);
  assert.equal(rows.length, 2);
  for (const row of rows) {
    assert.equal(row.actor, PLAYER);
    assert.ok(row.created_at);
    assert.ok(['con', 'cha'].includes(row.field));
  }
  assert.equal(rows.find((x) => x.field === 'con').new_value, '16');
  assert.equal(stored.inventory === undefined || stored.inventory.base === v0 + 1, true, 'the sheet itself changed at this version');
  assert.ok(env.DB.raw.prepare('SELECT 1 FROM sheet_versions s JOIN characters c ON c.id = s.character_id WHERE c.slug = ? AND s.version = ?').get(PLAYER, v0 + 1));
});

test('only the character or the DM can edit scores; others and nobody are refused', async () => {
  const env = setup();
  for (const actor of [OTHER, undefined, 'DM', 'x'.repeat(100)]) {
    const r = await scoreEdit(env, PLAYER, actor, { str: 12 });
    assert.equal(r.status, 403, String(actor));
  }
  assert.equal(logRows(env).length, 0);
  const dm = await scoreEdit(env, PLAYER, DM, { str: 12 });
  assert.equal(dm.status, 200);
  assert.equal(logRows(env)[0].actor, 'dm');
});

test('a stale score edit (other adjustment or sheet saved since) changes nothing', async () => {
  const env = setup();
  const got = await call(env, 'GET', '/c/' + PLAYER, { actor: PLAYER });
  const from = engineScores(got.json.sheet).scores.str;
  assert.equal((await scoreEdit(env, PLAYER, PLAYER, { str: from + 2 })).status, 200);
  const staleAdjust = await call(env, 'POST', `/c/${PLAYER}/scores`, {
    actor: PLAYER, body: { expectedVersion: version(env, PLAYER), changes: [{ ability: 'str', from, to: from + 4, adjust: 0 }] },
  });
  assert.equal(staleAdjust.status, 409);
  const staleVersion = await call(env, 'POST', `/c/${PLAYER}/scores`, {
    actor: PLAYER, body: { expectedVersion: got.json.sheetVersion, changes: [{ ability: 'dex', from: 10, to: 12, adjust: 0 }] },
  });
  assert.equal(staleVersion.status, 409);
  assert.equal(logRows(env).length, 1);
});

test('loot changes in between do not make a score edit stale', async () => {
  const env = setup();
  const got = await call(env, 'GET', '/c/' + PLAYER, { actor: PLAYER });
  const from = engineScores(got.json.sheet).scores.wis;
  assert.equal((await call(env, 'POST', `/c/${PLAYER}/inventory`, { actor: PLAYER, body: { op: 'item_add', name: 'Rope' } })).status, 200);
  const r = await call(env, 'POST', `/c/${PLAYER}/scores`, {
    actor: PLAYER, body: { expectedVersion: got.json.sheetVersion, changes: [{ ability: 'wis', from, to: from + 1, adjust: 0 }] },
  });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(storedSheet(env, PLAYER).inventory.items[0].name, 'Rope', 'the loot is kept');
});

test('locked fields cannot ride along on an edit, and a sheet save cannot change scoreAdjust', async () => {
  const env = setup();
  const before = storedSheet(env, PLAYER);
  for (const body of [
    { expectedVersion: 1, changes: [{ ability: 'str', from: 10, to: 12, adjust: 0 }], level: 20 },
    { expectedVersion: 1, changes: [{ ability: 'str', from: 10, to: 12, adjust: 0 }], sheet: { cls: 'Wizard' } },
    { expectedVersion: 1, changes: [{ ability: 'cls', from: 10, to: 12, adjust: 0 }] },
    { expectedVersion: 1, changes: [{ ability: 'str', from: 10, to: 12, adjust: 0, species: 'Elf' }] },
  ]) {
    const r = await call(env, 'POST', `/c/${PLAYER}/scores`, { actor: PLAYER, body });
    assert.equal(r.status, 400, JSON.stringify(body));
  }
  for (const body of [{ op: 'add', list: 'prepared', spell: 'Shield', level: 20 }, { op: 'add', list: 'cls', spell: 'Wizard' }]) {
    assert.equal((await call(env, 'POST', `/c/${PLAYER}/spells`, { actor: PLAYER, body })).status, 400);
  }
  assert.deepEqual(storedSheet(env, PLAYER), before);
  // The builder's sheet save keeps the stored adjustment whatever it sends.
  assert.equal((await scoreEdit(env, PLAYER, PLAYER, { str: 14 })).status, 200);
  const kept = storedSheet(env, PLAYER).scoreAdjust;
  const got = await call(env, 'GET', '/c/' + PLAYER, { actor: PLAYER });
  const sheet = got.json.sheet;
  sheet.scoreAdjust = { str: 20, dex: 20 };
  const put = await call(env, 'PUT', `/c/${PLAYER}/sheet`, { actor: PLAYER, body: { sheet, expectedVersion: got.json.sheetVersion } });
  assert.equal(put.status, 200, JSON.stringify(put.json));
  assert.deepEqual(storedSheet(env, PLAYER).scoreAdjust, kept);
  delete sheet.scoreAdjust;
  const put2 = await call(env, 'PUT', `/c/${PLAYER}/sheet`, { actor: PLAYER, body: { sheet, expectedVersion: put.json.sheetVersion } });
  assert.equal(put2.status, 200);
  assert.deepEqual(storedSheet(env, PLAYER).scoreAdjust, kept, 'a save without it does not clear it either');
});

test('malformed and oversize edit bodies are refused', async () => {
  const env = setup();
  assert.equal((await call(env, 'POST', `/c/${PLAYER}/scores`, { actor: PLAYER, raw: '{"changes":', headers: { 'content-type': 'application/json' } })).status, 400);
  assert.equal((await call(env, 'POST', `/c/${PLAYER}/spells`, { actor: PLAYER, raw: 'x'.repeat(70 * 1024), headers: { 'content-type': 'application/json' } })).status, 413);
});

test('without migration 0006 an edit answers 503 and the sheet is not changed (no edit without a log row)', async () => {
  const env = setup();
  env.DB.raw.exec('DROP TABLE change_log');
  const before = storedSheet(env, PLAYER);
  const r = await scoreEdit(env, PLAYER, PLAYER, { str: 14 });
  assert.equal(r.status, 503);
  assert.deepEqual(storedSheet(env, PLAYER), before);
  assert.equal((await call(env, 'POST', `/c/${PLAYER}/spells`, { actor: PLAYER, body: { op: 'add', list: 'prepared', spell: 'Shield' } })).status, 503);
  assert.deepEqual(storedSheet(env, PLAYER), before);
});

/* ---------- API: spells ---------- */

test('a player adds and removes their own spells; each change is logged', async () => {
  const env = setup();
  const add = await call(env, 'POST', `/c/${PLAYER}/spells`, { actor: PLAYER, body: { op: 'add', list: 'prepared', spell: 'Armor of Agathys' } });
  assert.equal(add.status, 200, JSON.stringify(add.json));
  assert.ok(storedSheet(env, PLAYER).prepared.includes('Armor of Agathys'));
  const rm = await call(env, 'POST', `/c/${PLAYER}/spells`, { actor: PLAYER, body: { op: 'remove', list: 'prepared', spell: 'Witch Bolt' } });
  assert.equal(rm.status, 200);
  assert.ok(!storedSheet(env, PLAYER).prepared.includes('Witch Bolt'));
  const rows = logRows(env);
  assert.deepEqual(rows.map((r) => [r.actor, r.field]), [[PLAYER, 'prepared'], [PLAYER, 'prepared']]);
  assert.match(rows[0].new_value, /Armor of Agathys/);
  assert.match(rows[1].old_value, /Witch Bolt/);
  assert.doesNotMatch(rows[1].new_value, /Witch Bolt/);
});

test('spell edits: unknown names, wrong lists and other players are refused', async () => {
  const env = setup();
  const before = storedSheet(env, PLAYER);
  const send = (actor, body) => call(env, 'POST', `/c/${PLAYER}/spells`, { actor, body });
  assert.equal((await send(OTHER, { op: 'add', list: 'prepared', spell: 'Shield' })).status, 403);
  assert.equal((await send(undefined, { op: 'add', list: 'prepared', spell: 'Shield' })).status, 403);
  assert.equal((await send(PLAYER, { op: 'add', list: 'prepared', spell: 'Made Up Spell' })).status, 400);
  assert.equal((await send(PLAYER, { op: 'add', list: 'prepared', spell: '</script><script>alert(1)</script>' })).status, 400);
  assert.equal((await send(PLAYER, { op: 'add', list: 'cantrips', spell: 'Shield' })).status, 400);
  assert.equal((await send(PLAYER, { op: 'add', list: 'spellbook', spell: 'Shield' })).status, 400);
  assert.equal((await send(PLAYER, { op: 'add', list: 'prepared', spell: 'Hex' })).status, 409);
  assert.deepEqual(storedSheet(env, PLAYER), before);
  assert.equal(logRows(env).length, 0);
  // The DM may edit anyone's.
  const dm = await call(env, 'POST', `/c/${WIZARD}/spells`, { actor: DM, body: { op: 'add', list: 'spellbook', spell: 'Shield' } });
  assert.equal(dm.status, 200);
  assert.equal(logRows(env)[0].actor, 'dm');
});

test('spell edits wait while a level-up proposal is pending for the DM', async () => {
  const env = setup();
  const pick = JSON.stringify({ rev: 1, status: 'pending', choices: { level: 4 }, from: 3, cls: 'Warlock', subclass: 'Fiend Patron' });
  env.DB.raw.prepare('UPDATE characters SET progress_pick = ? WHERE slug = ?').run(pick, PLAYER);
  const r = await call(env, 'POST', `/c/${PLAYER}/spells`, { actor: PLAYER, body: { op: 'add', list: 'prepared', spell: 'Shield' } });
  assert.equal(r.status, 409);
  assert.equal(env.DB.raw.prepare('SELECT progress_pick FROM characters WHERE slug = ?').get(PLAYER).progress_pick, pick);
  assert.equal(logRows(env).length, 0);
});

/* ---------- API: portrait ---------- */

const putPortrait = (env, slug, actor, bytes, type = 'image/png') =>
  call(env, 'PUT', `/c/${slug}/portrait`, { actor, raw: bytes, headers: { 'content-type': type } });

test('a player uploads their own portrait: stored, served safely, shown in the party list, logged without bytes', async () => {
  const env = setup();
  const up = await putPortrait(env, PLAYER, PLAYER, PNG);
  assert.equal(up.status, 200, JSON.stringify(up.json));
  const v = up.json.portrait.v;
  assert.match(v, /^[0-9a-f]{16}$/);
  const got = await call(env, 'GET', `/c/${PLAYER}/portrait?v=${v}`);
  assert.equal(got.status, 200);
  assert.deepEqual([...got.bytes], [...PNG]);
  assert.equal(got.headers.get('content-type'), 'image/png');
  assert.equal(got.headers.get('x-content-type-options'), 'nosniff');
  assert.match(got.headers.get('content-security-policy'), /default-src 'none'/);
  assert.match(got.headers.get('content-security-policy'), /sandbox/);
  assert.match(got.headers.get('cache-control'), /immutable/);
  const old = await call(env, 'GET', `/c/${PLAYER}/portrait?v=0000000000000000`);
  assert.doesNotMatch(old.headers.get('cache-control') || '', /immutable/, 'an old version is not cached for good');
  const party = await call(env, 'GET', '/party');
  assert.equal(party.json.characters.find((c) => c.slug === PLAYER).portrait, v);
  assert.equal(party.json.characters.find((c) => c.slug === OTHER).portrait, null);
  const sheet = await call(env, 'GET', '/c/' + PLAYER);
  assert.equal(sheet.json.portrait, v);
  const [row] = logRows(env);
  assert.equal(row.field, 'portrait');
  assert.equal(row.actor, PLAYER);
  assert.match(row.new_value, /image\/png/);
  assert.match(row.new_value, new RegExp(v.slice(0, 8)));
  assert.ok(row.new_value.length < 200, 'a short note, never the image');
});

test('portrait validation goes by the bytes: svg, html and lies about the type are refused', async () => {
  const env = setup();
  const svg = text('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>');
  assert.equal((await putPortrait(env, PLAYER, PLAYER, svg, 'image/svg+xml')).status, 415);
  assert.equal((await putPortrait(env, PLAYER, PLAYER, svg, 'image/png')).status, 415, 'Content-Type is not trusted');
  assert.equal((await putPortrait(env, PLAYER, PLAYER, text('<html><script>alert(1)</script>'), 'image/jpeg')).status, 415);
  assert.equal((await putPortrait(env, PLAYER, PLAYER, new Uint8Array(0))).status, 400);
  const big = new Uint8Array(PORTRAIT_MAX_BYTES + 1);
  big.set(PNG);
  assert.equal((await putPortrait(env, PLAYER, PLAYER, big)).status, 413);
  // A webp declared as png is stored and served as webp.
  const up = await putPortrait(env, PLAYER, PLAYER, WEBP, 'image/png');
  assert.equal(up.status, 200);
  assert.equal((await call(env, 'GET', `/c/${PLAYER}/portrait`)).headers.get('content-type'), 'image/webp');
  assert.equal(portraitCount(env), 1);
  assert.equal(logRows(env).length, 1);
});

test('only the character or the DM can change a portrait', async () => {
  const env = setup();
  assert.equal((await putPortrait(env, PLAYER, OTHER, PNG)).status, 403);
  assert.equal((await putPortrait(env, PLAYER, undefined, PNG)).status, 403);
  assert.equal((await call(env, 'DELETE', `/c/${PLAYER}/portrait`, { actor: OTHER })).status, 403);
  assert.equal(portraitCount(env), 0);
  assert.equal((await putPortrait(env, PLAYER, DM, JPEG)).status, 200);
});

test('a new portrait replaces the old one and Remove resets it; both are logged', async () => {
  const env = setup();
  const a = await putPortrait(env, PLAYER, PLAYER, PNG);
  const b = await putPortrait(env, PLAYER, PLAYER, JPEG);
  assert.notEqual(a.json.portrait.v, b.json.portrait.v);
  assert.equal(portraitCount(env), 1, 'one image per character');
  const rm = await call(env, 'DELETE', `/c/${PLAYER}/portrait`, { actor: PLAYER });
  assert.equal(rm.status, 200);
  assert.equal(portraitCount(env), 0);
  assert.equal((await call(env, 'GET', `/c/${PLAYER}/portrait`)).status, 404);
  assert.equal((await call(env, 'GET', '/c/' + PLAYER)).json.portrait, null);
  assert.equal((await call(env, 'DELETE', `/c/${PLAYER}/portrait`, { actor: PLAYER })).status, 404);
  const rows = logRows(env);
  assert.equal(rows.length, 3);
  assert.match(rows[1].old_value, new RegExp(a.json.portrait.v.slice(0, 8)));
  assert.match(rows[2].new_value, /default|none|removed/i);
});

test('portrait bytes live only in D1 portraits.image: not in the sheet, the characters row or the light reads', async () => {
  const env = setup();
  const img = new Uint8Array(200 * 1024);
  img.set(PNG);
  img.fill(7, PNG.length);
  const up = await putPortrait(env, PLAYER, PLAYER, img);
  assert.equal(up.status, 200, JSON.stringify(up.json));
  const row = env.DB.raw.prepare('SELECT p.image, p.bytes, p.content_type FROM portraits p JOIN characters c ON c.id = p.character_id WHERE c.slug = ?').get(PLAYER);
  assert.deepEqual([...new Uint8Array(row.image)], [...img]);
  assert.equal(row.bytes, img.length);
  assert.equal(row.content_type, 'image/png');
  const chars = env.DB.raw.prepare('SELECT * FROM characters WHERE slug = ?').get(PLAYER);
  assert.ok(JSON.stringify(chars).length < 64 * 1024, 'the characters row stays light');
  assert.equal(Object.values(chars).some((v) => v instanceof Uint8Array), false);
  for (const path of ['/party', '/c/' + PLAYER, '/poll?since=0']) {
    const r = await call(env, 'GET', path, { actor: PLAYER });
    assert.ok(r.bytes.length < 64 * 1024, path + ' does not carry the image');
  }
  const got = await call(env, 'GET', `/c/${PLAYER}/portrait?v=${up.json.portrait.v}`);
  assert.deepEqual([...got.bytes], [...img], 'only the portrait route reads the bytes');
});

test('portraits are capped at 1 MB: exactly 1 MB is stored, one byte more is 413', async () => {
  const env = setup();
  assert.equal(PORTRAIT_MAX_BYTES, 1024 * 1024);
  const max = new Uint8Array(PORTRAIT_MAX_BYTES);
  max.set(JPEG);
  assert.equal((await putPortrait(env, PLAYER, PLAYER, max, 'image/jpeg')).status, 200);
  const over = new Uint8Array(PORTRAIT_MAX_BYTES + 1);
  over.set(JPEG);
  assert.equal((await putPortrait(env, PLAYER, PLAYER, over, 'image/jpeg')).status, 413);
  assert.equal(logRows(env).length, 1);
  assert.throws(() => env.DB.raw.prepare(
    `INSERT INTO portraits (character_id, content_type, bytes, sha256, image, updated_at) VALUES (2, 'image/png', 1, ?, ?, 'now')`,
  ).run('a'.repeat(64), new Uint8Array(PORTRAIT_MAX_BYTES + 1)), 'the table refuses a larger image too');
});

test('without migration 0006 a portrait upload answers 503 and reads fall back cleanly', async () => {
  const env = setup();
  env.DB.raw.exec('DROP TABLE portraits');
  const up = await putPortrait(env, PLAYER, PLAYER, PNG);
  assert.equal(up.status, 503);
  assert.match(up.json.error, /migration|set up/i);
  assert.equal((await call(env, 'GET', `/c/${PLAYER}/portrait`)).status, 404);
  assert.equal((await call(env, 'GET', '/party')).status, 200);
  assert.equal(logRows(env).length, 0);
});

test('the change log names the portrait it replaced, read in the same batch', async () => {
  const env = setup();
  const a = await putPortrait(env, PLAYER, PLAYER, PNG);
  await putPortrait(env, PLAYER, PLAYER, WEBP);
  const rows = logRows(env);
  assert.match(rows[0].old_value, /default portrait/);
  assert.match(rows[1].old_value, new RegExp('image/png, 1 KB, sha256 ' + a.json.portrait.v));
  assert.match(rows[1].new_value, /image\/webp/);
});

test('no R2 is left: no bucket binding and no R2 code', () => {
  const read = (f) => readFileSync(new URL(f, import.meta.url), 'utf8');
  assert.doesNotMatch(read('../wrangler.toml'), /r2_buckets|FORGE_PORTRAITS/);
  for (const f of ['../functions/api/forge/[[path]].js', '../src/lib/forge-edits.js', '../migrations/0006_player_edits.sql',
    '../public/ravenloft-forge/party-sheet.js', '../scripts/fixtures/api-stubs.mjs']) {
    assert.doesNotMatch(read(f), /\bR2\b|FORGE_PORTRAITS|object_key|r2_buckets/, f);
  }
});

/* ---------- API: the DM's change log ---------- */

test('the DM reads the change log newest first, optionally for one character; players cannot', async () => {
  const env = setup();
  await scoreEdit(env, PLAYER, PLAYER, { str: 14 });
  await call(env, 'POST', `/c/${WIZARD}/spells`, { actor: WIZARD, body: { op: 'add', list: 'spellbook', spell: 'Shield' } });
  await putPortrait(env, PLAYER, PLAYER, PNG);
  assert.equal((await call(env, 'GET', '/changes', { actor: PLAYER })).status, 403);
  assert.equal((await call(env, 'GET', '/changes')).status, 403);
  const all = await call(env, 'GET', '/changes', { actor: DM });
  assert.equal(all.status, 200);
  assert.deepEqual(all.json.changes.map((c) => c.field), ['portrait', 'spellbook', 'str']);
  const first = all.json.changes[2];
  for (const k of ['id', 'slug', 'name', 'actor', 'field', 'oldValue', 'newValue', 'at']) assert.ok(k in first, k);
  const one = await call(env, 'GET', `/changes?c=${WIZARD}`, { actor: DM });
  assert.deepEqual(one.json.changes.map((c) => c.slug), [WIZARD]);
  assert.equal((await call(env, 'GET', '/changes?c=..%2F', { actor: DM })).status, 400);
  assert.equal((await call(env, 'GET', '/changes?limit=abc', { actor: DM })).status, 400);
});

test('log values are bounded in size', async () => {
  const env = setup();
  assert.throws(() => env.DB.raw.prepare(
    `INSERT INTO change_log (character_id, actor, field, old_value, new_value, created_at) VALUES (1, 'dm', 'str', ?, '', 'now')`,
  ).run('x'.repeat(5000)));
});

/* ---------- the hub's edit helpers (party-sheet.js RF_HUB) ---------- */

import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const HUB = (() => {
  const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
  const window = {};
  const context = vm.createContext({
    window, URL, URLSearchParams, location: { href: 'https://accoworks.dev/ravenloft-forge/party/sheet/', search: '' },
    document: { currentScript: { src: 'https://accoworks.dev/ravenloft-forge/party-sheet.js' }, querySelector: () => null },
  });
  vm.runInContext(read('../public/ravenloft-forge/party.js'), context);
  vm.runInContext(read('../public/ravenloft-forge/party-sheet.js'), context);
  return window.RF_HUB;
})();

// Edit controls follow the hub's existing write access (its shape is fixed
// by tests/forge-hub.test.mjs).
test('hub access: edit controls only for the character or the DM', () => {
  assert.equal(HUB.access(PLAYER, PLAYER).write, true);
  assert.equal(HUB.access('dm', PLAYER).write, true);
  assert.equal(HUB.access(OTHER, PLAYER).write, false);
});

test('hub scoreChanges sends only changed abilities, with the shown score and the stored adjustment', () => {
  const R = { scores: { str: 10, dex: 14, con: 12, int: 8, wis: 13, cha: 16 } };
  const sheet = { scoreAdjust: { cha: 1 } };
  const out = JSON.parse(JSON.stringify(HUB.scoreChanges(R, sheet, { str: '10', dex: '15', cha: '18', wis: '' })));
  assert.deepEqual(out, { changes: [{ ability: 'dex', from: 14, to: 15, adjust: 0 }, { ability: 'cha', from: 16, to: 18, adjust: 1 }] });
  assert.ok(HUB.scoreChanges(R, sheet, { str: '31' }).error);
  assert.ok(HUB.scoreChanges(R, sheet, { str: '0' }).error);
  assert.ok(HUB.scoreChanges(R, sheet, { str: '12.5' }).error);
  assert.ok(HUB.scoreChanges(R, sheet, { str: '10' }).error, 'nothing changed');
});

test('hub spellOptions offers known spells of the right level for the class, not ones already held', () => {
  const sheet = { cls: 'Warlock', cantrips: ['Eldritch Blast'], prepared: ['Hex'] };
  const cantrips = [...HUB.spellOptions(D, sheet, 'cantrips', 2, false)];
  assert.ok(cantrips.includes('Minor Illusion'));
  assert.ok(!cantrips.includes('Eldritch Blast'), 'held');
  assert.ok(!cantrips.includes('Fire Bolt'), 'not a Warlock cantrip');
  const prepared = [...HUB.spellOptions(D, sheet, 'prepared', 2, false)];
  assert.ok(prepared.includes('Misty Step'));
  assert.ok(!prepared.includes('Hex'));
  assert.ok(!prepared.includes('Fireball'), 'above the castable level');
  assert.ok(prepared.every((n) => KNOWN_SPELLS.get(n) >= 1 && KNOWN_SPELLS.get(n) <= 2));
  const all = [...HUB.spellOptions(D, sheet, 'prepared', 2, true)];
  assert.ok(all.includes('Shield'), 'any class when asked');
  assert.ok(all.every((n) => KNOWN_SPELLS.has(n)));
  const wiz = { cls: 'Wizard', cantrips: [], prepared: [], spellbook: ['Magic Missile', 'Shield'] };
  assert.deepEqual([...HUB.spellOptions(D, wiz, 'prepared', 1, false)].sort(), ['Magic Missile', 'Shield'], 'a Wizard prepares from the book');
});

/* ---------- review round 1 ---------- */

test('a score edit from a clamped score lands on the typed number (base sent with the edit)', async () => {
  // Raw STR + adjustment is past 30, so the shown score (30) is clamped.
  const sheet = { scoreAdjust: { str: 12 } };
  const done = applyScoreEdit(sheet, [{ ability: 'str', from: 30, to: 28, adjust: 12, base: 20 }]);
  assert.deepEqual(done.sheet.scoreAdjust, { str: 8 }, '20 + 8 = 28');
  assert.equal(done.log[0].oldValue, '30');
  assert.equal(done.log[0].newValue, '28');
  assert.ok(parseScoreEdit({ expectedVersion: 1, changes: [{ ability: 'str', from: 30, to: 28, adjust: 12, base: 20 }] }).edit);
  assert.ok(parseScoreEdit({ expectedVersion: 1, changes: [{ ability: 'str', from: 30, to: 28, adjust: 12, base: 31 }] }).error);
  // The engine reports the score before the adjustment, for the hub to send.
  const env = setup();
  const R = engineScores({ ...storedSheet(env, PLAYER), scoreAdjust: { str: 29 } });
  assert.equal(R.scores.str, 30);
  assert.equal(R.scoreBase.str + 29 > 30, true);
  assert.equal(engineScores(storedSheet(env, PLAYER)).scoreBase.str, engineScores(storedSheet(env, PLAYER)).scores.str);
  // The hub sends it.
  const out = JSON.parse(JSON.stringify(HUB.scoreChanges({ scores: { str: 30 }, scoreBase: { str: 20 } }, sheet, { str: '28' })));
  assert.deepEqual(out.changes, [{ ability: 'str', from: 30, to: 28, adjust: 12, base: 20 }]);
});

test('spell edits see legacy spell names as the Forge does (SPELL_ALIASES)', async () => {
  const sheet = { cls: 'Warlock', cantrips: [], prepared: ["Tasha's Hideous Laughter", 'Hex'] };
  const rm = applySpellEdit(sheet, { op: 'remove', list: 'prepared', spell: 'Hideous Laughter' });
  assert.deepEqual(rm.sheet.prepared, ['Hex']);
  assert.equal(applySpellEdit(sheet, { op: 'add', list: 'prepared', spell: 'Hideous Laughter' }).status, 409, 'no duplicate under the new name');
  const env = setup();
  const r = await call(env, 'POST', `/c/${WIZARD}/spells`, { actor: WIZARD, body: { op: 'remove', list: 'spellbook', spell: 'Hideous Laughter' } });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.ok(!storedSheet(env, WIZARD).spellbook.some((n) => /Hideous Laughter/.test(n)));
});

test('the change log limit is 1 to 200', async () => {
  const env = setup();
  for (const limit of ['0', '201', '999']) assert.equal((await call(env, 'GET', '/changes?limit=' + limit, { actor: DM })).status, 400, limit);
  assert.equal((await call(env, 'GET', '/changes?limit=200', { actor: DM })).status, 200);
});

test('SPELL_ALIASES is the engine alias map', async () => {
  const { SPELL_ALIASES } = await import('../src/lib/forge-edits.js');
  assert.deepEqual({ ...SPELL_ALIASES }, JSON.parse(JSON.stringify(D.SPELL_ALIASES)));
});

/* ---------- review round 2 ---------- */

test('a Wizard cannot add a savant spell to the book again, and prepares old-named book spells', () => {
  const wiz = { cls: 'Wizard', cantrips: [], prepared: [], spellbook: ["Tasha's Hideous Laughter"], savant: ['Burning Hands'] };
  assert.equal(applySpellEdit(wiz, { op: 'add', list: 'spellbook', spell: 'Burning Hands' }).status, 409);
  assert.ok(![...HUB.spellOptions(D, wiz, 'spellbook', 2, false)].includes('Burning Hands'), 'not offered either');
  const prep = applySpellEdit(wiz, { op: 'add', list: 'prepared', spell: 'Hideous Laughter' });
  assert.deepEqual(prep.sheet.prepared, ['Hideous Laughter']);
});

test('an untouched ability at 0 does not block a score edit', () => {
  const R = { scores: { str: 0, dex: 14, con: 12, int: 8, wis: 13, cha: 16 } };
  const out = HUB.scoreChanges(R, {}, { str: '0', cha: '17' });
  assert.equal(out.error, undefined);
  assert.equal(out.changes.length, 1);
});

/* ---------- D1 follow-up review ---------- */

test('a portraits table from an older 0006 draft (no image column) falls back like a missing migration', async () => {
  const env = setup();
  env.DB.raw.exec(`DROP TABLE portraits;
    CREATE TABLE portraits (character_id INTEGER PRIMARY KEY, object_key TEXT NOT NULL, content_type TEXT NOT NULL,
      bytes INTEGER NOT NULL, sha256 TEXT NOT NULL, updated_at TEXT NOT NULL);`);
  const up = await putPortrait(env, PLAYER, PLAYER, PNG);
  assert.equal(up.status, 503);
  assert.match(up.json.error, /migration|set up/i);
  assert.equal((await call(env, 'GET', `/c/${PLAYER}/portrait`)).status, 404);
  assert.equal((await call(env, 'DELETE', `/c/${PLAYER}/portrait`, { actor: PLAYER })).status, 404, 'nothing uploaded to remove');
  assert.equal((await call(env, 'GET', '/party')).status, 200);
  assert.equal(logRows(env).length, 0, 'no log row without the portrait');
});

test('a stored portrait whose bytes cannot be read is a 500, not a quiet "no portrait"', async () => {
  const env = setup();
  assert.equal((await putPortrait(env, PLAYER, PLAYER, PNG)).status, 200);
  const real = env.DB.prepare.bind(env.DB);
  env.DB.prepare = (sql) => {
    const st = real(sql);
    if (!/SELECT p\.content_type, p\.sha256, p\.image/.test(sql)) return st;
    return { bind: (...a) => ({ first: async () => ({ ...(await st.bind(...a).first()), image: 'not bytes' }) }) };
  };
  assert.equal((await call(env, 'GET', `/c/${PLAYER}/portrait`)).status, 500);
});
