#!/usr/bin/env node
// Local acceptance run against freshly seeded fixtures. Never use production.
//   node scripts/forge-party-acceptance.mjs http://127.0.0.1:8788 [shots-dir]
//
// Flow: the player opens Kaelen, levels him to 4, takes a feat with a
// reason in the feat step, saves; a second browser context
// opens the sheet and sees level 4 with the feat pending; the player
// trying to approve gets 403; the DM approves; a stale save gets 409; the
// solo Forge's own localStorage character is never touched; a stored sheet
// the engine cannot read shows "could not be read" with Reload; a DM decision
// on a choice the player changed since is refused (409) until a Reload.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright-core';

const BASE = (process.argv[2] || 'http://127.0.0.1:8788').replace(/\/$/, '');
const SHOTS = process.argv[3] || '';
if (!['127.0.0.1', 'localhost', '[::1]'].includes(new URL(BASE).hostname)) throw new Error('Local preview only.');
const PLAYER = 'kaelen-nightshade', DM = 'dm';

const CHROME = [process.env.CHROME_PATH, '/usr/bin/google-chrome', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find((p) => p && existsSync(p));
const ROSTER = `${BASE}/ravenloft-forge/party/`;
const REASON = 'Kaelen fights in melee with his pact blade and needs to keep concentration on Hex.';
const log = (m) => console.log('  ok  ' + m);
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const shot = (page, name) => SHOTS && page.screenshot({ path: join(SHOTS, name + '.png'), fullPage: false });

const browser = await chromium.launch({ executablePath: CHROME, args: ['--no-sandbox'] });
const errors = [];
async function context(label) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(`${label}: ${e.message}`));
  page.on('dialog', (d) => d.accept());
  return { ctx, page };
}
async function openSheet(page, actor) {
  await page.goto(ROSTER);
  if (actor === DM) {
    await page.click('[data-login-dm]');
    await page.waitForSelector('[data-dm]');
  }
  await toBuilder(page);
  await page.waitForSelector('[data-party-save]:not([hidden])');
}
// Roster and table cards open the play-sheet hub; this run edits in the builder.
async function toBuilder(page) {
  await page.click('[data-slug="kaelen-nightshade"] a');
  await page.waitForURL(/\/party\/sheet\/\?c=kaelen-nightshade/);
  await page.goto(`${BASE}/ravenloft-forge/?c=kaelen-nightshade`);
}
const state = (page) => page.evaluate(() => window.RF_APP.getState());
const api = (page, method, path, actor, body) => page.evaluate(async ([m, p, k, b]) => {
  const r = await fetch('/ravenloft-forge/api/forge/' + p, {
    method: m, headers: { 'x-forge-actor': k, 'content-type': 'application/json' }, body: b ? JSON.stringify(b) : undefined,
  });
  return { status: r.status, data: await r.json() };
}, [method, path, actor, body]);

try {
  // 0. A solo character in browser A's storage must survive party mode.
  const A = await context('A');
  await A.page.goto(`${BASE}/ravenloft-forge/`);
  await A.page.evaluate(() => localStorage.setItem('character-forge-v1', JSON.stringify({ v: 3, name: 'Solo Test', level: 2 })));

  // 1. Player opens Kaelen at level 3.
  await openSheet(A.page, PLAYER);
  let s = await state(A.page);
  assert.equal(s.name, 'Kaelen Nightshade');
  assert.equal(s.level, 3);
  log('player opened Kaelen at level 3');

  // 2. Level to 4, spend the improvement on a feat.
  await A.page.selectOption('#level-select', '4');
  await A.page.click('.pstep:has-text("Improvement")');
  await A.page.click('[data-group="asi"][data-value="feat"]');
  {
    await A.page.fill('input[data-featname="asi"]', 'War Caster');
    await A.page.dispatchEvent('input[data-featname="asi"]', 'change');
    await A.page.waitForSelector('textarea[data-featnote="asi.why"]');
    await A.page.fill('textarea[data-featnote="asi.why"]', REASON);
    assert.ok(await A.page.isDisabled('select[data-featnote="asi.status"]'), 'players cannot set the status');
  }
  assert.ok(await A.page.isVisible('[data-party-dirty]'), 'unsaved changes shown');
  await shot(A.page, '1-kaelen-level4-feat');
  await A.page.click('[data-party-save]');
  await A.page.waitForSelector('.party-msg:has-text("Saved to the party as version 2")');
  log('levelled to 4, took War Caster with a reason, Status field locked, saved as version 2');

  // 3. A second browser context sees it, with the feat pending.
  const B = await context('B');
  await openSheet(B.page, PLAYER);
  s = await state(B.page);
  assert.equal(s.level, 4);
  assert.equal(s.asiMode, 'feat');
  assert.equal(s.asiFeat, 'War Caster');
  let got = await api(B.page, 'GET', 'c/kaelen-nightshade', PLAYER);
  assert.equal(got.data.feats[0].status, 'pending');
  {
    assert.equal(s.featNotes.asi.why, REASON);
    assert.equal(s.featNotes.asi.status, 'pending');
    assert.match(await B.page.textContent('[data-party-feat="asi"]'), /Pending DM approval/);
    assert.equal(await B.page.locator('[data-party-feat="asi"] [data-decide]').count(), 0, 'no approve button for players');
  }
  await shot(B.page, '2-second-context-pending');
  log('second context: level 4, War Caster, pending, reason kept, no approve button');

  // 4. Player cannot approve.
  const denied = await api(B.page, 'POST', 'c/kaelen-nightshade/feat/asi', PLAYER, { status: 'approved' });
  assert.equal(denied.status, 403);
  log('player approving the feat: 403');

  // 5. The DM approves.
  const C = await context('C');
  await openSheet(C.page, DM);
  assert.match(await C.page.textContent('.party-meta'), /DM/);
  {
    await C.page.click('[data-party-feat="asi"] [data-decide="approved"]');
    await C.page.waitForSelector('[data-party-feat="asi"] [data-status="approved"]');
    await shot(C.page, '3-dm-approved');
  }
  got = await api(B.page, 'GET', 'c/kaelen-nightshade', PLAYER);
  assert.equal(got.data.feats[0].status, 'approved');
  assert.equal(got.data.sheetVersion, 2);
  log('DM approved the feat from the party panel');

  // 6. B reloads and sees the approval; B saves (v3); A's stale save gets 409.
  await Promise.all([
    B.page.waitForResponse((r) => r.url().endsWith('/c/kaelen-nightshade') && r.request().method() === 'GET'),
    B.page.click('[data-party-reload]'),
  ]);
  await B.page.waitForFunction(() => document.querySelector('.party-msg').hidden);
  s = await state(B.page);
  assert.equal(s.featNotes.asi.status, 'approved');
  assert.deepEqual(s.featNoteFor, { asi: 'War Caster' });  await B.page.evaluate(() => { const S = window.RF_APP.getState(); S.appearance = 'Scar over the left eye.'; window.RF_APP.render(); });
  await B.page.click('[data-party-save]');
  await B.page.waitForSelector('.party-msg:has-text("version 3")');
  await A.page.evaluate(() => { const S = window.RF_APP.getState(); S.bond = 'Owes the Fiend a name.'; window.RF_APP.render(); });
  await A.page.click('[data-party-save]');
  await A.page.waitForSelector('.party-msg:has-text("Not saved. Someone saved")');
  got = await api(A.page, 'GET', 'c/kaelen-nightshade', PLAYER);
  assert.equal(got.data.sheetVersion, 3);
  assert.equal(got.data.sheet.appearance, 'Scar over the left eye.');
  assert.equal(got.data.feats[0].status, 'approved', 'a later save keeps the approval');
  await shot(A.page, '4-stale-save-409');
  log('second save is version 3, the stale save is refused with the 409 message, approval kept');

  // 7. The solo character in A's storage is untouched.
  const solo = await A.page.evaluate(() => JSON.parse(localStorage.getItem('character-forge-v1')));
  assert.equal(solo.name, 'Solo Test');
  log('solo Forge localStorage untouched');

  // 8. A player can reopen their own sheet, but another character needs a switch.
  const D = await context('D');
  await openSheet(D.page, PLAYER);
  await D.page.reload();
  await D.page.waitForSelector('[data-party-save]:not([hidden])');
  await D.page.getByRole('link', { name: 'Table', exact: true }).click();
  await D.page.waitForSelector('[data-table]:visible');
  assert.equal(await D.page.locator('article[data-slug]').count(), 6);
  assert.equal(await D.page.locator('article a[href]').count(), 1);
  assert.ok(await D.page.isVisible('[data-slug="kaelen-nightshade"] a[href]'));
  assert.ok(await D.page.isHidden('[data-dm]'));
  await D.page.goto(BASE + '/ravenloft-forge/?c=silas');
  await D.page.waitForSelector('[data-session]:not([hidden])');
  assert.equal(await D.page.locator('[data-party-save]').count(), 0);
  assert.equal(await D.page.locator('[data-party-roster] li:visible').count(), 1);
  await D.page.click('[data-switch]');
  await D.page.waitForSelector('[data-login-dm]:visible');
  assert.equal(await D.page.locator('[data-party-roster] li:visible').count(), 6);
  log('remembered choice, other sheet blocked, switch returns all six choices');

  // 9. A sheet with HTML in its numbers never runs it (review round 1, stored
  //    XSS). The server refuses such a save, so the GET is rewritten here.
  const X = '<img src=x onerror="window.__xss=(window.__xss||0)+1">';
  const E = await context('E');
  await E.page.route('**/api/forge/c/kaelen-nightshade', async (route) => {
    if (route.request().method() !== 'GET') return route.continue();
    const res = await route.fetch();
    const data = await res.json();
    Object.assign(data.sheet, {
      abilityMethod: 'roll', rolls: [X, 14, 13, 12, 10, 8], hpMode: 'roll', hpRolls: [X, X, X], step: X,
      assign: { str: X, dex: '1', con: '2', int: '3', wis: '4', cha: '5' }, pointBuy: { str: X, dex: 8, con: 8, int: 8, wis: 8, cha: 8 },
    });
    await route.fulfill({ response: res, json: data });
  });
  await openSheet(E.page, PLAYER);
  const visit = async () => {
    for (const id of ['abilities', 'equipment']) {
      await E.page.evaluate((stepId) => { const L = window.RF_APP.activeSteps(); window.RF_APP.goto(L.findIndex((x) => x.id === stepId)); }, id);
      await E.page.waitForTimeout(150);
    }
  };
  await visit();
  // The page's own escaping alone: put the raw values back past party.js's cleaner.
  await E.page.evaluate((x) => {
    const S = window.RF_APP.getState();
    Object.assign(S, { abilityMethod: 'roll', rolls: [x, 14, 13, 12, 10, 8], hpMode: 'roll', hpRolls: [x, x, x] });
    window.RF_APP.render();
  }, X);
  await visit();
  await E.page.waitForTimeout(300);
  assert.equal(await E.page.evaluate(() => window.__xss), undefined, 'the HTML payload never ran');
  assert.equal(await E.page.locator('#steps img[src=x]').count(), 0, 'no injected element in the builder');
  await shot(E.page, '5-xss-payload-inert');
  log('a sheet with HTML in rolls/hpRolls/assign/pointBuy/step renders inert');

  // 10. A stored sheet the Forge engine cannot read (review round 2): the page
  //     says so and keeps Reload, instead of throwing. The GET is rewritten.
  const F = await context('F');
  let breakSheet = true;
  await F.page.route('**/api/forge/c/kaelen-nightshade', async (route) => {
    if (route.request().method() !== 'GET' || !breakSheet) return route.continue();
    const res = await route.fetch();
    const data = await res.json();
    data.sheet.mi = { Wizard: 'not an entry' };
    await route.fulfill({ response: res, json: data });
  });
  await F.page.goto(ROSTER);
  await toBuilder(F.page);
  await F.page.waitForSelector('.party-msg:has-text("could not be read")');
  assert.ok(await F.page.isVisible('[data-party-reload]'), 'Reload stays reachable');
  assert.ok(!(await F.page.isVisible('[data-party-save]')), 'no Save for a sheet that was not read');
  await shot(F.page, '6-unreadable-sheet');
  breakSheet = false;
  await F.page.click('[data-party-reload]');
  await F.page.waitForSelector('[data-party-save]:not([hidden])');
  assert.equal((await state(F.page)).name, 'Kaelen Nightshade');
  log('an unreadable sheet shows "could not be read" with Reload; Reload then opens the good sheet');

  // 11. The DM decides only the choice they saw (review round 2). C still
  //     shows War Caster approved; the player switches to Lucky; C's Reject
  //     is refused, Lucky stays pending; after Reload the DM approves Lucky.
  got = await api(B.page, 'GET', 'c/kaelen-nightshade', PLAYER);
  const swapped = await api(B.page, 'PUT', 'c/kaelen-nightshade/sheet', PLAYER, {
    sheet: { ...got.data.sheet, asiFeat: 'Lucky' }, expectedVersion: got.data.sheetVersion,
  });
  assert.equal(swapped.status, 200);
  assert.equal(swapped.data.feats[0].status, 'pending');
  await C.page.click('[data-party-feat="asi"] [data-decide="rejected"]');
  await C.page.waitForSelector('.party-msg:has-text("changed this choice")');
  got = await api(B.page, 'GET', 'c/kaelen-nightshade', PLAYER);
  assert.equal(got.data.feats[0].featName, 'Lucky');
  assert.equal(got.data.feats[0].status, 'pending', 'the stale decision changed nothing');
  await shot(C.page, '7-dm-stale-decision-409');
  await Promise.all([
    C.page.waitForResponse((r) => r.url().endsWith('/c/kaelen-nightshade') && r.request().method() === 'GET'),
    C.page.click('[data-party-reload]'),
  ]);
  await C.page.waitForSelector('[data-party-feat="asi"]:has-text("Lucky") [data-decide="approved"]');
  await C.page.click('[data-party-feat="asi"] [data-decide="approved"]');
  await C.page.waitForSelector('[data-party-feat="asi"] [data-status="approved"]');
  got = await api(B.page, 'GET', 'c/kaelen-nightshade', PLAYER);
  assert.equal(got.data.feats[0].featName, 'Lucky');
  assert.equal(got.data.feats[0].status, 'approved');
  log('a DM decision on a choice the player changed is refused (409); after Reload the DM approves the new one');

  // 12. Switch to the DM, run a turn, then sign out from another tab.
  await D.page.click('[data-login-dm]');
  await D.page.waitForSelector('[data-dm]:visible');
  assert.equal(await D.page.locator('article a[href]').count(), 6);
  await D.page.fill('[data-add-name]', 'Karne');
  await D.page.fill('[data-add-init]', '18');
  await D.page.click('[data-add] button[type=submit]');
  await D.page.waitForSelector('[data-order] [aria-current=true]:has-text("Karne")');
  await D.page.click('[data-next]');
  await D.page.waitForSelector('[data-round]:has-text("2")');
  await D.page.click('[data-clear]');
  await D.page.waitForSelector('[data-empty]:visible');
  const other = await D.ctx.newPage();
  await other.goto(ROSTER);
  await other.click('[data-switch]');
  await D.page.waitForSelector('[data-login-dm]:visible');
  assert.equal(await D.page.evaluate(() => localStorage.getItem('forge-party-actor')), null);
  log('DM initiative and turn advance, logout returns the other tab to the chooser');

  // 13. A dirty sheet stays available for export even if the browser
  // does not prompt before navigation. A clean sheet still follows logout.
  await openSheet(D.page, PLAYER);
  await D.page.click('.pstep:has-text("Details")');
  const draft = D.page.locator('textarea[data-sel="appearance"]');
  await draft.fill('Unsaved local draft');
  await other.waitForSelector('[data-session]:visible');
  await other.click('[data-switch]');
  await D.page.waitForSelector('[data-choice-changed]:visible', { timeout: 5000 });
  assert.equal(await draft.inputValue(), 'Unsaved local draft');
  assert.ok(await D.page.isDisabled('[data-party-save]'));
  await other.click('[data-slug="kaelen-nightshade"] a');
  await D.page.waitForSelector('[data-party-save]:enabled');
  assert.equal(await draft.inputValue(), 'Unsaved local draft');
  log('dirty sheet preserved during cross-tab logout, Save restored on reselecting the same player');

  assert.deepEqual(errors, [], 'no page errors');
  console.log('\nACCEPTANCE PASSED');
} finally {
  await browser.close();
}
