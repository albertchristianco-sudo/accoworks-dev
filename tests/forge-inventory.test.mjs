// Loot, rewards and coin on the play-sheet hub: POST /api/forge/c/:slug/inventory
// against the in-memory D1 that runs the real migrations and seed. The
// inventory lives on the sheet, owned by the server: sheet saves keep it, and a
// save from an older copy cannot wipe it.
import assert from 'node:assert/strict';
import test from 'node:test';

import { onRequest, INVENTORY_LIMITS, INVENTORY_BYTES, LIMITS } from '../functions/api/forge/[[path]].js';
import { buildSeedSQL } from '../scripts/forge-seed.mjs';
import { createD1 } from './support/d1-fake.mjs';

const KARNE = 'karne-blackbeard';
const SILAS = 'silas-crane';
const START = { pp: 0, gp: 30, ep: 0, sp: 0, cp: 0 };

function setup() {
  const DB = createD1();
  DB.raw.exec(buildSeedSQL());
  return { DB };
}
let ip = 0;
async function call(env, method, path, actor, body, fixedIp) {
  const headers = { 'cf-connecting-ip': fixedIp || `192.0.2.${(ip++ % 250) + 1}` };
  if (actor) headers['x-forge-actor'] = actor;
  if (body !== undefined) headers['content-type'] = 'application/json';
  const res = await onRequest({
    request: new Request(`https://accoworks.dev/api/forge${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }),
    env, params: {},
  });
  return { status: res.status, json: await res.json() };
}
const inv = (env, body, actor = KARNE, slug = KARNE) => call(env, 'POST', `/c/${slug}/inventory`, actor, body);
const sheetOf = async (env, slug = KARNE) => (await call(env, 'GET', `/c/${slug}`, KARNE)).json;

/* ---------- items ---------- */

test('add an item, change its quantity, remove it; each change is a new sheet version', async () => {
  const env = setup();
  const a = await inv(env, { op: 'item_add', name: '  Silver   dagger ', qty: 2, note: 'From the crypt', reason: 'looted from the crypt' });
  assert.equal(a.status, 200, JSON.stringify(a.json));
  assert.equal(a.json.sheetVersion, 2);
  assert.deepEqual(a.json.inventory.items, [{ id: 'i1', name: 'Silver dagger', qty: 2, note: 'From the crypt' }]);
  // The same name again adds up.
  const b = await inv(env, { op: 'item_add', name: 'silver DAGGER', qty: 1 });
  assert.equal(b.json.inventory.items[0].qty, 3);
  const q = await inv(env, { op: 'item_qty', id: 'i1', delta: -2 });
  assert.equal(q.status, 200);
  assert.equal(q.json.inventory.items[0].qty, 1);
  const r = await inv(env, { op: 'item_remove', id: 'i1', expectedQty: 1, reason: 'sold' });
  assert.equal(r.status, 200);
  assert.deepEqual(r.json.inventory.items, []);
  const s = await sheetOf(env);
  assert.equal(s.sheetVersion, 5);
  assert.deepEqual(s.sheet.inventory.items, []);
  assert.deepEqual(s.sheet.inventory.log.map((x) => x.text),
    ['Removed 1 Silver dagger', 'Silver dagger: 3 to 1', 'Added 1 silver DAGGER', 'Added 2 Silver dagger']);
  assert.equal(s.sheet.inventory.log[3].reason, 'looted from the crypt');
  assert.equal(s.sheet.inventory.log[0].by, KARNE);
  assert.match(s.sheet.inventory.log[0].at, /^\d{4}-\d\d-\d\dT/);
});

test('quantities and items are bounded; an unknown or stale item is refused', async () => {
  const env = setup();
  for (const qty of [0, -1, 1.5, '2', INVENTORY_LIMITS.qty + 1, null]) {
    assert.equal((await inv(env, { op: 'item_add', name: 'Torch', qty })).status, 400, `qty ${qty}`);
  }
  assert.equal((await inv(env, { op: 'item_add', name: 'Torch', qty: INVENTORY_LIMITS.qty })).status, 200);
  assert.equal((await inv(env, { op: 'item_add', name: 'Torch', qty: 1 })).status, 409, 'would pass the cap');
  assert.equal((await inv(env, { op: 'item_qty', id: 'i1', delta: 0 })).status, 400);
  assert.equal((await inv(env, { op: 'item_qty', id: 'i1', delta: -INVENTORY_LIMITS.qty })).status, 409, 'remove, not zero');
  assert.equal((await inv(env, { op: 'item_qty', id: 'i99', delta: 1 })).status, 409);
  assert.equal((await inv(env, { op: 'item_remove', id: 'x1', expectedQty: 1 })).status, 400);
  assert.equal((await inv(env, { op: 'item_remove', id: 'i1' })).status, 400, 'a removal names the quantity seen');
  for (let i = 1; i < INVENTORY_LIMITS.items; i++) {
    assert.equal((await inv(env, { op: 'item_add', name: 'Thing ' + i, qty: 1 })).status, 200);
  }
  const full = await inv(env, { op: 'item_add', name: 'One too many', qty: 1 });
  assert.equal(full.status, 409);
  assert.match(full.json.error, /pack is full/);
  const s = await sheetOf(env);
  assert.equal(s.sheet.inventory.items.length, INVENTORY_LIMITS.items);
  assert.equal(s.sheet.inventory.log.length, INVENTORY_LIMITS.log, 'the loot log keeps only the latest entries');
  assert.equal(s.sheet.inventory.log[0].text, 'Added 1 Thing 59');
});

test('hostile input: unknown ops and keys, long or control text, prototype names', async () => {
  const env = setup();
  const bad = [
    { op: 'hack' },
    { op: 'constructor' },
    { op: 'item_add', name: 'Rope', qty: 1, extra: true },
    { op: 'item_add', name: 'x'.repeat(INVENTORY_LIMITS.name + 1), qty: 1 },
    { op: 'item_add', name: 'Rope', note: 'n'.repeat(INVENTORY_LIMITS.note + 1) },
    { op: 'item_add', name: 'Rope', reason: 'r'.repeat(INVENTORY_LIMITS.reason + 1) },
    { op: 'item_add', name: '' },
    { op: 'item_add', name: '   ' },
    { op: 'item_add', name: 'Rope\u0000' },
    { op: 'item_add', name: 'Rope ' },
    { op: 'item_add', name: '__proto__' },
    { op: 'item_add', name: 'toString' },
    { op: 'item_add', name: 'Bag (constructor)' },
    { op: 'item_add', name: 'Rope', note: 'hasOwnProperty' },
    { op: 'item_add', name: { a: 1 } },
    { op: 'item_qty', id: 'i1', qty: 2 },
    { op: 'item_qty', id: 'i1', delta: 1.5 },
    { op: 'coin', change: 'add', coins: { gp: 1 }, start: { pp: 0, gp: 999999, ep: 0, sp: 0, cp: 0 } },
    { op: 'coin', change: 'add', coins: { gp: 1 }, start: { pp: 1, gp: 0, ep: 0, sp: 0, cp: 0 } },
    { op: 'coin', change: 'add', coins: { gp: 1 }, start: { gp: 10, sp: 10 } },
    { op: 'coin', change: 'add', coins: JSON.parse('{"gp":1,"__proto__":1}'), start: START },
    { op: 'coin', change: 'add', coins: { gp: 1, dollars: 2 }, start: START },
    { op: 'coin', change: 'steal', coins: { gp: 1 }, start: START },
    { op: 'coin', change: 'add', coins: { gp: -1 }, start: START },
    { op: 'coin', change: 'add', coins: { gp: 1.5 }, start: START },
    { op: 'coin', change: 'add', coins: { gp: INVENTORY_LIMITS.coinOp + 1 }, start: START },
    { op: 'coin', change: 'add', coins: { gp: 0 }, start: START },
    { op: 'coin', change: 'add', coins: [1], start: START },
    { op: 'coin', change: 'add', coins: { gp: 1 }, start: { gp: -5 } },
    { op: 'pkg_used', item: 'Leather Armor', used: true },
    { op: 'pkg_used', item: 'class:toString', used: true },
    { op: 'pkg_used', item: 'class:Leather Armor', used: 'yes' },
    [],
    'item_add',
  ];
  for (const body of bad) {
    const r = await inv(env, body);
    assert.equal(r.status, 400, JSON.stringify(body));
  }
  const s = await sheetOf(env);
  assert.equal(s.sheetVersion, 1, 'nothing was written');
  assert.equal(s.sheet.inventory, undefined);
  // A body past the size limit is refused before it is read.
  const huge = await inv(env, { op: 'item_add', name: 'Rope', note: 'x'.repeat(70 * 1024) });
  assert.equal(huge.status, 413);
});

/* ---------- coin ---------- */

test('coin: the first change seeds the purse from the starting coin; add and spend per denomination', async () => {
  const env = setup();
  assert.equal((await inv(env, { op: 'coin', change: 'add', coins: { gp: 5 } })).status, 400, 'first change needs start');
  const a = await inv(env, { op: 'coin', change: 'add', coins: { pp: 1, gp: 5, ep: 2, sp: 3, cp: 7 }, start: START, reason: 'reward from the burgomaster' });
  assert.equal(a.status, 200, JSON.stringify(a.json));
  assert.deepEqual(a.json.inventory.coins, { pp: 1, gp: 35, ep: 2, sp: 3, cp: 7 });
  // Once seeded, a start sent again changes nothing.
  const b = await inv(env, { op: 'coin', change: 'spend', coins: { gp: 10 }, start: { pp: 0, gp: 300, ep: 0, sp: 0, cp: 0 } });
  assert.deepEqual(b.json.inventory.coins, { pp: 1, gp: 25, ep: 2, sp: 3, cp: 7 });
  const s = await sheetOf(env);
  // The seeding is in the log, so the purse's start is never hidden.
  assert.deepEqual(s.sheet.inventory.log.map((x) => x.text), ['Spent 10 GP', 'Added 1 PP, 5 GP, 2 EP, 3 SP, 7 CP (purse started at 30 GP)']);
});

test('coin: a spend that would go below zero is refused and changes nothing', async () => {
  const env = setup();
  await inv(env, { op: 'coin', change: 'add', coins: { sp: 2 }, start: START });
  const r = await inv(env, { op: 'coin', change: 'spend', coins: { gp: 5, sp: 3 } });
  assert.equal(r.status, 409);
  assert.match(r.json.error, /Not enough SP: there are 2/);
  assert.deepEqual(r.json.inventory.coins, { pp: 0, gp: 30, ep: 0, sp: 2, cp: 0 });
  const never = await inv(env, { op: 'coin', change: 'spend', coins: { pp: 1 } });
  assert.equal(never.status, 409);
  // A first change can be a spend too, from the starting coin.
  const env2 = setup();
  assert.equal((await inv(env2, { op: 'coin', change: 'spend', coins: { gp: 31 }, start: START })).status, 409);
  const ok = await inv(env2, { op: 'coin', change: 'spend', coins: { gp: 30 }, start: START });
  assert.deepEqual(ok.json.inventory.coins, { pp: 0, gp: 0, ep: 0, sp: 0, cp: 0 });
  // The balance cap holds.
  const env3 = setup();
  for (let i = 0; i < 10; i++) {
    assert.equal((await inv(env3, { op: 'coin', change: 'add', coins: { cp: INVENTORY_LIMITS.coinOp }, start: { pp: 0, gp: 0, ep: 0, sp: 0, cp: 0 } })).status, 200);
  }
  assert.equal((await inv(env3, { op: 'coin', change: 'add', coins: { cp: 10 } })).status, 409);
});

/* ---------- starting gear used up ---------- */

test('starting gear can be marked used up and put back, stored as ids only', async () => {
  const env = setup();
  const a = await inv(env, { op: 'pkg_used', item: "class:Entertainer's Pack", used: true, reason: 'rations eaten' });
  assert.equal(a.status, 200);
  assert.deepEqual(a.json.inventory.used, ["class:Entertainer's Pack"]);
  assert.equal((await inv(env, { op: 'pkg_used', item: "class:Entertainer's Pack", used: true })).status, 409, 'already used up');
  const b = await inv(env, { op: 'pkg_used', item: "class:Entertainer's Pack", used: false });
  assert.deepEqual(b.json.inventory.used, []);
  const s = await sheetOf(env);
  assert.deepEqual(s.sheet.inventory.log.map((x) => x.text),
    ["Back in the pack: Entertainer's Pack (class gear)", "Used up: Entertainer's Pack (class gear)"]);
  // The packages themselves are untouched.
  assert.equal(s.sheet.equipChoice, 'A');
  assert.equal(s.sheet.bgEquip, 'A');
});

/* ---------- permissions ---------- */

test('only the character or the DM changes the inventory; others and nobody are refused', async () => {
  const env = setup();
  const add = { op: 'item_add', name: 'Rope', qty: 1 };
  assert.equal((await inv(env, add, SILAS)).status, 403, 'another player');
  assert.equal((await inv(env, add, null)).status, 403, 'no selection');
  assert.equal((await inv(env, add, 'nobody-here')).status, 403, 'unknown actor');
  assert.equal((await inv(env, add, 'DM')).status, 403, 'header is exact');
  assert.equal((await inv(env, add, KARNE)).status, 200, 'the character');
  const dm = await inv(env, { op: 'item_add', name: 'Burgomaster seal', qty: 1, reason: 'reward from the burgomaster' }, 'dm');
  assert.equal(dm.status, 200, 'the DM');
  assert.equal(dm.json.inventory.log[0].by, 'dm');
  // Everyone can read it, as with the sheet.
  const read = await call(env, 'GET', `/c/${KARNE}`, SILAS);
  assert.equal(read.status, 200);
  assert.equal(read.json.sheet.inventory.items.length, 2);
  assert.equal((await call(env, 'GET', `/c/${KARNE}/inventory`, KARNE)).status, 405);
  assert.equal((await inv(env, add, KARNE, 'not-a-character')).status, 403);
  assert.equal((await inv(env, add, 'dm', 'not-a-character')).status, 404);
});

/* ---------- sheet saves keep the inventory ---------- */

async function builderCopy(env, slug = KARNE) {
  const r = await call(env, 'GET', `/c/${slug}`, slug);
  const sheet = structuredClone(r.json.sheet);
  // What the builder sends: hydrate() keeps only the Forge's own fields.
  delete sheet.inventory;
  delete sheet.featNoteFor;
  return { sheet, version: r.json.sheetVersion };
}
const put = (env, sheet, expectedVersion, actor = KARNE, slug = KARNE) => call(env, 'PUT', `/c/${slug}/sheet`, actor, { sheet, expectedVersion });

test('a builder save from an older copy keeps loot added since, and still applies its own change', async () => {
  const env = setup();
  const copy = await builderCopy(env);
  await inv(env, { op: 'item_add', name: 'Crypt key', qty: 1 }, 'dm');
  await inv(env, { op: 'coin', change: 'add', coins: { gp: 12 }, start: START });
  copy.sheet.appearance = 'Grey beard, new scar';
  const r = await put(env, copy.sheet, copy.version);
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.sheetVersion, 4);
  const s = await sheetOf(env);
  assert.equal(s.sheet.appearance, 'Grey beard, new scar');
  assert.deepEqual(s.sheet.inventory.items.map((x) => x.name), ['Crypt key']);
  assert.equal(s.sheet.inventory.coins.gp, 42);
});

test('a builder save from an older copy is still refused when the sheet itself changed since', async () => {
  const env = setup();
  const mine = await builderCopy(env), theirs = await builderCopy(env);
  theirs.sheet.bond = 'Their change';
  assert.equal((await put(env, theirs.sheet, theirs.version)).status, 200);
  await inv(env, { op: 'item_add', name: 'Crypt key', qty: 1 });
  mine.sheet.bond = 'My change';
  const r = await put(env, mine.sheet, mine.version);
  assert.equal(r.status, 409);
  assert.equal(r.json.sheetVersion, 3);
  const s = await sheetOf(env);
  assert.equal(s.sheet.bond, 'Their change');
  assert.equal(s.sheet.inventory.items[0].name, 'Crypt key');
});

test('a sheet save cannot write or wipe the inventory itself', async () => {
  const env = setup();
  await inv(env, { op: 'item_add', name: 'Crypt key', qty: 1 });
  const copy = await builderCopy(env);
  const forged = { ...copy.sheet, inventory: { items: [{ id: 'i1', name: 'Vorpal sword', qty: 1, note: '' }], next: 2, coins: { pp: 0, gp: 99999, ep: 0, sp: 0, cp: 0 }, used: [], log: [] } };
  assert.equal((await put(env, forged, copy.version)).status, 400);
  // A fresh builder save (no inventory field) keeps the stored one.
  assert.equal((await put(env, copy.sheet, copy.version)).status, 200);
  const s = await sheetOf(env);
  assert.deepEqual(s.sheet.inventory.items.map((x) => x.name), ['Crypt key']);
});

test('two changes from two players add up (compare-and-swap with retry)', async () => {
  const env = setup();
  await inv(env, { op: 'coin', change: 'add', coins: { gp: 1 }, start: START });
  const [a, b] = await Promise.all([
    inv(env, { op: 'coin', change: 'add', coins: { gp: 5 } }, KARNE),
    inv(env, { op: 'coin', change: 'add', coins: { gp: 7 } }, 'dm'),
  ]);
  assert.equal(a.status, 200);
  assert.equal(b.status, 200);
  assert.equal((await sheetOf(env)).sheet.inventory.coins.gp, 43);
});

test('a level-up approval keeps the inventory', async () => {
  const env = setup();
  const KAELEN = 'kaelen-nightshade';
  await inv(env, { op: 'item_add', name: 'Pact token', qty: 1 }, KAELEN, KAELEN);
  const copy = await builderCopy(env, KAELEN);
  copy.sheet.level = 4;
  assert.equal((await put(env, copy.sheet, copy.version, KAELEN, KAELEN)).status, 200);
  const pick = await call(env, 'POST', `/c/${KAELEN}/levelup/asi`, KAELEN, { mode: 'plus2', a: 'cha' });
  assert.equal(pick.status, 200, JSON.stringify(pick.json));
  const decide = await call(env, 'POST', `/c/${KAELEN}/levelup/asi/decide`, 'dm', { status: 'approved', rev: pick.json.pick.rev });
  assert.equal(decide.status, 200, JSON.stringify(decide.json));
  const s = await sheetOf(env, KAELEN);
  assert.equal(s.sheet.asiMode, 'plus2');
  assert.deepEqual(s.sheet.inventory.items.map((x) => x.name), ['Pact token']);
});

test('poll reports the new sheet version, so other pages refresh', async () => {
  const env = setup();
  await inv(env, { op: 'item_add', name: 'Rope', qty: 1 });
  const p = await call(env, 'GET', '/poll?since=0', SILAS);
  assert.equal(p.status, 200);
  assert.equal(p.json.sheets.find((x) => x.slug === KARNE).sheetVersion, 2);
});

test('quantity changes add up and a stale removal is refused (no lost loot)', async () => {
  const env = setup();
  await inv(env, { op: 'item_add', name: 'Torch', qty: 3 });
  // Karne's page shows 3. The DM adds 2 meanwhile.
  await inv(env, { op: 'item_add', name: 'Torch', qty: 2 }, 'dm');
  const plus = await inv(env, { op: 'item_qty', id: 'i1', delta: 1 });
  assert.equal(plus.json.inventory.items[0].qty, 6, 'the DM\'s two torches are kept');
  const stale = await inv(env, { op: 'item_remove', id: 'i1', expectedQty: 3 });
  assert.equal(stale.status, 409);
  assert.match(stale.json.error, /changed to 6/);
  assert.equal(stale.json.inventory.items[0].qty, 6);
  assert.equal((await inv(env, { op: 'item_remove', id: 'i1', expectedQty: 6 })).status, 200);
});

function storeInventory(env, inventory, slug = KARNE) {
  const row = env.DB.raw.prepare('SELECT sheet_json FROM characters WHERE slug = ?').get(slug);
  const sheet = JSON.parse(row.sheet_json);
  sheet.inventory = inventory;
  env.DB.raw.prepare('UPDATE characters SET sheet_json = ? WHERE slug = ?').run(JSON.stringify(sheet), slug);
}

test('past its size budget the pack refuses growth but removals still work', async () => {
  const env = setup();
  const items = Array.from({ length: 60 }, (_, i) => ({ id: 'i' + (i + 1), name: 'Heavy thing ' + i, qty: 1, note: 'n'.repeat(600) }));
  storeInventory(env, { items, next: 61, coins: null, used: [], log: [] });
  assert.ok(JSON.stringify(items).length > INVENTORY_BYTES);
  const grow = await inv(env, { op: 'item_qty', id: 'i1', delta: 1, reason: 'r'.repeat(80) });
  assert.equal(grow.status, 409);
  assert.match(grow.json.error, /no room/);
  const drop = await inv(env, { op: 'item_remove', id: 'i2', expectedQty: 1 });
  assert.equal(drop.status, 200, JSON.stringify(drop.json));
});

test('a large inventory never makes a builder save too large', async () => {
  const env = setup();
  const items = Array.from({ length: 60 }, (_, i) => ({ id: 'i' + (i + 1), name: 'Thing ' + i, qty: 1, note: 'n'.repeat(500) }));
  storeInventory(env, { items, next: 61, coins: null, used: [], log: [] });
  const copy = await builderCopy(env);
  for (const k of ['appearance', 'trait', 'ideal', 'bond', 'flaw']) copy.sheet[k] = 'x'.repeat(7000);
  const r = await put(env, copy.sheet, copy.version);
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal((await sheetOf(env)).sheet.inventory.items.length, 60);
});

test('poll: editVersion is the last change to the sheet itself, so the builder can ignore loot', async () => {
  const env = setup();
  const sheets = async () => (await call(env, 'GET', '/poll?since=0', SILAS)).json.sheets.find((x) => x.slug === KARNE);
  assert.deepEqual(await sheets(), { slug: KARNE, sheetVersion: 1, editVersion: 1 });
  await inv(env, { op: 'item_add', name: 'Rope', qty: 1 });
  assert.deepEqual(await sheets(), { slug: KARNE, sheetVersion: 2, editVersion: 1 });
  const copy = await builderCopy(env);
  copy.sheet.bond = 'New bond';
  assert.equal((await put(env, copy.sheet, copy.version)).status, 200);
  assert.deepEqual(await sheets(), { slug: KARNE, sheetVersion: 3, editVersion: 3 });
  await inv(env, { op: 'coin', change: 'add', coins: { gp: 1 }, start: START });
  assert.deepEqual(await sheets(), { slug: KARNE, sheetVersion: 4, editVersion: 3 });
});

test('loot has its own rate budget: a busy table never blocks sheet saves', async () => {
  const env = setup();
  const one = '198.51.100.77';
  const add = () => call(env, 'POST', `/c/${KARNE}/inventory`, KARNE, { op: 'item_add', name: 'Pebble', qty: 1 }, one);
  for (let i = 0; i < LIMITS.inventoryWrites.max; i++) assert.equal((await add()).status, 200);
  assert.equal((await add()).status, 429, 'past the loot budget');
  // The same address still saves the sheet.
  const r = await call(env, 'GET', `/c/${KARNE}`, KARNE, undefined, one);
  const sheet = structuredClone(r.json.sheet);
  delete sheet.inventory; delete sheet.featNoteFor;
  sheet.bond = 'Still saving';
  assert.equal((await call(env, 'PUT', `/c/${KARNE}/sheet`, KARNE, { sheet, expectedVersion: r.json.sheetVersion }, one)).status, 200);
});

test('a loot change landing in the middle of a builder save does not refuse the save', async () => {
  const env = setup();
  const copy = await builderCopy(env);
  copy.sheet.bond = 'Saved through the race';
  // Run a loot change right before the save's compare-and-swap, once.
  const batch = env.DB.batch.bind(env.DB);
  let armed = true;
  env.DB.batch = async (statements) => {
    if (armed && /name = \?2/.test(statements[0].sql)) {
      armed = false;
      await inv(env, { op: 'item_add', name: 'Race token', qty: 1 }, 'dm');
    }
    return batch(statements);
  };
  const r = await put(env, copy.sheet, copy.version);
  assert.equal(armed, false, 'the race happened');
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.sheetVersion, 3);
  const s = await sheetOf(env);
  assert.equal(s.sheet.bond, 'Saved through the race');
  assert.deepEqual(s.sheet.inventory.items.map((x) => x.name), ['Race token']);
});
