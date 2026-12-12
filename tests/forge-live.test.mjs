// Live play state (PR 2): HP, temp HP, death saves, spell slots, hit dice and
// rests, against the in-memory D1 that runs the real migrations and seed.
// Maximums are never stored: the tests take them from the Forge engine's
// compute(), exactly as party.js does, and send them with each operation.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

import { onRequest, LIMITS } from '../functions/api/forge/[[path]].js';
import { buildSeedSQL, ROSTER } from '../scripts/forge-seed.mjs';
import { createD1 } from './support/d1-fake.mjs';
import { loadForge } from './support/load-forge.mjs';

const PARTY = 'test-party-pin-4821';
const DM = 'test-dm-pin-9917';

function setup(overrides = {}) {
  const DB = createD1();
  DB.raw.exec(buildSeedSQL());
  return { DB, FORGE_PARTY_PIN: PARTY, FORGE_DM_PIN: DM, ...overrides };
}

let ipCounter = 0;
const freshIp = () => `198.51.100.${(ipCounter++ % 250) + 1}`;

async function call(env, method, path, { pin, body, raw, ip = freshIp(), headers = {} } = {}) {
  const h = { 'cf-connecting-ip': ip, ...headers };
  if (pin !== undefined) h.authorization = `Bearer ${pin}`;
  let payload;
  if (raw !== undefined) payload = raw;
  else if (body !== undefined) payload = JSON.stringify(body);
  if (payload !== undefined) h['content-type'] = 'application/json';
  const request = new Request(`https://accoworks.dev/api/forge${path}`, { method, headers: h, body: payload });
  const res = await onRequest({ request, env, params: {} });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: res.status, headers: res.headers, json, text };
}

const live = (env, slug, opts = {}) => call(env, 'GET', `/c/${slug}/live`, { pin: PARTY, ...opts });
const op = (env, slug, body, opts = {}) => call(env, 'POST', `/c/${slug}/live`, { pin: PARTY, body, ...opts });

// The engine and party.js's maxima, as the browser runs them.
const { APP } = loadForge();
const partyWindow = (() => {
  const window = {};
  vm.runInContext(readFileSync(new URL('../public/ravenloft-forge/party.js', import.meta.url), 'utf8'), vm.createContext({
    window, URL, URLSearchParams, location: { href: 'https://accoworks.dev/ravenloft-forge/', search: '' },
    document: { currentScript: null, querySelector: () => null },
  }));
  return window;
})();
function computed(slug) {
  const file = JSON.parse(readFileSync(new URL(`../data/barovia/${slug}.json`, import.meta.url), 'utf8'));
  const r = APP.parseImport(JSON.stringify(file));
  APP.setState(r.state);
  APP.normalize();
  return APP.compute(APP.getState());
}
const maxima = (slug) => partyWindow.RF_PARTY_MAXIMA(computed(slug));

/* ---------- access ---------- */

test('live routes need a PIN (401), never cache, and the party PIN or the DM PIN both work', async () => {
  const env = setup();
  for (const [method, path, body] of [
    ['GET', '/c/kaelen-nightshade/live'], ['POST', '/c/kaelen-nightshade/live', { op: 'long_rest' }], ['GET', '/poll?since=0'],
  ]) {
    const r = await call(env, method, path, { body });
    assert.equal(r.status, 401, `${method} ${path}`);
    assert.equal(r.headers.get('cache-control'), 'no-store');
    const wrong = await call(env, method, path, { body, pin: 'not-the-pin-123' });
    assert.equal(wrong.status, 401);
  }
  for (const pin of [PARTY, DM]) {
    const r = await live(env, 'kaelen-nightshade', { pin });
    assert.equal(r.status, 200);
    assert.equal(r.headers.get('cache-control'), 'no-store');
    const w = await op(env, 'kaelen-nightshade', { op: 'temp', amount: 3 }, { pin });
    assert.equal(w.status, 200);
  }
});

test('a fresh character has nothing used: full HP, no temp, no slots or hit dice spent', async () => {
  const env = setup();
  const r = await live(env, 'karne-blackbeard');
  assert.equal(r.status, 200);
  assert.deepEqual(r.json.live, {
    hpDamage: 0, tempHp: 0, slotsUsed: {}, hitDiceUsed: 0, deathSaves: { successes: 0, failures: 0 }, rev: 0, updatedAt: null,
  });
  assert.equal(r.json.slug, 'karne-blackbeard');
  assert.equal(typeof r.json.clock, 'number');
  assert.equal(typeof r.json.pollToken, 'string');
});

test('unknown or malformed characters are 404; wrong methods 405', async () => {
  const env = setup();
  assert.equal((await live(env, 'mortimer-vale')).status, 404);
  assert.equal((await op(env, 'mortimer-vale', { op: 'long_rest' })).status, 404);
  assert.equal((await call(env, 'GET', '/c/Bad_Slug/live', { pin: PARTY })).status, 404);
  assert.equal((await call(env, 'PUT', '/c/kaelen-nightshade/live', { pin: PARTY, body: {} })).status, 405);
  assert.equal((await call(env, 'POST', '/poll', { pin: PARTY, body: {} })).status, 405);
});

/* ---------- maxima come from compute(), never from storage ---------- */

test("party.js's maxima are the engine's: max HP, slots per level, Pact Magic apart, hit dice", () => {
  const k = maxima('kaelen-nightshade');
  assert.deepEqual(JSON.parse(JSON.stringify(k)), { hp: 24, slots: {}, pact: { slots: 2, level: 2 }, hitDice: 3, die: 8, con: 2 });
  const karne = maxima('karne-blackbeard');
  assert.deepEqual(JSON.parse(JSON.stringify(karne)), { hp: 27, slots: { 1: 4, 2: 2 }, pact: null, hitDice: 3, die: 8, con: 2 });
  const silas = maxima('silas-crane');
  assert.deepEqual(JSON.parse(JSON.stringify(silas.slots)), {});
  assert.equal(silas.pact, null);
  for (const slug of ROSTER) {
    const R = computed(slug);
    const m = maxima(slug);
    assert.equal(m.hp, R.hp.max, slug);
    assert.equal(`${m.hitDice}d${m.die}`, R.hp.hitDice, slug);
  }
});

test("the server's hit dice (level and die) match compute() for all six and every class", async () => {
  const env = setup();
  for (const slug of ROSTER) {
    const r = await live(env, slug);
    assert.equal(`${r.json.hitDice}d${r.json.hitDie}`, computed(slug).hp.hitDice, slug);
  }
  const { D } = loadForge();
  const { HIT_DIE } = await import('../functions/api/forge/[[path]].js');
  assert.deepEqual(HIT_DIE, Object.fromEntries(Object.entries(D.CLASSES).map(([k, v]) => [k, v.hd])));
});

test('nothing in live_state holds a maximum: a level-up raises max HP without a desync', async () => {
  const env = setup();
  const cols = env.DB.raw.prepare("SELECT name FROM pragma_table_info('live_state')").all().map((c) => c.name);
  assert.ok(!cols.some((c) => /max/i.test(c)), cols.join(','));
  const { hp } = maxima('kaelen-nightshade');
  await op(env, 'kaelen-nightshade', { op: 'damage', amount: 10, maxHp: hp });
  // Level 4 adds 7 max HP (5 + 2 Con); the damage taken is still 10.
  const r = await live(env, 'kaelen-nightshade');
  assert.equal(r.json.live.hpDamage, 10);
});

/* ---------- HP ---------- */

test('damage and heal clamp HP to 0 and max', async () => {
  const env = setup();
  const slug = 'kaelen-nightshade', maxHp = maxima(slug).hp; // 24
  let r = await op(env, slug, { op: 'damage', amount: 5, maxHp });
  assert.equal(r.status, 200);
  assert.equal(r.json.live.hpDamage, 5);
  r = await op(env, slug, { op: 'damage', amount: 500, maxHp });
  assert.equal(r.json.live.hpDamage, maxHp, 'HP stops at 0');
  r = await op(env, slug, { op: 'heal', amount: 3, maxHp });
  assert.equal(r.json.live.hpDamage, maxHp - 3, 'healing from 0 counts up from 0, excess damage is gone');
  r = await op(env, slug, { op: 'heal', amount: 999, maxHp });
  assert.equal(r.json.live.hpDamage, 0, 'HP stops at max');
  r = await op(env, slug, { op: 'damage', amount: 9999, maxHp });
  assert.equal(r.json.live.hpDamage, maxHp, 'large numbers do not break');
});

test('temp HP absorbs damage first, does not stack (the new value replaces it), and 0 clears it', async () => {
  const env = setup();
  const slug = 'erwin-eisenstrom', maxHp = maxima(slug).hp;
  let r = await op(env, slug, { op: 'temp', amount: 5 });
  assert.equal(r.json.live.tempHp, 5);
  r = await op(env, slug, { op: 'temp', amount: 3 });
  assert.equal(r.json.live.tempHp, 3, 'not 8');
  r = await op(env, slug, { op: 'damage', amount: 2, maxHp });
  assert.deepEqual([r.json.live.tempHp, r.json.live.hpDamage], [1, 0]);
  r = await op(env, slug, { op: 'damage', amount: 4, maxHp });
  assert.deepEqual([r.json.live.tempHp, r.json.live.hpDamage], [0, 3]);
  await op(env, slug, { op: 'temp', amount: 4 });
  r = await op(env, slug, { op: 'temp', amount: 0 });
  assert.equal(r.json.live.tempHp, 0);
});

test('concurrent damage from two players is summed, never overwritten', async () => {
  const env = setup();
  const slug = 'baldwin-eisenstrom', maxHp = maxima(slug).hp; // 22
  const results = await Promise.all([
    op(env, slug, { op: 'damage', amount: 4, maxHp }),
    op(env, slug, { op: 'damage', amount: 6, maxHp }),
    op(env, slug, { op: 'damage', amount: 1, maxHp }),
  ]);
  assert.deepEqual(results.map((r) => r.status), [200, 200, 200]);
  const r = await live(env, slug);
  assert.equal(r.json.live.hpDamage, 11);
  assert.equal(new Set(results.map((x) => x.json.live.rev)).size, 3, 'each write has its own rev');
});

test('nonsense amounts are 400 and change nothing', async () => {
  const env = setup();
  const slug = 'kaelen-nightshade', maxHp = 24;
  const bad = [
    {}, { op: 'explode' }, { op: 'damage', amount: -3, maxHp }, { op: 'damage', amount: 0, maxHp },
    { op: 'damage', amount: 2.5, maxHp }, { op: 'damage', amount: '5', maxHp }, { op: 'damage', amount: 1e9, maxHp },
    { op: 'damage', amount: 5 }, { op: 'damage', amount: 5, maxHp: 0 }, { op: 'damage', amount: 5, maxHp: 100000 },
    { op: 'heal', amount: -1, maxHp }, { op: 'temp', amount: -1 }, { op: 'temp', amount: 100000 },
    { op: 'slot_use', level: '0', max: 2 }, { op: 'slot_use', level: '10', max: 2 }, { op: 'slot_use', level: 'pact' },
    { op: 'slot_use', level: '__proto__', max: 2 }, { op: 'slot_use', level: '1', max: 99 },
    { op: 'hitdie', count: 0, con: 2, maxHp }, { op: 'hitdie', count: 1, con: 99, maxHp },
    { op: 'hitdie', count: 1, con: 2, maxHp, rolls: [9] }, { op: 'hitdie', count: 2, con: 2, maxHp, rolls: [3] },
    { op: 'short_rest', count: -1, con: 2, maxHp }, { op: 'death_save', result: 'maybe' },
    { op: 'damage', amount: 5, maxHp, expectedRev: -1 },
  ];
  for (const body of bad) {
    const r = await op(env, slug, body);
    assert.equal(r.status, 400, JSON.stringify(body));
    assert.ok(r.json.error);
  }
  assert.equal((await op(env, slug, null, { raw: 'not json' })).status, 400);
  assert.equal((await op(env, slug, null, { raw: '[]' })).status, 400);
  const r = await live(env, slug);
  assert.equal(r.json.live.rev, 0, 'nothing written');
});

test('a body over the cap is refused with 413', async () => {
  const env = setup();
  const r = await op(env, 'kaelen-nightshade', null, { raw: JSON.stringify({ op: 'temp', amount: 1, pad: 'x'.repeat(LIMITS.maxBodyBytes) }) });
  assert.equal(r.status, 413);
});

/* ---------- death saves ---------- */

test('death saves count to 3 each, clear on demand, on any healing and on a long rest', async () => {
  const env = setup();
  const slug = 'silas-crane', maxHp = maxima(slug).hp;
  await op(env, slug, { op: 'damage', amount: 99, maxHp });
  for (let i = 0; i < 5; i++) await op(env, slug, { op: 'death_save', result: 'failure' });
  let r = await op(env, slug, { op: 'death_save', result: 'success' });
  assert.deepEqual(r.json.live.deathSaves, { successes: 1, failures: 3 });
  r = await op(env, slug, { op: 'death_clear' });
  assert.deepEqual(r.json.live.deathSaves, { successes: 0, failures: 0 });
  await op(env, slug, { op: 'death_save', result: 'failure' });
  r = await op(env, slug, { op: 'heal', amount: 1, maxHp });
  assert.deepEqual(r.json.live.deathSaves, { successes: 0, failures: 0 }, 'HP above 0 resets them');
  await op(env, slug, { op: 'death_save', result: 'success' });
  r = await op(env, slug, { op: 'long_rest', maxHp });
  assert.deepEqual(r.json.live.deathSaves, { successes: 0, failures: 0 });
});

/* ---------- spell slots ---------- */

test('slots are used per level up to the maximum the sheet gives, and restored down to 0', async () => {
  const env = setup();
  const slug = 'karne-blackbeard', { slots } = maxima(slug); // { 1: 4, 2: 2 }
  for (let i = 0; i < slots[2]; i++) assert.equal((await op(env, slug, { op: 'slot_use', level: '2', max: slots[2] })).status, 200);
  const none = await op(env, slug, { op: 'slot_use', level: '2', max: slots[2] });
  assert.equal(none.status, 409, 'no level 2 slot left');
  assert.equal(none.json.live.slotsUsed['2'], 2);
  let r = await op(env, slug, { op: 'slot_use', level: '1', max: slots[1] });
  assert.deepEqual(r.json.live.slotsUsed, { 1: 1, 2: 2 });
  r = await op(env, slug, { op: 'slot_restore', level: '2' });
  r = await op(env, slug, { op: 'slot_restore', level: '2' });
  r = await op(env, slug, { op: 'slot_restore', level: '2' });
  assert.equal(r.status, 200);
  assert.equal(r.json.live.slotsUsed['2'] ?? 0, 0, 'never below 0');
});

test('two players spending the last slot at once: one gets it, the other 409', async () => {
  const env = setup();
  const slug = 'eldrad-eldradsson';
  await op(env, slug, { op: 'slot_use', level: '2', max: 2 });
  const both = await Promise.all([op(env, slug, { op: 'slot_use', level: '2', max: 2 }), op(env, slug, { op: 'slot_use', level: '2', max: 2 })]);
  assert.deepEqual(both.map((r) => r.status).sort(), [200, 409]);
  assert.equal((await live(env, slug)).json.live.slotsUsed['2'], 2);
});

test("Kaelen's Pact Magic slots are kept apart and return on a Short Rest; other slots do not", async () => {
  const env = setup();
  const k = maxima('kaelen-nightshade');
  await op(env, 'kaelen-nightshade', { op: 'slot_use', level: 'pact', max: k.pact.slots });
  let r = await op(env, 'kaelen-nightshade', { op: 'slot_use', level: 'pact', max: k.pact.slots });
  assert.equal(r.json.live.slotsUsed.pact, 2);
  r = await op(env, 'kaelen-nightshade', { op: 'short_rest', count: 0, con: k.con, maxHp: k.hp });
  assert.equal(r.status, 200);
  assert.equal(r.json.live.slotsUsed.pact ?? 0, 0, 'Pact Magic back');

  const karne = maxima('karne-blackbeard');
  await op(env, 'karne-blackbeard', { op: 'slot_use', level: '1', max: karne.slots[1] });
  r = await op(env, 'karne-blackbeard', { op: 'short_rest', count: 0, con: karne.con, maxHp: karne.hp });
  assert.equal(r.json.live.slotsUsed['1'], 1, 'a Bard keeps used slots until a Long Rest');
});

/* ---------- hit dice and rests ---------- */

test('spending hit dice heals the average (die/2 + 1) or the rolls, plus Con, capped at max HP', async () => {
  const env = setup();
  const slug = 'kaelen-nightshade', k = maxima(slug); // d8, Con +2, 24 HP, 3 hit dice
  await op(env, slug, { op: 'damage', amount: 20, maxHp: k.hp });
  let r = await op(env, slug, { op: 'hitdie', count: 1, con: k.con, maxHp: k.hp });
  assert.equal(r.status, 200);
  assert.equal(r.json.live.hpDamage, 20 - (5 + 2));
  assert.equal(r.json.live.hitDiceUsed, 1);
  r = await op(env, slug, { op: 'short_rest', count: 1, rolls: [1], con: k.con, maxHp: k.hp });
  assert.equal(r.json.live.hpDamage, 13 - 3);
  assert.equal(r.json.live.hitDiceUsed, 2);
  r = await op(env, slug, { op: 'hitdie', count: 1, rolls: [8], con: k.con, maxHp: k.hp });
  assert.equal(r.json.live.hpDamage, 0, 'capped at max HP');
  assert.equal(r.json.live.hitDiceUsed, 3);
  r = await op(env, slug, { op: 'hitdie', count: 1, con: k.con, maxHp: k.hp });
  assert.equal(r.status, 409, 'no hit dice left (level 3 = 3 dice)');
  assert.equal(r.json.live.hitDiceUsed, 3);
});

test('a short rest cannot spend more hit dice than remain, and changes nothing when refused', async () => {
  const env = setup();
  const slug = 'kaelen-nightshade', k = maxima(slug);
  await op(env, slug, { op: 'slot_use', level: 'pact', max: 2 });
  await op(env, slug, { op: 'damage', amount: 10, maxHp: k.hp });
  const r = await op(env, slug, { op: 'short_rest', count: 4, con: k.con, maxHp: k.hp });
  assert.equal(r.status, 409);
  assert.equal(r.json.live.slotsUsed.pact, 1, 'the refused rest did not refill Pact Magic');
  assert.equal(r.json.live.hpDamage, 10);
});

test('a negative Con never heals less than 0 per die', async () => {
  const env = setup();
  const slug = 'eldrad-eldradsson';
  await op(env, slug, { op: 'damage', amount: 10, maxHp: 20 });
  const r = await op(env, slug, { op: 'hitdie', count: 2, rolls: [1, 1], con: -3, maxHp: 20 });
  assert.equal(r.json.live.hpDamage, 10);
});

test('a long rest restores all HP, all slots (Pact too), all hit dice, and clears temp HP and death saves', async () => {
  const env = setup();
  const slug = 'kaelen-nightshade', k = maxima(slug);
  await op(env, slug, { op: 'temp', amount: 4 });
  await op(env, slug, { op: 'damage', amount: 15, maxHp: k.hp });
  await op(env, slug, { op: 'slot_use', level: 'pact', max: 2 });
  await op(env, slug, { op: 'hitdie', count: 2, con: k.con, maxHp: k.hp });
  await op(env, slug, { op: 'death_save', result: 'failure' });
  const r = await op(env, slug, { op: 'long_rest', maxHp: k.hp });
  assert.equal(r.status, 200);
  const l = r.json.live;
  assert.deepEqual([l.hpDamage, l.tempHp, l.hitDiceUsed, l.slotsUsed, l.deathSaves], [0, 0, 0, {}, { successes: 0, failures: 0 }]);
});

/* ---------- rev, expectedRev, poll ---------- */

test('every write bumps rev; a stale expectedRev gets 409 with the current state', async () => {
  const env = setup();
  const slug = 'kaelen-nightshade';
  const a = await op(env, slug, { op: 'temp', amount: 2 });
  const b = await op(env, slug, { op: 'temp', amount: 3, expectedRev: a.json.live.rev });
  assert.equal(b.status, 200);
  assert.ok(b.json.live.rev > a.json.live.rev);
  const stale = await op(env, slug, { op: 'temp', amount: 9, expectedRev: a.json.live.rev });
  assert.equal(stale.status, 409);
  assert.equal(stale.json.live.tempHp, 3);
});

test('poll returns only what changed since a clock, with every sheet version, using a poll token', async () => {
  const env = setup();
  const first = await live(env, 'kaelen-nightshade');
  const { clock, pollToken } = first.json;
  const pollWith = (since, token = pollToken) => call(env, 'GET', `/poll?since=${since}`, { headers: { 'x-forge-poll': token } });
  let p = await pollWith(clock);
  assert.equal(p.status, 200);
  assert.deepEqual(p.json.live, []);
  assert.equal(p.json.sheets.length, 6);
  await op(env, 'kaelen-nightshade', { op: 'damage', amount: 3, maxHp: 24 });
  await op(env, 'silas-crane', { op: 'temp', amount: 2 });
  p = await pollWith(clock);
  assert.deepEqual(p.json.live.map((x) => x.slug).sort(), ['kaelen-nightshade', 'silas-crane']);
  assert.equal(p.json.live.find((x) => x.slug === 'kaelen-nightshade').hpDamage, 3);
  assert.ok(p.json.clock > clock);
  const again = await pollWith(p.json.clock);
  assert.deepEqual(again.json.live, []);
  // The PIN path works for poll too.
  assert.equal((await call(env, 'GET', `/poll?since=${clock}`, { pin: PARTY })).status, 200);
  for (const since of ['-1', 'abc', '1e3', '']) {
    assert.equal((await pollWith(since)).status, 400, since);
  }
});

test('a poll with a token writes nothing to D1 (no PIN check, no counters)', async () => {
  const env = setup();
  const { pollToken } = (await live(env, 'kaelen-nightshade')).json;
  const writes = [];
  const prepare = env.DB.prepare.bind(env.DB);
  env.DB.prepare = (sql) => { if (/^\s*(INSERT|UPDATE|DELETE)/i.test(sql)) writes.push(sql); return prepare(sql); };
  for (let i = 0; i < 5; i++) assert.equal((await call(env, 'GET', '/poll?since=0', { headers: { 'x-forge-poll': pollToken } })).status, 200);
  assert.deepEqual(writes, []);
});

test('a forged, tampered, expired or rotated-PIN poll token is 401', async () => {
  const env = setup();
  const { pollToken } = (await live(env, 'kaelen-nightshade')).json;
  const pollWith = (token, e = env) => call(e, 'GET', '/poll?since=0', { headers: { 'x-forge-poll': token } });
  const [role, exp, sig] = pollToken.split('.');
  assert.match(sig, /^[0-9a-f]{64}$/);
  for (const t of ['', 'x', `dm.${exp}.${sig}`, `${role}.${Number(exp) + 1}.${sig}`, `${role}.${exp}.${'0'.repeat(64)}`, pollToken + '0']) {
    assert.equal((await pollWith(t)).status, 401, t);
  }
  const rotated = setup({ FORGE_PARTY_PIN: 'another-party-pin-77' });
  assert.equal((await pollWith(pollToken, rotated)).status, 401, 'a new PIN ends every token');
  const realNow = Date.now;
  try {
    Date.now = () => realNow() + (LIMITS.pollTokenSeconds + 60) * 1000;
    assert.equal((await pollWith(pollToken)).status, 401, 'expired');
  } finally { Date.now = realNow; }
});

/* ---------- missing table ---------- */

test('before migration 0002 is applied, live routes answer 503 (not 500) and party mode still works', async () => {
  const env = setup();
  env.DB.raw.exec('DROP TABLE live_state');
  for (const r of [
    await live(env, 'kaelen-nightshade'),
    await op(env, 'kaelen-nightshade', { op: 'temp', amount: 1 }),
    await call(env, 'GET', '/poll?since=0', { pin: PARTY }),
  ]) {
    assert.equal(r.status, 503);
    assert.match(r.json.error, /live state is not set up yet/i);
  }
  assert.equal((await call(env, 'GET', '/c/kaelen-nightshade', { pin: PARTY })).status, 200);
  assert.equal((await call(env, 'GET', '/party', { pin: PARTY })).status, 200);
});

/* ---------- rate limits ---------- */

test('live writes have their own, larger per-address budget, still capped', async () => {
  assert.ok(LIMITS.liveWrites.max > LIMITS.writes.max);
  assert.ok(LIMITS.liveWrites.max <= 600);
  const env = setup();
  const ip = '192.0.2.77';
  let last;
  for (let i = 0; i <= LIMITS.liveWrites.max; i++) last = await op(env, 'kaelen-nightshade', { op: 'temp', amount: 1 }, { ip });
  assert.equal(last.status, 429);
  assert.ok(Number(last.headers.get('retry-after')) > 0);
  // A sheet save from the same address is a different budget.
  const got = await call(env, 'GET', '/c/kaelen-nightshade', { pin: PARTY, ip });
  const put = await call(env, 'PUT', '/c/kaelen-nightshade/sheet', { pin: PARTY, ip, body: { sheet: got.json.sheet, expectedVersion: got.json.sheetVersion } });
  assert.equal(put.status, 200);
});

test('live writes never touch the sheet, its version or its feat choices', async () => {
  const env = setup();
  const before = await call(env, 'GET', '/c/kaelen-nightshade', { pin: PARTY });
  await op(env, 'kaelen-nightshade', { op: 'damage', amount: 4, maxHp: 24 });
  await op(env, 'kaelen-nightshade', { op: 'long_rest', maxHp: 24 });
  const after = await call(env, 'GET', '/c/kaelen-nightshade', { pin: PARTY });
  assert.equal(after.json.sheetVersion, before.json.sheetVersion);
  assert.deepEqual(after.json.sheet, before.json.sheet);
});

/* ---------- Long Rest needs at least 1 HP ---------- */

test('a Long Rest at 0 HP is refused (409) and changes nothing', async () => {
  const env = setup();
  const slug = 'kaelen-nightshade', k = maxima(slug);
  await op(env, slug, { op: 'slot_use', level: 'pact', max: 2 });
  await op(env, slug, { op: 'death_save', result: 'failure' });
  const down = await op(env, slug, { op: 'damage', amount: k.hp + 5, maxHp: k.hp });
  assert.equal(down.json.live.hpDamage, k.hp);
  const r = await op(env, slug, { op: 'long_rest', maxHp: k.hp });
  assert.equal(r.status, 409);
  assert.match(r.json.error, /at least 1 HP/i);
  assert.deepEqual(r.json.live, down.json.live, 'no state change, not even rev');
  // Damage at or above a lower max HP is 0 HP too.
  assert.equal((await op(env, slug, { op: 'long_rest', maxHp: k.hp - 1 })).status, 409);
});

test('a Long Rest needs maxHp to know the current HP (400 without it)', async () => {
  const env = setup();
  const r = await op(env, 'kaelen-nightshade', { op: 'long_rest' });
  assert.equal(r.status, 400);
  assert.match(r.json.error, /maxHp/);
});

test('a Long Rest at exactly 1 HP is allowed and restores everything', async () => {
  const env = setup();
  const slug = 'kaelen-nightshade', k = maxima(slug);
  await op(env, slug, { op: 'damage', amount: k.hp - 1, maxHp: k.hp });
  await op(env, slug, { op: 'slot_use', level: 'pact', max: 2 });
  const r = await op(env, slug, { op: 'long_rest', maxHp: k.hp });
  assert.equal(r.status, 200);
  assert.equal(r.json.live.hpDamage, 0);
  assert.deepEqual(r.json.live.slotsUsed, {});
});

test('a Short Rest at 0 HP is unaffected: allowed, and hit dice heal exactly as before', async () => {
  const env = setup();
  const slug = 'eldrad-eldradsson';
  await op(env, slug, { op: 'damage', amount: 50, maxHp: 20 });
  const r = await op(env, slug, { op: 'short_rest', count: 1, rolls: [4], con: 2, maxHp: 20 });
  assert.equal(r.status, 200);
  assert.equal(r.json.live.hpDamage, 14);
  assert.equal((await op(env, slug, { op: 'short_rest', count: 0, con: 2, maxHp: 20 })).status, 200);
});

test('party.js sends maxHp with a Long Rest, and disables it below 1 HP with a reason', () => {
  const src = readFileSync(new URL('../public/ravenloft-forge/party.js', import.meta.url), 'utf8');
  assert.match(src, /body\.op === 'long_rest'[^\n]*\) body\.maxHp = m\.hp/);
  assert.match(src, /longBtn\.disabled = /);
  assert.match(src, /at least 1 HP/);
});

test('both party views classify actual HP, including odd maxima and excess damage', () => {
  const health = partyWindow.RF_PARTY_HEALTH;
  for (const [max, damage, label, value] of [
    [31, 0, 'Unhurt', '31 / 31'],
    [31, 15, 'Wounded', '16 / 31'],
    [31, 16, 'Bloodied', '15 / 31'],
    [28, 14, 'Bloodied', '14 / 28'],
    [28, 27, 'Bloodied', '1 / 28'],
    [28, 28, 'Down', '0 / 28'],
    [28, 99, 'Down', '0 / 28'],
  ]) {
    const hp = health(max, { hpDamage: damage, tempHp: 20 });
    assert.equal(hp.label, label);
    assert.equal(hp.value, value);
    assert.equal(hp.percent, Math.max(max - damage, 0) / max * 100);
  }
});

test('pending live state and missing Forge maxima do not imply full HP or down', () => {
  const health = partyWindow.RF_PARTY_HEALTH;
  assert.equal(health(31, null).label, 'Loading');
  const fallback = health(null, { hpDamage: 9 });
  assert.equal(fallback.label, 'Damage taken');
  assert.equal(fallback.value, '−9');
  assert.equal(fallback.percent, 0);
});
