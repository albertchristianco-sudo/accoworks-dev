#!/usr/bin/env node
// Browser check of the built pages, with review screenshots.
//
// Serves dist/ with `astro preview` on a free 127.0.0.1 port and opens each page in
// headless Chrome at 1280x800, 390x844 (2x) and 360x740 (3x). For every page and size:
//   1. the page does not scroll sideways,
//   2. the console logs no error and no script throws,
//   3. no request fails and nothing answers 4xx or 5xx,
//   4. every image loads, and none is drawn wider than its source file
//      (image pixels per CSS pixel >= 1, object-fit: cover taken into account).
// Full-page screenshots at 1280 and 390 go to review-shots/ (git-ignored), taken
// with reduced motion so every section is in its resting, fully shown state. Home also
// gets first-screen and mid-scroll shots with motion on, and Power gets one more run
// that types an area and opens the schedule, so the answer and the list are checked too.
//
// `astro preview` does not run the Cloudflare Pages Functions, so every /api/* call is
// answered inside the browser from the stubs in scripts/fixtures/api-stubs.mjs, which
// build a small schedule around the current time. Requests that leave 127.0.0.1 are
// aborted and reported as a failure.
//
// It needs a real Chrome, which CI does not have, so it is not part of npm test.
// Usage: npm run build && node scripts/check-pages.mjs [outDir]
// Chrome: CHROME_PATH, else /usr/bin/google-chrome, else the macOS app.

import { spawn } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { createServer } from 'node:net';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { apiStub } from './fixtures/api-stubs.mjs';

const REPO = resolve(fileURLToPath(new URL('..', import.meta.url)));
const OUT = resolve(process.argv[2] ?? join(REPO, 'review-shots'));
const CHROME_CANDIDATES = [process.env.CHROME_PATH, '/usr/bin/google-chrome', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'];
const VIEWPORTS = [
  { width: 1280, height: 800, deviceScaleFactor: 1, shots: true },
  { width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true, shots: true },
  { width: 360, height: 740, deviceScaleFactor: 3, isMobile: true, hasTouch: true, shots: false },
];
const PAGES = [
  { name: 'home', path: '/' },
  { name: 'power', path: '/power/' },
  { name: 'forge', path: '/ravenloft-forge/' },
  { name: 'about', path: '/about/' },
  { name: 'projects', path: '/projects/' },
  { name: 'field-notes', path: '/field-notes/' },
  { name: 'post', path: '/field-notes/the-it-guy-was-there-first/' },
  { name: 'contact', path: '/contact/' },
  { name: 'coaching', path: '/coaching/' },
  { name: 'links', path: '/links/' },
  { name: 'power-update', path: '/power/update/' },
];

const freePort = () => new Promise((done, fail) => {
  const probe = createServer();
  probe.once('error', fail);
  probe.listen(0, '127.0.0.1', () => {
    const { port } = probe.address();
    probe.close(() => done(port));
  });
});

async function startPreview() {
  const port = await freePort();
  const child = spawn(process.execPath, [join(REPO, 'node_modules/astro/bin/astro.mjs'), 'preview', '--host', '127.0.0.1', '--port', String(port)], { cwd: REPO, stdio: 'ignore' });
  const base = `http://127.0.0.1:${port}`;
  for (let attempt = 0; attempt < 60; attempt++) {
    try {
      if ((await fetch(`${base}/`)).ok) return { child, base };
    } catch { /* not up yet */ }
    await new Promise((done) => setTimeout(done, 250));
  }
  child.kill();
  throw new Error('astro preview did not start');
}

// Runs in the page: every <img>, the file it chose and how wide that file is drawn.
// For a srcset image the browser reports naturalWidth already divided by the chosen
// density, so the file is loaded again on its own (from cache) to read its real width.
async function measureImages() {
  const realSize = (src) => new Promise((done) => {
    const probe = new Image();
    probe.onload = () => done({ width: probe.naturalWidth, height: probe.naturalHeight });
    probe.onerror = () => done({ width: 0, height: 0 });
    probe.src = src;
  });
  return Promise.all([...document.images].map(async (img) => {
    const boxW = img.offsetWidth;
    const boxH = img.offsetHeight;
    const src = img.currentSrc || img.src;
    const loaded = img.complete && img.naturalWidth > 0;
    const { width: nw, height: nh } = loaded ? await realSize(src) : { width: 0, height: 0 };
    const fit = getComputedStyle(img).objectFit;
    // With object-fit: cover the file is drawn at the larger of the two scale factors.
    const drawn = fit === 'cover' && nw && nh ? Math.max(boxW, boxH * (nw / nh)) : boxW;
    return { src: src.replace(location.origin, ''), loaded, naturalWidth: nw, drawn: Math.round(drawn), density: drawn ? nw / drawn : null };
  }));
}

async function settle(page) {
  // Scroll through the page so lazy images load and entrances play, then return to the top.
  await page.evaluate(async () => {
    const step = Math.max(200, Math.round(window.innerHeight * 0.8));
    for (let y = 0; y < document.documentElement.scrollHeight; y += step) {
      window.scrollTo({ top: y, behavior: 'instant' });
      await new Promise((done) => setTimeout(done, 60));
    }
    window.scrollTo({ top: 0, behavior: 'instant' });
    // A lazy image the vertical pass did not reach (a card further along a sideways row)
    // is asked for now. One that has not answered in 5 seconds is left for the
    // "image not loaded" check.
    const loaded = Promise.all([...document.images].map((img) => {
      if (img.complete) return null;
      img.loading = 'eager';
      return new Promise((done) => { img.addEventListener('load', done); img.addEventListener('error', done); });
    }));
    await Promise.race([loaded, new Promise((done) => setTimeout(done, 5000))]);
    await Promise.race([document.fonts.ready, new Promise((done) => setTimeout(done, 5000))]);
  });
  await page.waitForTimeout(250);
}

async function openPage(browser, base, viewport, path, reducedMotion) {
  const { shots, ...device } = viewport;
  const context = await browser.newContext({ ...device, viewport: { width: device.width, height: device.height }, reducedMotion });
  const page = await context.newPage();
  const report = { consoleErrors: [], failed: [], blocked: [] };
  page.on('console', (message) => { if (message.type() === 'error') report.consoleErrors.push(message.text()); });
  page.on('pageerror', (error) => report.consoleErrors.push(String(error)));
  page.on('requestfailed', (request) => {
    // A blocked external request is reported once, under `blocked`.
    if (new URL(request.url()).origin === base) report.failed.push(`${request.failure()?.errorText ?? 'failed'} ${request.url().replace(base, '')}`);
  });
  page.on('response', (response) => { if (response.status() >= 400) report.failed.push(`${response.status()} ${response.url().replace(base, '')}`); });
  await context.route('**/*', (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== base) {
      if (!/^(data|blob|about):/.test(url.protocol)) report.blocked.push(url.href);
      return route.abort();
    }
    if (url.pathname.startsWith('/api/')) {
      const stub = apiStub(url, route.request().method());
      return route.fulfill({ status: stub.status ?? 200, contentType: stub.contentType ?? 'application/json', body: stub.body ?? JSON.stringify(stub.json) });
    }
    return route.continue();
  });
  await page.goto(base + path, { waitUntil: 'networkidle' });
  return { context, page, report };
}

async function main() {
  if (!existsSync(join(REPO, 'dist/index.html'))) throw new Error('No build in dist/. Run npm run build first.');
  const executablePath = CHROME_CANDIDATES.find((path) => path && existsSync(path));
  if (!executablePath) throw new Error('Chrome not found. Set CHROME_PATH.');
  mkdirSync(OUT, { recursive: true });
  const { child, base } = await startPreview();
  let browser;
  try {
    browser = await chromium.launch({ executablePath, args: ['--no-sandbox'] });
  } catch (error) {
    // the preview server is a separate process and would outlive this one
    child.kill();
    throw error;
  }
  let failures = 0;
  let checks = 0;
  try {
    for (const target of PAGES) {
      for (const viewport of VIEWPORTS) {
        const { context, page, report } = await openPage(browser, base, viewport, target.path, 'reduce');
        await settle(page);
        const overflow = await page.evaluate(() => ({ scrollWidth: document.documentElement.scrollWidth, innerWidth: window.innerWidth }));
        const images = await page.evaluate(measureImages);
        if (viewport.shots) await page.screenshot({ path: join(OUT, `${target.name}-${viewport.width}.png`), fullPage: true });
        await context.close();

        const problems = [];
        if (overflow.scrollWidth > overflow.innerWidth) problems.push(`scrolls sideways: ${overflow.scrollWidth}px on ${overflow.innerWidth}px`);
        for (const text of report.consoleErrors) problems.push(`console error: ${text}`);
        for (const text of report.failed) problems.push(`failed request: ${text}`);
        for (const text of report.blocked) problems.push(`left localhost: ${text}`);
        for (const image of images) {
          if (!image.loaded) problems.push(`image not loaded: ${image.src}`);
          else if (image.drawn > 0 && image.density < 0.995) problems.push(`image upscaled: ${image.src} is ${image.naturalWidth}px wide, drawn at ${image.drawn} CSS px`);
        }
        checks += 1;
        failures += problems.length;
        const lowest = images.filter((image) => image.drawn > 0).reduce((min, image) => Math.min(min, image.density), Infinity);
        const density = Number.isFinite(lowest) ? `, fewest file pixels per CSS pixel ${lowest.toFixed(2)}` : '';
        console.log(`${problems.length ? 'FAIL' : 'ok  '} ${target.path} ${viewport.width}x${viewport.height}@${viewport.deviceScaleFactor}x: ${images.length} images${density}`);
        for (const problem of problems) console.log(`       ${problem}`);
      }
    }

    // Power with an answer on screen and the schedule open: the same four checks on the
    // states a visitor reaches by typing an area.
    for (const viewport of VIEWPORTS) {
      const { context, page, report } = await openPage(browser, base, viewport, '/power/', 'reduce');
      await page.fill('[data-search]', 'Lahug');
      await page.click('[data-check]');
      await page.waitForFunction(() => document.querySelector('[data-verdict]')?.dataset.tone === 'out');
      const answer = (await page.textContent('[data-verdict-head]')).trim();
      await page.waitForTimeout(500); // the card's 0.2s colour fade
      if (viewport.shots) await page.screenshot({ path: join(OUT, `power-answer-${viewport.width}.png`) });
      await page.click('[data-browse] summary');
      await page.waitForSelector('[data-feed] .row');
      await settle(page);
      const overflow = await page.evaluate(() => ({ scrollWidth: document.documentElement.scrollWidth, innerWidth: window.innerWidth }));
      if (viewport.shots) await page.screenshot({ path: join(OUT, `power-schedule-${viewport.width}.png`), fullPage: true });
      await context.close();
      const problems = [...report.consoleErrors.map((text) => `console error: ${text}`), ...report.failed.map((text) => `failed request: ${text}`), ...report.blocked.map((text) => `left localhost: ${text}`)];
      if (overflow.scrollWidth > overflow.innerWidth) problems.push(`scrolls sideways: ${overflow.scrollWidth}px on ${overflow.innerWidth}px`);
      checks += 1;
      failures += problems.length;
      console.log(`${problems.length ? 'FAIL' : 'ok  '} /power/ answer and schedule ${viewport.width}x${viewport.height}: "${answer}"`);
      for (const problem of problems) console.log(`       ${problem}`);
    }

    // Home with motion on: the pinned scenes, for the reviewer. No assertions here;
    // scripts/check-cover-layout.mjs asserts the first screen.
    for (const viewport of VIEWPORTS.filter((v) => v.shots)) {
      const { context, page, report } = await openPage(browser, base, viewport, '/', 'no-preference');
      const scenes = [
        ['01-first', '0'],
        ['02-hero-mid', 'Math.round(innerHeight * 1.7 * 0.6)'],
        ['03-hero-done', 'Math.round(innerHeight * 1.7 * 0.96)'],
        ['04-statement', "Math.round(document.querySelector('.statement').offsetTop + innerHeight * 0.7)"],
        ['05-facts', "document.querySelector('.facts').offsetTop + Math.round(innerHeight * 0.1)"],
        ['06-projects', "Math.round(document.querySelector('.projects').offsetTop + Math.max(0, document.querySelector('.projects').offsetHeight - innerHeight) * 0.5)"],
        ['07-bento', "document.querySelector('.notes').offsetTop"],
        ['08-about', "document.querySelector('.about').offsetTop + 60"],
        ['09-contact', 'document.documentElement.scrollHeight'],
      ];
      for (const [name, where] of scenes) {
        await page.evaluate((expression) => window.scrollTo({ top: Number(new Function(`return ${expression}`)()), behavior: 'instant' }), where);
        await page.waitForTimeout(1400);
        await page.screenshot({ path: join(OUT, `home-motion-${name}-${viewport.width}.png`) });
      }
      await context.close();
      const problems = [...report.consoleErrors.map((text) => `console error: ${text}`), ...report.failed.map((text) => `failed request: ${text}`)];
      checks += 1;
      failures += problems.length;
      console.log(`${problems.length ? 'FAIL' : 'ok  '} / with motion ${viewport.width}x${viewport.height}: ${scenes.length} scenes shot`);
      for (const problem of problems) console.log(`       ${problem}`);
    }
  } finally {
    try {
      await browser.close();
    } finally {
      child.kill();
    }
  }
  if (failures) {
    console.error(`check:pages failed with ${failures} problem(s) in ${checks} runs.`);
    process.exit(1);
  }
  console.log(`check:pages passed: ${PAGES.length} pages x ${VIEWPORTS.length} sizes, plus the Power answer and home with motion. Screenshots in ${OUT}`);
}

main().catch((error) => {
  console.error(`check:pages failed: ${error.message}`);
  process.exit(1);
});
