#!/usr/bin/env node
// Acceptance run for the Table panel (live play state) and the ?c= name
// shortcut, against `wrangler pages dev` with a LOCAL D1 (never production)
// that has migrations 0001 and 0002 and the seed. PINs come from the
// environment (load your local .dev.vars first); they are typed into the page
// and never printed. Run it on a freshly seeded D1, before
// forge-party-acceptance.mjs (which levels Kaelen to 4).
//
//   set -a; . ./.dev.vars; set +a
//   node scripts/forge-live-acceptance.mjs http://127.0.0.1:8788 [shots-dir]
//
// Flow: ?c=Kaelen and ?c=kaelen open Kaelen's party sheet in two browser
// contexts; damage in one shows in the other within a few seconds; damage
// sent from both at once is summed; Pact Magic slots are used and come back
// on a Short Rest that spends a hit die; death saves; Long Rest; a Bard keeps
// used slots through a Short Rest; ?c=KAELEN and ?c=Kaelen Nightshade open
// the sheet; an unknown name stays the solo Forge with its localStorage
// untouched; ?c=eisenstrom shows a chooser; the panel fits a phone.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright-core';

const BASE = (process.argv[2] || 'http://127.0.0.1:8788').replace(/\/$/, '');
const SHOTS = process.argv[3] || '';
const { FORGE_PARTY_PIN: PARTY, FORGE_DM_PIN: DM } = process.env;
if (!PARTY || !DM) { console.error('Set FORGE_PARTY_PIN and FORGE_DM_PIN (load .dev.vars).'); process.exit(2); }

const CHROME = [process.env.CHROME_PATH, '/usr/bin/google-chrome', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find((p) => p && existsSync(p));
const FORGE = `${BASE}/ravenloft-forge/`;
const SYNC_MS = 6000; // polls every 3 s while visible
const log = (m) => console.log('  ok  ' + m);
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const shot = (page, name) => SHOTS && page.screenshot({ path: join(SHOTS, name + '.png'), fullPage: false });

const browser = await chromium.launch({ executablePath: CHROME, args: ['--no-sandbox'] });
const errors = [];
async function context(label, viewport = { width: 1280, height: 900 }) {
  const ctx = await browser.newContext({ viewport });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(`${label}: ${e.message}`));
  page.on('dialog', (d) => d.accept());
  return { ctx, page };
}
async function openWithPin(page, c, pin = PARTY) {
  await page.goto(FORGE + '?c=' + encodeURIComponent(c));
  await page.waitForSelector('[data-party-bar]');
  await page.fill('#party-pin-input', pin);
  await page.click('.party-pin button[type=submit]');
  await page.waitForSelector('[data-party-table]:not([hidden])');
}
const hp = (page) => page.textContent('[data-live-hp]');
const waitText = (page, sel, text, timeout = SYNC_MS) =>
  page.waitForFunction(([s, t]) => { const n = document.querySelector(s); return n && n.textContent.includes(t); }, [sel, text], { timeout });
async function hit(page, op, n) {
  await page.fill('[data-live-amount]', String(n));
  await page.click(`[data-live="${op}"]`);
}

try {
  // 0. A solo character in A's storage, which party mode must never touch.
  const A = await context('A');
  await A.page.goto(FORGE);
  const SOLO = JSON.stringify({ v: 3, name: 'Solo Test', level: 2 });
  await A.page.evaluate((s) => localStorage.setItem('character-forge-v1', s), SOLO);

  // 1. ?c=Kaelen and ?c=kaelen open the party sheet; the address shows the slug.
  await openWithPin(A.page, 'Kaelen');
  assert.equal(new URL(A.page.url()).searchParams.get('c'), 'kaelen-nightshade');
  assert.equal(await A.page.evaluate(() => window.RF_APP.getState().name), 'Kaelen Nightshade');
  const B = await context('B');
  await openWithPin(B.page, 'kaelen');
  assert.equal(await hp(A.page), '24 / 24 HP');
  assert.equal(await hp(B.page), '24 / 24 HP');
  assert.match(await A.page.textContent('[data-live-slot="pact"]'), /Pact Magic \(level 2\).*2 of 2 left/);
  assert.match(await A.page.textContent('[data-live-hd]'), /3 of 3 d8 left/);
  log('?c=Kaelen and ?c=kaelen open Kaelen: 24/24 HP, Pact Magic 2 of 2 (level 2), 3d8 hit dice (compute)');

  // 2. Damage in A shows in B within a few seconds.
  const t0 = Date.now();
  await hit(A.page, 'damage', 5);
  await waitText(A.page, '[data-live-hp]', '19 / 24');
  await waitText(B.page, '[data-live-hp]', '19 / 24');
  log(`damage 5 in A shows in B after ${Date.now() - t0} ms`);

  // 3. Damage from both at once is summed.
  await A.page.fill('[data-live-amount]', '3');
  await B.page.fill('[data-live-amount]', '4');
  await Promise.all([A.page.click('[data-live="damage"]'), B.page.click('[data-live="damage"]')]);
  await waitText(A.page, '[data-live-hp]', '12 / 24');
  await waitText(B.page, '[data-live-hp]', '12 / 24');
  log('3 (A) and 4 (B) at once: both show 12 / 24');

  // 4. Temp HP soak damage and do not stack.
  await hit(A.page, 'temp', 5);
  await waitText(B.page, '[data-live-temp]', '+5 temp');
  await hit(B.page, 'temp', 2);
  await waitText(A.page, '[data-live-temp]', '+2 temp');
  await hit(A.page, 'damage', 3);
  await waitText(B.page, '[data-live-hp]', '11 / 24');
  log('temp HP replaced (5 then 2, not 7) and soaks damage first');

  // 5. Pact Magic: both used, the button greys out, B sees it.
  await A.page.click('[data-live-use="pact"]');
  await waitText(A.page, '[data-live-slot="pact"]', '1 of 2 left');
  await A.page.click('[data-live-use="pact"]');
  await waitText(A.page, '[data-live-slot="pact"]', '0 of 2 left');
  assert.ok(await A.page.isDisabled('[data-live-use="pact"]'));
  await waitText(B.page, '[data-live-slot="pact"]', '0 of 2 left');
  log('Pact Magic used twice: 0 of 2 left in both browsers, Use disabled');

  // 6. Death saves, cleared by healing.
  await B.page.click('[data-live-death-add="failure"]');
  await waitText(A.page, '[data-live-ds="f"]', 'Failures 1 of 3');
  await hit(A.page, 'heal', 1);
  await waitText(B.page, '[data-live-ds="f"]', 'Failures 0 of 3');
  await waitText(B.page, '[data-live-hp]', '12 / 24');
  log('a death save failure shows in A; healing clears it');

  // 7. Short Rest: one hit die at the average (5 + 2 Con) and Pact Magic back.
  await A.page.fill('[data-live-count]', '1');
  await A.page.click('[data-live-short]');
  await waitText(A.page, '[data-live-hp]', '19 / 24');
  await waitText(A.page, '[data-live-slot="pact"]', '2 of 2 left');
  await waitText(B.page, '[data-live-hd]', '2 of 3 d8 left');
  await waitText(B.page, '[data-live-slot="pact"]', '2 of 2 left');
  // With a typed roll: 3 + 2.
  await B.page.fill('[data-live-count]', '1');
  await B.page.fill('[data-live-rolls]', '3');
  await B.page.click('[data-live-short]');
  await waitText(A.page, '[data-live-hp]', '24 / 24');
  await waitText(A.page, '[data-live-hd]', '1 of 3 d8 left');
  await shot(A.page, 'live-1-kaelen-after-short-rests');
  log('Short Rest: a hit die heals 5 + 2 (average) or the roll + 2; Pact Magic slots return');

  // 8. Long Rest: everything back.
  await hit(A.page, 'damage', 10);
  await A.page.click('[data-live-use="pact"]');
  await waitText(A.page, '[data-live-slot="pact"]', '1 of 2 left');
  await hit(A.page, 'temp', 4);
  await waitText(A.page, '[data-live-temp]', '+4 temp');
  await B.page.click('[data-live-long]');
  await waitText(A.page, '[data-live-hp]', '24 / 24');
  await waitText(A.page, '[data-live-hd]', '3 of 3 d8 left');
  await waitText(A.page, '[data-live-slot="pact"]', '2 of 2 left');
  assert.equal(await A.page.isHidden('[data-live-temp]'), true);
  log('Long Rest (B): full HP, all hit dice, Pact Magic back, temp HP gone (seen in A)');

  // 8b. A Long Rest needs at least 1 HP: at 0 HP the button is disabled with
  // a reason, and the server refuses it too; 1 HP brings it back.
  await hit(A.page, 'damage', 99);
  await waitText(B.page, '[data-live-hp]', '0 / 24');
  assert.ok(await B.page.isDisabled('[data-live-long]'), 'Long Rest disabled at 0 HP');
  assert.match(await B.page.textContent('[data-live-long-why]'), /at least 1 HP/);
  assert.equal(await B.page.isVisible('[data-live-long-why]'), true);
  const refused = await B.page.evaluate(async (pin) => {
    const r = await fetch('/api/forge/c/kaelen-nightshade/live', {
      method: 'POST', headers: { authorization: 'Bearer ' + pin, 'content-type': 'application/json' },
      body: JSON.stringify({ op: 'long_rest', maxHp: 24 }),
    });
    return { status: r.status, body: await r.json() };
  }, PARTY);
  assert.equal(refused.status, 409);
  assert.equal(refused.body.live.hpDamage, 24, 'refused Long Rest changed nothing');
  await shot(B.page, 'live-1b-kaelen-long-rest-at-0-hp');
  await hit(A.page, 'heal', 1);
  await waitText(B.page, '[data-live-hp]', '1 / 24');
  assert.equal(await B.page.isDisabled('[data-live-long]'), false);
  assert.equal(await B.page.isHidden('[data-live-long-why]'), true);
  await B.page.click('[data-live-long]');
  await waitText(A.page, '[data-live-hp]', '24 / 24');
  log('0 HP: Long Rest disabled with "needs at least 1 HP", server 409 with no change; at 1 HP it works');

  // 9. A Bard's slots stay used through a Short Rest; ?c=KAELEN opens Kaelen.
  const C = await context('C');
  await openWithPin(C.page, 'Karne Blackbeard');
  assert.equal(new URL(C.page.url()).searchParams.get('c'), 'karne-blackbeard');
  await C.page.click('[data-live-use="1"]');
  await waitText(C.page, '[data-live-slot="1"]', '3 of 4 left');
  await C.page.click('[data-live-short]');
  await C.page.waitForTimeout(800);
  assert.match(await C.page.textContent('[data-live-slot="1"]'), /3 of 4 left/);
  await C.page.click('[data-live-long]');
  await waitText(C.page, '[data-live-slot="1"]', '4 of 4 left');
  log('Karne (Bard, "Karne Blackbeard"): a used level 1 slot stays used through a Short Rest, back on a Long Rest');
  await C.page.goto(FORGE + '?c=KAELEN');
  await C.page.waitForSelector('[data-party-table]:not([hidden])'); // PIN kept for this tab
  assert.equal(await C.page.evaluate(() => window.RF_APP.getState().name), 'Kaelen Nightshade');
  await C.page.goto(FORGE + '?c=Kaelen%20Nightshade');
  await C.page.waitForSelector('[data-party-table]:not([hidden])');
  log('?c=KAELEN and ?c=Kaelen Nightshade open Kaelen');

  // 10. Unknown name: the solo Forge, untouched.
  await A.page.goto(FORGE + '?c=mortimer');
  await A.page.waitForSelector('#steps');
  await A.page.waitForTimeout(500);
  assert.equal(await A.page.$('[data-party-bar]'), null);
  assert.equal(await A.page.$('[data-party-choose]'), null);
  assert.equal(await A.page.evaluate(() => document.body.classList.contains('party-locked')), false);
  const solo = await A.page.evaluate(() => JSON.parse(localStorage.getItem('character-forge-v1')));
  assert.equal(solo.name, 'Solo Test');
  assert.equal(solo.level, 2);
  log('?c=mortimer: solo Forge, no party bar, solo character still in localStorage');

  // 11. A surname shared by two: a chooser, nothing loaded, no PIN asked.
  await A.page.goto(FORGE + '?c=eisenstrom');
  await A.page.waitForSelector('[data-party-choose]');
  const links = await A.page.$$eval('[data-party-choose] a.btn', (as) => as.map((a) => [a.textContent, a.getAttribute('href')]));
  assert.deepEqual(links, [['Baldwin Eisenstrom', '?c=baldwin-eisenstrom'], ['Erwin Eisenstrom', '?c=erwin-eisenstrom']]);
  assert.equal(await A.page.$('#party-pin-input'), null);
  assert.equal(await A.page.$('[data-party-table]'), null);
  log('?c=eisenstrom: a chooser of Baldwin and Erwin, nothing loaded');

  // 12. The panel on a phone: no sideways scroll, buttons reachable.
  const P = await context('phone', { width: 390, height: 844 });
  await openWithPin(P.page, 'kaelen');
  await P.page.locator('[data-party-table]').scrollIntoViewIfNeeded();
  const overflow = await P.page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  assert.ok(overflow <= 0, `sideways scroll on a phone: ${overflow}px`);
  const box = await P.page.locator('[data-live-long]').boundingBox();
  assert.ok(box && box.x + box.width <= 390 && box.height >= 44, 'Long Rest button fits and is 44px tall');
  await P.page.locator('[data-party-table]').screenshot({ path: SHOTS ? join(SHOTS, 'live-2-phone-table.png') : undefined });
  log('phone 390x844: Table panel without sideways scroll, 44px buttons');

  // 13. A request without a PIN is refused.
  const noPin = await A.page.evaluate(async () => (await fetch('/ravenloft-forge/api/forge/c/kaelen-nightshade/live')).status);
  assert.equal(noPin, 401);
  log('live API without a PIN: 401');

  assert.deepEqual(errors, [], 'no page errors');
  console.log('\nLIVE ACCEPTANCE PASSED');
} finally {
  await browser.close();
}
