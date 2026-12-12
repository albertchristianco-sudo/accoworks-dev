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

  await call(env, 'POST', '/c/kaelen-nightshade/feat/asi', { pin: DM, body: { status: 'approved' } });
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
  const r = await call(env, 'POST', '/c/kaelen-nightshade/feat/asi', { pin: DM, body: { status: 'approved' } });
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
    const r = await call(env, 'POST', '/c/kaelen-nightshade/feat/asi', { pin: DM, body: { status } });
    assert.equal(r.status, 200);
    assert.equal(r.json.feat.status, status);
  }
  const bad = await call(env, 'POST', '/c/kaelen-nightshade/feat/asi', { pin: DM, body: { status: 'maybe' } });
  assert.equal(bad.status, 400);
  const none = await call(env, 'POST', '/c/kaelen-nightshade/feat/asi8', { pin: DM, body: { status: 'approved' } });
  assert.equal(none.status, 404);
});

test('an approved feat stays approved when the player edits the note, and resets when the feat changes', async () => {
  const env = setup();
  await levelUpKaelen(env);
  await call(env, 'POST', '/c/kaelen-nightshade/feat/asi', { pin: DM, body: { status: 'approved' } });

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
  await call(env, 'POST', '/c/kaelen-nightshade/feat/asi', { pin: DM, body: { status: 'approved' } });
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
  await call(env, 'POST', '/c/kaelen-nightshade/feat/asi', { pin: DM, body: { status: 'approved' } });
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
