#!/usr/bin/env node
// Browser check of the home first screen (dark code-glow hero) on phones, tablets and desktops.
//
// tests/ui-contract.test.mjs and tests/hero-glow.test.mjs hold the source contract;
// this script proves the rendered result in headless Chrome. It needs a real Chrome,
// which CI does not have, so it is not part of npm test: run it after npm run build.
//
// It serves dist/ itself on a free local port and closes the server when done.
// For every viewport it loads home twice (reduced motion and motion allowed), at the top:
//   1. the page does not scroll sideways,
//   2. the nav bar is inside the viewport, sits on one row (4 links above 760px, Menu at <=760px),
//      and flips dark (html.nav-dark) over the dark hero,
//   3. the headline wraps to 3 lines or fewer and stays inside the viewport,
//   4. the badge, headline, name line, subhead and CTA links are fully opaque, in order,
//      clear of the nav bar, and the hero CTA links (including the primary pill) end at or
//      above innerHeight on the first screen,
//   5. the hero is a normal one-screen section (no scroll-pin travel with or without motion),
//   6. the silhouette image and glyph canvas exist, stay aligned 1:1, and the copy stays
//      clear of the silhouette face / glyph cloud area at 1280 and 390,
//   7. the hero stats stay inside the viewport with no overflow,
//   8. reduced motion sets no html.motion class; motion allowed sets html.motion.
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
    return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height };
  };
  const shown = (el) => Boolean(el) && getComputedStyle(el).display !== 'none' && el.getClientRects().length > 0;
  const opacity = (el) => (el ? Number(getComputedStyle(el).opacity) : 0);

  const hero = document.querySelector('.hero-glow');
  const badge = hero?.querySelector('.hero-badge');
  const h1 = hero?.querySelector('h1');
  const name = hero?.querySelector('.hero-name');
  const sub = hero?.querySelector('.hero-sub');
  const linksEl = hero?.querySelector('.hero-links');
  const ctaEl = hero?.querySelector('.hero-cta');
  const copyEl = hero?.querySelector('.hero-glow-copy');
  const stageEl = hero?.querySelector('.hero-glow-stage');
  const backCanvasEl = hero?.querySelector('.hero-glow-back');
  const imgEl = hero?.querySelector('.hero-glow-silhouette img');
  const canvasEl = hero?.querySelector('.hero-glow-canvas');
  const statsEl = hero?.querySelector('.hero-glow-stats');
  const statLabelEls = [...(hero?.querySelectorAll('.hero-stat-label') ?? [])];
  const bar = document.querySelector('.nav-bar');
  const navLinks = [...document.querySelectorAll('.nav-links a')].filter(shown);
  const summary = document.querySelector('.nav-menu summary');
  const items = [document.querySelector('.nav-mark'), ...navLinks, document.querySelector('.nav-action'), shown(summary) ? summary : null].filter(Boolean);
  // Items on one row share a vertical centre, whatever their heights.
  const centres = items.map((el) => { const r = el.getBoundingClientRect(); return Math.round((r.top + r.bottom) / 2); });
  const h1Rects = textRects(h1);
  const race = document.querySelector('.flash');
  const stageBox = box(stageEl);
  const stageStyle = stageEl ? getComputedStyle(stageEl) : null;
  const readVar = (name, fb) => {
    const v = stageStyle ? parseFloat(stageStyle.getPropertyValue(name)) : NaN;
    return Number.isFinite(v) ? v : fb;
  };
  const headX = readVar('--head-x', 0.66);
  const headY = readVar('--head-y', 0.128);
  const headRx = readVar('--head-rx', 0.132);
  const headRy = readVar('--head-ry', 0.102);
  // Face ellipse bounding box in viewport coordinates (read from .hero-glow-stage CSS custom properties).
  const faceBox = stageBox ? {
    left: stageBox.left + stageBox.width * (headX - headRx),
    right: stageBox.left + stageBox.width * (headX + headRx),
    top: stageBox.top + stageBox.height * (headY - headRy),
    bottom: stageBox.top + stageBox.height * (headY + headRy),
  } : null;
  const statLabels = statLabelEls.map((el) => {
    const rects = textRects(el);
    return {
      text: el.textContent?.trim() ?? '',
      lines: new Set(rects.map((r) => Math.round(r.top))).size,
      box: box(el),
    };
  });

  return {
    innerWidth: window.innerWidth,
    innerHeight: window.innerHeight,
    scrollWidth: document.documentElement.scrollWidth,
    motion: document.documentElement.classList.contains('motion'),
    navDark: document.documentElement.classList.contains('nav-dark'),
    heroHeight: hero ? hero.getBoundingClientRect().height : 0,
    bar: box(bar),
    navMode: navLinks.length ? 'links' : shown(summary) ? 'menu' : 'none',
    navLinkCount: navLinks.length,
    navRowSpread: centres.length ? Math.max(...centres) - Math.min(...centres) : 0,
    h1Lines: new Set(h1Rects.map((r) => Math.round(r.top))).size,
    badge: box(badge),
    h1: union(h1Rects),
    name: union(textRects(name)),
    sub: box(sub),
    links: box(linksEl),
    cta: box(ctaEl),
    copy: box(copyEl),
    stage: stageBox,
    backCanvas: box(backCanvasEl),
    img: box(imgEl),
    canvas: box(canvasEl),
    face: faceBox,
    stats: shown(statsEl) ? box(statsEl) : null,
    statLabels,
    opacities: {
      badge: opacity(badge),
      h1: opacity(h1),
      name: opacity(name),
      sub: opacity(sub),
      links: opacity(linksEl),
    },
    race: race ? box(race) : null,
  };
}

function rectsOverlap(a, b) {
  if (!a || !b) return false;
  return a.left < b.right - 1 && a.right > b.left + 1 && a.top < b.bottom - 1 && a.bottom > b.top + 1;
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
  if (!m.navDark) problems.push('nav did not flip dark (html.nav-dark missing over dark hero)');
  if (!m.h1) problems.push('headline has no text boxes');
  else {
    if (m.h1Lines > 3) problems.push(`headline wraps to ${m.h1Lines} lines, expected <= 3`);
    if (m.h1.left < -0.5 || m.h1.right > iw + 0.5) problems.push('headline leaves the viewport sideways');
  }
  if (m.race && (m.race.left < 0 || m.race.right > iw + 0.5)) problems.push('race line leaves the viewport sideways');

  if (reducedMotion === 'reduce') {
    if (m.motion) problems.push('motion class is set under reduced motion');
  } else if (!m.motion) {
    problems.push('motion class is missing with motion allowed');
  }

  for (const [part, value] of Object.entries(m.opacities)) {
    if (value < 0.99) problems.push(`${part} is not fully shown (opacity ${value})`);
  }

  if (m.badge && m.h1 && m.name && m.sub && m.links && m.cta) {
    if (!(m.badge.top >= m.bar.bottom - 1)) problems.push('hero badge sits under the nav bar');
    if (!(m.badge.bottom <= m.h1.top + 2 && m.h1.bottom <= m.name.top + 2 && m.name.bottom <= m.sub.top + 2 && m.sub.bottom <= m.links.top + 2)) {
      problems.push('hero copy elements are out of vertical order');
    }
    if (m.cta.bottom > ih) {
      problems.push(`hero primary CTA ends below the first screen (${m.cta.bottom.toFixed(0)}px > ${ih}px)`);
    }
    if (m.links.bottom > ih) {
      problems.push(`hero CTA links end below the first screen (${m.links.bottom.toFixed(0)}px > ${ih}px)`);
    }
  } else {
    problems.push('hero copy parts are missing');
  }

  if (!m.stage || !m.img || !m.canvas || !m.backCanvas) {
    problems.push('silhouette stage, image, behind canvas or glyph canvas is missing');
  } else {
    for (const edge of ['left', 'top', 'right', 'bottom']) {
      if (Math.abs(m.img[edge] - m.canvas[edge]) > 2) {
        problems.push(`canvas does not align with silhouette (${edge}: img ${m.img[edge].toFixed(1)}, canvas ${m.canvas[edge].toFixed(1)})`);
      }
    }
    if (m.backCanvas.left > m.stage.left + 1 || m.backCanvas.right < m.stage.right - 1 || m.backCanvas.width <= m.stage.width + 4) {
      problems.push(`behind canvas must extend wider than stage (stage ${m.stage.left.toFixed(0)}..${m.stage.right.toFixed(0)}, back ${m.backCanvas.left.toFixed(0)}..${m.backCanvas.right.toFixed(0)})`);
    }
    if (rectsOverlap(m.backCanvas, m.copy)) {
      problems.push(`behind canvas overlaps hero copy (copy right ${m.copy.right.toFixed(0)}, bottom ${m.copy.bottom.toFixed(0)}; back left ${m.backCanvas.left.toFixed(0)}, top ${m.backCanvas.top.toFixed(0)})`);
    }
    if (m.stats && rectsOverlap(m.backCanvas, m.stats)) {
      problems.push(`behind canvas overlaps hero stats (stats left ${m.stats.left.toFixed(0)}, bottom ${m.stats.bottom.toFixed(0)}; back right ${m.backCanvas.right.toFixed(0)}, top ${m.backCanvas.top.toFixed(0)})`);
    }
    if (iw < 1000 && m.stats && m.backCanvas.top < m.stats.bottom - 1) {
      problems.push(`behind canvas rises into mobile stats row (stats bottom ${m.stats.bottom.toFixed(0)}, back top ${m.backCanvas.top.toFixed(0)})`);
    }
    if (rectsOverlap(m.copy, m.face)) {
      problems.push('hero copy overlaps the silhouette face / glyph cloud area');
    }
  }

  if (m.stats && (m.stats.left < -0.5 || m.stats.right > iw + 0.5)) {
    problems.push('hero stats leave the viewport sideways');
  }
  for (let i = 0; i < (m.statLabels?.length ?? 0); i++) {
    const sl = m.statLabels[i];
    if (sl.lines > 1) problems.push(`stat label "${sl.text}" wraps to ${sl.lines} lines, expected 1`);
    if (sl.box && (sl.box.left < -0.5 || sl.box.right > iw + 0.5)) {
      problems.push(`stat label "${sl.text}" leaves the viewport sideways`);
    }
    for (let j = i + 1; j < m.statLabels.length; j++) {
      if (rectsOverlap(sl.box, m.statLabels[j].box)) {
        problems.push(`stat label "${sl.text}" overlaps "${m.statLabels[j].text}"`);
      }
    }
  }

  // No scroll-pin travel: desktop viewports stay one screen tall (<= 1.25x ih on stacked phones).
  const maxHeight = iw >= 1000 ? ih + 4 : ih * 1.25;
  if (m.heroHeight < ih - 2) problems.push(`hero is shorter than one screen (${m.heroHeight.toFixed(0)}px on ${ih}px)`);
  if (m.heroHeight > maxHeight) problems.push(`hero carries unexpected pin travel (${m.heroHeight.toFixed(0)}px on ${ih}px)`);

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
        await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
        const m = await page.evaluate(measureHero);
        await context.close();
        const problems = heroProblems(m, reducedMotion);
        failures += problems.length;
        const summary = `headline ${m.h1Lines} lines, nav ${m.navMode} (dark=${m.navDark}), hero ${m.heroHeight.toFixed(0)}px, race line ${m.race ? 'shown' : 'none'}`;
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
