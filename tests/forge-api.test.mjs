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
