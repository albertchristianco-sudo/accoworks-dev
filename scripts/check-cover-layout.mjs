#!/usr/bin/env node
// Browser check of the home first screen (the hero that replaced the magazine cover)
// on phones, tablets and desktops.
//
// tests/ui-contract.test.mjs holds the source contract; this script proves the rendered
// result in headless Chrome. It needs a real Chrome, which CI does not have, so it is not
// part of npm test: run it after npm run build.
//
// It serves dist/ itself on a free local port and closes the server when done.
// For every viewport it loads home twice, at the top of the page.
//
// With reduced motion (the resting page, also what no JavaScript gets):
//   1. the page does not scroll sideways,
//   2. the nav bar is inside the viewport and its items sit on one row: the four links
//      above 760px, the Menu button at 760px and below,
//   3. the headline wraps to 3 lines or fewer and stays inside the viewport,
//   4. the headline, the name line and the two links are fully opaque, in that order,
//      and all of them sit above the photo card,
//   5. the photo card starts inside the first screen and the hero is not pinned
//      (it is one screen tall), and the sighted-only name line on the photo is off.
//
// With motion on:
//   6. checks 1 to 3 again,
//   7. the photo is full-bleed (its box covers the whole viewport),
//   8. the name line on the photo is shown, below the nav and inside the viewport,
//   9. the hero carries pin travel (it is taller than one screen).
//
// The next race line only exists while src/data/races.json has an upcoming race. When it
// is rendered it must stay inside the viewport width; when it is not, the script prints
// a warning that this check was skipped instead of passing quietly.
//
// Usage: node scripts/check-cover-layout.mjs [distDir]
// Chrome: CHROME_PATH, else /usr/bin/google-chrome, else the macOS app (run with --no-sandbox).

import { createServer } from 'node:http';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { extname, join, resolve, sep } from 'node:path';
import { chromium } from 'playwright-core';

const VIEWPORTS = [[360, 640], [360, 740], [390, 844], [760, 900], [761, 900], [768, 1024], [1024, 768], [1080, 900], [1280, 800], [1366, 768], [1440, 900]];
const NO_RACE = 'race line not rendered: no upcoming race; its width check skipped';
const CHROME_CANDIDATES = [process.env.CHROME_PATH, '/usr/bin/google-chrome', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'];
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.mjs': 'text/javascript',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.webp': 'image/webp', '.avif': 'image/avif', '.ico': 'image/x-icon', '.woff2': 'font/woff2',
  '.xml': 'application/xml', '.txt': 'text/plain', '.webmanifest': 'application/manifest+json',
};

function serve(root) {
  const server = createServer((req, res) => {
    let path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    let file = resolve(join(root, path));
    if (file !== root && !file.startsWith(root + sep)) { res.writeHead(403).end(); return; }
    if (existsSync(file) && statSync(file).isDirectory()) file = join(file, 'index.html');
    if (!existsSync(file)) { res.writeHead(404).end('not found'); return; }
    res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' });
    res.end(readFileSync(file));
  });
  return new Promise((done) => server.listen(0, '127.0.0.1', () => done(server)));
}

// Runs in the page.
function measureHero() {
  const textRects = (el) => {
    if (!el) return [];
    const range = document.createRange();
    range.selectNodeContents(el);
    return [...range.getClientRects()].filter((r) => r.width > 0.5 && r.height > 0.5);
  };
  const union = (rects) => (rects.length ? {
    left: Math.min(...rects.map((r) => r.left)), right: Math.max(...rects.map((r) => r.right)),
    top: Math.min(...rects.map((r) => r.top)), bottom: Math.max(...rects.map((r) => r.bottom)),
  } : null);
  const box = (el) => {
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { left: r.left, right: r.right, top: r.top, bottom: r.bottom };
  };
  const shown = (el) => Boolean(el) && getComputedStyle(el).display !== 'none' && el.getClientRects().length > 0;
  const opacity = (el) => (el ? Number(getComputedStyle(el).opacity) : 0);

  const hero = document.querySelector('.hero');
  const h1 = hero.querySelector('h1');
  const name = hero.querySelector('.hero-name');
  const linksEl = hero.querySelector('.hero-links');
  const intro = hero.querySelector('.hero-intro');
  const bar = document.querySelector('.nav-bar');
  const navLinks = [...document.querySelectorAll('.nav-links a')].filter(shown);
  const summary = document.querySelector('.nav-menu summary');
  const items = [document.querySelector('.nav-mark'), ...navLinks, document.querySelector('.nav-action'), shown(summary) ? summary : null].filter(Boolean);
  // Items on one row share a vertical centre, whatever their heights.
  const centres = items.map((el) => { const r = el.getBoundingClientRect(); return Math.round((r.top + r.bottom) / 2); });
  const h1Rects = textRects(h1);
  const race = document.querySelector('.flash');
  return {
    innerWidth: window.innerWidth,
    innerHeight: window.innerHeight,
    scrollWidth: document.documentElement.scrollWidth,
    motion: document.documentElement.classList.contains('motion'),
    heroHeight: hero.getBoundingClientRect().height,
    bar: box(bar),
    navMode: navLinks.length ? 'links' : shown(summary) ? 'menu' : 'none',
    navLinkCount: navLinks.length,
    navRowSpread: centres.length ? Math.max(...centres) - Math.min(...centres) : 0,
    h1Lines: new Set(h1Rects.map((r) => Math.round(r.top))).size,
    h1: union(h1Rects),
    name: union(textRects(name)),
    links: box(linksEl),
    opacities: { h1: opacity(h1), name: opacity(name), links: opacity(linksEl) },
    card: box(hero.querySelector('.hero-media')),
    introShown: shown(intro) && opacity(intro) > 0.99,
    intro: shown(intro) ? union(textRects(intro)) : null,
    race: race ? box(race) : null,
  };
}

function heroProblems(m, reducedMotion) {
  const problems = [];
  const { innerWidth: iw, innerHeight: ih } = m;
  if (m.scrollWidth > iw) problems.push(`page scrolls sideways: scrollWidth ${m.scrollWidth}px on a ${iw}px viewport`);
  if (!m.bar || m.bar.left < 0 || m.bar.right > iw + 0.5) problems.push('nav bar leaves the viewport');
  const wantNav = iw <= 760 ? 'menu' : 'links';
  if (m.navMode !== wantNav) problems.push(`nav shows "${m.navMode}", expected "${wantNav}" at ${iw}px`);
  if (wantNav === 'links' && m.navLinkCount !== 4) problems.push(`nav has ${m.navLinkCount} links, expected 4`);
  if (m.navRowSpread > 2) problems.push(`nav items are not on one row (centres ${m.navRowSpread}px apart)`);
  if (!m.h1) problems.push('headline has no text boxes');
  else {
    if (m.h1Lines > 3) problems.push(`headline wraps to ${m.h1Lines} lines, expected <= 3`);
    if (m.h1.left < -0.5 || m.h1.right > iw + 0.5) problems.push('headline leaves the viewport sideways');
  }
  if (m.race && (m.race.left < 0 || m.race.right > iw + 0.5)) problems.push('race line leaves the viewport sideways');

  if (reducedMotion === 'reduce') {
    if (m.motion) problems.push('motion class is set under reduced motion');
    for (const [part, value] of Object.entries(m.opacities)) {
      if (value < 0.99) problems.push(`${part} is not fully shown at rest (opacity ${value})`);
    }
    if (m.h1 && m.name && m.links && m.card) {
      if (!(m.h1.top >= m.bar.bottom - 1)) problems.push('headline sits under the nav bar');
      if (!(m.h1.bottom <= m.name.top + 1 && m.name.bottom <= m.links.bottom + 1)) problems.push('headline, name line and links are out of order');
      if (!(m.links.bottom <= m.card.top + 1)) problems.push(`hero links overlap the photo card (links end ${m.links.bottom.toFixed(0)}px, card starts ${m.card.top.toFixed(0)}px)`);
      if (!(m.card.top < ih * 0.76)) problems.push(`photo card starts at ${m.card.top.toFixed(0)}px, below 76% of a ${ih}px screen`);
    } else problems.push('hero copy or photo card is missing');
    if (m.introShown) problems.push('the photo name line is shown at rest');
    if (Math.abs(m.heroHeight - ih) > 2) problems.push(`hero is ${m.heroHeight.toFixed(0)}px tall at rest, expected one screen (${ih}px)`);
  } else {
    if (!m.motion) problems.push('motion class is missing with motion allowed');
    const c = m.card;
    if (!c || c.left > 0.5 || c.top > 0.5 || c.right < iw - 0.5 || c.bottom < ih - 0.5) problems.push('photo is not full-bleed on the first screen');
    if (!m.introShown || !m.intro) problems.push('the photo name line is not shown on the first screen');
    else {
      if (m.intro.top < m.bar.bottom) problems.push('the photo name line sits under the nav bar');
      if (m.intro.left < 0 || m.intro.right > iw + 0.5 || m.intro.bottom > ih + 0.5) problems.push('the photo name line leaves the first screen');
    }
    if (!(m.heroHeight > ih * 1.5)) problems.push(`hero has no pin travel with motion on (${m.heroHeight.toFixed(0)}px tall)`);
  }
  return problems;
}

async function main() {
  const root = resolve(process.argv[2] ?? 'dist');
  if (!existsSync(join(root, 'index.html'))) throw new Error(`No build at ${root}. Run npm run build first.`);
  const executablePath = CHROME_CANDIDATES.find((path) => path && existsSync(path));
  if (!executablePath) throw new Error('Chrome not found. Set CHROME_PATH.');
  const server = await serve(root);
  const base = `http://127.0.0.1:${server.address().port}/`;
  const browser = await chromium.launch({ executablePath, args: ['--no-sandbox'] });
  let failures = 0;
  let skipped = 0;
  try {
    for (const [width, height] of VIEWPORTS) {
      for (const reducedMotion of ['reduce', 'no-preference']) {
        const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1, reducedMotion });
        const page = await context.newPage();
        await page.goto(base, { waitUntil: 'load' });
        await page.evaluate(() => document.fonts.ready);
        // Scroll timelines become active on the first rendered frame; measure after it.
        await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
        const m = await page.evaluate(measureHero);
        await context.close();
        const problems = heroProblems(m, reducedMotion);
        failures += problems.length;
        const summary = `headline ${m.h1Lines} lines, nav ${m.navMode}, ${reducedMotion === 'reduce' ? `card from ${m.card ? m.card.top.toFixed(0) : '?'}px` : `photo full-bleed, name line ${m.introShown ? 'shown' : 'off'}`}, race line ${m.race ? 'shown' : 'none'}`;
        console.log(`${problems.length ? 'FAIL' : 'ok  '} ${width}x${height} motion=${reducedMotion}: ${summary}`);
        for (const problem of problems) console.log(`       ${problem}`);
        if (!m.race) skipped += 1;
      }
    }
  } finally {
    await browser.close();
    server.close();
  }
  if (failures) {
    console.error(`check:cover failed with ${failures} problem(s).`);
    process.exit(1);
  }
  console.log(`check:cover passed: ${VIEWPORTS.length} viewports, with and without motion.`);
  if (skipped) console.warn(`WARNING: ${NO_RACE} (${skipped} of ${VIEWPORTS.length * 2} runs).`);
}

main().catch((error) => {
  console.error(`check:cover failed: ${error.message}`);
  process.exit(1);
});
