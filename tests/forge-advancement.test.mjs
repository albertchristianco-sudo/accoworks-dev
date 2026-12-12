import assert from 'node:assert/strict';
import test from 'node:test';
import { execFileSync } from 'node:child_process';
import { buildSeedSQL, ROSTER } from '../scripts/forge-seed.mjs';
import { createD1 } from './support/d1-fake.mjs';
import { loadForge } from './support/load-forge.mjs';
import { onRequest } from '../functions/api/forge/[[path]].js';
import { applyProgress, progressFor } from '../src/lib/forge-progress.js';

test('the standalone engine embeds the current server rules', () => {
  execFileSync(process.execPath, ['scripts/sync-forge-progression.mjs', '--check']);
});

test('a spell newly granted by Words of Creation frees its old preparation', () => {
  const s = { cls: 'Bard', subclass: 'College of Glamour', level: 19, cantrips: ['a','b','c','d'],
    prepared: ['Power Word Kill', ...Array.from({length:20}, (_,i) => 'existing ' + i)] };
  const p = progressFor(s);
  assert.equal(p.level, 20);
  assert.equal(p.needs.prepared, 2);
  assert.ok(!p.options.prepared.includes('Power Word Heal'));
  const next = applyProgress(s, { level: 20, prepared: ['Heal','Wish'] });
  assert.equal(next.prepared.length, 22);
  assert.ok(!next.prepared.includes('Power Word Kill'));
});

for (const slug of ROSTER) test(slug + ' advances from the seeded level 4 choices through 20', async () => {
  const { APP } = loadForge();
  const DB = createD1();
  DB.raw.exec(buildSeedSQL());
  DB.raw.prepare("UPDATE characters SET sheet_json=json_set(sheet_json,'$.level',4) WHERE slug=?").run(slug);
  const sheet = () => JSON.parse(DB.raw.prepare('SELECT sheet_json FROM characters WHERE slug=?').get(slug).sheet_json);
  async function request(body, dm = false) {
    const path = '/levelup' + (body ? '/progress' : '') + (dm ? '/decide' : '');
    const request = new Request('https://local.test/api/forge/c/' + slug + path, {
      method: body ? 'POST' : 'GET', headers: { 'x-forge-actor': dm ? 'dm' : slug, 'content-type': 'application/json' },
      body: JSON.stringify(body)
    });
    const result = await onRequest({ env: { DB }, request });
    const data = await result.json();
    assert.equal(result.status, 200, JSON.stringify(body) + ' ' + data.error);
    return data;
  }
  for (let step = 0; step < 18; step++) {
    const { progress: p, slots } = await request();
    const before = sheet();
    assert.deepEqual(slots.map(s => s.level), [4,8,12,16,19].filter(l => l <= before.level));
    assert.ok(slots.every(s => s.open && !s.pick), 'no automatic improvements');
    if (!p) break;
    const body = { level: p.level };
    for (const [key,n] of Object.entries(p.needs)) {
      let pool = p.options[key];
      if (key === 'savant') pool = pool.filter(x => !body.spellbook.includes(x));
      if (key === 'prepared' && before.cls === 'Wizard') {
        const book = p.book.concat(body.spellbook || [], body.savant || []);
        pool = pool.filter(x => book.includes(x));
      }
      body[key] = pool.slice(-n);
      assert.equal(body[key].length, n, key);
    }
    const { pick } = await request(body);
    assert.deepEqual(sheet(), before);
    await request({ status: 'approved', rev: pick.rev }, true);
    const s = sheet();
    APP.setState(APP.hydrate(s));
    APP.normalize();
    const state = APP.getState(), r = APP.compute(state);
    for (const k of ['prepared','cantrips','spellbook','savant','arcanum','masteries','invocations']) {
      assert.equal(state[k]?.length || 0, s[k]?.length || 0, k + ' at ' + p.level);
    }
    assert.equal(r.level, body.level);
    assert.ok(Number.isFinite(r.hp.max) && r.hp.max > 0);
    for (const n of [...s.prepared || [], ...s.arcanum || []]) assert.ok(r.sheetSpells.some(x => x.name === n), n);
  }
  assert.equal(sheet().level, 20);
  assert.equal((await request()).progress, null);
});
