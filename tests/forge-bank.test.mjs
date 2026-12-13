import assert from 'node:assert/strict';
import test from 'node:test';

import { onRequest } from '../functions/api/forge/[[path]].js';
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
 assert.equal((await save({...custom,id,name:'New'})).status,200);
 assert.equal((await save({id,remove:true})).status,200);
 assert.equal((await sheetOf(e)).sheet.inventory.items[0].name,custom.name);
 await inv(e,{op:'item_add',name:custom.name,qty:1});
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
