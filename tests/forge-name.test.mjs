// The ?c= name shortcut in party.js: a first name, full name or slug in any
// case (spaces, underscores and hyphens alike) opens the right party sheet;
// an unknown name stays the solo Forge; a name that fits more than one
// character is never guessed.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

import { readParty, ROSTER } from '../scripts/forge-seed.mjs';

function party() {
  const window = {};
  vm.runInContext(readFileSync(new URL('../public/ravenloft-forge/party.js', import.meta.url), 'utf8'), vm.createContext({
    window, URL, URLSearchParams, location: { href: 'https://accoworks.dev/ravenloft-forge/', search: '' },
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
