import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { onRequest } from '../functions/api/forge/[[path]].js';
import { buildSeedSQL, ROSTER } from '../scripts/forge-seed.mjs';
import { createD1 } from './support/d1-fake.mjs';
import { loadForge, clone } from './support/load-forge.mjs';

function forge() {
  const file = (name) => readFileSync(new URL('../public/ravenloft-forge/' + name, import.meta.url), 'utf8');
  return loadForge(file('index.html').replace('<script src="progression.js"></script>', () => '<script>' + file('progression.js') + '</script>'));
}

function hero(slug, level = 4) {
  const DB = createD1();
  DB.raw.exec(buildSeedSQL());
  DB.raw.prepare("UPDATE characters SET sheet_json=json_set(sheet_json,'$.level',?) WHERE slug=?").run(level, slug);
  const sheet = () => JSON.parse(DB.raw.prepare('SELECT sheet_json FROM characters WHERE slug=?').get(slug).sheet_json);
  async function api(body, actor = slug, path = body ? '/levelup/progress' : '/levelup') {
    const request = new Request('https://local.test/api/forge/c/' + slug + path, {
      method: !body ? 'GET' : path === '/sheet' ? 'PUT' : 'POST',
      headers: { 'x-forge-actor': actor, 'content-type': 'application/json' }, body: JSON.stringify(body)
    });
    const res = await onRequest({ request, env: { DB }, params: {} });
    return { status: res.status, ...await res.json() };
  }
  return { sheet, api };
}

test('2024 full and half slots, prepared, cantrips and wizard book through 20', () => {
  const { APP, D } = forge();
  const full = '2 3 42 43 432 433 4331 4332 43331 43332 433321 433321 4333211 4333211 43332111 43332111 433321111 433331111 433332111 433332211'.split(' ');
  const counts = {
    Wizard: [4,5,6,7,9,10,11,12,14,15,16,16,17,18,19,21,22,23,24,25],
    Bard: [4,5,6,7,9,10,11,12,14,15,16,16,17,17,18,18,19,20,21,22],
    Paladin: [2,3,4,5,6,6,7,7,9,9,10,10,11,11,12,12,14,14,15,15]
  };
  assert.deepEqual(clone(D.ASI_LEVELS), [4,8,12,16,19]);
  for (const slug of ROSTER) {
    const s = hero(slug).sheet();
    if (!counts[s.cls]) continue;
    for (let level = 4; level <= 20; level++) {
      const r = APP.compute(APP.parseImport(JSON.stringify({ format: 'character-forge', version: 1, character: { ...s, level } })).state);
      const half = s.cls === 'Paladin';
      assert.equal(r.level, level);
      assert.equal(r.pb, Math.ceil(level / 4) + 1);
      assert.equal(Object.values(r.caster.slots).join(''), full[(half ? Math.ceil(level / 2) : level) - 1]);
      assert.equal(r.caster.preparedCount, counts[s.cls][level - 1]);
      assert.equal(r.caster.cantripsKnown, half ? 0 : 3 + Number(s.cls === 'Wizard') + Number(level >= 10));
      if (s.cls === 'Wizard') assert.equal(r.caster.spellbook, 4 + 2 * level);
      if (half) assert.equal(r.masteryCount, 2);
    }
  }
});

test('Pact Magic, invocations, monk and bard resources, and all six capstones', () => {
  const { APP, D } = forge();
  assert.deepEqual(clone(D.CLASSES.Warlock.invocations.countByLevel), [1,3,3,3,5,5,6,6,7,7,7,8,8,8,9,9,9,10,10,10]);
  for (const slug of ROSTER) {
    const s = hero(slug).sheet();
    for (let level = 5; level <= 20; level++) {
      const r = APP.compute(APP.parseImport(JSON.stringify({ format: 'character-forge', version: 1, character: { ...s, level } })).state);
      if (s.cls === 'Warlock') {
        assert.equal(r.caster.pactSlots, level < 11 ? 2 : level < 17 ? 3 : 4);
        assert.equal(r.caster.pactSlotLevel, Math.min(5, Math.ceil(level / 2)));
        assert.equal(r.caster.preparedCount, [6,7,8,9,10,10,11,11,12,12,13,13,14,14,15,15][level-5]);
      }
      if (s.cls === 'Monk') {
        assert.equal(r.resources.focus, level);
        assert.equal(r.resources.martialArts, level < 11 ? '1d8' : level < 17 ? '1d10' : '1d12');
      }
      if (s.cls === 'Bard') assert.equal(r.resources.inspiration, level < 10 ? 'd8' : level < 15 ? 'd10' : 'd12');
      if (level === 20) assert.ok(r.features.some(f => f.level === 20), slug);
    }
  }
});

const kaelen = 'kaelen-nightshade';
const choices = { level: 4, cantrips: ['Mage Hand'], prepared: ['Invisibility'] };
test('picker rejects wrong list, high slot, duplicates, count, level skip and injected approval', async () => {
  const { api, sheet } = hero(kaelen);
  const before = sheet();
  for (const patch of [{ prepared: ['Cure Wounds'] }, { prepared: ['Fly'] }, { cantrips: ['Minor Illusion'] },
    { prepared: [] }, { prepared: ['Invisibility','Darkness'] }, { level: 6 }, { status: 'approved' }, { cls: 'Wizard' }]) {
    assert.equal((await api({ ...choices, ...patch })).status, 400);
  }
  assert.deepEqual(sheet(), before);
  assert.equal((await api({ sheet: { ...before, ...choices }, expectedVersion: 1 }, kaelen, '/sheet')).status, 400);
});

test('current choices need an explicit DM decision, stale revisions fail, then next level opens', async () => {
  const { api, sheet } = hero(kaelen);
  const before = sheet();
  const p = await api(choices);
  assert.equal(p.status, 200);
  assert.equal(p.pick.status, 'pending');
  assert.deepEqual(sheet(), before);
  const decide = (rev, actor) => api({ rev, status: 'approved' }, actor, '/levelup/progress/decide');
  assert.equal((await decide(p.pick.rev, kaelen)).status, 403);
  const changed = await api({ ...choices, prepared: ['Darkness'] });
  assert.equal((await decide(p.pick.rev, 'dm')).status, 409);
  assert.equal((await decide(changed.pick.rev, 'dm')).status, 200);
  assert.ok(sheet().prepared.includes('Darkness'));
  assert.equal(sheet().level, 4);
  assert.equal((await api()).progress.level, 5);
});

test('wizard prepares only from the book including new additions', async () => {
  const { api } = hero('eldrad-eldradsson');
  const pick = { level: 4, cantrips: ['Light'], spellbook: ['Shield','Blur'], prepared: ['Shield'] };
  for (const patch of [{ spellbook: ['Shield'] }, { spellbook: ['Shield','Shield'] }, { prepared: ['Invisibility'] }]) {
    assert.equal((await api({ ...pick, ...patch })).status, 400);
  }
  assert.equal((await api(pick)).status, 200);
});

test('monk advances one approved level at a time and stops at 20', async () => {
  const { api, sheet } = hero('silas-crane', 19);
  const p = await api({ level: 20 });
  assert.equal(p.status, 200);
  assert.equal(sheet().level, 19);
  assert.equal((await api({ status: 'approved', rev: p.pick.rev }, 'dm', '/levelup/progress/decide')).status, 200);
  assert.equal(sheet().level, 20);
  assert.equal((await api()).progress, null);
  assert.equal((await api({ level: 21 })).status, 400);
});
