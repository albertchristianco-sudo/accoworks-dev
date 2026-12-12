// The level-up screen's API (functions/api/forge/[[path]].js, levelup routes)
// against the in-memory D1 with the real migrations (0004_level_up.sql too)
// and the real seed. Who is acting comes from x-forge-actor: a character slug
// or "dm" (see onRequest).
import assert from 'node:assert/strict';
import test from 'node:test';

import { onRequest, scoresWithout, BG_ABILITIES } from '../functions/api/forge/[[path]].js';
import { buildSeedSQL, ROSTER } from '../scripts/forge-seed.mjs';
import { createD1 } from './support/d1-fake.mjs';
import { loadForge } from './support/load-forge.mjs';

const DM = 'dm';

function setup() {
  const DB = createD1();
  DB.raw.exec(buildSeedSQL());
  return { DB };
}

let ipCounter = 0;
const freshIp = () => `198.51.100.${(ipCounter++ % 250) + 1}`;

async function call(env, method, path, { actor, body } = {}) {
  const h = { 'cf-connecting-ip': freshIp() };
  if (actor !== undefined) h['x-forge-actor'] = actor;
  const init = { method, headers: h };
  if (body !== undefined) { init.body = JSON.stringify(body); h['content-type'] = 'application/json'; }
  const res = await onRequest({ request: new Request(`https://accoworks.dev/api/forge${path}`, init), env, params: {} });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: res.status, json, text };
}

// Puts a seeded character at a level straight in D1 (as the live party is
// today: everyone at level 4 with the level 4 improvement not yet spent).
function setLevel(env, slug, level, patch = {}) {
  const row = env.DB.raw.prepare('SELECT sheet_json FROM characters WHERE slug = ?').get(slug);
  const sheet = { ...JSON.parse(row.sheet_json), level, ...patch };
  env.DB.raw.prepare('UPDATE characters SET sheet_json = ? WHERE slug = ?').run(JSON.stringify(sheet), slug);
  return sheet;
}
const sheetOf = (env, slug) => JSON.parse(env.DB.raw.prepare('SELECT sheet_json FROM characters WHERE slug = ?').get(slug).sheet_json);
const versionOf = (env, slug) => env.DB.raw.prepare('SELECT sheet_version FROM characters WHERE slug = ?').get(slug).sheet_version;

const K = 'kaelen-nightshade';

test('all six heroes at level 4 have the level 4 choice open', async () => {
  const env = setup();
  for (const slug of ROSTER) { const c = { slug };
    setLevel(env, c.slug, 4);
    const r = await call(env, 'GET', `/c/${c.slug}/levelup`, { actor: c.slug });
    assert.equal(r.status, 200, c.slug);
    const asi = r.json.slots.find((s) => s.slot === 'asi');
    assert.equal(asi.open, true, c.slug);
    assert.equal(asi.pick, null);
    assert.deepEqual(r.json.slots.map((s) => s.slot), ['asi'], 'only slots the hero has reached');
    assert.ok(r.json.scores.asi && typeof r.json.scores.asi.cha === 'number');
  }
});

test('a level 3 hero has nothing open', async () => {
  const env = setup();
  const r = await call(env, 'GET', `/c/${K}/levelup`, { actor: K });
  assert.equal(r.status, 200);
  assert.deepEqual(r.json.slots, []);
});

test('actor model: a player reads and writes only their own level-up, and never decides', async () => {
  const env = setup();
  setLevel(env, K, 4);
  const body = { mode: 'plus2', a: 'cha' };
  // No actor.
  assert.equal((await call(env, 'GET', `/c/${K}/levelup`)).status, 403);
  assert.equal((await call(env, 'POST', `/c/${K}/levelup/asi`, { body })).status, 403);
  assert.equal((await call(env, 'POST', `/c/${K}/levelup/asi/decide`, { body: { status: 'approved', rev: 1 } })).status, 403);
  // Another character.
  assert.equal((await call(env, 'GET', `/c/${K}/levelup`, { actor: 'karne-blackbeard' })).status, 403);
  assert.equal((await call(env, 'POST', `/c/${K}/levelup/asi`, { actor: 'karne-blackbeard', body })).status, 403);
  assert.equal(env.DB.raw.prepare('SELECT COUNT(*) AS n FROM level_picks').get().n, 0);
  // Their own pick, but not their own approval.
  const p = await call(env, 'POST', `/c/${K}/levelup/asi`, { actor: K, body });
  assert.equal(p.status, 200, p.text);
  for (const actor of [K, 'karne-blackbeard', 'DM', '']) {
    const r = await call(env, 'POST', `/c/${K}/levelup/asi/decide`, { actor, body: { status: 'approved', rev: p.json.pick.rev } });
    assert.equal(r.status, 403, `actor ${JSON.stringify(actor)}`);
  }
  assert.equal(sheetOf(env, K).asiMode, '');
  // The DM sees every hero's level-up and decides.
  for (const slug of ROSTER) assert.equal((await call(env, 'GET', `/c/${slug}/levelup`, { actor: DM })).status, 200, slug);
  const d = await call(env, 'POST', `/c/${K}/levelup/asi/decide`, { actor: DM, body: { status: 'approved', rev: p.json.pick.rev } });
  assert.equal(d.status, 200, d.text);
  assert.equal(sheetOf(env, K).asiMode, 'plus2');
});

test('a player picks +2, it waits for the DM and the sheet is unchanged', async () => {
  const env = setup();
  const before = setLevel(env, K, 4);
  const v = versionOf(env, K);
  const r = await call(env, 'POST', `/c/${K}/levelup/asi`, { actor: K, body: { mode: 'plus2', a: 'cha' } });
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.pick.status, 'pending');
  assert.equal(r.json.pick.label, '+2 CHA');
  assert.deepEqual(sheetOf(env, K), before, 'nothing applied before the DM approves');
  assert.equal(versionOf(env, K), v);
  const got = await call(env, 'GET', `/c/${K}/levelup`, { actor: K });
  assert.equal(got.json.slots[0].pick.status, 'pending');
  assert.equal(got.json.slots[0].open, true);
});

test('the character itself cannot approve or reject its pick', async () => {
  const env = setup();
  setLevel(env, K, 4);
  const p = await call(env, 'POST', `/c/${K}/levelup/asi`, { actor: K, body: { mode: 'plus2', a: 'cha' } });
  for (const status of ['approved', 'rejected']) {
    const r = await call(env, 'POST', `/c/${K}/levelup/asi/decide`, { actor: K, body: { status, rev: p.json.pick.rev } });
    assert.equal(r.status, 403);
  }
  assert.equal(sheetOf(env, K).asiMode, '');
});

test('the DM approves: the pick lands on the sheet, a new version, and feat_choices reads approved', async () => {
  const env = setup();
  setLevel(env, K, 4);
  const v = versionOf(env, K);
  const p = await call(env, 'POST', `/c/${K}/levelup/asi`, { actor: K, body: { mode: 'plus1plus1', a: 'cha', b: 'con' } });
  const d = await call(env, 'POST', `/c/${K}/levelup/asi/decide`, { actor: DM, body: { status: 'approved', rev: p.json.pick.rev } });
  assert.equal(d.status, 200, d.text);
  const s = sheetOf(env, K);
  assert.equal(s.asiMode, 'plus1plus1');
  assert.deepEqual([s.asiBumpA, s.asiBumpB].sort(), ['cha', 'con']);
  assert.equal(versionOf(env, K), v + 1);
  const hist = env.DB.raw.prepare("SELECT saved_by FROM sheet_versions sv JOIN characters c ON c.id = sv.character_id WHERE c.slug = ? AND version = ?").get(K, v + 1);
  assert.equal(hist.saved_by, 'dm');
  const sheet = await call(env, 'GET', `/c/${K}`, { actor: K });
  assert.equal(sheet.json.feats.find((f) => f.slot === 'asi').status, 'approved');
  const lu = await call(env, 'GET', `/c/${K}/levelup`, { actor: K });
  assert.equal(lu.json.slots[0].open, false, 'an approved pick closes the slot');
  assert.equal(lu.json.slots[0].onSheet, '+1 CHA, +1 CON');
  // A closed slot takes no new pick.
  const again = await call(env, 'POST', `/c/${K}/levelup/asi`, { actor: K, body: { mode: 'plus2', a: 'str' } });
  assert.equal(again.status, 409);
});

test('the DM approves a feat: name and link on the sheet, no options invented', async () => {
  const env = setup();
  setLevel(env, K, 4);
  const p = await call(env, 'POST', `/c/${K}/levelup/asi`, { actor: K, body: { mode: 'feat', feat: '  War   Caster ', link: 'https://5e.tools/feats.html#war%20caster_xphb' } });
  assert.equal(p.status, 200, p.text);
  assert.equal(p.json.pick.featName, 'War Caster');
  const d = await call(env, 'POST', `/c/${K}/levelup/asi/decide`, { actor: DM, body: { status: 'approved', rev: p.json.pick.rev } });
  assert.equal(d.status, 200, d.text);
  const s = sheetOf(env, K);
  assert.equal(s.asiMode, 'feat');
  assert.equal(s.asiFeat, 'War Caster');
  assert.equal(s.featNotes.asi.link, 'https://5e.tools/feats.html#war%20caster_xphb');
  assert.deepEqual(s.asiFeatOpts || {}, {});
  const sheet = await call(env, 'GET', `/c/${K}`, { actor: K });
  assert.equal(sheet.json.sheet.featNotes.asi.status, 'approved', 'the sheet shows the approved feat as approved');
});

test('the DM rejects: the sheet is untouched and the player can pick again', async () => {
  const env = setup();
  const before = setLevel(env, K, 4);
  const p = await call(env, 'POST', `/c/${K}/levelup/asi`, { actor: K, body: { mode: 'plus2', a: 'cha' } });
  const d = await call(env, 'POST', `/c/${K}/levelup/asi/decide`, { actor: DM, body: { status: 'rejected', rev: p.json.pick.rev } });
  assert.equal(d.status, 200);
  assert.equal(d.json.pick.status, 'rejected');
  assert.deepEqual(sheetOf(env, K), before);
  const p2 = await call(env, 'POST', `/c/${K}/levelup/asi`, { actor: K, body: { mode: 'plus2', a: 'dex' } });
  assert.equal(p2.status, 200);
  assert.equal(p2.json.pick.status, 'pending');
});

test('a decision on a pick the player changed since is refused', async () => {
  const env = setup();
  setLevel(env, K, 4);
  const p = await call(env, 'POST', `/c/${K}/levelup/asi`, { actor: K, body: { mode: 'plus2', a: 'cha' } });
  await call(env, 'POST', `/c/${K}/levelup/asi`, { actor: K, body: { mode: 'plus2', a: 'dex' } });
  const d = await call(env, 'POST', `/c/${K}/levelup/asi/decide`, { actor: DM, body: { status: 'approved', rev: p.json.pick.rev } });
  assert.equal(d.status, 409);
  assert.equal(sheetOf(env, K).asiMode, '');
});

test('one pick per slot: a second pick replaces the pending one', async () => {
  const env = setup();
  setLevel(env, K, 4);
  await call(env, 'POST', `/c/${K}/levelup/asi`, { actor: K, body: { mode: 'plus2', a: 'cha' } });
  await call(env, 'POST', `/c/${K}/levelup/asi`, { actor: K, body: { mode: 'plus2', a: 'dex' } });
  const n = env.DB.raw.prepare("SELECT COUNT(*) AS n FROM level_picks").get().n;
  assert.equal(n, 1);
});

test('slot rules: only 4, 8, 12, 16 and 19, and only once reached', async () => {
  const env = setup();
  setLevel(env, K, 4);
  const body = { mode: 'plus2', a: 'cha' };
  assert.equal((await call(env, 'POST', `/c/${K}/levelup/asi2`, { actor: K, body })).status, 400, 'no class extra slot');
  assert.equal((await call(env, 'POST', `/c/${K}/levelup/asi8`, { actor: K, body })).status, 409, 'level 8 not reached');
  assert.equal((await call(env, 'POST', `/c/${K}/levelup/asi7`, { actor: K, body })).status, 400);
  assert.equal((await call(env, 'POST', `/c/${K}/levelup/feat`, { actor: K, body })).status, 404);
  assert.equal((await call(env, 'POST', `/c/nobody/levelup/asi`, { actor: 'nobody', body })).status, 404);
  const lv3 = setup();
  assert.equal((await call(lv3, 'POST', `/c/${K}/levelup/asi`, { actor: K, body })).status, 409, 'level 3 has no slot yet');
});

test('shape: +2 to one ability or +1 to two different ones, nothing else', async () => {
  const env = setup();
  setLevel(env, K, 4);
  const bad = [
    { mode: 'plus3', a: 'cha' }, { mode: 'plus2' }, { mode: 'plus2', a: 'luck' }, { mode: 'plus2', a: 'cha', b: 'con' },
    { mode: 'plus1plus1', a: 'cha', b: 'cha' }, { mode: 'plus1plus1', a: 'cha' }, { mode: 'plus2', a: 'cha', status: 'approved' },
    { mode: 'plus2', a: 'cha', feat: 'Alert' }, null, [], 'plus2',
  ];
  for (const body of bad) {
    const r = await call(env, 'POST', `/c/${K}/levelup/asi`, { actor: K, body });
    assert.equal(r.status, 400, JSON.stringify(body));
  }
});

test('cap: no score above 20', async () => {
  const env = setup();
  // Kaelen's Cha is 17 at level 3 (15 + Noble +2): +2 and +1 are fine, so push it to 19 first.
  setLevel(env, K, 4, { pointBuy: {}, abilityMethod: 'roll', rolls: [17, 14, 13, 12, 10, 8] });
  const scores = (await call(env, 'GET', `/c/${K}/levelup`, { actor: K })).json.scores.asi;
  assert.equal(scores.cha, 19);
  assert.equal((await call(env, 'POST', `/c/${K}/levelup/asi`, { actor: K, body: { mode: 'plus2', a: 'cha' } })).status, 400);
  assert.equal((await call(env, 'POST', `/c/${K}/levelup/asi`, { actor: K, body: { mode: 'plus1plus1', a: 'cha', b: 'con' } })).status, 200, '19 + 1 = 20 is allowed');
});

test('feat: name length, letters, proto names and link scheme', async () => {
  const env = setup();
  setLevel(env, K, 4);
  const bad = [
    { mode: 'feat', feat: '' }, { mode: 'feat', feat: '   ' }, { mode: 'feat', feat: '!!!' }, { mode: 'feat', feat: 'x'.repeat(121) },
    { mode: 'feat', feat: 'toString' }, { mode: 'feat', feat: 'Magic Initiate (constructor)' },
    { mode: 'feat', feat: 'Alert', link: 'javascript:alert(1)' }, { mode: 'feat', feat: 'Alert', link: 'https://x.y/' + 'a'.repeat(500) },
    { mode: 'feat', feat: 'Alert', link: 5 }, { mode: 'feat', feat: 'Alert', a: 'str' },
  ];
  for (const body of bad) {
    const r = await call(env, 'POST', `/c/${K}/levelup/asi`, { actor: K, body });
    assert.equal(r.status, 400, JSON.stringify(body).slice(0, 80));
  }
  assert.equal((await call(env, 'POST', `/c/${K}/levelup/asi`, { actor: K, body: { mode: 'feat', feat: 'Alert' } })).status, 200);
});

test('a character save cannot change an improvement slot, but other saves still work', async () => {
  const env = setup();
  setLevel(env, K, 4);
  const got = await call(env, 'GET', `/c/${K}`, { actor: K });
  const sheet = got.json.sheet;
  sheet.trait = 'Keeps a coin from every town.';
  const ok = await call(env, 'PUT', `/c/${K}/sheet`, { actor: K, body: { sheet, expectedVersion: got.json.sheetVersion } });
  assert.equal(ok.status, 200, ok.text);
  sheet.asiMode = 'plus2'; sheet.asiBumpA = 'cha';
  const r = await call(env, 'PUT', `/c/${K}/sheet`, { actor: K, body: { sheet, expectedVersion: ok.json.sheetVersion } });
  assert.equal(r.status, 400);
  assert.match(r.json.error, /Level up/);
  assert.equal(sheetOf(env, K).asiMode, '');
  // The DM still can.
  const dm = await call(env, 'PUT', `/c/${K}/sheet`, { actor: DM, body: { sheet, expectedVersion: ok.json.sheetVersion } });
  assert.equal(dm.status, 200, dm.text);
});

test('a character save keeps an approved pick unchanged', async () => {
  const env = setup();
  setLevel(env, K, 4);
  const p = await call(env, 'POST', `/c/${K}/levelup/asi`, { actor: K, body: { mode: 'plus2', a: 'cha' } });
  await call(env, 'POST', `/c/${K}/levelup/asi/decide`, { actor: DM, body: { status: 'approved', rev: p.json.pick.rev } });
  const got = await call(env, 'GET', `/c/${K}`, { actor: K });
  got.json.sheet.trait = 'Hums when nervous.';
  const r = await call(env, 'PUT', `/c/${K}/sheet`, { actor: K, body: { sheet: got.json.sheet, expectedVersion: got.json.sheetVersion } });
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.feats.find((f) => f.slot === 'asi').status, 'approved');
});

test('the DM sees every pending pick on the party list', async () => {
  const env = setup();
  setLevel(env, K, 4);
  await call(env, 'POST', `/c/${K}/levelup/asi`, { actor: K, body: { mode: 'plus2', a: 'cha' } });
  const r = await call(env, 'GET', '/party', { actor: DM });
  assert.equal(r.json.characters.find((c) => c.slug === K).pendingLevelUps, 1);
});

test('without migration 0004 the levelup routes answer 503 and the sheet still loads', async () => {
  const env = setup();
  env.DB.raw.exec('DROP TABLE level_picks');
  setLevel(env, K, 4);
  const r = await call(env, 'GET', `/c/${K}/levelup`, { actor: K });
  assert.equal(r.status, 503);
  assert.match(r.json.error, /level-up migration/);
  assert.equal((await call(env, 'GET', `/c/${K}`, { actor: K })).status, 200);
  assert.equal((await call(env, 'GET', '/party', { actor: DM })).status, 200);
});

test("the server's scores match the Forge's scoresBefore for all six heroes", async () => {
  const { APP, D } = loadForge();
  for (const slug of ROSTER) { const c = { slug };
    const env = setup();
    const sheet = setLevel(env, c.slug, 4);
    const r = APP.parseImport(JSON.stringify({ format: 'character-forge', version: 1, character: sheet }));
    assert.ok(r.ok, c.slug);
    const forge = APP.scoresBefore(r.state, 'asi');
    assert.deepEqual(scoresWithout(sheet, 'asi'), { ...forge }, c.slug);
  }
  for (const [name, bg] of Object.entries(D.BACKGROUNDS)) assert.deepEqual(BG_ABILITIES[name], [...bg.abilities], name);
});

test('review round 1: setting an approved feat\'s own options keeps the level closed', async () => {
  const env = setup();
  setLevel(env, K, 4, { featNotes: { asi: { link: '', why: 'Wants to hold the line.', status: 'pending' } } });
  const p = await call(env, 'POST', `/c/${K}/levelup/asi`, { actor: K, body: { mode: 'feat', feat: 'Resilient' } });
  await call(env, 'POST', `/c/${K}/levelup/asi/decide`, { actor: DM, body: { status: 'approved', rev: p.json.pick.rev } });
  assert.equal(sheetOf(env, K).featNotes.asi.why, 'Wants to hold the line.', 'the player\'s reason is kept');
  const got = await call(env, 'GET', `/c/${K}`, { actor: K });
  got.json.sheet.asiFeatOpts = { ability: 'con' };
  const r = await call(env, 'PUT', `/c/${K}/sheet`, { actor: K, body: { sheet: got.json.sheet, expectedVersion: got.json.sheetVersion } });
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.feats.find((f) => f.slot === 'asi').status, 'pending', 'the options go to the DM through the feat review');
  const lu = await call(env, 'GET', `/c/${K}/levelup`, { actor: K });
  assert.equal(lu.json.slots[0].open, false, 'no new Level up for a feat the DM already approved');
  assert.equal((await call(env, 'POST', `/c/${K}/levelup/asi`, { actor: K, body: { mode: 'plus2', a: 'str' } })).status, 409);
});

test('review round 1: a pending pick on a level the DM settled another way can still be rejected', async () => {
  const env = setup();
  setLevel(env, K, 4);
  const p = await call(env, 'POST', `/c/${K}/levelup/asi`, { actor: K, body: { mode: 'plus2', a: 'cha' } });
  // The DM sets the improvement on the sheet and approves it in the feat review.
  const got = await call(env, 'GET', `/c/${K}`, { actor: DM });
  Object.assign(got.json.sheet, { asiMode: 'plus2', asiBumpA: 'con' });
  const put = await call(env, 'PUT', `/c/${K}/sheet`, { actor: DM, body: { sheet: got.json.sheet, expectedVersion: got.json.sheetVersion } });
  const sig = put.json.feats.find((f) => f.slot === 'asi').signature;
  await call(env, 'POST', `/c/${K}/feat/asi`, { actor: DM, body: { status: 'approved', signature: sig } });
  const lu = await call(env, 'GET', `/c/${K}/levelup`, { actor: DM });
  assert.equal(lu.json.slots[0].open, false);
  assert.equal(lu.json.slots[0].pick.status, 'pending', 'the DM still sees the stale pick');
  assert.equal((await call(env, 'POST', `/c/${K}/levelup/asi/decide`, { actor: DM, body: { status: 'approved', rev: p.json.pick.rev } })).status, 409);
  assert.equal((await call(env, 'POST', `/c/${K}/levelup/asi/decide`, { actor: DM, body: { status: 'rejected', rev: p.json.pick.rev } })).status, 200);
  assert.equal(sheetOf(env, K).asiBumpA, 'con');
});

test('review round 1: a DM approval landing between the read and the write is not reset to pending', async () => {
  const env = setup();
  setLevel(env, K, 4);
  await call(env, 'POST', `/c/${K}/levelup/asi`, { actor: K, body: { mode: 'plus2', a: 'cha' } });
  // The approval commits just before the player's new pick is written.
  const prepare = env.DB.prepare.bind(env.DB);
  env.DB.prepare = (sql) => {
    if (/INSERT INTO level_picks/.test(sql)) env.DB.raw.exec("UPDATE level_picks SET status = 'approved'");
    return prepare(sql);
  };
  const r = await call(env, 'POST', `/c/${K}/levelup/asi`, { actor: K, body: { mode: 'plus2', a: 'dex' } });
  assert.equal(r.status, 409);
  const row = env.DB.raw.prepare('SELECT status, ability_a FROM level_picks').get();
  assert.deepEqual({ ...row }, { status: 'approved', ability_a: 'cha' });
});

test('review round 2: a DM rejection in the feat review reopens the level', async () => {
  const env = setup();
  setLevel(env, K, 4);
  const p = await call(env, 'POST', `/c/${K}/levelup/asi`, { actor: K, body: { mode: 'feat', feat: 'Resilient' } });
  await call(env, 'POST', `/c/${K}/levelup/asi/decide`, { actor: DM, body: { status: 'approved', rev: p.json.pick.rev } });
  const sig = (await call(env, 'GET', `/c/${K}`, { actor: DM })).json.feats.find((f) => f.slot === 'asi').signature;
  assert.equal((await call(env, 'POST', `/c/${K}/feat/asi`, { actor: DM, body: { status: 'rejected', signature: sig } })).status, 200);
  const lu = await call(env, 'GET', `/c/${K}/levelup`, { actor: K });
  assert.equal(lu.json.slots[0].open, true);
  assert.equal((await call(env, 'POST', `/c/${K}/levelup/asi`, { actor: K, body: { mode: 'plus2', a: 'con' } })).status, 200);
});

test('review round 2: after the level drops below a slot, party saves keep working', async () => {
  const env = setup();
  setLevel(env, K, 4);
  const p = await call(env, 'POST', `/c/${K}/levelup/asi`, { actor: K, body: { mode: 'plus2', a: 'cha' } });
  await call(env, 'POST', `/c/${K}/levelup/asi/decide`, { actor: DM, body: { status: 'approved', rev: p.json.pick.rev } });
  const got = await call(env, 'GET', `/c/${K}`, { actor: K });
  // The DM changes the level. The player can still save edits below the slot.
  Object.assign(got.json.sheet, { level: 3, asiMode: '', asiBumpA: '' });
  const r1 = await call(env, 'PUT', `/c/${K}/sheet`, { actor: DM, body: { sheet: got.json.sheet, expectedVersion: got.json.sheetVersion } });
  assert.equal(r1.status, 200, r1.text);
  got.json.sheet.trait = 'Counts the bells.';
  const r2 = await call(env, 'PUT', `/c/${K}/sheet`, { actor: K, body: { sheet: got.json.sheet, expectedVersion: r1.json.sheetVersion } });
  assert.equal(r2.status, 200, r2.text);
  // Back at level 4 the slot is empty: a player cannot fill it with a save.
  Object.assign(got.json.sheet, { level: 4, asiMode: 'plus2', asiBumpA: 'cha' });
  const r3 = await call(env, 'PUT', `/c/${K}/sheet`, { actor: K, body: { sheet: got.json.sheet, expectedVersion: r2.json.sheetVersion } });
  assert.equal(r3.status, 400);
});

test('review round 2: without migration 0004 a character save may still change improvements', async () => {
  const env = setup();
  env.DB.raw.exec('DROP TABLE level_picks');
  setLevel(env, K, 4);
  const got = await call(env, 'GET', `/c/${K}`, { actor: K });
  Object.assign(got.json.sheet, { asiMode: 'plus2', asiBumpA: 'cha' });
  const r = await call(env, 'PUT', `/c/${K}/sheet`, { actor: K, body: { sheet: got.json.sheet, expectedVersion: got.json.sheetVersion } });
  assert.equal(r.status, 200, r.text);
});

test('new round 1: two saves (a lower level, then the real one) cannot slip an increase past the DM', async () => {
  const env = setup();
  setLevel(env, K, 4);
  const got = await call(env, 'GET', `/c/${K}`, { actor: K });
  Object.assign(got.json.sheet, { level: 3, asiMode: 'plus2', asiBumpA: 'cha' });
  const r1 = await call(env, 'PUT', `/c/${K}/sheet`, { actor: K, body: { sheet: got.json.sheet, expectedVersion: got.json.sheetVersion } });
  assert.equal(r1.status, 400, 'an unreached slot cannot be filled either');
  // A Fighter's level 6 slot, set while the class is something else.
  Object.assign(got.json.sheet, { level: 4, asiMode: '', asiBumpA: '', asi2Mode: 'plus2', asi2BumpA: 'str' });
  const r2 = await call(env, 'PUT', `/c/${K}/sheet`, { actor: K, body: { sheet: got.json.sheet, expectedVersion: got.json.sheetVersion } });
  assert.equal(r2.status, 400);
  assert.equal(sheetOf(env, K).asiMode, '');
});
