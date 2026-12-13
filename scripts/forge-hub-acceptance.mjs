#!/usr/bin/env node
// Acceptance run for the play-sheet hub (party/sheet/?c=<slug>) at 375px
// against a freshly seeded LOCAL D1 under `wrangler pages dev`. Run it on its
// own seed: it damages Karne and levels Kaelen to 4.
//
//   node scripts/forge-hub-acceptance.mjs http://127.0.0.1:8795 [shots-dir]
//
// At 1280x800 check the portrait picker by mouse click, Tab then Enter
// and Space, plus a busy save and canvas fallback. At 375px check tap.
// Flow: each of the six characters opens their own hub, and the DM opens all
// six: every section renders, no console error or failed request, no
// sideways scroll, controls and the level-up mount present. Silas viewing
// Karne is read only. Karne's damage, heal, slot and Long Rest work, and the
// DM's open hub picks the damage up by polling. Kaelen saved at level 4 shows
// "Level up" and, once a pick is sent, the DM sees "Approve level-up (1)";
// Kaelen's open hub redraws at level 4 without a reload. Loot and coin:
// Karne adds an item and coin, changes the quantity, is refused an
// overspend and marks starting gear used up; it all survives a reload and
// shows in the loot log; the DM's and Silas's hubs see it live, Silas has no
// controls and the server refuses him; the table still reads the sheet. The roster card
// and the table's "Open sheet" both land on the hub.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright-core';

const BASE = (process.argv[2] || 'http://127.0.0.1:8795').replace(/\/$/, '');
const SHOTS = process.argv[3] || '';
if (!['127.0.0.1', 'localhost', '[::1]'].includes(new URL(BASE).hostname)) throw new Error('Local preview only.');

const CHROME = [process.env.CHROME_PATH, '/usr/bin/google-chrome', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find((p) => p && existsSync(p));
const HUB = `${BASE}/ravenloft-forge/party/sheet/?c=`;
const PARTY = ['karne-blackbeard', 'baldwin-eisenstrom', 'erwin-eisenstrom', 'eldrad-eldradsson', 'kaelen-nightshade', 'silas-crane'];
const SYNC_MS = 7000;
const log = (m) => console.log('  ok  ' + m);
if (SHOTS) mkdirSync(SHOTS, { recursive: true });

const browser = await chromium.launch({ executablePath: CHROME });
const errors = [];
async function open(actor, label = actor, desktop = false) {
  const ctx = await browser.newContext(desktop ? { viewport: { width: 1280, height: 800 } } : { viewport: { width: 375, height: 812 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, reducedMotion: 'reduce' });
  if (actor) await ctx.addInitScript((a) => localStorage.setItem('forge-party-actor', a), actor);
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(`${label}: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`${label}: console: ${m.text()}`); });
  page.on('response', (r) => { if (r.status() >= 400) errors.push(`${label}: ${r.status()} ${r.url()}`); });
  page.on('dialog', (d) => d.accept());
  return { ctx, page };
}
const ready = (page) => page.waitForSelector('[data-hub-ready] [data-live-hp]', { timeout: 15000 });
const waitText = (page, sel, text, timeout = SYNC_MS) =>
  page.waitForFunction(([s, t]) => { const n = document.querySelector(s); return n && n.textContent.includes(t); }, [sel, text], { timeout });
const api = (page, method, path, actor, body) => page.evaluate(async ([m, p, k, b]) => {
  const r = await fetch('/ravenloft-forge/api/forge/' + p, {
    method: m, headers: { 'x-forge-actor': k, 'content-type': 'application/json' }, body: b ? JSON.stringify(b) : undefined,
  });
  return { status: r.status, data: await r.json() };
}, [method, path, actor, body]);

async function sections(page) {
  return page.evaluate(() => {
    const q = (s) => document.querySelectorAll(s).length;
    return {
      stats: q('[data-hub-stats] dd'), locked: q('[data-hub-locked] dd'), abilities: q('[data-hub-abilities] .ability'),
      skills: q('[data-hub-skills] .skills li'), attacks: q('[data-hub-attacks] .attacks li'),
      spells: document.querySelector('[data-hub-spells]').textContent.trim().length,
      features: q('[data-hub-features] details'), gear: q('[data-hub-gear] li'),
      sideways: document.documentElement.scrollWidth > window.innerWidth,
      damage: !!document.querySelector('[data-live=damage]') && document.querySelector('[data-live=damage]').offsetParent !== null,
      builder: !document.querySelector('[data-hub-builder]').hidden,
      readonly: !document.querySelector('[data-hub-readonly]').hidden,
      badge: !!document.querySelector('[data-levelup-badge]'),
      small: [...document.querySelectorAll('button, .jump a, .hub-bar > a, .spells a, summary')].filter((n) => n.offsetParent && n.getBoundingClientRect().height < 44).map((n) => n.textContent.trim()),
    };
  });
}
function full(s, who) {
  assert.equal(s.stats, 5, who + ' stats');
  assert.equal(s.locked, 4, who + ' locked build choices');
  assert.equal(s.abilities, 6, who + ' abilities');
  assert.equal(s.skills, 18, who + ' skills');
  assert.ok(s.attacks >= 1, who + ' attacks');
  assert.ok(s.spells > 0, who + ' spells section');
  assert.ok(s.features >= 3, who + ' features');
  assert.ok(s.gear >= 3, who + ' gear');
  assert.equal(s.sideways, false, who + ' no sideways scroll at 375px');
  assert.deepEqual(s.small, [], who + ' touch targets under 44px');
}

async function portraitPicker(desktop) {
  const { ctx, page } = await open(PARTY[0], 'portrait', desktop);
  await page.goto(HUB + PARTY[0]);
  await ready(page);
  const label = page.locator('label[for="hub-portrait-file"]');
  const input = page.getByLabel('Upload portrait');
  async function choose(action) {
    const [picker] = await Promise.all([page.waitForEvent('filechooser', { timeout: SYNC_MS }), action()]);
    assert.equal(await picker.element().getAttribute('id'), 'hub-portrait-file');
    await picker.setFiles([]);
  }
  if (desktop) {
    await choose(() => label.click());
    for (const key of ['Enter', 'Space']) {
      // The picker is the first tab stop. Start from the document.
      await page.reload();
      await ready(page);
      await page.keyboard.press('Tab');
      assert.ok(await input.evaluate((el) => document.activeElement === el));
      assert.equal(await label.evaluate((el) => getComputedStyle(el).outlineStyle), 'solid');
      await choose(() => page.keyboard.press(key));
    }
    // Hold a save open without writing to the seeded character.
    const file = { name: 'portrait.png', mimeType: 'image/png', buffer: await label.screenshot() };
    const hold = Promise.withResolvers();
    const uploads = [];
    await page.route('**/portrait', async (route) => {
      uploads.push(route.request());
      await hold.promise;
      await route.fulfill({ json: {} });
    });
    async function upload() {
      const [request] = await Promise.all([
        page.waitForRequest('**/portrait', { timeout: SYNC_MS }),
        input.setInputFiles(file),
      ]);
      return request;
    }
    await upload();
    await input.setInputFiles(file);
    await waitText(page, '[data-hub-portrait-msg]', 'Wait for the current save');
    hold.resolve();
    await waitText(page, '[data-hub-portrait-msg]', 'Saved.');
    // Release the first encode only after a newer pick has saved.
    await page.evaluate(() => {
      const proto = HTMLCanvasElement.prototype;
      const encode = proto.toBlob;
      proto.toBlob = function (callback, ...args) {
        proto.toBlob = encode;
        encode.call(this, (blob) => { window.finishFirst = () => callback(blob); }, ...args);
      };
    });
    await input.setInputFiles({ ...file, name: 'first.png' });
    await page.waitForFunction(() => !!window.finishFirst, null, { timeout: SYNC_MS });
    await upload();
    await waitText(page, '[data-hub-portrait-msg]', 'Saved.');
    const status = await page.evaluate(async () => {
      window.finishFirst();
      // Drain the preparation promises before the next network response.
      await new Promise((resolve) => setTimeout(resolve, 0));
      return document.querySelector('[data-hub-portrait-msg]').textContent;
    });
    assert.equal(status, 'Saved.', 'a stale pick must not start another save');
    await page.evaluate(() => { HTMLCanvasElement.prototype.getContext = () => null; });
    const fallback = await upload();
    assert.deepEqual(fallback.postDataBuffer(), file.buffer);
    await waitText(page, '[data-hub-portrait-msg]', 'Saved.');
    assert.equal(uploads.length, 3, 'only the held save, latest pick and fallback should upload');
  } else {
    await choose(() => label.tap());
  }
  await ctx.close();
  log('portrait chooser via ' + (desktop ? 'mouse, Enter and Space' : 'tap'));
}

try {
  await portraitPicker(true);
  await portraitPicker(false);
  // 1. Each character on their own hub, then the DM on all six.
  for (const slug of PARTY) {
    const { ctx, page } = await open(slug);
    await page.goto(HUB + slug);
    await ready(page);
    await page.waitForSelector('[data-levelup-badge]', { state: 'attached' });
    const s = await sections(page);
    full(s, slug);
    assert.ok(s.damage && s.builder && !s.readonly && s.badge, slug + ': controls, builder link, level-up mount');
    if (SHOTS && (slug === 'karne-blackbeard' || slug === 'eldrad-eldradsson')) await page.screenshot({ path: join(SHOTS, `hub-${slug}-375.png`), fullPage: true });
    await ctx.close();
  }
  log('six characters: every section, controls, builder link and level-up mount, no sideways scroll');
  const dm = await open('dm');
  for (const slug of PARTY) {
    await dm.page.goto(HUB + slug);
    await ready(dm.page);
    await dm.page.waitForSelector('[data-levelup-badge]', { state: 'attached' });
    const s = await sections(dm.page);
    full(s, 'dm/' + slug);
    assert.ok(s.damage && s.builder && !s.readonly, 'dm/' + slug + ': every control');
  }
  log('DM opens all six hubs with every control');

  // 2. Another character reads Karne without controls.
  const silas = await open('silas-crane', 'silas');
  await silas.page.goto(HUB + 'karne-blackbeard');
  await ready(silas.page);
  const ro = await sections(silas.page);
  full(ro, 'silas viewing karne');
  assert.ok(!ro.damage && !ro.builder && ro.readonly && !ro.badge, 'read only for another character');
  assert.equal(await silas.page.locator('[data-live-use]').count(), 0, 'no slot buttons when read only');
  log('another character sees Karne read only: no HP, slot, rest or level-up controls, no builder link');

  // 3. Karne's live controls, seen by the DM's open hub.
  const karne = await open('karne-blackbeard', 'karne');
  await karne.page.goto(HUB + 'karne-blackbeard');
  await ready(karne.page);
  await dm.page.goto(HUB + 'karne-blackbeard');
  await ready(dm.page);
  await waitText(karne.page, '[data-live-hp]', '27 / 27');
  await karne.page.fill('[data-live-amount]', '5');
  await karne.page.click('[data-live="damage"]');
  await waitText(karne.page, '[data-live-hp]', '22 / 27');
  await waitText(dm.page, '[data-live-hp]', '22 / 27');
  await waitText(silas.page, '[data-live-hp]', '22 / 27');
  await karne.page.fill('[data-live-amount]', '3');
  await karne.page.click('[data-live="heal"]');
  await waitText(karne.page, '[data-live-hp]', '25 / 27');
  await karne.page.click('[data-live-use="1"]');
  await waitText(karne.page, '[data-live-slot="1"] [data-live-left]', '3 of 4 left');
  await karne.page.click('[data-live-long]');
  await waitText(karne.page, '[data-live-hp]', '27 / 27');
  await waitText(karne.page, '[data-live-slot="1"] [data-live-left]', '4 of 4 left');
  log('Karne: damage 5 (DM and Silas see 22 / 27 by polling), heal 3, slot used, Long Rest restores');

  // 3b. Loot, rewards and coin on Karne's hub (local D1 only).
  const kp = karne.page;
  assert.ok(await kp.isVisible('[data-hub-item-form]'), 'Karne has the add item form');
  assert.equal(await kp.textContent('[data-hub-total]'), '30 gp');
  await kp.fill('[data-item-name]', 'Silver holy symbol');
  await kp.fill('[data-item-qty]', '2');
  await kp.fill('[data-item-reason]', 'looted from the crypt');
  await kp.click('[data-item-add]');
  await waitText(kp, '[data-hub-loot]', 'Silver holy symbol');
  await waitText(kp, '[data-hub-loot] li [data-qty]', '2');
  assert.equal(await kp.inputValue('[data-item-name]'), '', 'the item form clears after a save');
  assert.equal(await kp.inputValue('[data-item-reason]'), '');
  await kp.click('[data-hub-loot] li button[aria-label="One more Silver holy symbol"]');
  await waitText(kp, '[data-hub-loot] li [data-qty]', '3');
  await kp.click('[data-hub-loot] li button[aria-label="One fewer Silver holy symbol"]');
  await waitText(kp, '[data-hub-loot] li [data-qty]', '2');
  await kp.fill('[data-coin-amount]', '5');
  await kp.fill('[data-coin-reason]', 'reward from the burgomaster');
  await kp.click('[data-coin-add]');
  await waitText(kp, '[data-hub-total]', '35 gp');
  assert.equal(await kp.inputValue('[data-coin-amount]'), '', 'the coin form clears after a save');
  await kp.fill('[data-coin-amount]', '3');
  await kp.selectOption('[data-coin-denom]', 'sp');
  await kp.click('[data-coin-add]');
  await waitText(kp, '[data-hub-total]', '35.3 gp');
  await kp.fill('[data-coin-amount]', '50');
  await kp.selectOption('[data-coin-denom]', 'gp');
  await kp.click('[data-coin-spend]');
  await waitText(kp, '[data-hub-gear-msg]', 'Not enough GP');
  assert.equal(await kp.textContent('[data-hub-total]'), '35.3 gp', 'a spend past zero changes nothing');
  assert.equal(await kp.locator('button[data-pkg]').count(), 0, 'used-up buttons stay folded away');
  await kp.click('[data-pkg-edit]');
  await kp.click(`button[data-pkg="class:Entertainer's Pack"]`);
  await kp.waitForSelector('[data-hub-gear] li.used');
  log('Karne: item added (2), quantity up and down, 5 GP and 3 SP added (35.3 gp), overspend refused, package item used up');

  // Persisted: a reload shows the same, and the log has every change.
  await kp.reload();
  await ready(kp);
  await waitText(kp, '[data-hub-loot] li [data-qty]', '2');
  assert.equal(await kp.textContent('[data-hub-total]'), '35.3 gp');
  assert.ok(await kp.isVisible('[data-hub-gear] li.used'));
  const logText = await kp.textContent('[data-hub-log]');
  for (const t of ['Karne: Added 2 Silver holy symbol', 'looted from the crypt', 'Silver holy symbol: 2 to 3', 'Added 5 GP', 'reward from the burgomaster', 'Added 3 SP', "Used up: Entertainer's Pack"]) {
    assert.ok(logText.includes(t), 'loot log shows: ' + t);
  }
  log('after a reload: loot, coin and used-up gear persist; the loot log lists every change with who and why');

  // Live: the DM's and Silas's open hubs pick it up; Silas reads it only.
  await waitText(dm.page, '[data-hub-total]', '35.3 gp');
  await waitText(silas.page, '[data-hub-loot]', 'Silver holy symbol');
  assert.ok(!(await silas.page.isVisible('[data-hub-gear-forms]')), 'no forms for another character');
  assert.equal(await silas.page.locator('[data-hub-gear] button').count(), 0, 'no gear buttons for another character');
  // Straight to the server (not through a page): another character is refused,
  // and so is an overspend the page would not have sent.
  const direct = (actor, body) => fetch(`${BASE}/ravenloft-forge/api/forge/c/karne-blackbeard/inventory`, {
    method: 'POST', headers: { 'x-forge-actor': actor, 'content-type': 'application/json' }, body: JSON.stringify(body),
  }).then(async (r) => ({ status: r.status, data: await r.json() }));
  assert.equal((await direct('silas-crane', { op: 'item_add', name: 'Stolen', qty: 1 })).status, 403, 'the server refuses another character');
  const over = await direct('karne-blackbeard', { op: 'coin', change: 'spend', coins: { gp: 500 } });
  assert.equal(over.status, 409, 'the server refuses an overspend');
  assert.match(over.data.error, /Not enough GP/);
  // The DM grants coin from their hub; Karne sees it by polling.
  await dm.page.fill('[data-coin-amount]', '1');
  await dm.page.selectOption('[data-coin-denom]', 'pp');
  await dm.page.click('[data-coin-add]');
  await waitText(dm.page, '[data-hub-total]', '45.3 gp');
  await waitText(kp, '[data-hub-total]', '45.3 gp');
  assert.ok((await kp.textContent('[data-hub-log]')).includes('DM: Added 1 PP'));
  if (SHOTS) await kp.locator('#gear').screenshot({ path: join(SHOTS, 'hub-karne-gear-375.png') });
  const gearSide = await sections(kp);
  assert.equal(gearSide.sideways, false, 'gear forms fit 375px');
  assert.deepEqual(gearSide.small, [], 'gear buttons are 44px');
  log('DM and Silas see the loot live; Silas has no gear controls and the server refuses him; the DM adds 1 PP and Karne sees it');

  // The table still works with a sheet that carries an inventory.
  await dm.page.goto(`${BASE}/ravenloft-forge/party/table/`);
  await dm.page.waitForSelector('[data-slug="karne-blackbeard"] [data-class]:not(:empty)', { timeout: 15000 });
  await waitText(dm.page, '[data-slug="karne-blackbeard"] [data-hp]', '27 / 27');
  log('the table reads Karne (with loot and coin on the sheet) as before');

  // 4. Level-up: Kaelen saved at level 4 (local D1 only).
  const kaelen = await open('kaelen-nightshade', 'kaelen');
  await kaelen.page.goto(HUB + 'kaelen-nightshade');
  await ready(kaelen.page);
  const got = await api(kaelen.page, 'GET', 'c/kaelen-nightshade', 'kaelen-nightshade');
  const put = await api(kaelen.page, 'PUT', 'c/kaelen-nightshade/sheet', 'kaelen-nightshade',
    { sheet: { ...got.data.sheet, level: 4 }, expectedVersion: got.data.sheetVersion });
  assert.equal(put.status, 200, JSON.stringify(put.data));
  await waitText(kaelen.page, '[data-hub-level]', 'Level 4');
  await kaelen.page.waitForSelector('[data-levelup-badge]:not([hidden])', { timeout: SYNC_MS });
  assert.match(await kaelen.page.textContent('[data-levelup-badge]'), /Level up/);
  if (SHOTS) await kaelen.page.screenshot({ path: join(SHOTS, 'hub-kaelen-levelup-375.png') });
  const pick = await api(kaelen.page, 'POST', 'c/kaelen-nightshade/levelup/asi', 'kaelen-nightshade', { mode: 'plus2', a: 'cha' });
  assert.equal(pick.status, 200, JSON.stringify(pick.data));
  await dm.page.goto(HUB + 'kaelen-nightshade');
  await ready(dm.page);
  await dm.page.waitForSelector('[data-levelup-badge]:not([hidden])', { timeout: SYNC_MS });
  assert.match(await dm.page.textContent('[data-levelup-badge]'), /Approve level-up \(1\)/);
  log('Kaelen at level 4: open hub redraws without reload, "Level up" badge; DM sees "Approve level-up (1)"');

  // 5. Routing: the roster card and the table's Open sheet both land on the hub.
  const fresh = await open('', 'fresh');
  await fresh.page.goto(`${BASE}/ravenloft-forge/party/`);
  await fresh.page.click('[data-slug="erwin-eisenstrom"] a');
  await fresh.page.waitForURL(/\/party\/sheet\/\?c=erwin-eisenstrom$/);
  await ready(fresh.page);
  await fresh.page.goto(`${BASE}/ravenloft-forge/party/table/`);
  await fresh.page.click('[data-slug="baldwin-eisenstrom"] [data-open-sheet]');
  await fresh.page.waitForURL(/\/party\/sheet\/\?c=baldwin-eisenstrom$/);
  await ready(fresh.page);
  assert.ok((await sections(fresh.page)).readonly, 'Erwin opening Baldwin from the table is read only');
  const nobody = await open('', 'nobody');
  await nobody.page.goto(HUB + 'Karne');
  await nobody.page.waitForURL(/\/party\/\?character=karne-blackbeard$/);
  // A builder link with no choice yet comes back to the builder after choosing.
  const builderLink = await open('', 'builder-link');
  await builderLink.page.goto(`${BASE}/ravenloft-forge/?c=Silas`);
  await builderLink.page.waitForURL(/\/party\/\?character=silas-crane&to=builder$/);
  await builderLink.page.click('[data-party-roster] a[aria-current=true]');
  await builderLink.page.waitForURL(/\/ravenloft-forge\/\?c=silas-crane$/);
  await builderLink.page.waitForSelector('[data-party-hub]');
  log('roster card and table "Open sheet" open the hub; no choice yet goes to the roster chooser; a builder link returns to the builder');

  assert.deepEqual(errors, [], 'no console errors, page errors or failed requests');
  console.log('\nHUB ACCEPTANCE PASSED');
} finally {
  await browser.close();
}
