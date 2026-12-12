// Player table + initiative (stacked on live state): GET/POST /api/forge/initiative,
// against the in-memory D1 that runs the real migrations and seed.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { onRequest } from '../functions/api/forge/[[path]].js';
import { onRequest as mirrored } from '../functions/ravenloft-forge/api/forge/[[path]].js';
import { buildSeedSQL } from '../scripts/forge-seed.mjs';
import { createD1 } from './support/d1-fake.mjs';

const PARTY = 'test-party-pin-4821';
const DM = 'test-dm-pin-9917';

function setup(overrides = {}) {
  const DB = createD1();
  DB.raw.exec(buildSeedSQL());
  return { DB, FORGE_PARTY_PIN: PARTY, FORGE_DM_PIN: DM, ...overrides };
}

let ipCounter = 0;
const freshIp = () => `203.0.113.${(ipCounter++ % 250) + 1}`;

async function call(env, method, path, { pin, body, ip = freshIp(), headers = {}, handler = onRequest, host = 'https://accoworks.dev/api/forge' } = {}) {
  const h = { 'cf-connecting-ip': ip, ...headers };
  if (pin !== undefined) h.authorization = `Bearer ${pin}`;
  let payload;
  if (body !== undefined) { payload = JSON.stringify(body); h['content-type'] = 'application/json'; }
  const res = await handler({ request: new Request(`${host}${path}`, { method, headers: h, body: payload }), env, params: {} });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: res.status, headers: res.headers, json };
}

const view = (env, opts = {}) => call(env, 'GET', '/initiative', opts);
const save = (env, body, opts = {}) => call(env, 'POST', '/initiative', { pin: DM, body, ...opts });
const ORDER = [
  { name: 'Karne Blackbeard', init: 18 },
  { name: 'Strahd', init: 22 },
  { name: 'Wolf 1', init: 9 },
];

test('viewing initiative needs the party or DM PIN; none or a wrong one is refused', async () => {
  const env = setup();
  assert.equal((await view(env)).status, 401);
  assert.equal((await view(env, { pin: 'not-the-pin-123' })).status, 401);
  for (const pin of [PARTY, DM]) {
    const r = await view(env, { pin });
    assert.equal(r.status, 200);
    assert.equal(r.headers.get('cache-control'), 'no-store');
    assert.deepEqual(r.json.initiative, { round: 1, turn: 0, order: [], rev: 0, updatedAt: null });
    assert.equal(r.json.role, pin === DM ? 'dm' : 'party');
    assert.match(r.json.pollToken, /^(party|dm)\.\d+\.[0-9a-f]{64}$/);
  }
});

test('the DM sets the order and advances turns; everyone sees it', async () => {
  const env = setup();
  const a = await save(env, { round: 1, turn: 0, order: ORDER });
  assert.equal(a.status, 200);
  assert.deepEqual(a.json.initiative.order, ORDER);
  assert.equal(a.json.initiative.rev, 1);
  const b = await save(env, { round: 2, turn: 1, order: ORDER });
  assert.equal(b.status, 200);
  assert.equal(b.json.initiative.rev, 2);
  const seen = await view(env, { pin: PARTY });
  assert.equal(seen.json.initiative.round, 2);
  assert.equal(seen.json.initiative.turn, 1);
  assert.deepEqual(seen.json.initiative.order, ORDER);
  assert.ok(seen.json.initiative.updatedAt);
});

test('the party PIN cannot change initiative (403) and nothing is stored', async () => {
  const env = setup();
  const r = await save(env, { round: 3, turn: 0, order: ORDER }, { pin: PARTY });
  assert.equal(r.status, 403);
  assert.equal((await view(env, { pin: PARTY })).json.initiative.rev, 0);
  assert.equal((await save(env, { round: 1, turn: 0, order: ORDER }, { pin: undefined })).status, 401);
  assert.equal((await save(env, { round: 1, turn: 0, order: ORDER }, { pin: 'not-the-pin-123' })).status, 401);
});

test('the poll token from #33 reads initiative without a PIN, never writes it', async () => {
  const env = setup();
  await save(env, { round: 4, turn: 2, order: ORDER });
  const { pollToken } = (await view(env, { pin: PARTY })).json;
  const r = await view(env, { headers: { 'x-forge-poll': pollToken } });
  assert.equal(r.status, 200);
  assert.equal(r.json.initiative.round, 4);
  assert.equal((await view(env, { headers: { 'x-forge-poll': 'party.1.' + '0'.repeat(64) } })).status, 401);
  const w = await call(env, 'POST', '/initiative', { body: { round: 1, turn: 0, order: [] }, headers: { 'x-forge-poll': pollToken } });
  assert.equal(w.status, 401);
  // The same token still polls live state, as before.
  assert.equal((await call(env, 'GET', '/poll?since=0', { headers: { 'x-forge-poll': pollToken } })).status, 200);
});

test('initiative input is validated on the server', async () => {
  const env = setup();
  const tooMany = Array.from({ length: 41 }, (_, i) => ({ name: `Zombie ${i}`, init: 5 }));
  const bad = [
    null, [], 'x',
    { round: 1, turn: 0 },
    { round: 1, turn: 0, order: 'nope' },
    { round: 1, turn: 0, order: tooMany },
    { round: 0, turn: 0, order: ORDER },
    { round: 10000, turn: 0, order: ORDER },
    { round: 1.5, turn: 0, order: ORDER },
    { round: 1, turn: 3, order: ORDER },
    { round: 1, turn: -1, order: ORDER },
    { round: 1, turn: 1, order: [] },
    { round: 1, turn: 0, order: [{ name: '', init: 1 }] },
    { round: 1, turn: 0, order: [{ name: '   ', init: 1 }] },
    { round: 1, turn: 0, order: [{ name: 'x'.repeat(41), init: 1 }] },
    { round: 1, turn: 0, order: [{ name: 'Wolf', init: 100 }] },
    { round: 1, turn: 0, order: [{ name: 'Wolf', init: -21 }] },
    { round: 1, turn: 0, order: [{ name: 'Wolf', init: '5' }] },
    { round: 1, turn: 0, order: [{ name: 7, init: 5 }] },
    { round: 1, turn: 0, order: [{ name: 'Wolf', init: 5, html: '<b>' }] },
    { round: 1, turn: 0, order: [null] },
  ];
  for (const body of bad) {
    const r = await save(env, body);
    assert.equal(r.status, 400, JSON.stringify(body).slice(0, 80));
  }
  assert.equal((await view(env, { pin: DM })).json.initiative.rev, 0);
  // At the limits is fine, and markup in a name is stored as text.
  const forty = Array.from({ length: 40 }, (_, i) => ({ name: `<img src=x onerror=alert(${i})>`.slice(0, 40), init: i % 2 ? 99 : -20 }));
  const ok = await save(env, { round: 9999, turn: 39, order: forty });
  assert.equal(ok.status, 200);
  assert.equal(ok.json.initiative.order[0].name, forty[0].name);
  // Names are trimmed.
  const t = await save(env, { round: 1, turn: 0, order: [{ name: '  Wolf  ', init: 3 }] });
  assert.equal(t.json.initiative.order[0].name, 'Wolf');
});

test('before migration 0003 is applied, initiative answers 503 and the rest of the Forge still works', async () => {
  const env = setup();
  env.DB.raw.exec('DROP TABLE initiative');
  const v = await view(env, { pin: PARTY });
  assert.equal(v.status, 503);
  assert.match(v.json.error, /initiative is not set up yet/i);
  assert.equal((await save(env, { round: 1, turn: 0, order: ORDER })).status, 503);
  assert.equal((await call(env, 'GET', '/party', { pin: PARTY })).status, 200);
  assert.equal((await call(env, 'GET', '/c/kaelen-nightshade/live', { pin: PARTY })).status, 200);
  assert.equal((await call(env, 'GET', '/poll?since=0', { pin: PARTY })).status, 200);
});

test('the forge subdomain mount serves the same initiative route', async () => {
  const env = setup();
  const r = await call(env, 'GET', '/initiative', { pin: PARTY, handler: mirrored, host: 'https://accoworks.dev/ravenloft-forge/api/forge' });
  assert.equal(r.status, 200);
  assert.equal((await call(env, 'PUT', '/initiative', { pin: DM, body: {} })).status, 405);
});

test('the table page is plain HTML + party-table.js and never writes names with innerHTML', () => {
  const html = readFileSync(new URL('../public/ravenloft-forge/party/table/index.html', import.meta.url), 'utf8');
  assert.match(html, /<meta name="robots" content="noindex, nofollow">/);
  assert.match(html, /src="\.\.\/\.\.\/party\.js"/);
  assert.match(html, /src="\.\.\/\.\.\/party-table\.js"/);
  const js = readFileSync(new URL('../public/ravenloft-forge/party-table.js', import.meta.url), 'utf8');
  assert.doesNotMatch(js, /innerHTML|outerHTML|insertAdjacentHTML|document\.write/);
  assert.match(js, /x-forge-poll/);
  for (const slug of ['karne-blackbeard', 'baldwin-eisenstrom', 'erwin-eisenstrom', 'eldrad-eldradsson', 'kaelen-nightshade', 'silas-crane']) {
    assert.match(html, new RegExp(`data-slug="${slug}"`));
  }
});

test('each dashboard card links to its own shared sheet and has a labelled HP meter', () => {
  const html = readFileSync(new URL('../public/ravenloft-forge/party/table/index.html', import.meta.url), 'utf8');
  const cards = [...html.matchAll(/<article data-slug="([^"]+)">([\s\S]*?)<\/article>/g)];
  assert.equal(new Set(cards.map(([, slug]) => slug)).size, 6);
  for (const [, slug, body] of cards) {
    assert.ok(body.includes('href="../../?c=' + slug + '"'));
    assert.match(body, /<progress max="100" aria-label="[^"]+ HP remaining"/);
    assert.match(body, /data-condition/);
    assert.match(body, /data-saves/);
  }
});

test('initiative setup folds separately from the DM turn buttons', () => {
  const html = readFileSync(new URL('../public/ravenloft-forge/party/table/index.html', import.meta.url), 'utf8');
  const [turns, setup] = html.split('<div data-dm hidden>')[1].split('<details data-setup>');
  assert.match(turns, /data-prev/);
  assert.match(turns, /data-next/);
  const controls = setup.split('</details>')[0];
  for (const action of ['data-add', 'data-sort', 'data-clear']) assert.ok(controls.includes(action));
});

test('shared party text and primary action colors retain at least 4.5:1 contrast', () => {
  const css = readFileSync(new URL('../public/ravenloft-forge/party/theme.css', import.meta.url), 'utf8');
  const colors = Object.fromEntries(css.matchAll(/--([a-z-]+):#([0-9a-f]{6});/g).map(([, key, hex]) => [key, hex]));
  function luminance(hex) {
    const [r, g, b] = hex.match(/../g).map((byte) => {
      const c = parseInt(byte, 16) / 255;
      return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  }
  for (const light of ['ink', 'slate', 'gold', 'ember']) {
    for (const dark of ['paper', 'white', 'tile', 'tile-hover']) {
      const ratio = (luminance(colors[light]) + 0.05) / (luminance(colors[dark]) + 0.05);
      assert.ok(ratio >= 4.5, light + ' against ' + dark + ': ' + ratio);
    }
  }
});
