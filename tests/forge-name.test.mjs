// The ?c= name shortcut in party.js: a first name, full name or slug in any
// case (spaces, underscores and hyphens alike) opens the right party sheet;
// an unknown name stays the solo Forge; a name that fits more than one
// character is never guessed.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

import { readParty, ROSTER } from '../scripts/forge-seed.mjs';

function party(localStorage = {}, location = { href: 'https://accoworks.dev/ravenloft-forge/', search: '' }) {
  const window = { RF_APP: {} };
  vm.runInContext(readFileSync(new URL('../public/ravenloft-forge/party.js', import.meta.url), 'utf8'), vm.createContext({
    window, URL, URLSearchParams, location, localStorage,
    document: {
      currentScript: { src: 'https://example.org/ravenloft-forge/party.js' },
      querySelector: () => null,
      createElement: (tag) => ({ tag, setAttribute(key, value) { this[key] = value; } }),
    },
  }));
  return window;
}
const { RF_PARTY_RESOLVE: resolve, RF_PARTY_ROSTER: roster, RF_PARTY_PORTRAIT: portrait } = party();
const plain = (x) => JSON.parse(JSON.stringify(x));

test('shared sheets and dashboard resolve a local WebP for each roster slug', () => {
  for (const slug of ROSTER) {
    const image = portrait(slug);
    assert.equal(image.tag, 'img');
    assert.equal(image.src, `https://example.org/ravenloft-forge/party/${slug}.webp`);
    const file = readFileSync(new URL('../public' + new URL(image.src).pathname, import.meta.url));
    assert.equal(file.toString('ascii', 8, 12), 'WEBP');
  }
});

test("party.js's roster is the seed's six, with the sheets' own names", () => {
  assert.equal(typeof resolve, 'function');
  assert.deepEqual(plain(roster).map((c) => c.slug), ROSTER);
  assert.deepEqual(plain(roster).map((c) => c.name), readParty().map((c) => c.name));
});

test('first names, full names and slugs in any case resolve to the party slug', () => {
  const cases = {
    Kaelen: 'kaelen-nightshade', kaelen: 'kaelen-nightshade', KAELEN: 'kaelen-nightshade',
    'kaelen-nightshade': 'kaelen-nightshade', 'Kaelen Nightshade': 'kaelen-nightshade', kaelen_nightshade: 'kaelen-nightshade',
    '  kaelen   nightshade ': 'kaelen-nightshade', 'KAELEN-NIGHTSHADE': 'kaelen-nightshade', nightshade: 'kaelen-nightshade',
    silas: 'silas-crane', 'Silas Crane': 'silas-crane', 'doctor silas crane': 'silas-crane', 'Doctor_Silas_Crane': 'silas-crane',
    karne: 'karne-blackbeard', baldwin: 'baldwin-eisenstrom', erwin: 'erwin-eisenstrom', eldrad: 'eldrad-eldradsson',
    'Eldrad Eldradsson': 'eldrad-eldradsson', 'karne blackbeard': 'karne-blackbeard',
  };
  for (const [q, slug] of Object.entries(cases)) assert.deepEqual(plain(resolve(q, roster)), { slug }, q);
});

test('unknown or empty names resolve to nothing (the solo Forge)', () => {
  for (const q of ['', ' ', 'mortimer', 'mortimer-vale', 'kael', 'strahd', 'doctor', 'constructor', '__proto__', '<script>', 'kaelen nightshade x']) {
    assert.equal(resolve(q, roster), null, q);
  }
});

test('a name that fits more than one character is not guessed: the matches come back to choose from', () => {
  assert.deepEqual(plain(resolve('eisenstrom', roster)), { choices: ['baldwin-eisenstrom', 'erwin-eisenstrom'] });
  const twins = [...plain(roster), { slug: 'kaelen-ashgrove', name: 'Kaelen Ashgrove' }];
  assert.deepEqual(plain(resolve('Kaelen', twins)), { choices: ['kaelen-nightshade', 'kaelen-ashgrove'] });
  assert.deepEqual(plain(resolve('kaelen-nightshade', twins)), { slug: 'kaelen-nightshade' }, 'a full slug is still exact');
});

test('the public Projects link opens the solo Forge even with a remembered party choice', () => {
  const projects = readFileSync(new URL('../src/data/projects.ts', import.meta.url), 'utf8');
  const href = projects.match(/href: '([^']+)', label: 'Open Character Forge'/)?.[1];
  assert.equal(href, 'https://forge.accoworks.dev/');
  for (const choice of [null, 'dm', ROSTER[0]]) {
    for (const search of ['', '?solo', '?utm_source=projects']) {
      const root = party({ getItem: () => choice }, {
        href: href + search, hostname: new URL(href).hostname, search,
        replace() { assert.fail('the public builder redirected to the party'); },
      });
      assert.equal(root.RF_PARTY, undefined);
    }
  }
});

test('an explicit character link without a selection goes to the roster without solo autosave', () => {
  let destination;
  const location = { hostname: 'forge.accoworks.dev', replace(url) { destination = url; } };
  const link = party({}, { ...location, search: '?c=Silas' });
  assert.equal(link.RF_PARTY?.active, true);
  // Choosing Silas on the roster then returns to the builder link, not the play sheet.
  assert.equal(destination, 'https://example.org/ravenloft-forge/party/?character=silas-crane&to=builder');
});

test('only a remembered DM or roster slug enables edits, and stale tabs refuse writes before fetch', async () => {
  let choice;
  const storage = { getItem(key) { return key === 'forge-party-actor' ? choice : null; } };
  for (choice of [null, 'unknown', 'DM', '__proto__', 'karne']) {
    const access = party(storage).RF_PARTY_ACCESS;
    assert.equal(access.actor, '');
    assert.equal(access.canEdit(ROSTER[0]), false);
    assert.equal((await access.call('POST', 'initiative', {})).status, 403);
  }
  for (choice of ROSTER) {
    const access = party(storage).RF_PARTY_ACCESS;
    assert.deepEqual(ROSTER.filter(access.canEdit), [choice]);
  }
  choice = 'dm';
  const dm = party(storage).RF_PARTY_ACCESS;
  assert.ok(ROSTER.every(dm.canEdit));
  choice = ROSTER[0];
  assert.equal((await dm.call('POST', 'initiative', {})).status, 403);
  const first = party(storage).RF_PARTY_ACCESS;
  choice = ROSTER[1];
  assert.equal((await first.call('PUT', 'c/' + ROSTER[0] + '/sheet', {})).status, 403);
});
