// The Barovia party API (functions/api/forge/[[path]].js) against an
// in-memory D1 that runs the real migrations and the real seed SQL. The PINs
// below are test values only; production PINs live in Pages secrets.
import assert from 'node:assert/strict';
import test from 'node:test';

import { onRequest, LIMITS } from '../functions/api/forge/[[path]].js';
import { onRequest as onRequestForgeHost } from '../functions/ravenloft-forge/api/forge/[[path]].js';
import { buildSeedSQL, ROSTER } from '../scripts/forge-seed.mjs';
import { createD1 } from './support/d1-fake.mjs';

const PARTY = 'test-party-pin-4821';
const DM = 'test-dm-pin-9917';

function setup(overrides = {}) {
  const DB = createD1();
  DB.raw.exec(buildSeedSQL());
  return { DB, FORGE_PARTY_PIN: PARTY, FORGE_DM_PIN: DM, ...overrides };
}

let ipCounter = 0;
const freshIp = () => `203.0.113.${(ipCounter++ % 250) + 1}`;

async function call(env, method, path, { pin, body, raw, ip = freshIp(), headers = {}, handler = onRequest, base = '/api/forge' } = {}) {
  const h = { 'cf-connecting-ip': ip, ...headers };
  if (pin !== undefined) h.authorization = `Bearer ${pin}`;
  let payload;
  if (raw !== undefined) payload = raw;
  else if (body !== undefined) payload = JSON.stringify(body);
  if (payload !== undefined) h['content-type'] = 'application/json';
  const request = new Request(`https://accoworks.dev${base}${path}`, { method, headers: h, body: payload });
  const res = await handler({ request, env, params: {} });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: res.status, headers: res.headers, json, text };
}

// Kaelen at level 4 with a feat at the level 4 improvement and a reason.
async function levelUpKaelen(env, { feat = 'War Caster', why = 'He keeps casting with a blade in hand.', status = 'pending', pin = PARTY, version } = {}) {
  const got = await call(env, 'GET', '/c/kaelen-nightshade', { pin });
  const sheet = got.json.sheet;
  sheet.level = 4;
  sheet.asiMode = 'feat';
  sheet.asiFeat = feat;
  sheet.featNotes = { asi: { link: 'https://5e.tools/feats.html#war%20caster_xphb', why, status } };
  return call(env, 'PUT', '/c/kaelen-nightshade/sheet', {
    pin, body: { sheet, expectedVersion: version ?? got.json.sheetVersion },
  });
}

// The DM's decision on a slot, sent with the signature of the choice the DM
// loaded (as party.js does): the server refuses it if the choice changed.
async function dmDecide(env, status, { slot = 'asi', slug = 'kaelen-nightshade', signature } = {}) {
  if (signature === undefined) {
    const got = await call(env, 'GET', '/c/' + slug, { pin: DM });
    signature = (got.json.feats.find((f) => f.slot === slot) || {}).signature;
  }
  return call(env, 'POST', `/c/${slug}/feat/${slot}`, { pin: DM, body: { status, signature } });
}

test('health answers without a PIN, so the routing can be checked from outside', async () => {
  const env = setup();
  const r = await call(env, 'GET', '/health');
  assert.equal(r.status, 200);
  assert.deepEqual(r.json, { ok: true });
});

test('every party route needs a PIN: none gives 401', async () => {
  const env = setup();
  for (const [method, path, body] of [
    ['GET', '/party'], ['GET', '/c/kaelen-nightshade'],
    ['PUT', '/c/kaelen-nightshade/sheet', { sheet: {}, expectedVersion: 1 }],
    ['POST', '/c/kaelen-nightshade/feat/asi', { status: 'approved' }],
  ]) {
    const r = await call(env, method, path, { body });
    assert.equal(r.status, 401, `${method} ${path}`);
    assert.equal(r.headers.get('cache-control'), 'no-store');
    assert.equal(r.headers.get('www-authenticate'), 'Bearer');
  }
});

test('a wrong PIN gives 401 and is never echoed back', async () => {
  const env = setup();
  for (const pin of ['nope', PARTY + 'x', PARTY.slice(0, -1), '', DM.toUpperCase()]) {
    const r = await call(env, 'GET', '/party', { pin });
    assert.equal(r.status, 401, `pin ${JSON.stringify(pin)}`);
    if (pin) assert.ok(!r.text.includes(pin));
  }
});

test('the server refuses to run when either PIN is not configured, or both are the same', async () => {
  for (const env of [setup({ FORGE_PARTY_PIN: '' }), setup({ FORGE_DM_PIN: undefined }), setup({ FORGE_DM_PIN: PARTY })]) {
    const r = await call(env, 'GET', '/party', { pin: PARTY });
    assert.equal(r.status, 503);
    assert.ok(!r.text.includes(PARTY));
  }
});

test('the roster is exactly the six current characters, with no Mortimer', async () => {
  assert.deepEqual(ROSTER.slice().sort(), [
    'baldwin-eisenstrom', 'eldrad-eldradsson', 'erwin-eisenstrom', 'kaelen-nightshade', 'karne-blackbeard', 'silas-crane',
  ]);
  const env = setup();
  const r = await call(env, 'GET', '/party', { pin: PARTY });
  assert.equal(r.status, 200);
  assert.equal(r.json.role, 'party');
  const first = r.json.characters.map((c) => c.name.replace(/^Doctor /, '').split(' ')[0]).sort();
  assert.deepEqual(first, ['Baldwin', 'Eldrad', 'Erwin', 'Kaelen', 'Karne', 'Silas']);
  assert.ok(r.json.characters.every((c) => c.level === 3 && c.sheetVersion === 1));
  assert.ok(!r.text.includes('Mortimer'));
});

test('the roster page links exactly the six party sheets', async () => {
  const { readFileSync } = await import('node:fs');
  const html = readFileSync(new URL('../public/ravenloft-forge/party/index.html', import.meta.url), 'utf8');
  const links = [...html.matchAll(/href="\.\.\/\?c=([a-z0-9-]+)"/g)].map((m) => m[1]);
  assert.deepEqual(links, ROSTER);
});

test('the party PIN reads a sheet as a Forge v3 state', async () => {
  const env = setup();
  const r = await call(env, 'GET', '/c/kaelen-nightshade', { pin: PARTY });
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('cache-control'), 'no-store');
  assert.equal(r.json.slug, 'kaelen-nightshade');
  assert.equal(r.json.role, 'party');
  assert.equal(r.json.sheet.v, 3);
  assert.equal(r.json.sheet.name, 'Kaelen Nightshade');
  assert.equal(r.json.sheet.level, 3);
  assert.equal(r.json.sheetVersion, 1);
  assert.deepEqual(r.json.feats, []);
});

test('an unknown or malformed character is 404, not a crash', async () => {
  const env = setup();
  for (const slug of ['mortimer-vale', 'KAELEN', 'a%20b', 'x'.repeat(80)]) {
    const r = await call(env, 'GET', '/c/' + slug, { pin: PARTY });
    assert.equal(r.status, 404, slug);
  }
  assert.equal((await call(env, 'GET', '/nothing-here', { pin: PARTY })).status, 404);
});

test('wrong methods are 405', async () => {
  const env = setup();
  assert.equal((await call(env, 'DELETE', '/c/kaelen-nightshade', { pin: DM })).status, 405);
  assert.equal((await call(env, 'GET', '/c/kaelen-nightshade/sheet', { pin: DM })).status, 405);
  assert.equal((await call(env, 'PUT', '/party', { pin: DM })).status, 405);
});

test('the party PIN levels Kaelen to 4 with a feat: saved, versioned, feat pending', async () => {
  const env = setup();
  const put = await levelUpKaelen(env);
  assert.equal(put.status, 200, put.text);
  assert.equal(put.json.sheetVersion, 2);
  assert.deepEqual(put.json.feats.map((f) => [f.slot, f.kind, f.featName, f.status]), [['asi', 'feat', 'War Caster', 'pending']]);

  const got = await call(env, 'GET', '/c/kaelen-nightshade', { pin: PARTY });
  assert.equal(got.json.sheet.level, 4);
  assert.equal(got.json.sheet.asiFeat, 'War Caster');
  assert.equal(got.json.sheetVersion, 2);
  assert.equal(got.json.feats[0].why, 'He keeps casting with a blade in hand.');
  assert.equal(got.json.feats[0].link, 'https://5e.tools/feats.html#war%20caster_xphb');
  assert.equal(got.json.sheet.featNotes.asi.status, 'pending');

  const hist = env.DB.raw.prepare('SELECT version, saved_by FROM sheet_versions sv JOIN characters c ON c.id = sv.character_id WHERE c.slug = ? ORDER BY version').all('kaelen-nightshade');
  assert.deepEqual(hist.map((h) => [h.version, h.saved_by]), [[1, 'seed'], [2, 'party']]);
});

test('an ability score improvement is recorded as kind asi', async () => {
  const env = setup();
  const got = await call(env, 'GET', '/c/kaelen-nightshade', { pin: PARTY });
  const sheet = { ...got.json.sheet, level: 4, asiMode: 'plus1plus1', asiBumpA: 'cha', asiBumpB: 'con' };
  const put = await call(env, 'PUT', '/c/kaelen-nightshade/sheet', { pin: PARTY, body: { sheet, expectedVersion: 1 } });
  assert.equal(put.status, 200, put.text);
  assert.deepEqual(put.json.feats.map((f) => [f.slot, f.kind, f.featName, f.status]), [['asi', 'asi', '+1 CHA, +1 CON', 'pending']]);
});

test('a party save cannot approve its own feat: the status is forced back to pending', async () => {
  const env = setup();
  const put = await levelUpKaelen(env, { status: 'approved' });
  assert.equal(put.status, 200);
  assert.equal(put.json.feats[0].status, 'pending');
  const stored = env.DB.raw.prepare("SELECT sheet_json FROM characters WHERE slug = 'kaelen-nightshade'").get();
  assert.ok(!stored.sheet_json.includes('approved'), 'no approved status is stored in the sheet');
  const got = await call(env, 'GET', '/c/kaelen-nightshade', { pin: PARTY });
  assert.equal(got.json.sheet.featNotes.asi.status, 'pending');
});

test('featNoteFor (the approved feat name) is server-owned: a spoofed one is dropped, a DM approval sets it', async () => {
  const env = setup();
  const got = await call(env, 'GET', '/c/kaelen-nightshade', { pin: PARTY });
  const sheet = {
    ...got.json.sheet, level: 4, asiMode: 'feat', asiFeat: 'War Caster',
    featNotes: { asi: { link: '', why: 'Blade and Hex.', status: 'approved' } }, featNoteFor: { asi: 'War Caster' },
  };
  const put = await call(env, 'PUT', '/c/kaelen-nightshade/sheet', { pin: PARTY, body: { sheet, expectedVersion: 1 } });
  assert.equal(put.status, 200);
  const stored = env.DB.raw.prepare("SELECT sheet_json FROM characters WHERE slug = 'kaelen-nightshade'").get();
  assert.ok(!('featNoteFor' in JSON.parse(stored.sheet_json)));
  let read = await call(env, 'GET', '/c/kaelen-nightshade', { pin: PARTY });
  assert.equal(read.json.sheet.featNoteFor, undefined);
  assert.equal(read.json.sheet.featNotes.asi.status, 'pending');

  await dmDecide(env, 'approved');
  read = await call(env, 'GET', '/c/kaelen-nightshade', { pin: PARTY });
  assert.deepEqual(read.json.sheet.featNoteFor, { asi: 'War Caster' });
  assert.equal(read.json.sheet.featNotes.asi.status, 'approved');
});

test('the party PIN trying to approve a feat gets 403 and changes nothing', async () => {
  const env = setup();
  await levelUpKaelen(env);
  const r = await call(env, 'POST', '/c/kaelen-nightshade/feat/asi', { pin: PARTY, body: { status: 'approved' } });
  assert.equal(r.status, 403);
  const got = await call(env, 'GET', '/c/kaelen-nightshade', { pin: PARTY });
  assert.equal(got.json.feats[0].status, 'pending');
});

test('the DM PIN approves a feat; the sheet then reads approved, without a version bump', async () => {
  const env = setup();
  await levelUpKaelen(env);
  const r = await dmDecide(env, 'approved');
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.feat.status, 'approved');
  assert.ok(r.json.feat.decidedAt);

  const got = await call(env, 'GET', '/c/kaelen-nightshade', { pin: PARTY });
  assert.equal(got.json.feats[0].status, 'approved');
  assert.equal(got.json.sheet.featNotes.asi.status, 'approved');
  assert.equal(got.json.sheetVersion, 2, 'approval does not make an open player page stale');

  const party = await call(env, 'GET', '/party', { pin: DM });
  assert.equal(party.json.role, 'dm');
});

test('the DM can reject, and can set a decision back to pending', async () => {
  const env = setup();
  await levelUpKaelen(env);
  for (const status of ['rejected', 'pending']) {
    const r = await dmDecide(env, status);
    assert.equal(r.status, 200);
    assert.equal(r.json.feat.status, status);
  }
  const bad = await call(env, 'POST', '/c/kaelen-nightshade/feat/asi', { pin: DM, body: { status: 'maybe' } });
  assert.equal(bad.status, 400);
  const none = await call(env, 'POST', '/c/kaelen-nightshade/feat/asi8', { pin: DM, body: { status: 'approved', signature: 'a'.repeat(64) } });
  assert.equal(none.status, 404);
});

test('an approved feat stays approved when the player edits the note, and resets when the feat changes', async () => {
  const env = setup();
  await levelUpKaelen(env);
  await dmDecide(env, 'approved');

  const same = await levelUpKaelen(env, { why: 'Reworded reason.', status: 'pending' });
  assert.equal(same.status, 200);
  assert.equal(same.json.feats[0].status, 'approved');
  assert.equal(same.json.feats[0].why, 'Reworded reason.');

  const changed = await levelUpKaelen(env, { feat: 'Lucky', status: 'approved' });
  assert.equal(changed.status, 200);
  assert.equal(changed.json.feats[0].featName, 'Lucky');
  assert.equal(changed.json.feats[0].status, 'pending');
  assert.equal(changed.json.feats[0].decidedAt, null);
});

test('dropping back below level 4 removes the feat choice', async () => {
  const env = setup();
  await levelUpKaelen(env);
  const got = await call(env, 'GET', '/c/kaelen-nightshade', { pin: PARTY });
  const sheet = { ...got.json.sheet, level: 3, asiMode: '', asiFeat: '', featNotes: {} };
  const put = await call(env, 'PUT', '/c/kaelen-nightshade/sheet', { pin: PARTY, body: { sheet, expectedVersion: got.json.sheetVersion } });
  assert.equal(put.status, 200);
  assert.deepEqual(put.json.feats, []);
});

test('a stale expectedVersion gets 409 and the newer sheet is kept', async () => {
  const env = setup();
  const first = await levelUpKaelen(env, { version: 1 });
  assert.equal(first.status, 200);
  const stale = await levelUpKaelen(env, { version: 1, feat: 'Lucky' });
  assert.equal(stale.status, 409);
  assert.equal(stale.json.sheetVersion, 2);
  const got = await call(env, 'GET', '/c/kaelen-nightshade', { pin: PARTY });
  assert.equal(got.json.sheet.asiFeat, 'War Caster');
  assert.equal(got.json.sheetVersion, 2);
});

test('a save without a numeric expectedVersion is refused', async () => {
  const env = setup();
  const got = await call(env, 'GET', '/c/kaelen-nightshade', { pin: PARTY });
  const r = await call(env, 'PUT', '/c/kaelen-nightshade/sheet', { pin: PARTY, body: { sheet: got.json.sheet } });
  assert.equal(r.status, 400);
});

test('only a Forge v3 character is accepted as a sheet', async () => {
  const env = setup();
  const got = await call(env, 'GET', '/c/kaelen-nightshade', { pin: PARTY });
  const base = got.json.sheet;
  const bad = [
    ['not json', { raw: '{nope' }],
    ['no sheet', { body: { expectedVersion: 1 } }],
    ['array', { body: { sheet: [], expectedVersion: 1 } }],
    ['old version', { body: { sheet: { ...base, v: 2 }, expectedVersion: 1 } }],
    ['level 9', { body: { sheet: { ...base, level: 9 }, expectedVersion: 1 } }],
    ['no name', { body: { sheet: { ...base, name: '' }, expectedVersion: 1 } }],
    ['class not text', { body: { sheet: { ...base, cls: 7 }, expectedVersion: 1 } }],
    ['script link', { body: { sheet: { ...base, level: 4, asiMode: 'feat', asiFeat: 'Lucky', featNotes: { asi: { link: 'javascript:alert(1)', why: 'x' } } }, expectedVersion: 1 } }],
  ];
  for (const [label, opts] of bad) {
    const r = await call(env, 'PUT', '/c/kaelen-nightshade/sheet', { pin: PARTY, ...opts });
    assert.equal(r.status, 400, label);
  }
  const after = await call(env, 'GET', '/c/kaelen-nightshade', { pin: PARTY });
  assert.equal(after.json.sheetVersion, 1);
});

test('a body over the cap is refused with 413, by header or by size', async () => {
  const env = setup();
  const got = await call(env, 'GET', '/c/kaelen-nightshade', { pin: PARTY });
  const huge = { sheet: { ...got.json.sheet, appearance: 'x'.repeat(LIMITS.maxBodyBytes) }, expectedVersion: 1 };
  const r = await call(env, 'PUT', '/c/kaelen-nightshade/sheet', { pin: PARTY, body: huge });
  assert.equal(r.status, 413);
  const declared = await call(env, 'PUT', '/c/kaelen-nightshade/sheet', {
    pin: PARTY, raw: '{}', headers: { 'content-length': String(LIMITS.maxBodyBytes + 1) },
  });
  assert.equal(declared.status, 413);
});

test('repeated wrong PINs from one address are rate limited, even if the right PIN follows', async () => {
  const env = setup();
  const ip = '198.51.100.7';
  for (let i = 0; i < LIMITS.failedAuth.max; i++) {
    assert.equal((await call(env, 'GET', '/party', { pin: 'guess' + i, ip })).status, 401);
  }
  const locked = await call(env, 'GET', '/party', { pin: PARTY, ip });
  assert.equal(locked.status, 429);
  assert.ok(locked.headers.get('retry-after'));
  assert.equal((await call(env, 'GET', '/party', { pin: PARTY, ip: '198.51.100.8' })).status, 200, 'another address is unaffected');
});

test('saves are rate limited per address', async () => {
  const env = setup();
  const ip = '198.51.100.9';
  const got = await call(env, 'GET', '/c/kaelen-nightshade', { pin: PARTY, ip });
  let version = got.json.sheetVersion;
  let last;
  for (let i = 0; i <= LIMITS.writes.max; i++) {
    last = await call(env, 'PUT', '/c/kaelen-nightshade/sheet', { pin: PARTY, ip, body: { sheet: got.json.sheet, expectedVersion: version } });
    if (last.status !== 200) break;
    version = last.json.sheetVersion;
  }
  assert.equal(last.status, 429);
  assert.equal(version, 1 + LIMITS.writes.max);
});

test('the forge.accoworks.dev rewrite path reaches the same API', async () => {
  const env = setup();
  const r = await call(env, 'GET', '/party', { pin: PARTY, handler: onRequestForgeHost, base: '/ravenloft-forge/api/forge' });
  assert.equal(r.status, 200);
  assert.equal(r.json.characters.length, 6);
});

test('the seed never overwrites a sheet that is already in the database', async () => {
  const env = setup();
  await levelUpKaelen(env);
  env.DB.raw.exec(buildSeedSQL());
  const got = await call(env, 'GET', '/c/kaelen-nightshade', { pin: PARTY });
  assert.equal(got.json.sheet.level, 4);
  assert.equal(got.json.sheetVersion, 2);
});

/* ---------- review round 1 ---------- */

const kaelen = async (env) => (await call(env, 'GET', '/c/kaelen-nightshade', { pin: PARTY })).json;
const putKaelen = (env, sheet, expectedVersion = 1, opts = {}) =>
  call(env, 'PUT', '/c/kaelen-nightshade/sheet', { pin: PARTY, body: { sheet, expectedVersion }, ...opts });

test('a sheet with HTML in rolls or hpRolls is refused with 400 (stored XSS)', async () => {
  const env = setup();
  const base = (await kaelen(env)).sheet;
  const x = '<img src=x onerror=alert(1)>';
  const bad = [
    ['html in rolls', { abilityMethod: 'roll', rolls: [x, 14, 13, 12, 10, 8] }],
    ['html in hpRolls', { hpMode: 'roll', hpRolls: [x, 5] }],
    ['numeric string in rolls', { abilityMethod: 'roll', rolls: ['15', 14, 13, 12, 10, 8] }],
    ['seven rolls', { abilityMethod: 'roll', rolls: [15, 14, 13, 12, 10, 8, 9] }],
    ['roll out of range', { abilityMethod: 'roll', rolls: [19, 14, 13, 12, 10, 8] }],
    ['hp roll out of range', { hpMode: 'roll', hpRolls: [13, 2] }],
    ['too many hp rolls for level 3', { hpMode: 'roll', hpRolls: [3, 4, 5] }],
    ['rolls not an array', { rolls: x }],
    ['pointBuy text', { pointBuy: { ...base.pointBuy, str: x } }],
    ['pointBuy unknown key', { pointBuy: { ...base.pointBuy, [x]: 8 } }],
    ['assign html', { assign: { ...base.assign, str: x } }],
    ['assign out of range', { assign: { ...base.assign, str: 6 } }],
    ['hpMode unknown', { hpMode: x }],
    ['abilityMethod unknown', { abilityMethod: x }],
    ['unknown class', { cls: x }],
    ['unknown species', { species: 'Vampire' }],
    ['unknown background', { background: 'Pirate' }],
    ['cantrips not an array', { cantrips: x }],
    ['cantrip not text', { cantrips: [{ toString: x }] }],
    ['invocation not an object', { invocations: [x] }],
    ['shield not a boolean', { shield: x }],
    ['speciesChoice not an object', { speciesChoice: [x] }],
    ['unknown field', { [x]: 1 }],
    ['later slot field of the wrong type', { level: 4, asi8Feat: 7 }],
  ];
  for (const [label, patch] of bad) {
    const r = await putKaelen(env, { ...base, ...patch });
    assert.equal(r.status, 400, label);
  }
  assert.equal((await kaelen(env)).sheetVersion, 1, 'nothing was saved');
});

test('the shapes the Forge itself produces are still accepted', async () => {
  const env = setup();
  const base = (await kaelen(env)).sheet;
  const ok = [
    ['rolled scores, assigned by select (string indexes)', { abilityMethod: 'roll', rolls: [16, 14, 13, 12, 10, 7], assign: { str: '0', dex: '1', con: '2', int: '3', wis: '4', cha: '5' } }],
    ['rolled, not rolled yet', { abilityMethod: 'roll', rolls: [], assign: { str: '', dex: '', con: '', int: '', wis: '', cha: '' } }],
    ['hp rolled for levels 2 and 3', { hpMode: 'roll', hpRolls: [1, 8] }],
    ['point buy', { abilityMethod: 'pointbuy', pointBuy: { str: 15, dex: 14, con: 13, int: 8, wis: 10, cha: 12 } }],
  ];
  let v = 1;
  for (const [label, patch] of ok) {
    const r = await putKaelen(env, { ...base, ...patch }, v);
    assert.equal(r.status, 200, `${label}: ${r.text}`);
    v = r.json.sheetVersion;
  }
});

test('every seeded party sheet saves back unchanged', async () => {
  const env = setup();
  for (const slug of ROSTER) {
    const got = await call(env, 'GET', '/c/' + slug, { pin: PARTY });
    const put = await call(env, 'PUT', `/c/${slug}/sheet`, { pin: PARTY, body: { sheet: got.json.sheet, expectedVersion: 1 } });
    assert.equal(put.status, 200, `${slug}: ${put.text}`);
  }
});

test("the server's sheet shape and class/species/background lists match the Forge's own", async () => {
  const api = await import('../functions/api/forge/[[path]].js');
  const { loadForge } = await import('./support/load-forge.mjs');
  const { D, APP } = loadForge();
  assert.ok(api.SHEET_SHAPE && api.FORGE_LISTS, 'SHEET_SHAPE and FORGE_LISTS are exported');
  const kind = (v) => (Array.isArray(v) ? 'array' : typeof v);
  const blank = APP.BLANK();
  assert.deepEqual(Object.keys(api.SHEET_SHAPE).sort(), Object.keys(blank).sort());
  for (const k of Object.keys(blank)) assert.equal(api.SHEET_SHAPE[k], kind(blank[k]), k);
  assert.deepEqual([...api.FORGE_LISTS.cls].sort(), Object.keys(D.CLASSES).sort());
  assert.deepEqual([...api.FORGE_LISTS.species].sort(), Object.keys(D.SPECIES).sort());
  assert.deepEqual([...api.FORGE_LISTS.background].sort(), Object.keys(D.BACKGROUNDS).sort());
});

test("a save drops the builder's step, so it never moves anyone else's page", async () => {
  const env = setup();
  const base = (await kaelen(env)).sheet;
  const put = await putKaelen(env, { ...base, step: 7 });
  assert.equal(put.status, 200, put.text);
  const stored = JSON.parse(env.DB.raw.prepare("SELECT sheet_json FROM characters WHERE slug = 'kaelen-nightshade'").get().sheet_json);
  assert.ok(!('step' in stored));
  assert.ok(!('step' in (await kaelen(env)).sheet));
});

test('a missing or oversized PIN is 401 without touching D1', async () => {
  let touched = 0;
  const env = setup();
  const real = env.DB;
  env.DB = { ...real, prepare(sql) { touched++; return real.prepare(sql); }, batch(s) { touched++; return real.batch(s); } };
  for (const pin of [undefined, '', 'x'.repeat(300)]) {
    const r = await call(env, 'GET', '/party', { pin });
    assert.equal(r.status, 401, `pin length ${pin && pin.length}`);
  }
  assert.equal(touched, 0, 'no D1 call before the PIN is known to be well formed');
});

test('a parallel burst of wrong PINs from one address tests at most the limit', async () => {
  const env = setup();
  const ip = '198.51.100.40';
  const burst = await Promise.all(Array.from({ length: 40 }, (_, i) => call(env, 'GET', '/party', { pin: 'burst' + i, ip })));
  const tested = burst.filter((r) => r.status === 401).length;
  assert.ok(tested <= LIMITS.failedAuth.max, `${tested} PINs were tested, limit ${LIMITS.failedAuth.max}`);
  assert.equal(burst.filter((r) => r.status === 429).length, 40 - tested);
});

test('IPv6 addresses share one wrong-PIN bucket per /64', async () => {
  const env = setup();
  for (let i = 0; i < LIMITS.failedAuth.max; i++) {
    const r = await call(env, 'GET', '/party', { pin: 'v6-' + i, ip: `2001:db8:aa:bb::${(i + 1).toString(16)}` });
    assert.equal(r.status, 401);
  }
  const rotated = await call(env, 'GET', '/party', { pin: 'v6-next', ip: '2001:db8:aa:bb:ffff:1:2:3' });
  assert.equal(rotated.status, 429, 'another address in the same /64 is still locked');
  const expanded = await call(env, 'GET', '/party', { pin: 'v6-next', ip: '2001:0db8:00aa:00bb:0000:0000:0000:0099' });
  assert.equal(expanded.status, 429, 'the same /64 written out in full');
  const other = await call(env, 'GET', '/party', { pin: PARTY, ip: '2001:db8:aa:cc::1' });
  assert.equal(other.status, 200, 'a different /64 is unaffected');
});

test('many wrong PINs across addresses raise a global alarm; a correct PIN still works', async () => {
  const env = setup();
  const { alarm, perAddressUnderAlarm } = LIMITS.failedAuthGlobal;
  assert.ok(perAddressUnderAlarm < LIMITS.failedAuth.max);
  for (let i = 0; i < alarm; i++) {
    await call(env, 'GET', '/party', { pin: 'spray' + i, ip: `192.0.2.${(i % 200) + 1}` });
  }
  const ip = '198.51.100.77';
  const tries = [];
  for (let i = 0; i < LIMITS.failedAuth.max; i++) tries.push((await call(env, 'GET', '/party', { pin: 'late' + i, ip })).status);
  assert.equal(tries.filter((s) => s === 401).length, perAddressUnderAlarm, `under the alarm a fresh address gets ${perAddressUnderAlarm} guess(es): ${tries}`);
  const party = await call(env, 'GET', '/party', { pin: PARTY, ip: '198.51.100.78' });
  assert.equal(party.status, 200, 'the party PIN from a clean address still works');
  for (let i = 0; i < 5; i++) assert.equal((await call(env, 'GET', '/party', { pin: DM, ip: '198.51.100.79' })).status, 200, 'and keeps working');
});

test('a failed save changes nothing: the sheet, its history and its feat choices move together', async () => {
  const env = setup();
  await levelUpKaelen(env);
  await dmDecide(env, 'approved');
  // The feat_choices sync fails inside the save (as a D1 error would).
  const real = env.DB;
  env.DB = {
    ...real,
    batch: (stmts) => real.batch(stmts.map((s) => (/feat_choices/.test(s.sql) ? real.prepare('SELECT * FROM no_such_table') : s))),
  };
  const changed = await levelUpKaelen(env, { feat: 'Lucky' });
  assert.notEqual(changed.status, 200);
  env.DB = real;
  const got = await kaelen(env);
  assert.equal(got.sheetVersion, 2, 'the sheet was not saved');
  assert.equal(got.sheet.asiFeat, 'War Caster');
  assert.ok(!(got.sheet.asiFeat === 'Lucky' && got.sheet.featNotes.asi.status === 'approved'), 'Lucky is never shown approved');
  const hist = env.DB.raw.prepare("SELECT COUNT(*) AS n FROM sheet_versions sv JOIN characters c ON c.id = sv.character_id WHERE c.slug = 'kaelen-nightshade'").get();
  assert.equal(hist.n, 2, 'no orphan history row');
});

test('a note reads approved only while the approved choice is the one on the sheet', async () => {
  const env = setup();
  await levelUpKaelen(env);
  await dmDecide(env, 'approved');
  // The sheet and the feat_choices row disagree (e.g. a save that half failed before this fix).
  const row = env.DB.raw.prepare("SELECT sheet_json FROM characters WHERE slug = 'kaelen-nightshade'").get();
  const s = JSON.parse(row.sheet_json);
  s.asiFeat = 'Lucky';
  env.DB.raw.prepare("UPDATE characters SET sheet_json = ? WHERE slug = 'kaelen-nightshade'").run(JSON.stringify(s));
  const got = await kaelen(env);
  assert.equal(got.sheet.asiFeat, 'Lucky');
  assert.equal(got.sheet.featNotes.asi.status, 'pending');
  assert.equal(got.sheet.featNoteFor, undefined);
});

test('party.js cleans a loaded sheet before the Forge hydrates it: numbers only, step 0', async () => {
  const { readFileSync } = await import('node:fs');
  const vm = await import('node:vm');
  const src = readFileSync(new URL('../public/ravenloft-forge/party.js', import.meta.url), 'utf8');
  const window = {};
  const ctx = vm.createContext({
    window, URL, URLSearchParams, location: { href: 'https://accoworks.dev/ravenloft-forge/', search: '' },
    document: { currentScript: null, querySelector: () => null },
  });
  vm.runInContext(src, ctx);
  const clean = window.RF_PARTY_CLEAN;
  assert.equal(typeof clean, 'function', 'party.js exposes its sheet cleaner');
  const x = '<img src=x onerror=alert(1)>';
  const out = clean({
    v: 3, name: 'K', step: x, rolls: [15, x, '14', 13.5, 12], hpRolls: [x, 6], pointBuy: { str: x, dex: 14 },
    assign: { str: x, dex: '2', con: 3, int: '' },
  });
  assert.deepEqual(JSON.parse(JSON.stringify(out)), {
    v: 3, name: 'K', step: 0, rolls: [15, 12], hpRolls: [6], pointBuy: { str: 8, dex: 14 },
    assign: { str: '', dex: '2', con: 3, int: '' },
  });
  assert.deepEqual(JSON.parse(JSON.stringify(clean({ v: 3, rolls: x, hpRolls: { a: 1 }, pointBuy: x, assign: [x] }))),
    { v: 3, step: 0, rolls: [], hpRolls: [] });
});

/* ---------- review round 2 ---------- */

// Kaelen at level 4 with a patch on top (a feat, its options, ...).
async function saveKaelen(env, patch, pin = PARTY) {
  const got = await call(env, 'GET', '/c/kaelen-nightshade', { pin });
  const sheet = { ...got.json.sheet, level: 4, ...patch };
  return call(env, 'PUT', '/c/kaelen-nightshade/sheet', { pin, body: { sheet, expectedVersion: got.json.sheetVersion } });
}
const featAt = async (env, slot = 'asi', pin = PARTY) =>
  (await call(env, 'GET', '/c/kaelen-nightshade', { pin })).json.feats.find((f) => f.slot === slot);

// The Forge engine and party.js's cleaner, as the browser runs them.
async function engine() {
  const { readFileSync } = await import('node:fs');
  const vm = await import('node:vm');
  const { loadForge } = await import('./support/load-forge.mjs');
  const { D, APP } = loadForge();
  const window = {};
  vm.runInContext(readFileSync(new URL('../public/ravenloft-forge/party.js', import.meta.url), 'utf8'), vm.createContext({
    window, URL, URLSearchParams, location: { href: 'https://accoworks.dev/ravenloft-forge/', search: '' },
    document: { currentScript: null, querySelector: () => null },
  }));
  const clean = window.RF_PARTY_CLEAN;
  // What the party page does with a loaded sheet, plus everything the
  // builder and the printed sheet compute from it. Throws if the engine does.
  function run(sheet) {
    const r = APP.parseImport(JSON.stringify(clean(sheet)));
    if (!r.ok) throw new Error('parseImport refused it: ' + r.error);
    APP.setState(r.state);
    APP.normalize();
    const st = APP.getState();
    APP.compute(st);
    for (const s of APP.STEPS) APP.stepIssues(st, s.id);
    APP.sheetHTML();
    APP.asText();
  }
  return { D, APP, run };
}

test('round 2: the DM approves only the choice they saw; a changed choice gives 409 and stays pending', async () => {
  const env = setup();
  await levelUpKaelen(env); // War Caster, pending
  const seen = await featAt(env, 'asi', DM);
  assert.equal(seen.featName, 'War Caster');
  assert.equal(typeof seen.signature, 'string');
  assert.ok(seen.signature.length > 0);

  const lucky = await levelUpKaelen(env, { feat: 'Lucky' });
  assert.equal(lucky.status, 200);

  for (const status of ['approved', 'rejected']) {
    const r = await dmDecide(env, status, { signature: seen.signature });
    assert.equal(r.status, 409, `${status} with the old signature: ${r.text}`);
  }
  const now = await featAt(env);
  assert.equal(now.featName, 'Lucky');
  assert.equal(now.status, 'pending');
  assert.equal(now.decidedAt, null);
  const sheet = (await kaelen(env)).sheet;
  assert.equal(sheet.featNotes.asi.status, 'pending');
  assert.equal(sheet.featNoteFor, undefined);

  // Without a signature the decision is refused outright (no old clients: unreleased).
  const bare = await call(env, 'POST', '/c/kaelen-nightshade/feat/asi', { pin: DM, body: { status: 'approved' } });
  assert.equal(bare.status, 400);
  for (const signature of ['', 7, null, ['x']]) {
    const r = await call(env, 'POST', '/c/kaelen-nightshade/feat/asi', { pin: DM, body: { status: 'approved', signature } });
    assert.equal(r.status, 400, JSON.stringify(signature));
  }
  assert.equal((await featAt(env)).status, 'pending');

  // With the signature of what is on the sheet now, it goes through.
  const ok = await dmDecide(env, 'approved');
  assert.equal(ok.status, 200, ok.text);
  assert.equal(ok.json.feat.featName, 'Lucky');
  assert.equal(ok.json.feat.status, 'approved');
});

test('round 2: a feat name in another script keeps its own signature (no collapse to empty)', async () => {
  const env = setup();
  assert.equal((await levelUpKaelen(env, { feat: 'Ωμέγα' })).status, 200);
  assert.equal((await dmDecide(env, 'approved')).status, 200);
  // Case and spacing alone are the same choice.
  const same = await levelUpKaelen(env, { feat: '  ΩΜΈΓΑ ' });
  assert.equal(same.status, 200, same.text);
  assert.equal(same.json.feats[0].status, 'approved');
  const other = await levelUpKaelen(env, { feat: 'Δέλτα' });
  assert.equal(other.status, 200, other.text);
  assert.equal(other.json.feats[0].featName, 'Δέλτα');
  assert.equal(other.json.feats[0].status, 'pending');
  assert.equal((await kaelen(env)).sheet.featNotes.asi.status, 'pending');
});

test('round 2: a feat name over 120 characters is refused, not cut; the whole name counts', async () => {
  const env = setup();
  const name = 'Feat of ' + 'x'.repeat(112); // 120 characters
  assert.equal(name.length, 120);
  assert.equal((await levelUpKaelen(env, { feat: name })).status, 200);
  assert.equal((await dmDecide(env, 'approved')).status, 200);
  // Same first 120 characters, a different tail: refused, the approval stays on the real name.
  const longer = await levelUpKaelen(env, { feat: name + ' and a different tail' });
  assert.equal(longer.status, 400, longer.text);
  const kept = await featAt(env);
  assert.equal(kept.featName, name);
  assert.equal(kept.status, 'approved');
  // The last character of a 120-character name still matters.
  const last = await levelUpKaelen(env, { feat: name.slice(0, -1) + 'y' });
  assert.equal(last.status, 200, last.text);
  assert.equal(last.json.feats[0].status, 'pending');
  // A later slot is capped the same way.
  const later = await saveKaelen(env, { level: 4, asi8Mode: 'feat', asi8Feat: 'y'.repeat(121) });
  assert.equal(later.status, 400);
});

test('round 2: a feat name with no letters or digits is refused', async () => {
  const env = setup();
  for (const feat of ['!!!', '—', '()']) {
    const r = await levelUpKaelen(env, { feat });
    assert.equal(r.status, 400, feat);
  }
});

test("round 2: changing a feat's options resets the approval; the same options do not", async () => {
  const env = setup();
  const cases = [
    ['Resilient ability', { asiMode: 'feat', asiFeat: 'Resilient', asiFeatOpts: { ability: 'con' } }, { asiFeatOpts: { ability: 'wis' } }],
    ['Ritual Caster spells', { asiMode: 'feat', asiFeat: 'Ritual Caster', asiFeatOpts: { ability: 'cha', spells: ['Find Familiar', 'Alarm'] } },
      { asiFeatOpts: { ability: 'cha', spells: ['Find Familiar', 'Comprehend Languages'] } }],
    ['Magic Initiate spells', { asiMode: 'feat', asiFeat: 'Magic Initiate (Wizard)', mi: { Wizard: { c: ['Friends', 'Light'], s: 'Mage Armor', a: 'int' } } },
      { mi: { Wizard: { c: ['Friends', 'Light'], s: 'Shield', a: 'int' } } }],
    ['Magic Initiate ability', { asiMode: 'feat', asiFeat: 'Magic Initiate (Wizard)', mi: { Wizard: { c: ['Friends', 'Light'], s: 'Mage Armor', a: 'int' } } },
      { mi: { Wizard: { c: ['Friends', 'Light'], s: 'Mage Armor', a: 'cha' } } }],
    ['Skilled picks', { asiMode: 'feat', asiFeat: 'Skilled', skillPicks: { 'skilled:asi': ['Arcana', 'History', 'Nature'] } },
      { skillPicks: { 'skilled:asi': ['Arcana', 'History', 'Stealth'] } }],
  ];
  for (const [label, first, change] of cases) {
    const base = (await kaelen(env)).sheet;
    const r1 = await saveKaelen(env, { ...first, skillPicks: { ...base.skillPicks, ...(first.skillPicks || {}) }, featNotes: {} });
    assert.equal(r1.status, 200, `${label}: ${r1.text}`);
    assert.equal((await dmDecide(env, 'approved')).status, 200, label);
    // The same options again, keys in another order: still approved.
    const reordered = JSON.parse(JSON.stringify(first, (_key, v) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).reverse()) : v)));
    const r2 = await saveKaelen(env, { ...reordered, skillPicks: { ...base.skillPicks, ...(first.skillPicks || {}) } });
    assert.equal(r2.status, 200, `${label}: ${r2.text}`);
    assert.equal(r2.json.feats[0].status, 'approved', `${label}: same options keep the approval`);
    const r3 = await saveKaelen(env, { ...first, ...change, skillPicks: { ...base.skillPicks, ...(change.skillPicks || first.skillPicks || {}) } });
    assert.equal(r3.status, 200, `${label}: ${r3.text}`);
    assert.equal(r3.json.feats[0].status, 'pending', `${label}: changed options reset the approval`);
  }
});

test('round 2: nested sheet values must have the shapes the Forge reads', async () => {
  const env = setup();
  const base = (await kaelen(env)).sheet;
  const bad = [
    ['invocation name not text', { invocations: [{ n: 7, t: '', c: [], s: [] }] }],
    ['invocation cantrips not a list', { invocations: [{ n: 'Pact of the Tome', t: '', c: 'Guidance', s: [] }] }],
    ['invocation spells hold an object', { invocations: [{ n: 'Pact of the Tome', t: '', c: [], s: [{}] }] }],
    ['invocation target not text', { invocations: [{ n: 'Agonizing Blast', t: 5, c: [], s: [] }] }],
    ['invocation target an object', { invocations: [{ n: 'Agonizing Blast', t: {}, c: [], s: [] }] }],
    ['invocation without lists', { invocations: [{ n: 'Agonizing Blast' }] }],
    ['invocation with a null in its list', { invocations: [{ n: 'Pact of the Tome', t: '', c: [null], s: [] }] }],
    ['invocation with an unknown key', { invocations: [{ n: 'Agonizing Blast', t: '', c: [], s: [], x: 1 }] }],
    ['mi entry text', { mi: { Wizard: 'x' } }],
    ['mi entry null', { mi: { Wizard: null } }],
    ['mi cantrips text', { mi: { Wizard: { c: 'Friends', s: '', a: 'int' } } }],
    ['mi spell a list', { mi: { Wizard: { c: [], s: ['Shield'], a: 'int' } } }],
    ['mi ability unknown', { mi: { Wizard: { c: [], s: '', a: 'luck' } } }],
    ['mi nested object', { mi: { Wizard: { c: [], s: '', a: 'int', x: { y: 1 } } } }],
    ['speciesChoice value a list', { speciesChoice: { lineage: ['High Elf'] } }],
    ['speciesChoice value null', { speciesChoice: { lineage: null } }],
    ['classChoice value an object', { classChoice: { order: {} } }],
    ['subChoice value a number', { subChoice: { pick: 3 } }],
    ['bgAssign value an object', { bgAssign: { two: {}, one: 'int' } }],
    ['bgAssign unknown key', { bgAssign: { two: 'cha', one: 'int', three: 'str' } }],
    ['bgAssign unknown ability', { bgAssign: { two: 'luck', one: 'int' } }],
    ['skillPicks value text', { skillPicks: { class: 'Insight' } }],
    ['skillPicks value holds an object', { skillPicks: { class: [{}] } }],
    ['expertise value null', { expertise: { class: null } }],
    ['FeatOpts ability a list', { asiMode: 'feat', asiFeat: 'Resilient', asiFeatOpts: { ability: ['con'] } }],
    ['FeatOpts spells text', { asiMode: 'feat', asiFeat: 'Ritual Caster', asiFeatOpts: { spells: 'Alarm' } }],
    ['FeatOpts spells hold an object', { asiMode: 'feat', asiFeat: 'Ritual Caster', asiFeatOpts: { spells: [{}] } }],
    ['FeatOpts unknown key', { asiMode: 'feat', asiFeat: 'Resilient', asiFeatOpts: { nested: { a: 1 } } }],
    ['later FeatOpts spells text', { level: 6, cls: 'Fighter', asi2Mode: 'feat', asi2Feat: 'Ritual Caster', asi2FeatOpts: { spells: 'Alarm' } }],
    ['featNoteFor value an object', { featNoteFor: { asi: {} } }],
    ['too many keys in a choice map', { speciesChoice: Object.fromEntries(Array.from({ length: 60 }, (_, i) => ['k' + i, 'v'])) }],
  ];
  for (const [label, patch] of bad) {
    const r = await putKaelen(env, { ...base, level: 4, ...patch });
    assert.equal(r.status, 400, `${label}: ${r.text}`);
  }
  assert.equal((await kaelen(env)).sheetVersion, 1, 'nothing was saved');
});

test('round 2: every shape the server accepts loads in the Forge engine without throwing', async () => {
  const { readFileSync } = await import('node:fs');
  const { loadFixtures } = await import('./support/load-forge.mjs');
  const { run } = await engine();
  const env = setup();
  const sheets = [];
  for (const slug of ROSTER) sheets.push([slug, slug, (await call(env, 'GET', '/c/' + slug, { pin: PARTY })).json.sheet]);
  for (const fx of loadFixtures()) sheets.push(['fixture ' + fx.slug, 'kaelen-nightshade', fx.sheet]);
  const silas = JSON.parse(readFileSync(new URL('./fixtures/character-forge/silas-crane.json', import.meta.url), 'utf8'));
  sheets.push(['fixture silas-crane', 'silas-crane', silas.sheet]);
  const k = sheets.find((s) => s[0] === 'kaelen-nightshade')[2];
  const shaped = [
    ['Resilient with its ability', { level: 4, asiMode: 'feat', asiFeat: 'Resilient', asiFeatOpts: { ability: 'con' } }],
    ['Ritual Caster with rituals', { level: 4, asiMode: 'feat', asiFeat: 'Ritual Caster', asiFeatOpts: { ability: 'cha', spells: ['Find Familiar', 'Alarm'] } }],
    ['Magic Initiate with its spells', { level: 4, asiMode: 'feat', asiFeat: 'Magic Initiate (Wizard)', mi: { Wizard: { c: ['Friends', 'Light'], s: 'Mage Armor', a: 'int' } } }],
    ['Skilled with its picks', { level: 4, asiMode: 'feat', asiFeat: 'Skilled', skillPicks: { ...k.skillPicks, 'skilled:asi': ['Arcana', 'History', 'Nature'] } }],
    ['Pact of the Tome with its lists', { invocations: [{ n: 'Pact of the Tome', t: '', c: ['Guidance', 'Light', 'Thaumaturgy'], s: ['Find Familiar', 'Alarm'] }] }],
    ['an invocation with no target key', { invocations: [{ n: 'Armor of Shadows', c: [], s: [] }] }],
    ['a typed-in feat with a note', { level: 4, asiMode: 'feat', asiFeat: 'Gift of the Metallic Dragon', featNotes: { asi: { link: 'https://5e.tools/feats.html', why: 'Because.' } } }],
    ['a Fighter 6 with both improvements', { level: 6, cls: 'Fighter', subclass: '', asiMode: 'plus2', asiBumpA: 'str', asi2Mode: 'feat', asi2Feat: 'Tough', asi2FeatOpts: {} }],
    ['an empty FeatOpts with blank fields', { level: 4, asiMode: 'feat', asiFeat: 'Resilient', asiFeatOpts: { ability: '', spells: [] } }],
  ];
  for (const [label, patch] of shaped) sheets.push([label, 'kaelen-nightshade', { ...k, ...patch }]);

  for (const [label, slug, sheet] of sheets) {
    const cur = (await call(env, 'GET', '/c/' + slug, { pin: PARTY })).json;
    const put = await call(env, 'PUT', `/c/${slug}/sheet`, { pin: PARTY, body: { sheet, expectedVersion: cur.sheetVersion } });
    assert.equal(put.status, 200, `${label}: ${put.text}`);
    const stored = (await call(env, 'GET', '/c/' + slug, { pin: PARTY })).json.sheet;
    assert.doesNotThrow(() => run(stored), `${label} loads in the engine`);
  }
});

test('round 2: malformed nested values are either refused or load in the engine without throwing', async () => {
  const { run } = await engine();
  const env = setup();
  const base = { ...(await kaelen(env)).sheet, level: 4, asiMode: 'feat', asiFeat: 'Magic Initiate (Wizard)' };
  const junk = [null, 'x', 5, true, [], ['x'], [null], [{}], [['x']], {}, { a: null }, { a: 'x' }, { a: 5 }, { a: ['x'] }, { a: [null] },
    { a: {} }, { a: { b: { c: 1 } } }, { a: { c: 'x', s: [], a: 'int' } }, { lineage: ['High Elf'] }, { two: {} }, { class: 'Insight' },
    { Wizard: 'x' }, { Wizard: { c: 'Friends', s: '', a: 'int' } }, { Wizard: { c: [], s: [], a: 'int' } }, { Wizard: { c: [{}], s: '', a: 'int' } },
    { ability: ['con'] }, { spells: 'Alarm' }, { spells: [{}] }, [{ n: 'Pact of the Tome', c: 'x', s: [] }], [{ n: 'Pact of the Tome' }],
    [{ n: {}, c: [], s: [] }], [{ n: 'Agonizing Blast', t: [], c: [], s: [] }]];
  const fields = ['speciesChoice', 'classChoice', 'subChoice', 'bgAssign', 'skillPicks', 'expertise', 'mi', 'invocations',
    'asiFeatOpts', 'asi2FeatOpts', 'featNotes', 'featNoteFor', 'assign', 'pointBuy', 'cantrips', 'masteries'];
  let accepted = 0, refused = 0, version = 1;
  for (const field of fields) {
    for (const value of junk) {
      const label = `${field} = ${JSON.stringify(value)}`;
      const r = await putKaelen(env, { ...base, [field]: value }, version);
      if (r.status === 400) { refused++; continue; }
      assert.equal(r.status, 200, `${label}: ${r.status} ${r.text}`);
      accepted++;
      version = r.json.sheetVersion;
      const stored = (await kaelen(env)).sheet;
      assert.doesNotThrow(() => run(stored), `${label} was accepted, so the engine must load it`);
    }
  }
  assert.ok(refused > 0 && accepted > 0, `refused ${refused}, accepted ${accepted}`);
});

test('round 2: a refused (429) PIN check does not count toward the global alarm', async () => {
  const env = setup();
  const { alarm } = LIMITS.failedAuthGlobal;
  const ip = '198.51.100.90';
  for (let i = 0; i < alarm + 20; i++) await call(env, 'GET', '/party', { pin: 'hammer' + i, ip });
  const other = '198.51.100.91';
  const tries = [];
  for (let i = 0; i < LIMITS.failedAuth.max; i++) tries.push((await call(env, 'GET', '/party', { pin: 'other' + i, ip: other })).status);
  assert.equal(tries.filter((s) => s === 401).length, LIMITS.failedAuth.max, `another address keeps its full allowance: ${tries}`);
  assert.equal((await call(env, 'GET', '/party', { pin: 'again', ip })).status, 429, 'the hammering address is still locked');
});

test('round 2: PINs shorter than 8 characters are refused with 503 and a clear message', async () => {
  for (const env of [setup({ FORGE_PARTY_PIN: '1234567' }), setup({ FORGE_DM_PIN: 'short' })]) {
    const pin = env.FORGE_PARTY_PIN.length < 8 ? env.FORGE_PARTY_PIN : env.FORGE_DM_PIN;
    const r = await call(env, 'GET', '/party', { pin });
    assert.equal(r.status, 503);
    assert.match(r.json.error, /at least 8 characters/);
    assert.ok(!r.text.includes(pin));
  }
  const ok = setup({ FORGE_PARTY_PIN: '12345678', FORGE_DM_PIN: 'abcdefgh' });
  assert.equal((await call(ok, 'GET', '/party', { pin: '12345678' })).status, 200);
});

test('round 2: two saves of the same version in the same millisecond give one 200 and one 409, never 500', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-12T10:00:00.000Z') });
  const env = setup();
  const base = (await kaelen(env)).sheet;
  const real = env.DB;
  // Hold each save's batch until both saves have read the version.
  const held = [];
  env.DB = {
    ...real,
    batch(stmts) {
      if (!/UPDATE characters SET sheet_json/.test(stmts[0].sql)) return real.batch(stmts);
      return new Promise((resolve, reject) => {
        held.push(() => real.batch(stmts).then(resolve, reject));
        // Then run them one after the other, as D1 does (the fake cannot nest transactions).
        if (held.length === 2) held.reduce((p, go) => p.then(go), Promise.resolve());
      });
    },
  };
  const [a, b] = await Promise.all([putKaelen(env, base, 1), putKaelen(env, base, 1)]);
  assert.deepEqual([a.status, b.status].sort(), [200, 409], `${a.text} / ${b.text}`);
  env.DB = real;
  const hist = env.DB.raw.prepare("SELECT version FROM sheet_versions sv JOIN characters c ON c.id = sv.character_id WHERE c.slug = 'kaelen-nightshade' ORDER BY version").all();
  assert.deepEqual(hist.map((h) => h.version), [1, 2]);
  assert.equal((await kaelen(env)).sheetVersion, 2);
});

test('round 2: only improvement slots the character has reached, with names the Forge uses, become choices', async () => {
  const env = setup();
  const level1 = await saveKaelen(env, { level: 1, hpRolls: [], asiMode: 'feat', asiFeat: 'Lucky' });
  assert.equal(level1.status, 200, level1.text);
  assert.deepEqual(level1.json.feats, [], 'a level 1 sheet has no level 4 improvement');

  const level4 = await saveKaelen(env, { level: 4, asiMode: 'feat', asiFeat: 'Lucky', asi8Mode: 'feat', asi8Feat: 'Tough', asi2Mode: 'feat', asi2Feat: 'Alert' });
  assert.equal(level4.status, 200, level4.text);
  assert.deepEqual(level4.json.feats.map((f) => [f.slot, f.level]), [['asi', 4]], 'no level 8 slot at level 4, no Fighter extra on a Warlock');

  const fighter = await saveKaelen(env, { level: 6, cls: 'Fighter', subclass: '', invocations: [], asiMode: 'plus2', asiBumpA: 'str', asi2Mode: 'feat', asi2Feat: 'Alert' });
  assert.equal(fighter.status, 200, fighter.text);
  assert.deepEqual(fighter.json.feats.map((f) => [f.slot, f.level, f.kind]), [['asi', 4, 'asi'], ['asi2', 6, 'feat']]);

  const unknown = await saveKaelen(env, { level: 4, asi3Mode: 'feat', asi3Feat: 'Lucky' });
  assert.equal(unknown.status, 400, 'a slot the Forge never uses is refused');
});

test("round 2: the server's improvement slots and class extras match the Forge's own", async () => {
  const api = await import('../functions/api/forge/[[path]].js');
  const { D } = await engine();
  const slots = [...D.ASI_LEVELS].map((l, i) => (i === 0 ? 'asi' : 'asi' + l)).concat(['asi2']);
  assert.deepEqual(Object.keys(api.IMPROVEMENT_SLOT_LEVELS).sort(), slots.sort());
  D.ASI_LEVELS.forEach((l, i) => assert.equal(api.IMPROVEMENT_SLOT_LEVELS[i === 0 ? 'asi' : 'asi' + l], l));
  const extras = Object.fromEntries(Object.entries(D.CLASSES).filter(([, c]) => c.extraASI).map(([n, c]) => [n, c.extraASI]));
  assert.deepEqual({ ...api.CLASS_EXTRA_ASI }, extras);
});

test('round 2: the documented restore command rolls a broken sheet back to an earlier version', async () => {
  const { readFileSync } = await import('node:fs');
  const { run } = await engine();
  const doc = readFileSync(new URL('../data/barovia/forge-party.md', import.meta.url), 'utf8');
  const block = doc.slice(doc.indexOf('<!-- restore-command'));
  const sql = /--command "([^"]+)"/.exec(block)[1];
  assert.match(sql, /version = 3\b/);
  assert.match(sql, /slug = 'kaelen-nightshade'/);

  const env = setup();
  await levelUpKaelen(env); // v2
  const v3 = await saveKaelen(env, { appearance: 'Scar over the left eye.' });
  assert.equal(v3.json.sheetVersion, 3);
  const good = (await kaelen(env)).sheet;
  // A broken v4, written straight into D1 (the API itself refuses it).
  const raw = env.DB.raw;
  const row = raw.prepare("SELECT id, sheet_json FROM characters WHERE slug = 'kaelen-nightshade'").get();
  const bad = JSON.stringify({ ...JSON.parse(row.sheet_json), mi: { Wizard: 'not an entry' } });
  raw.prepare("UPDATE characters SET sheet_json = ?, sheet_version = 4 WHERE id = ?").run(bad, row.id);
  raw.prepare("INSERT INTO sheet_versions (character_id, version, sheet_json, saved_by, created_at) VALUES (?, 4, ?, 'party', 'x')").run(row.id, bad);
  assert.throws(() => run(JSON.parse(bad)), 'the broken sheet throws in the engine');

  // A version that does not exist changes nothing.
  assert.throws(() => raw.exec(sql.replace('version = 3', 'version = 99')));
  assert.equal((await kaelen(env)).sheetVersion, 4);

  raw.exec(sql);
  const restored = await kaelen(env);
  assert.equal(restored.sheetVersion, 5);
  assert.deepEqual(restored.sheet, good);
  assert.doesNotThrow(() => run(restored.sheet));
  const hist = raw.prepare('SELECT version, saved_by FROM sheet_versions WHERE character_id = ? ORDER BY version').all(row.id);
  assert.deepEqual(hist.map((h) => [h.version, h.saved_by]), [[1, 'seed'], [2, 'party'], [3, 'party'], [4, 'party'], [5, 'dm']]);
  // The page can save on top of it.
  const next = await putKaelen(env, restored.sheet, 5);
  assert.equal(next.status, 200, next.text);
  assert.equal(next.json.sheetVersion, 6);
});

/* ---------- review round 3 ---------- */

// Object.prototype's own names: the Forge looks names up in plain objects
// (D.FEATS[name], has(), add()), so one of these as a name reaches a function
// or Object.prototype and throws.
const PROTO_NAMES = Object.getOwnPropertyNames(Object.prototype);

// A save of the given sheet, then the stored sheet through the engine:
// 'refused' (400), 'ok' (loads) or the engine's error.
async function saveAndLoad(env, run, slug, sheet) {
  const cur = (await call(env, 'GET', '/c/' + slug, { pin: PARTY })).json;
  const r = await call(env, 'PUT', `/c/${slug}/sheet`, { pin: PARTY, body: { sheet, expectedVersion: cur.sheetVersion } });
  if (r.status === 400) return 'refused';
  assert.equal(r.status, 200, r.text);
  const stored = (await call(env, 'GET', '/c/' + slug, { pin: PARTY })).json.sheet;
  try { run(stored); return 'ok'; } catch (e) { return 'THROWS ' + String(e && e.message).slice(0, 80); }
}

test('round 3: Object.prototype names as feat, list, choice or map names are refused (they throw in the engine)', async () => {
  const { run } = await engine();
  const env = setup();
  const k = (await kaelen(env)).sheet;
  const cases = [
    ['asiFeat constructor', 'kaelen-nightshade', { ...k, level: 4, asiMode: 'feat', asiFeat: 'constructor' }],
    ['Magic Initiate (toString)', 'kaelen-nightshade', { ...k, level: 4, asiMode: 'feat', asiFeat: 'Magic Initiate (toString)' }],
    ['Magic Initiate ( valueOf )', 'kaelen-nightshade', { ...k, level: 4, asiMode: 'feat', asiFeat: 'Magic Initiate ( valueOf )' }],
    ['subclass valueOf', 'kaelen-nightshade', { ...k, subclass: 'valueOf' }],
    ['extraWeapons constructor', 'kaelen-nightshade', { ...k, extraWeapons: ['constructor'] }],
    ['Circle of the Land land toString', 'kaelen-nightshade', { ...k, invocations: [], cls: 'Druid', subclass: 'Circle of the Land', subChoice: { land: 'toString' } }],
    ['mi key __proto__', 'kaelen-nightshade', { ...k, mi: JSON.parse('{"__proto__":{"c":[],"s":"","a":""}}') }],
    ['skillPicks key hasOwnProperty', 'kaelen-nightshade', { ...k, skillPicks: { ...k.skillPicks, hasOwnProperty: ['Arcana'] } }],
    ['invocation target Magic Initiate (constructor)', 'kaelen-nightshade', { ...k, invocations: [{ n: 'Lessons of the First Ones', t: 'Magic Initiate (constructor)', c: [], s: [] }] }],
    ['FeatOpts spell toString', 'kaelen-nightshade', { ...k, level: 4, asiMode: 'feat', asiFeat: 'Ritual Caster', asiFeatOpts: { spells: ['toString'] } }],
  ];
  for (const [label, slug, sheet] of cases) {
    assert.equal(await saveAndLoad(env, run, slug, sheet), 'refused', label);
  }
  for (const name of PROTO_NAMES) {
    const r = await putKaelen(env, { ...k, level: 4, asiMode: 'feat', asiFeat: name });
    assert.equal(r.status, 400, `asiFeat ${name}`);
  }
  // Prose is not a lookup: a character may be called Constructor.
  const prose = await putKaelen(env, { ...k, appearance: 'toString', trait: 'constructor' });
  assert.equal(prose.status, 200, prose.text);
});

test('round 3: speciesAbility must be blank or an ability (Elf lineage casting reads it)', async () => {
  const { run } = await engine();
  const env = setup();
  const eldrad = (await call(env, 'GET', '/c/eldrad-eldradsson', { pin: PARTY })).json.sheet;
  // The engine does throw on it, so it must never be stored.
  assert.throws(() => run({ ...eldrad, speciesAbility: 'Bogus' }));
  for (const speciesAbility of ['Bogus', 'toString', 'STR', ' int']) {
    assert.equal(await saveAndLoad(env, run, 'eldrad-eldradsson', { ...eldrad, speciesAbility }), 'refused', speciesAbility);
  }
  for (const speciesAbility of ['', 'int', 'wis', 'cha']) {
    assert.equal(await saveAndLoad(env, run, 'eldrad-eldradsson', { ...eldrad, speciesAbility }), 'ok', speciesAbility);
  }
});

test('round 3: a seeded fuzz over name fields: every save is refused or loads in the engine', async () => {
  const { run, D } = await engine();
  const env = setup();
  // mulberry32: the same cases every run.
  let seed = 0x5eed3;
  const rand = () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const pick = (a) => a[Math.floor(rand() * a.length)];
  const words = [...PROTO_NAMES, 'Bogus', '', ' ', 'Wizard', 'Cleric', 'Arcana', 'Longsword', 'int', 'Magic Initiate (Wizard)'];
  const word = () => {
    const w = pick(words);
    const r = rand();
    return r < 0.15 ? `Magic Initiate (${w})` : r < 0.25 ? ` ${w} ` : r < 0.3 ? w.toUpperCase() : w;
  };
  const strFields = ['subclass', 'fightingStyle', 'armor', 'equipChoice', 'bgMode', 'bgEquip', 'speciesAbility', 'humanFeat', 'phbSpells', 'asiFeat'];
  const arrFields = ['blessedWarrior', 'druidicWarrior', 'metamagic', 'maneuvers', 'extraWeapons', 'bought', 'masteries', 'cantrips', 'prepared', 'spellbook', 'savant', 'discoveries'];
  const choiceIds = (field) => {
    const ids = new Set(['x']);
    for (const c of Object.values(D.CLASSES)) {
      if (field === 'classChoice' && c.choice) ids.add(c.choice.id);
      for (const s of Object.values(c.subclasses || {})) if (field === 'subChoice') for (const ch of [s.choice, s.choiceSpells]) if (ch) ids.add(ch.id);
    }
    if (field === 'speciesChoice') for (const s of Object.values(D.SPECIES)) if (s.choice) ids.add(s.choice.id);
    return [...ids];
  };
  const subclassesOf = Object.fromEntries(Object.entries(D.CLASSES).map(([n, c]) => [n, Object.keys(c.subclasses || {})]));
  const slugs = ['kaelen-nightshade', 'eldrad-eldradsson', 'karne-blackbeard'];
  const bases = {};
  for (const slug of slugs) bases[slug] = (await call(env, 'GET', '/c/' + slug, { pin: PARTY })).json.sheet;
  const seen = { refused: 0, ok: 0 }, throws = [];
  for (let i = 0; i < 400; i++) {
    const slug = pick(slugs);
    const sheet = { ...bases[slug], level: pick([1, 3, 4, 6]), hpRolls: [] };
    const patch = {};
    for (let n = 1 + Math.floor(rand() * 3); n > 0; n--) {
      const kind = rand();
      if (kind < 0.3) { const f = pick(strFields); patch[f] = word(); if (f === 'asiFeat') patch.asiMode = 'feat'; }
      else if (kind < 0.5) patch[pick(arrFields)] = [word(), word()].slice(0, 1 + Math.floor(rand() * 2));
      else if (kind < 0.7) {
        const f = pick(['speciesChoice', 'classChoice', 'subChoice']);
        if (f === 'subChoice') { const c = pick(Object.keys(subclassesOf).filter((x) => subclassesOf[x].length)); patch.cls = c; patch.subclass = pick(subclassesOf[c]); patch.invocations = []; }
        patch[f] = { [rand() < 0.2 ? word() : pick(choiceIds(f))]: word() };
      } else if (kind < 0.8) patch.mi = { [word()]: { c: [word()], s: word(), a: '' } };
      else if (kind < 0.9) patch.skillPicks = { ...sheet.skillPicks, [rand() < 0.5 ? 'skilled:asi' : word()]: [word()] };
      else { patch.asiMode = 'feat'; patch.asiFeat = pick(['Resilient', 'Ritual Caster', 'Skilled', word()]); patch.asiFeatOpts = { ability: '', skill: word(), spell: word(), spells: [word()] }; }
    }
    const out = await saveAndLoad(env, run, slug, { ...sheet, ...patch });
    if (out === 'refused' || out === 'ok') seen[out]++;
    else throws.push(`${slug} ${JSON.stringify(patch)}: ${out}`);
  }
  assert.deepEqual(throws, [], `${throws.length} accepted saves throw in the engine`);
  assert.ok(seen.ok > 50 && seen.refused > 50, JSON.stringify(seen));
});

test('round 3: a feat signature is a fixed-length hash, so a long choice can still be decided', async () => {
  const env = setup();
  const spells = Array.from({ length: 30 }, (_, i) => 'Spell name number ' + i + ' ' + 'x'.repeat(150));
  const r = await saveKaelen(env, { asiMode: 'feat', asiFeat: 'Ritual Caster', asiFeatOpts: { spells } });
  assert.equal(r.status, 200, r.text);
  assert.match(r.json.feats[0].signature, /^[0-9a-f]{64}$/);
  const d = await dmDecide(env, 'rejected');
  assert.equal(d.status, 200, d.text);
  assert.equal(d.json.feat.status, 'rejected');
  // A signature that is not a hash is refused.
  const bad = await call(env, 'POST', '/c/kaelen-nightshade/feat/asi', { pin: DM, body: { status: 'approved', signature: 'feat:{}' } });
  assert.equal(bad.status, 400);
  // party.js sends back exactly what it loaded.
  const { readFileSync } = await import('node:fs');
  assert.match(readFileSync(new URL('../public/ravenloft-forge/party.js', import.meta.url), 'utf8'), /signature: f\.signature/);
});

test('round 3: a missing mi or skillPicks signs the same as an empty one', async () => {
  const { readFileSync } = await import('node:fs');
  const env = setup();
  const karne = JSON.parse(readFileSync(new URL('../data/barovia/karne-blackbeard.json', import.meta.url), 'utf8'));
  const seeded = (await call(env, 'GET', '/c/karne-blackbeard', { pin: PARTY })).json;
  assert.equal(karne.mi, undefined, 'the Karne file has no mi');
  const sheet = { ...seeded.sheet, level: 4, asiMode: 'feat', asiFeat: 'Magic Initiate (Wizard)' };
  delete sheet.mi;
  const first = await call(env, 'PUT', '/c/karne-blackbeard/sheet', { pin: PARTY, body: { sheet, expectedVersion: seeded.sheetVersion } });
  assert.equal(first.status, 200, first.text);
  assert.equal((await dmDecide(env, 'approved', { slug: 'karne-blackbeard' })).status, 200);
  const again = await call(env, 'PUT', '/c/karne-blackbeard/sheet', { pin: PARTY, body: { sheet: { ...sheet, mi: {} }, expectedVersion: first.json.sheetVersion } });
  assert.equal(again.status, 200, again.text);
  assert.equal(again.json.feats[0].status, 'approved', 'mi: {} is the same choice as no mi');
  const noPicks = { ...sheet, mi: {} };
  delete noPicks.skillPicks;
  const third = await call(env, 'PUT', '/c/karne-blackbeard/sheet', { pin: PARTY, body: { sheet: noPicks, expectedVersion: again.json.sheetVersion } });
  assert.equal(third.status, 200, third.text);
  assert.equal(third.json.feats[0].status, 'approved', 'no skillPicks is the same choice as empty Skilled picks');
});

test('round 3: a PIN secret with spaces or a newline at either end is refused with 503', async () => {
  for (const over of [{ FORGE_PARTY_PIN: '1234567 ' }, { FORGE_DM_PIN: 'abcdefgh\n' }, { FORGE_PARTY_PIN: ' 12345678' }]) {
    const env = setup(over);
    const pin = (over.FORGE_PARTY_PIN || over.FORGE_DM_PIN).trim();
    const r = await call(env, 'GET', '/party', { pin });
    assert.equal(r.status, 503, JSON.stringify(over));
    assert.match(r.json.error, /space/);
    assert.ok(!r.text.includes(pin));
  }
});
