// Sample /api/* answers for scripts/check-pages.mjs.
//
// `astro preview` does not run the Cloudflare Pages Functions, so the browser check
// answers every /api/* request from here. Sample data only; nothing here is shipped.

import { readParty } from '../forge-seed.mjs';

const party = readParty();
const live = { hpDamage: 0, tempHp: 0, slotsUsed: {}, hitDiceUsed: 0, deathSaves: { successes: 0, failures: 0 }, rev: 0 };

/**
 * The answer for one /api/* request: `{ json }`, or `{ body, contentType }`, with an
 * optional `status`. An endpoint with no sample answers 404, which the check reports.
 */
export function apiStub(url, method = 'GET', actor) {
  const path = url.pathname.replace(/^\/ravenloft-forge\//, '/');
  if (method === 'GET' && path.startsWith('/api/forge/')) {
    const role = actor === 'dm' ? 'dm' : 'party';
    if (path === '/api/forge/party') {
      const characters = party.map(({ slug, sheet }) => ({ slug, level: sheet.level, cls: sheet.cls, subclass: sheet.subclass }));
      return { json: { characters, role } };
    }
    if (path === '/api/forge/initiative') return { json: { role, initiative: { round: 1, turn: 0, order: [], rev: 0 } } };
    if (path === '/api/forge/poll') return { json: { clock: 0, live: [], sheets: [] } };
    for (const character of party) {
      const sheetPath = '/api/forge/c/' + character.slug;
      if (path === sheetPath) return { json: { ...character, role, sheetVersion: 1, feats: [] } };
      if (path === sheetPath + '/live') return { json: { slug: character.slug, live, clock: 0 } };
      // The seeded heroes are below level 4, so no improvement slot is open yet.
      if (path === sheetPath + '/levelup') {
        return { json: { slug: character.slug, role, level: character.sheet.level, sheetVersion: 1, maxScore: 20, slots: [], scores: {} } };
      }
    }
  }
  if (path === '/api/reactions') return { json: { likes: 3 } };
  return { status: 404, json: { error: `no sample for ${method} ${path}` } };
}
