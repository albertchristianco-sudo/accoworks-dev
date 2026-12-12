// The play-sheet hub (party/sheet/?c=<slug>): routing from the dashboards,
// every section built from the Forge's own compute() for the six real party
// sheets, inventory assembly, spells without rules text, and who may write.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

import { onRequest } from '../functions/api/forge/[[path]].js';
import { buildSeedSQL, ROSTER } from '../scripts/forge-seed.mjs';
import { createD1 } from './support/d1-fake.mjs';
import { loadForge } from './support/load-forge.mjs';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
const { APP, D } = loadForge();

// party.js and party-sheet.js as the browser runs them, without a hub page.
const hubWindow = (() => {
  const window = {};
  const context = vm.createContext({
    window, URL, URLSearchParams, location: { href: 'https://accoworks.dev/ravenloft-forge/party/sheet/', search: '' },
    document: { currentScript: { src: 'https://accoworks.dev/ravenloft-forge/party-sheet.js' }, querySelector: () => null },
  });
  vm.runInContext(read('../public/ravenloft-forge/party.js'), context);
  vm.runInContext(read('../public/ravenloft-forge/party-sheet.js'), context);
  return window;
})();
const HUB = hubWindow.RF_HUB;

function loaded(slug) {
  const file = JSON.parse(read(`../data/barovia/${slug}.json`));
  const r = APP.parseImport(JSON.stringify(hubWindow.RF_PARTY_CLEAN(file.character)));
  assert.ok(r.ok, slug);
  APP.setState(r.state);
  APP.normalize();
  const sheet = JSON.parse(JSON.stringify(APP.getState()));
  return { sheet, R: APP.compute(sheet) };
}
const clone = (o) => JSON.parse(JSON.stringify(o));
// Values cross vm realms (the engine and party scripts), so compare plain copies.
const same = (a, b, m) => assert.deepEqual(clone(a), clone(b), m);

/* ---------- routing ---------- */

test('every dashboard character card opens the hub, not the builder', () => {
  const roster = read('../public/ravenloft-forge/party/index.html');
  same([...roster.matchAll(/href="sheet\/\?c=([a-z0-9-]+)"/g)].map((m) => m[1]), ROSTER);
  assert.doesNotMatch(roster, /href="\.\.\/\?c=/);

  const table = read('../public/ravenloft-forge/party/table/index.html');
  const cards = [...table.matchAll(/<article data-slug="([^"]+)">([\s\S]*?)<\/article>/g)];
  assert.equal(cards.length, 6);
  for (const [, slug, body] of cards) {
    assert.ok(body.includes(`<h2><a href="../sheet/?c=${slug}">`), slug);
    assert.ok(body.includes(`data-open-sheet href="../sheet/?c=${slug}">Open sheet</a>`), slug);
  }
  assert.doesNotMatch(table, /href="\.\.\/\.\.\/\?c=/);
  // The table keeps every hub link: viewing another character is read-only.
  assert.doesNotMatch(read('../public/ravenloft-forge/party-table.js'), /removeAttribute\('href'\)/);
});

test('the hub page is plain HTML on party.js + party-sheet.js, noindex, no innerHTML', () => {
  const html = read('../public/ravenloft-forge/party/sheet/index.html');
  assert.match(html, /<meta name="robots" content="noindex, nofollow">/);
  assert.match(html, /src="\.\.\/\.\.\/party\.js" defer/);
  assert.match(html, /src="\.\.\/\.\.\/party-sheet\.js" defer/);
  assert.match(html, /href="\.\.\/hub\.css"/);
  assert.match(html, /data-hub-page/);
  const js = read('../public/ravenloft-forge/party-sheet.js');
  assert.doesNotMatch(js, /innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(/);
  assert.match(js, /access\.call/);
  assert.match(js, /RF_PARTY_LIVE\(/);
  assert.match(js, /canWrite: write/);
  assert.match(js, /RF_LEVELUP\.mount/);
  // The browser check covers the hub as a player and as the DM.
  const pages = read('../scripts/check-pages.mjs');
  assert.match(pages, /\/ravenloft-forge\/party\/sheet\/\?c=karne-blackbeard', actor: 'karne-blackbeard'/);
  assert.match(pages, /\/ravenloft-forge\/party\/sheet\/\?c=eldrad-eldradsson', actor: 'dm'/);
});

test('the builder keeps one live panel, shared with the hub', () => {
  const js = read('../public/ravenloft-forge/party.js');
  assert.match(js, /window\.RF_PARTY_LIVE = livePanel/);
  assert.match(js, /window\.RF_PARTY_ENGINE = loadEngine/);
  assert.equal(js.match(/function livePanel\(/g).length, 1);
  assert.doesNotMatch(js, /function tablePanel/);
  assert.match(js, /var table = livePanel\(\{\n\s+slug: slug, canWrite: true,/);
  assert.match(read('../public/ravenloft-forge/party-table.js'), /window\.RF_PARTY_ENGINE\(\)/);
  assert.equal(typeof hubWindow.RF_PARTY_LIVE, 'function');
});

/* ---------- permissions ---------- */

test('access: the character and the DM get every control, others read only, nobody is sent to choose', () => {
  const slug = 'karne-blackbeard';
  same(clone(HUB.access('', slug)), { choose: true, write: false, levelUp: false, builder: false });
  same(clone(HUB.access(slug, slug)), { choose: false, write: true, levelUp: true, builder: true });
  same(clone(HUB.access('dm', slug)), { choose: false, write: true, levelUp: true, builder: true });
  same(clone(HUB.access('silas-crane', slug)), { choose: false, write: false, levelUp: false, builder: false });
});

let ip = 0;
async function api(env, method, path, actor, body) {
  const headers = { 'cf-connecting-ip': `198.51.100.${(ip++ % 250) + 1}` };
  if (actor) headers['x-forge-actor'] = actor;
  if (body) headers['content-type'] = 'application/json';
  const res = await onRequest({ request: new Request(`https://accoworks.dev/api/forge${path}`, { method, headers, body: body && JSON.stringify(body) }), env, params: {} });
  return { status: res.status, json: await res.json() };
}

test('server: another character reads a sheet and its HP; only the owner or the DM writes', async () => {
  const DB = createD1();
  DB.raw.exec(buildSeedSQL());
  const env = { DB };
  for (const path of ['/c/karne-blackbeard', '/c/karne-blackbeard/live']) {
    assert.equal((await api(env, 'GET', path, 'silas-crane')).status, 200, path);
  }
  assert.equal((await api(env, 'GET', '/c/karne-blackbeard/levelup', 'silas-crane')).status, 403);
  const hit = { op: 'damage', amount: 2, maxHp: 27 };
  assert.equal((await api(env, 'POST', '/c/karne-blackbeard/live', 'silas-crane', hit)).status, 403);
  assert.equal((await api(env, 'POST', '/c/karne-blackbeard/live', undefined, hit)).status, 403);
  assert.equal((await api(env, 'POST', '/c/karne-blackbeard/live', 'karne-blackbeard', hit)).status, 200);
  assert.equal((await api(env, 'POST', '/c/karne-blackbeard/live', 'dm', hit)).status, 200);
});

/* ---------- every section from compute(), for all six ---------- */

const SPELL_TEXT = D.SPELLS.map((s) => s.d).filter((d) => d && d.length > 30);

for (const slug of ROSTER) {
  test(`hub model for ${slug} is the Forge's compute(), section by section`, () => {
    const { sheet, R } = loaded(slug);
    const m = HUB.model(R, sheet, D);

    assert.equal(m.header.name, sheet.name);
    assert.equal(m.header.level, R.level);
    same(clone(m.header.locked.map((x) => x.value)), [R.species, R.cls, R.subclass, R.background].map((v) => v || 'Not chosen'));

    same(clone(m.stats.map((s) => s.label)), ['Armor class', 'Initiative', 'Speed', 'Proficiency', 'Passive perception']);
    same(clone(m.stats.map((s) => s.value)),
      [String(R.ac.value), (R.initiative >= 0 ? '+' : '') + R.initiative, R.speed.value + ' ft', '+' + R.pb, String(R.passivePerception)]);

    assert.equal(m.abilities.length, 6);
    for (const a of m.abilities) {
      assert.equal(a.score, R.scores[a.key]);
      assert.equal(a.mod, R.mods[a.key]);
      assert.equal(a.save, R.saves[a.key].value);
      assert.equal(a.saveProf, R.saves[a.key].prof);
    }
    assert.equal(m.skills.length, 18);
    m.skills.forEach((s, i) => { assert.equal(s.value, R.skills[i].value); assert.equal(s.prof, R.skills[i].prof || R.skills[i].exp); });

    same(clone(m.attacks.map((a) => [a.name, a.attack, a.damage])), R.attacks.map((a) => [a.name, a.attack, a.line]));
    assert.ok(m.attacks.length > 0, 'every party character has an attack');

    // Every cantrip and spell on the sheet appears once, at its level, and
    // nothing of the stored rules text reaches the hub.
    const shown = [...m.spells.cantrips, ...m.spells.levels.flatMap((l) => l.spells), ...m.spells.other];
    same(shown.map((s) => s.name).sort(), [...R.cantrips, ...R.sheetSpells].map((s) => s.name).sort());
    for (const s of m.spells.cantrips) assert.equal(s.level, 0);
    for (const l of m.spells.levels) {
      for (const s of l.spells) {
        assert.equal(D.SPELLS.find((x) => x.n === s.name).l, l.level, s.name);
        assert.match(s.link, /^https:\/\/5e\.tools\/spells\.html#[^"<>]+_xphb$/);
      }
    }
    const text = JSON.stringify(m.spells);
    for (const d of SPELL_TEXT) assert.ok(!text.includes(d.slice(0, 30)), 'no spell description on the hub');
    assert.equal(m.spells.caster ? m.spells.caster.dc : null, R.caster ? R.caster.dc : null);

    const names = m.features.groups.flatMap((g) => g.items.map((i) => i.name));
    for (const f of R.features) assert.ok(names.includes(f.name), f.name);
    for (const t of R.speciesTraits) assert.ok(names.includes(t[0]), t[0]);
    for (const f of R.feats) assert.ok(names.includes(f.name), f.name);

    const items = m.inventory.groups.flatMap((g) => g.items.map((i) => i.name));
    for (const i of R.equipment.items) assert.ok(items.includes(i), i);
    for (const i of R.equipment.bgItems) assert.ok(items.includes(i), i);
    assert.equal(m.inventory.coin, R.equipment.coin);
  });
}

test('spells: Pact Magic and Wizard spellbook are grouped, levels from the Forge data', () => {
  const k = HUB.model(loaded('kaelen-nightshade').R, loaded('kaelen-nightshade').sheet, D);
  same(clone(k.spells.levels.map((l) => l.level)), [1, 2]);
  same(clone(k.spells.cantrips.map((s) => s.name)), ['Minor Illusion', 'Eldritch Blast']);
  const hex = k.spells.levels[0].spells.find((s) => s.name === 'Hex');
  assert.equal(hex.conc, true);
  assert.equal(hex.school, 'Enchantment');
  assert.equal(hex.link, 'https://5e.tools/spells.html#hex_xphb');

  const e = loaded('eldrad-eldradsson');
  const em = HUB.model(e.R, e.sheet, D);
  // Spellbook spells not prepared today still show, apart.
  assert.ok(em.spells.spellbook.includes('Comprehend Languages'));
  assert.ok(!em.spells.spellbook.includes('Magic Missile'));
  const find = em.spells.levels[0].spells.find((s) => s.name === 'Find Familiar');
  assert.equal(find.ritual, true);
  assert.equal(em.spells.innate.length, 2);

  const silas = loaded('silas-crane');
  assert.equal(HUB.model(silas.R, silas.sheet, D).spells.caster, null);
});

/* ---------- inventory ---------- */

test('inventory: class and background packages, added weapons, bought items and coin', () => {
  const k = loaded('kaelen-nightshade');
  const inv = HUB.inventory(k.R, k.sheet);
  const group = (label) => inv.groups.find((g) => g.label === label);
  same(clone(group('Class equipment (option A)').items.map((i) => i.name)), k.R.equipment.items);
  same(clone(group('Background equipment').items.map((i) => i.name)), k.R.equipment.bgItems);
  same(clone(group('Added weapons').items), [{ name: 'Shortsword', note: 'bought, 10 GP' }]);
  assert.equal(group('Bought'), undefined, 'a bought weapon is listed once, with its price');
  // Package armor is said once: listed in the package, worn in a line.
  assert.equal(group('Worn'), undefined);
  assert.equal(inv.wearing, 'Leather Armor');
  assert.equal(inv.groups.flatMap((g) => g.items).filter((i) => i.name === 'Leather Armor').length, 1);
  assert.equal(inv.coin, '34 GP');

  const b = loaded('baldwin-eisenstrom');
  const binv = HUB.inventory(b.R, b.sheet);
  const bg = (label) => binv.groups.find((g) => g.label === label);
  same(clone(bg('Added weapons').items), [{ name: 'Greatsword', note: 'not on the gear ledger' }]);
  same(clone(bg('Worn').items), [{ name: 'Breastplate', note: 'not on the gear ledger' }]);

  const karne = loaded('karne-blackbeard');
  assert.equal(HUB.inventory(karne.R, karne.sheet).groups.find((g) => g.label === 'Added weapons'), undefined);
});

test('inventory: a synthetic sheet with extra weapons, bought gear, a shield and no package', () => {
  const R = {
    ac: { armor: 'None', shield: true },
    equipment: {
      pkg: null, items: [], bgItems: ['50 GP'], coin: '12 GP 5 SP',
      bought: [{ name: 'Longbow', price: '50 GP' }, { name: 'Shield', price: '10 GP' }, { name: 'Rope', price: '1 GP' }],
      unowned: ['Dagger'],
    },
  };
  const inv = HUB.inventory(R, { extraWeapons: ['Longbow', 'Dagger', 'Longbow'] });
  same(clone(inv.groups), [
    { label: 'Background equipment', items: [{ name: '50 GP', note: '' }] },
    { label: 'Worn', items: [{ name: 'Shield', note: 'bought, 10 GP' }] },
    { label: 'Added weapons', items: [{ name: 'Longbow', note: 'bought, 50 GP' }, { name: 'Dagger', note: 'not on the gear ledger' }] },
    { label: 'Bought', items: [{ name: 'Rope', note: '1 GP' }] },
  ]);
  assert.equal(inv.coin, '12 GP 5 SP');
  assert.equal(inv.wearing, 'Shield');
  // Nothing at all still gives a section to show, never a crash.
  same(clone(HUB.inventory({ ac: {}, equipment: null }, {})), { groups: [], coin: '', wearing: '' });
});

test('a sheet missing pieces still builds every section with empty states', () => {
  const sheet = clone(APP.BLANK());
  const R = APP.compute(sheet);
  const m = HUB.model(R, sheet, D);
  assert.equal(m.header.locked[0].value, 'Not chosen');
  assert.equal(m.spells.caster, null);
  same(clone(m.spells.levels), []);
  assert.ok(Array.isArray(m.features.groups));
});

test('pending feat choices: listed for the hub, decided in the builder', () => {
  same(HUB.pendingFeats([
    { slot: 'asi', kind: 'feat', level: 4, featName: 'War Caster', status: 'pending' },
    { slot: 'human', kind: 'feat', level: 1, featName: 'Alert', status: 'approved' },
    { slot: 'asi8', kind: 'asi', level: 8, featName: '+2 Charisma', status: 'pending' },
  ]), ['Level 4 feat: War Caster', 'Level 8 ability scores: +2 Charisma']);
  same(HUB.pendingFeats(undefined), []);
  const js = read('../public/ravenloft-forge/party-sheet.js');
  assert.match(js, /Approve or reject in the builder/);
  // A sheet that parses but cannot be drawn says so and offers Retry.
  assert.match(js, /could not be shown/);
});

test('a failed Forge engine download is not cached: the next call fetches again', async () => {
  const window = {};
  let calls = 0;
  const context = vm.createContext({
    window, URL, URLSearchParams, location: { href: 'https://accoworks.dev/ravenloft-forge/party/sheet/', search: '' },
    fetch: async () => {
      calls++;
      if (calls === 1) throw new Error('offline');
      return { ok: true, text: async () => '<script>var RF_APP = { ok: true };</script>' };
    },
    document: {
      currentScript: { src: 'https://accoworks.dev/ravenloft-forge/party.js' }, querySelector: () => null,
      createElement: () => ({}),
      head: { appendChild: (s) => vm.runInContext(s.textContent + ';window.RF_APP = RF_APP;', context) },
    },
  });
  vm.runInContext(read('../public/ravenloft-forge/party.js'), context);
  assert.equal(await window.RF_PARTY_ENGINE(), null);
  const app = await window.RF_PARTY_ENGINE();
  assert.equal(calls, 2);
  assert.equal(app.ok, true);
});

test('a builder link with no choice yet goes back to the builder after choosing', () => {
  const js = read('../public/ravenloft-forge/party.js');
  assert.match(js, /redirectFromBuilder\(landing \+ '\?character=' \+ found\.slug \+ '&to=builder'\)/);
  assert.match(js, /slug === requested && backToBuilder \? new URL\('\.\/\?c=' \+ encodeURIComponent\(slug\), BASE\)\.href : link\.href/);
});

test('gear and spells: background weapons listed once, old spell names link to the current one', () => {
  const R = { ac: { armor: 'None' }, equipment: { pkg: { label: 'A', weapons: [] }, items: [], bgItems: ['Quarterstaff'], bought: [], unowned: [], coin: '' } };
  same(HUB.inventory(R, { extraWeapons: ['Quarterstaff'] }).groups.map((g) => g.label), ['Background equipment']);
  const S = HUB.spells({ cantrips: [], sheetSpells: [{ name: "Tasha's Hideous Laughter", source: 'Wizard' }], spellbook: [], innate: [] }, D);
  assert.equal(S.levels[0].level, 1);
  assert.equal(S.levels[0].spells[0].link, 'https://5e.tools/spells.html#hideous%20laughter_xphb');
});

test('the hub reloads a newer version that arrives mid-load, and offers Retry when levelup.js fails', () => {
  const js = read('../public/ravenloft-forge/party-sheet.js');
  assert.match(js, /if \(loading\) \{ again = true; return loading; \}/);
  assert.match(js, /if \(again\) \{ again = false; load\(\); \}/);
  assert.match(js, /The level-up screen did not load\. Press Retry\./);
  assert.match(js, /!S\.innate\.length && !S\.spellbook\.length/);
});
