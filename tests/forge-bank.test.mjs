import assert from 'node:assert/strict';
import test from 'node:test';

import * as api from '../functions/api/forge/[[path]].js';
import { onRequest, INVENTORY_LIMITS } from '../functions/api/forge/[[path]].js';
import { buildSeedSQL } from '../scripts/forge-seed.mjs';
import { createD1 } from './support/d1-fake.mjs';

const KARNE = 'karne-blackbeard';
const SILAS = 'silas-crane';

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

import { readFileSync, readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
const bank = () => JSON.parse(readFileSync('public/ravenloft-forge/items.json'));
const add = id => ({op:'bank_add', id, qty:2});
const custom = {name:'Moon Glass', rarity:'Rare', attunement:true, who:'Wizard', description:'Reveals footprints.', properties:'Fragile'};
test('catalog has distinct, complete entries in five categories',()=>{
 const items=bank();
 assert.equal(new Set(items.map(x=>x.id)).size,items.length);
 assert.deepEqual([...new Set(items.map(x=>x.category))].sort(),['armor','gear','magic','tool','weapon']);
 for(const x of items) assert.ok(x.id && x.name.trim() && x.cost && x.weight);
});
test('owner inventory, permissions, locks and audit',async()=>{
 const e=setup(), before=(await sheetOf(e)).sheet;
 assert.equal((await inv(e,add('gear-torch'),SILAS)).status,403);
 assert.equal((await inv(e,add('magic-bag-of-holding'))).status,403);
 assert.equal((await inv(e,{...add('gear-torch'),category:'gear'})).status,400);
 const a=await inv(e,add('gear-torch'));
 assert.equal(a.status,200);
 assert.equal(a.json.inventory.items[0].qty,2);
 assert.equal((await inv(e,{op:'item_remove',id:'i1',expectedQty:2})).status,200);
 const after=(await sheetOf(e)).sheet;
 delete after.inventory; delete before.inventory;
 assert.deepEqual(after,before);
 assert.equal(e.DB.raw.prepare("SELECT count(*) n FROM change_log WHERE field='inventory'").get().n,2);
});
test('DM definitions, snapshots, grants and quantity protection',async()=>{
 const e=setup(), save=(body,actor='dm')=>call(e,'POST','/magic',actor,body);
 assert.equal((await save(custom,KARNE)).status,403);
 assert.equal((await save({...custom,description:'<b>bad</b>'})).status,400);
 const a=await save(custom);
 assert.equal(a.status,200);
 const id=a.json.id;
 assert.equal((await inv(e,add(id))).status,403);
 assert.equal((await inv(e,add(id),'dm')).status,200);
 assert.equal((await inv(e,{op:'item_add',name:'  mOOn  GLASS ',qty:1})).status,403);
 assert.equal((await save({...custom,id,name:'New'})).status,200);
 assert.equal((await save({id,remove:true})).status,200);
 assert.equal((await sheetOf(e)).sheet.inventory.items[0].name,custom.name);
 assert.equal((await sheetOf(e)).sheet.inventory.items[0].qty,2);
 assert.equal((await inv(e,{op:'item_qty',id:'i1',delta:1})).status,403);
 const drop={op:'item_remove',id:'i1',expectedQty:2};
 assert.equal((await inv(e,drop)).status,403);
 assert.equal((await inv(e,drop,'dm')).status,200);
 assert.equal((await inv(e,add('magic-bag-of-holding'),'dm')).status,200);
 assert.equal(e.DB.raw.prepare("SELECT count(*) n FROM change_log WHERE field='magic'").get().n,3);
});
test('0007 keeps previous history and foreign keys',()=>{
 const db=new DatabaseSync(':memory:');
 for(const f of readdirSync('migrations').sort().slice(0,6)) db.exec(readFileSync('migrations/'+f,'utf8'));
 db.exec(buildSeedSQL());
 db.exec("INSERT INTO change_log(character_id,actor,field,created_at) SELECT id,'dm','str','then' FROM characters LIMIT 1");
 db.exec(readFileSync('migrations/0007_item_bank.sql','utf8'));
 assert.equal(db.prepare('SELECT field FROM change_log').get().field,'str');
 assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
});

const magic = (e, body, actor = 'dm') => call(e, body ? 'POST' : 'GET', '/magic', actor, body);
const drop = id => ({ op: 'item_remove', id, expectedQty: 2 });
const missing = 'dm-00000000-0000-4000-8000-000000000000';
const bag = 'magic-bag-of-holding';
const rows = e => e.DB.raw.prepare('SELECT * FROM change_log ORDER BY id').all();

test('0006 supports ordinary loot while bank and magic require 0007', async () => {
  const e = { DB: createD1(6) };
  e.DB.raw.exec(buildSeedSQL());
  for (const op of [{ op: 'item_add', name: 'Flint' }, { op: 'item_qty', id: 'i1', delta: 1 }, drop('i1')]) {
    assert.equal((await inv(e, op)).status, 200);
  }
  assert.equal((await sheetOf(e)).sheetVersion, 4);
  assert.equal(rows(e).length, 0);
  for (const res of [await inv(e, add('gear-torch')), await magic(e), await magic(e, custom)]) {
    assert.equal(res.status, 503);
    assert.match(res.json.error, /0007/);
  }
  assert.equal((await sheetOf(e)).sheetVersion, 4);
});

test('0007 copies real history exactly and retires the old foreign key', () => {
  const db = createD1(6).raw;
  db.exec(buildSeedSQL());
  for (const field of ['str', 'portrait', 'prepared', 'spellbook']) {
    db.prepare(`INSERT INTO change_log(character_id, actor, field, old_value, new_value, note, created_at)
      SELECT id, slug, ?, 'before', 'after', 'updated', '2026-12-01T00:00:00Z' FROM characters`).run(field);
  }
  const history = () => db.prepare('SELECT * FROM change_log ORDER BY id').all();
  const old = history();
  assert.ok(old.length >= 4);
  db.exec(readFileSync('migrations/0007_item_bank.sql', 'utf8'));
  assert.deepEqual(history(), old);
  assert.equal(db.prepare("SELECT count(*) n FROM sqlite_master WHERE tbl_name='change_log_0006'").get().n, 0);
  db.prepare('SELECT id, definition FROM magic_items').all();
  const log = db.prepare("INSERT INTO change_log(character_id, actor, field, created_at) VALUES (?, 'dm', ?, 'now')");
  log.run(old[0].character_id, 'inventory');
  log.run(null, 'magic');
  assert.throws(() => log.run(null, 'inventory'), /CHECK/);
  assert.throws(() => log.run(old[0].character_id, 'magic'), /CHECK/);
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
});

test('catalog identifiers, rarities and bounded snapshot notes', () => {
  for (const x of bank()) {
    assert.match(x.id, /^(weapon|armor|gear|tool|magic)(-[a-z0-9]+)+$/);
    assert.ok(x.id.startsWith(x.category + '-'));
    if (x.category === 'magic') assert.match(x.stats, /Common|Uncommon|Rare|Legendary|Artifact|Rarity Varies/);
    assert.ok(api.inventoryNote(x.stats).length <= INVENTORY_LIMITS.note);
  }
});

test('magic names cannot be added as ordinary loot', async () => {
  const e = setup();
  assert.equal((await inv(e, { op: 'item_add', name: '  BAG of holding  ' })).status, 403);
  await magic(e, { ...custom, name: 'Étoile  Bleue' });
  assert.equal((await inv(e, { op: 'item_add', name: 'étoile bleue' })).status, 403);
  assert.equal((await sheetOf(e)).sheetVersion, 1);
});

test('DM endpoints, forged keys, missing IDs and cross-character mutations', async () => {
  const e = setup();
  for (const body of [undefined, custom]) assert.equal((await magic(e, body, SILAS)).status, 403);
  for (const extra of [{ bankId: bag }, { magic: true }]) {
    assert.equal((await inv(e, { op: 'item_add', name: 'Glass', ...extra })).status, 400);
  }
  for (const id of ['unknown', missing]) assert.equal((await inv(e, add(id), 'dm')).status, 400);
  assert.equal((await inv(e, add('gear-torch'))).status, 200);
  for (const op of [add('gear-torch'), { op: 'item_qty', id: 'i1', delta: 1 }, drop('i1')]) {
    assert.equal((await inv(e, op, SILAS)).status, 403);
  }
  assert.equal(rows(e).length, 1);
});

test('long magic snapshots respect note limits and preserve whole Unicode characters', async () => {
  const e = setup();
  const { id } = (await magic(e, { ...custom, description: '🌙'.repeat(180) })).json;
  for (const key of ['magic-dancing-sword', id]) {
    const res = await inv(e, add(key), 'dm');
    assert.equal(res.status, 200);
    const note = res.json.inventory.items.at(-1).note;
    assert.ok(note.length > 0 && note.length <= INVENTORY_LIMITS.note);
    assert.ok(note.isWellFormed());
  }
});

test('custom validation rejects malformed or oversized definitions', async () => {
  const e = setup();
  for (const bad of [{ rarity: 'Commonish' }, { attunement: 1 }, { attunement: false },
    { who: 'a'.repeat(81) }, { description: '\ud800'.repeat(400) }]) {
    assert.equal((await magic(e, { ...custom, ...bad })).status, 400);
  }
  assert.equal(rows(e).length, 0);
});

test('definition edits, deletion, snapshot, locked sheet and audit details', async () => {
  const e = setup();
  const before = (await sheetOf(e, SILAS)).sheet;
  const { id } = (await magic(e, custom)).json;
  assert.equal((await inv(e, add(id), 'dm', SILAS)).status, 200);
  const edited = { ...custom, id, name: 'Sun Glass' };
  assert.equal((await magic(e, edited)).status, 200);
  assert.equal((await magic(e)).json.items[0].name, edited.name);
  assert.equal((await magic(e, { id, remove: true })).status, 200);
  for (const op of [edited, { id, remove: true }]) assert.equal((await magic(e, op)).status, 404);
  assert.equal((await inv(e, add(id), 'dm', SILAS)).status, 400);
  assert.equal((await sheetOf(e, SILAS)).sheet.inventory.items[0].name, custom.name);
  assert.equal((await inv(e, drop('i1'), 'dm', SILAS)).status, 200);
  const after = (await sheetOf(e, SILAS)).sheet;
  delete before.inventory;
  delete after.inventory;
  assert.deepEqual(after, before);
  const log = rows(e).filter(x => x.field === 'magic');
  assert.deepEqual(log.map(x => [x.actor, x.character_id, x.note]), [
    ['dm', null, 'Created Moon Glass'], ['dm', null, 'Edited Sun Glass'], ['dm', null, 'Deleted Sun Glass'],
  ]);
  assert.equal(log[0].old_value, '');
  assert.deepEqual(JSON.parse(log[0].new_value), { ...custom, id });
  assert.equal(log[1].old_value, log[0].new_value);
  assert.deepEqual(JSON.parse(log[1].new_value), edited);
  assert.equal(log[2].old_value, log[1].new_value);
  assert.equal(log[2].new_value, '');
});

test('player and DM add/remove audit records carry exact quantities and actor', async () => {
  const e = setup();
  const cid = e.DB.raw.prepare('SELECT id FROM characters WHERE slug=?').get(SILAS).id;
  const expected = [];
  for (const [actor, key, name] of [[SILAS, 'gear-torch', 'Torch'], ['dm', 'gear-torch', 'Torch'], ['dm', bag, 'Bag of Holding']]) {
    const res = await inv(e, add(key), actor, SILAS);
    const id = res.json.inventory.items[0].id;
    if (key === bag) assert.equal((await inv(e, drop(id), SILAS, SILAS)).status, 403);
    assert.equal((await inv(e, drop(id), actor, SILAS)).status, 200);
    expected.push([actor, cid, 'inventory', 'Added 2 ' + name, '0', '2'],
      [actor, cid, 'inventory', 'Removed 2 ' + name, '2', '0']);
  }
  assert.deepEqual(rows(e).map(x => [x.actor, x.character_id, x.field, x.note, x.old_value, x.new_value]), expected);
});

test('stale edits and deletes leave no extra audit record', async () => {
  const e = setup();
  const { id } = (await magic(e, custom)).json;
  const original = (await magic(e)).json.items[0];
  assert.ok(Number.isInteger(original.revision));
  assert.equal((await magic(e, { ...original, name: 'New' })).status, 200);
  assert.equal((await magic(e, original)).status, 409);
  assert.equal((await magic(e, { id, revision: original.revision, remove: true })).status, 409);
  assert.equal(rows(e).length, 2);
});

test('custom library enforces 200 entries on both writes and reads', async () => {
  const e = setup();
  const insert = e.DB.raw.prepare('INSERT INTO magic_items(id,definition) VALUES (?,?)');
  for (let i = 0; i < 200; i++) insert.run(String(i), JSON.stringify(custom));
  assert.equal((await magic(e, custom)).status, 409);
  assert.equal(rows(e).length, 0);
  insert.run('extra', JSON.stringify(custom));
  assert.equal((await magic(e)).json.items.length, 200);
});

test('post-migration CHECK errors roll back and are not reported as missing 0007', async () => {
  const e = setup();
  e.DB.raw.exec("CREATE TRIGGER reject_log BEFORE INSERT ON change_log BEGIN SELECT RAISE(ABORT, 'CHECK constraint failed: field IN (bad)'); END");
  assert.equal((await inv(e, add('gear-torch'))).status, 500);
  assert.equal((await sheetOf(e)).sheetVersion, 1);
});

test('a competing definition write cannot produce a phantom audit row', async () => {
  const e = setup();
  const { id } = (await magic(e, custom)).json;
  const batch = e.DB.batch.bind(e.DB);
  e.DB.batch = async statements => {
    e.DB.raw.prepare('UPDATE magic_items SET definition = ? WHERE id = ?')
      .run(JSON.stringify({ ...custom, id, name: 'Concurrent' }), id);
    return batch(statements);
  };
  assert.equal((await magic(e, { ...custom, id, name: 'Lost update' })).status, 409);
  assert.equal(rows(e).length, 1);
});

test('audit guards work on a binding without SQLite changes()', async () => {
  const e = setup();
  e.DB.raw.function('changes', () => { throw Error('Unsupported'); });
  assert.equal((await inv(e, add('gear-torch'))).status, 200);
  assert.equal((await magic(e, custom)).status, 200);
  assert.deepEqual(rows(e).map(x => x.field), ['inventory', 'magic']);
});

test('bank failure messages tolerate an empty API response', () => {
  const js = readFileSync('public/ravenloft-forge/bank.js', 'utf8');
  assert.doesNotMatch(js, /throw Error\(r\.data\.error\)/);
  assert.match(js, /\(r\.data && r\.data\.error\) \|\| 'Could not save\.'/);
});

const loot = name => ({ op: 'item_add', name, qty: 2 });
const increase = { op: 'item_qty', id: 'i1', delta: 1 };

for (const name of [
  'Bag of Holding.', 'Bag of\u200bHolding', 'Ｂag of Holding', 'Moon Glass!',
  'Potion of Healing', 'Potion of Greater Healing', '+1 Longsword', 'Longsword +1',
  'Weapon, +1', 'Spell Scroll (Fireball)', 'Belt of Hill Giant Strength',
  'Ioun Stone of Protection', 'Figurine of Wondrous Power (Silver Raven)',
  'Arrows +2', '+3 Chain Mail', 'B.a.g of Holding', 'Mo\u200don Glass',
]) {
  test('player cannot add magic loot as ' + JSON.stringify(name), async () => {
    const e = setup();
    assert.equal((await magic(e, custom)).status, 200);
    assert.equal((await inv(e, loot(name))).status, 403);
    assert.equal((await sheetOf(e)).sheetVersion, 1);
    assert.equal(rows(e).length, 1);
  });
}

test('ordinary loot remains available without magic bonuses', async () => {
  const e = setup();
  for (const name of ['Rope', 'Longsword', 'Chain Mail', "Healer's Kit", 'Potion-free kit']) {
    assert.equal((await inv(e, loot(name))).status, 200, name);
  }
});

test('custom definitions cannot shadow mundane items on create or edit', async () => {
  const e = setup();
  const { id } = (await magic(e, custom)).json;
  for (const body of [{ ...custom, name: 'Rope' }, { ...custom, id, name: ' Ｒo\u200bpe! ' }]) {
    const response = await magic(e, body);
    assert.equal(response.status, 400);
    assert.match(response.json.error, /mundane/i);
  }
  assert.equal((await inv(e, loot('Rope'))).status, 200);
  assert.equal((await inv(e, add('gear-rope'))).status, 200);
});

test('DM free-text grants retain protection after definition deletion and unrelated writes', async () => {
  const e = setup();
  const { id } = (await magic(e, custom)).json;
  for (const name of ['Moon Glass!', 'Bag of Holding.']) {
    const grant = await inv(e, loot(name), 'dm');
    assert.equal(grant.json.inventory.items.at(-1).magic, true);
  }
  assert.equal((await magic(e, { id, remove: true })).status, 200);
  assert.equal((await inv(e, loot('Rope'))).status, 200);
  assert.equal((await inv(e, loot('Moon Glass!'))).status, 403);
  for (const op of [increase, drop('i1')]) assert.equal((await inv(e, op)).status, 403);
  assert.equal((await inv(e, drop('i1'), 'dm')).status, 200);
});

for (const name of ['Bag of Holding.', 'Moon Glass!', '+1 Longsword']) {
  test('unflagged legacy loot is DM-only when named ' + name, async () => {
    const e = setup();
    await magic(e, custom);
    const legacy = { items: [{ id: 'i1', name, qty: 2, note: '' }], next: 2 };
    e.DB.raw.prepare("UPDATE characters SET sheet_json=json_set(sheet_json,'$.inventory',json(?)) WHERE slug=?")
      .run(JSON.stringify(legacy), KARNE);
    for (const op of [increase, drop('i1')]) assert.equal((await inv(e, op)).status, 403);
    assert.equal((await sheetOf(e)).sheetVersion, 1);
    const grant = await inv(e, loot(name), 'dm');
    assert.equal(grant.json.inventory.items[0].magic, true);
    assert.equal(grant.json.inventory.items[0].qty, 4);
    assert.equal((await inv(e, increase, 'dm')).status, 200);
  });
}

test('magic library distinguishes load failures and only clears the deleted draft', () => {
  const js = readFileSync('public/ravenloft-forge/bank.js', 'utf8');
  assert.match(js, /async function definitions\(\)[^]*?Could not load magic items\./);
  assert.match(js, /if \(!body\.remove \|\| editing\?\.id === body\.id\) edit\(\)/);
});
