import assert from 'node:assert/strict';
import { existsSync, readFileSync, statSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

const root = new URL('../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');
const exists = (path) => existsSync(new URL(path, root));
const sizeOf = (path) => statSync(new URL(path, root)).size;

function luminance(hex) {
  const channels = hex.replace('#', '').match(/[a-f\d]{2}/gi).map((v) => Number.parseInt(v, 16) / 255);
  const linear = channels.map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
}

function contrast(fg, bg) {
  const [hi, lo] = [luminance(fg), luminance(bg)].sort((a, b) => b - a);
  return (hi + 0.05) / (lo + 0.05);
}

test('home renders HeroGlow, keeps Hero.astro untouched, and does not preload large hero images', () => {
  const home = read('src/pages/index.astro');
  assert.ok(exists('src/components/site/HeroGlow.astro'), 'HeroGlow.astro must exist');
  assert.ok(exists('src/components/site/Hero.astro'), 'Hero.astro must stay in repo');
  assert.match(home, /import HeroGlow from '\.\.\/components\/site\/HeroGlow\.astro';/);
  assert.match(home, /<HeroGlow \/>/);
  assert.doesNotMatch(home, /<Hero\b/);
  assert.doesNotMatch(home, /preloadImage=/, 'home must not preload a large hero image so h1 is LCP');
});

test('HeroGlow sets dark section ground and nav theme with no scroll pin', () => {
  const hero = read('src/components/site/HeroGlow.astro');
  assert.match(hero, /<section class="hero hero-glow s-dark" data-nav="dark">/);
  assert.doesNotMatch(hero, /data-scrub="pin"/);
  assert.doesNotMatch(hero, /hero-intro/);
});

test('HeroGlow copy matches the brief and obeys plain-wording rules', () => {
  const hero = read('src/components/site/HeroGlow.astro');
  // Badge linking to /power/
  assert.match(hero, /<a class="hero-badge" href="\/power\/">/);
  assert.match(hero, />New</);
  assert.match(hero, /Power outage check for Cebu/);

  // Headline: exact sentence with only "builder" in italic serif
  assert.match(hero, /<h1>Coach, <em class="hero-serif">builder<\/em> and business owner in Cebu\.<\/h1>/);

  // Name line and subhead
  assert.match(hero, /<p class="hero-name">Albert Christian Co\. Goes by Ac\.<\/p>/);
  assert.match(
    hero,
    /I run two CrossFit gyms in Cebu, serve as Country Manager for CrossFit Philippines, and operate a building materials business\. I build tools around the problems those jobs reveal\./,
  );

  // Primary pill CTA + secondary link
  assert.match(hero, /<a class="btn hero-cta" href="\/projects\/">See what I build<\/a>/);
  assert.match(hero, /<a class="link hero-secondary" href="\/field-notes\/">Read the writing<\/a>/);

  // Plain-wording check: no em/en dashes, arrows, emoji, middle dots, or "operator"
  const markup = hero.slice(0, hero.indexOf('<script'));
  assert.doesNotMatch(markup, /[\u{2013}\u{2014}\u{2190}-\u{21FF}\u{BB}\u{B7}]/u);
  assert.doesNotMatch(markup, /\boperators?\b/i);
});

test('HeroGlow renders 3 confirmed stats with no placeholder markup or copy', () => {
  const hero = read('src/components/site/HeroGlow.astro');
  const markup = hero.slice(0, hero.indexOf('<script'));
  assert.doesNotMatch(markup, /data-placeholder/i, 'must not retain data-placeholder attributes');
  assert.doesNotMatch(markup, /placeholder/i, 'must not retain placeholder text, aria-label, or comments');
  assert.match(markup, /<ul class="hero-glow-stats" aria-label="Highlights">/);

  const pairs = [...markup.matchAll(/<li class="hero-stat">\s*<span class="hero-stat-val">([^<]+)<\/span>\s*<span class="hero-stat-label">([^<]+)<\/span>\s*<\/li>/g)]
    .map((m) => [m[1], m[2]]);
  assert.deepEqual(pairs, [
    ['10+', 'Years coaching'],
    ['25+', 'Code repositories'],
    ['5+', 'Business start\u2011ups'],
  ]);
});

test('HeroGlow stat labels prevent hyphen breaks and stay single-line at 360px', () => {
  const hero = read('src/components/site/HeroGlow.astro');
  const css = read('src/styles/site.css');
  const markup = hero.slice(0, hero.indexOf('<script'));
  assert.ok(markup.includes('Business start\u2011ups'), 'must use non-breaking hyphen (U+2011) in Business start-ups');
  const labelRule = css.match(/\.hero-stat-label\s*\{([^}]*)\}/);
  assert.ok(labelRule, '.hero-stat-label rule must exist');
  assert.match(labelRule[1], /white-space:\s*nowrap;/, '.hero-stat-label must set white-space: nowrap');
});

test('HeroGlow uses small blurred silhouette assets with fixed aspect ratio and no high fetchpriority', () => {
  const hero = read('src/components/site/HeroGlow.astro');
  const css = read('src/styles/site.css');

  assert.ok(exists('public/glow-ac-640.webp'), 'glow-ac-640.webp must exist');
  assert.ok(exists('public/glow-ac-640.jpg'), 'glow-ac-640.jpg fallback must exist');
  assert.ok(sizeOf('public/glow-ac-640.webp') <= 40 * 1024, 'webp silhouette must be <= 40KB');
  assert.ok(sizeOf('public/glow-ac-640.jpg') <= 40 * 1024, 'jpg silhouette must be <= 40KB');

  assert.match(hero, /srcset="\/glow-ac-640\.webp"/);
  assert.match(hero, /src="\/glow-ac-640\.jpg"/);
  assert.match(hero, /width="640"\s+height="768"/);
  assert.doesNotMatch(hero, /fetchpriority="high"/, 'silhouette must not steal LCP priority from h1');
  assert.match(hero, /<canvas class="hero-glow-canvas"[^>]*width="640"[^>]*height="768"/);
  assert.match(css, /\.hero-glow-stage\s*\{[^}]*aspect-ratio:\s*5\s*\/\s*6;/);
});

test('HeroGlow self-hosts Instrument Serif Italic with OFL licence or uses system serif italic', () => {
  const css = read('src/styles/site.css');
  assert.match(css, /\.hero-serif\s*\{[^}]*font-style:\s*italic;/);
  if (exists('public/fonts/instrument-serif-latin-italic.woff2')) {
    assert.ok(exists('public/fonts/instrument-serif-OFL.txt'), 'Instrument Serif OFL licence must ship with font');
    assert.match(css, /font-family:\s*"Instrument Serif"[\s\S]*?font-style:\s*italic[\s\S]*?font-display:\s*swap/);
    assert.match(css, /url\("\/fonts\/instrument-serif-latin-italic\.woff2"\)/);
  }
  assert.doesNotMatch(css, /fonts\.googleapis|fonts\.gstatic/);
});

test('HeroGlow canvas script implements glyph field, reduced-motion single frame, pause/resume, and mobile throttling', () => {
  const hero = read('src/components/site/HeroGlow.astro');
  const scriptMatch = hero.match(/<script>([\s\S]*?)<\/script>/);
  assert.ok(scriptMatch, 'HeroGlow must use an inline Astro <script>');
  const script = scriptMatch[1];

  // Character set and palette
  assert.ok(script.includes('0123456789ABCDEFXYZ+='), 'must use exact glyph set');
  assert.match(script, /39ff88|57,\s*255,\s*136/i, 'must include neon green');
  assert.match(script, /ffd23f|255,\s*210,\s*63/i, 'must include warm yellow');
  assert.match(script, /ff7a1a|255,\s*122,\s*26/i, 'must include orange');

  // Accessibility, lifecycle, and perf controls
  assert.match(script, /prefers-reduced-motion:\s*reduce/);
  assert.match(script, /IntersectionObserver/);
  assert.match(script, /visibilitychange/);
  assert.match(script, /cancelAnimationFrame/);
  assert.match(script, /ResizeObserver/);
  assert.match(script, /pointer:\s*coarse/);
  assert.match(script, /1\.5/);
  assert.match(script, /requestIdleCallback/);

  // Compact JS budget (under 8KB source)
  assert.ok(script.length < 8192, `inline script should stay compact (got ${script.length} bytes)`);
});

test('HeroGlow dark palette meets WCAG AA contrast and has no React or pin travel', () => {
  const css = read('src/styles/site.css');
  assert.match(css, /--glow-bg:\s*#050a15;/i);
  assert.doesNotMatch(css, /html\.motion \.hero\s*\{\s*height:\s*calc\(100 \* var\(--svh\) \+ 170vh\)/);

  // Key text contrast pairs on #050a15
  const bg = '#050a15';
  const pairs = [
    ['headline (#F5F5F7)', '#F5F5F7', bg, 4.5],
    ['name (#DCE4F2)', '#DCE4F2', bg, 4.5],
    ['subhead (#A8B4C7)', '#A8B4C7', bg, 4.5],
    ['badge tag (#050a15 on #39ff88)', '#050a15', '#39ff88', 4.5],
    ['primary CTA (#050a15 on #F5F5F7)', '#050a15', '#F5F5F7', 4.5],
    ['secondary link (#5AA2FF)', '#5AA2FF', bg, 4.5],
    ['hero stat (#9BA5B8)', '#9BA5B8', bg, 4.5],
  ];
  for (const [label, fg, ground, min] of pairs) {
    const ratio = contrast(fg, ground);
    assert.ok(ratio >= min, `${label} contrast ${ratio.toFixed(2)}:1 < ${min}:1`);
  }
});

function hexToRgb(hex) {
  return hex.replace('#', '').match(/[a-f\d]{2}/gi).map((v) => Number.parseInt(v, 16));
}

function rgbToHex(rgb) {
  return `#${rgb.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`;
}

function compositeOver(fgRgb, alpha, bgRgb) {
  return fgRgb.map((v, i) => v * alpha + bgRgb[i] * (1 - alpha));
}

test('HeroGlow stat labels meet WCAG AA against the lightest hero background stop without container opacity', () => {
  const css = read('src/styles/site.css');

  // Remove container opacity that previously dragged stat labels below AA
  const statsRule = css.match(/\.hero-glow-stats\s*\{([^}]*)\}/);
  assert.ok(statsRule, '.hero-glow-stats rule must exist');
  assert.doesNotMatch(statsRule[1], /\bopacity\s*:/, '.hero-glow-stats must not dim its text via container opacity');

  // Stat list keeps dashed dividers
  assert.match(css, /\.hero-stat\s*\{[^}]*border-bottom:[^;]*dashed/);

  // Compute the lightest composited background stop from .hero.hero-glow over --glow-bg
  const bgMatch = css.match(/--glow-bg:\s*(#[a-f\d]{6})/i);
  const heroRule = css.match(/\.hero\.hero-glow\s*\{([^}]*)\}/);
  assert.ok(bgMatch && heroRule, 'hero ground token and .hero.hero-glow rule must exist');
  const baseRgb = hexToRgb(bgMatch[1]);
  const stopMatches = [...heroRule[1].matchAll(/rgba\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*([\d.]+)\s*\)/g)];
  assert.ok(stopMatches.length > 0, '.hero.hero-glow must define radial gradient stops');

  const candidates = [bgMatch[1], ...stopMatches.map((m) => rgbToHex(compositeOver([+m[1], +m[2], +m[3]], +m[4], baseRgb)))];
  const lightestBg = candidates.reduce((best, cur) => (luminance(cur) > luminance(best) ? cur : best));

  const labelColor = css.match(/\.hero-stat-label\s*\{[^}]*color:\s*(#[a-f\d]{6})/i)?.[1];
  const valColor = css.match(/\.hero-stat-val\s*\{[^}]*color:\s*(#[a-f\d]{6})/i)?.[1];
  assert.ok(labelColor && valColor, 'stat label and value colors must be explicit hex values');

  const labelRatio = contrast(labelColor, lightestBg);
  const valRatio = contrast(valColor, lightestBg);
  assert.ok(labelRatio >= 4.5, `.hero-stat-label (${labelColor}) on lightest hero stop (${lightestBg}) is ${labelRatio.toFixed(2)}:1 < 4.5:1`);
  assert.ok(valRatio >= 4.5, `.hero-stat-val (${valColor}) on lightest hero stop (${lightestBg}) is ${valRatio.toFixed(2)}:1 < 4.5:1`);
});

test('HeroGlow canvas re-arms DPR listener and batches glyph fillText with a precomputed palette', () => {
  const hero = read('src/components/site/HeroGlow.astro');
  const script = hero.match(/<script>([\s\S]*?)<\/script>/)[1];

  // DPR change listener using resolution dppx media query, re-armed and safely removed
  assert.match(script, /matchMedia\(`\(resolution:\s*\$\{[^}]+\}dppx\)`\)/);
  assert.match(script, /removeEventListener\?\.\('change'/);

  // Precomputed palette built once; draw() batches fillText without per-glyph rgba() string building
  assert.match(script, /const PALETTE\b/);
  const drawBody = script.slice(script.indexOf('function draw('), script.indexOf('function stop('));
  assert.match(drawBody, /ctx!\.fillStyle\s*=\s*PALETTE\[/);
  assert.doesNotMatch(drawBody, /ctx!\.fillStyle\s*=\s*`rgba\(/, 'draw() must not allocate per-glyph rgba() fillStyle strings');
});

test('HeroGlow glyph ellipse targets the silhouette head with denser desktop cells and lighter mobile cells', () => {
  const hero = read('src/components/site/HeroGlow.astro');
  const script = hero.match(/<script>([\s\S]*?)<\/script>/)[1];
  const fcx = Number(script.match(/\bFCX\s*=\s*([\d.]+)/)?.[1]);
  const fcy = Number(script.match(/\bFCY\s*=\s*([\d.]+)/)?.[1]);
  const frx = Number(script.match(/\bFRX\s*=\s*([\d.]+)/)?.[1]);
  const fry = Number(script.match(/\bFRY\s*=\s*([\d.]+)/)?.[1]);
  assert.ok(fcx >= 0.58 && fcx <= 0.72, `FCX (${fcx}) must sit over the head`);
  assert.ok(fcy >= 0.08 && fcy <= 0.18, `FCY (${fcy}) must sit over the head`);
  assert.ok(frx >= 0.1 && frx <= 0.18, `FRX (${frx}) must cover the head without sprawling`);
  assert.ok(fry >= 0.08 && fry <= 0.15, `FRY (${fry}) must stay above the crossed arms`);

  const cellMatch = script.match(/cell\s*=\s*mobile\s*\?\s*([\d.]+)\s*:\s*([\d.]+)/);
  assert.ok(cellMatch, 'cell size must split mobile vs desktop');
  assert.ok(Number(cellMatch[2]) <= 9, `desktop cell (${cellMatch[2]}px) should be dense (<= 9px)`);
  assert.ok(Number(cellMatch[1]) > Number(cellMatch[2]), 'mobile cell must stay lighter than desktop');
});

test('HeroGlow feathers the silhouette stage to transparent inside its edges', () => {
  const css = read('src/styles/site.css');
  const stageRule = css.match(/\.hero-glow-stage\s*\{([^}]*)\}/);
  assert.ok(stageRule, '.hero-glow-stage rule must exist');
  const maskMatch = stageRule[1].match(/mask-image:\s*radial-gradient\(ellipse\s+(\d+)%\s+(\d+)%/);
  assert.ok(maskMatch, '.hero-glow-stage must apply a radial-gradient mask-image');
  assert.ok(Number(maskMatch[1]) <= 50, `horizontal mask radius ${maskMatch[1]}% must be <= 50% to dissolve before edges`);
  assert.ok(Number(maskMatch[2]) <= 50, `vertical mask radius ${maskMatch[2]}% must be <= 50% to dissolve before edges`);
});

test('HeroGlow badge keeps 34px on fine pointers and expands to a 44px touch target on coarse pointers', () => {
  const css = read('src/styles/site.css');
  assert.match(css, /\.hero-badge\s*\{[^}]*min-height:\s*34px;/);
  const coarseBlock = css.match(/@media\s*\(pointer:\s*coarse\)\s*\{((?:[^{}]|\{[^{}]*\})*)\}/);
  assert.ok(coarseBlock, '@media (pointer: coarse) block must exist');
  assert.match(coarseBlock[1], /\.hero-badge\s*\{\s*min-height:\s*44px;\s*\}/);
});

test('HeroGlow frame throttle uses an accumulated deadline so 60Hz stays near 24fps desktop and 16fps mobile', () => {
  const hero = read('src/components/site/HeroGlow.astro');
  const script = hero.match(/<script>([\s\S]*?)<\/script>/)[1];
  assert.match(script, /\bnextAt\b/);
  assert.match(script, /now\s*>=\s*nextAt\s*-\s*1/);
  assert.match(script, /nextAt\s*\+\s*stepMs/);
  assert.match(script, /function sync\(\)[\s\S]*?nextAt\s*=\s*0/);

  // Verify the accumulated deadline math produces ~24fps (desktop) and ~16fps (mobile) on 60Hz ticks
  const measureFps = (targetFps) => {
    const stepMs = 1000 / targetFps;
    let nextAt = 0;
    let draws = 0;
    for (let frame = 0; frame < 600; frame++) {
      const now = frame * (1000 / 60);
      if (!nextAt || now >= nextAt - 1) {
        nextAt = nextAt && now - nextAt < stepMs ? nextAt + stepMs : now + stepMs;
        draws++;
      }
    }
    return draws / 10;
  };
  assert.ok(Math.abs(measureFps(24) - 24) <= 0.5, `60Hz desktop cadence should be ~24fps, got ${measureFps(24)}`);
  assert.ok(Math.abs(measureFps(16) - 16) <= 0.5, `60Hz mobile cadence should be ~16fps, got ${measureFps(16)}`);
});

test('Instrument Serif Fallback lists italic local faces and excludes upright Georgia', () => {
  const css = read('src/styles/site.css');
  const face = css.match(/@font-face\s*\{[^}]*font-family:\s*"Instrument Serif Fallback"[^}]*\}/);
  assert.ok(face, 'Instrument Serif Fallback @font-face must exist');
  assert.match(face[0], /font-style:\s*italic;/);
  assert.match(face[0], /local\("Georgia Italic"\)/);
  assert.match(face[0], /local\("Georgia-Italic"\)/);
  assert.doesNotMatch(face[0], /local\("Georgia"\)/, 'must not map upright Georgia to an italic font-face');
});

test('home passes dark themeColor and no-JS navDark through SiteLayout without changing other pages', () => {
  const layout = read('src/layouts/SiteLayout.astro');
  const home = read('src/pages/index.astro');
  assert.match(layout, /themeColor\?:\s*string;/);
  assert.match(layout, /navDark\?:\s*boolean;/);
  assert.match(layout, /<html lang="en" class=\{navDark \? 'nav-dark' : undefined\}>/);
  assert.equal((layout.match(/name="theme-color"/g) || []).length, 1, 'SiteLayout renders a single theme-color meta tag');
  assert.match(home, /<SiteLayout[\s\S]*?themeColor="#050a15"/);
  assert.match(home, /<SiteLayout[\s\S]*?\bnavDark\b/);
});

test('HeroGlow uses transparent RGBA WebP silhouette without lighten blend mode', () => {
  const css = read('src/styles/site.css');
  const stageRule = css.match(/\.hero-glow-stage\s*\{([^}]*)\}/);
  assert.ok(stageRule, '.hero-glow-stage rule must exist');
  assert.doesNotMatch(stageRule[1], /mix-blend-mode:\s*lighten/, '.hero-glow-stage must not use mix-blend-mode: lighten');

  // Verify WebP carries an alpha channel (VP8X alpha flag bit 4, or VP8L lossless with alpha)
  const buf = readFileSync(new URL('public/glow-ac-640.webp', root));
  assert.equal(buf.toString('ascii', 0, 4), 'RIFF');
  assert.equal(buf.toString('ascii', 8, 12), 'WEBP');
  const chunk = buf.toString('ascii', 12, 16);
  const hasAlpha = (chunk === 'VP8X' && (buf[20] & 0x10) !== 0) || (chunk === 'VP8L' && (buf[24] & 0x10) !== 0);
  assert.ok(hasAlpha, `public/glow-ac-640.webp must have an alpha channel (got ${chunk})`);
});

test('HeroGlow renders a busier multi-depth streaming glyph layer behind the silhouette and outside the stage clip', () => {
  const hero = read('src/components/site/HeroGlow.astro');
  const css = read('src/styles/site.css');
  const markup = hero.slice(0, hero.indexOf('<script'));
  const script = hero.match(/<script>([\s\S]*?)<\/script>/)[1];

  assert.match(markup, /<canvas class="hero-glow-back"[^>]*data-glyph-back[^>]*width="640"[^>]*height="768"/);
  const backIdx = markup.indexOf('hero-glow-back');
  const stageIdx = markup.indexOf('hero-glow-stage');
  const silIdx = markup.indexOf('hero-glow-silhouette');
  const frontIdx = markup.indexOf('hero-glow-canvas');
  assert.ok(backIdx >= 0 && backIdx < stageIdx, 'behind canvas must sit outside and before .hero-glow-stage so stage clip does not crop it');
  assert.ok(backIdx < silIdx, 'behind canvas must sit before silhouette in DOM order');
  assert.ok(silIdx < frontIdx, 'silhouette must sit before foreground head canvas in DOM order');

  const zOf = (sel) => {
    const m = css.match(new RegExp(`${sel.replace('.', '\\.')}\\s*\\{[^}]*z-index:\\s*(\\d+)`));
    return m ? Number(m[1]) : -1;
  };
  const zBack = zOf('.hero-glow-back');
  const zStage = zOf('.hero-glow-stage');
  const zSil = zOf('.hero-glow-silhouette');
  const zFront = zOf('.hero-glow-canvas');
  const zCopy = zOf('.hero-glow-copy');
  const zStats = zOf('.hero-glow-stats');
  assert.ok(zBack >= 0 && zBack < zStage, `behind canvas (${zBack}) must stack behind stage (${zStage})`);
  assert.ok(zBack < zCopy && zBack < zStats, `behind canvas (${zBack}) must stack behind copy (${zCopy}) and stats (${zStats})`);
  assert.ok(zBack >= 0 && zBack < zSil && zSil < zFront, `layer order must be back (${zBack}) < silhouette (${zSil}) < front (${zFront})`);

  const backRule = css.match(/\.hero-glow-back\s*\{([^}]*)\}/);
  assert.ok(backRule, '.hero-glow-back rule must exist');
  assert.match(backRule[1], /mask-image:[^;]*gradient\(/, '.hero-glow-back must fade edges via CSS mask-image');

  assert.match(script, /\[data-glyph-back\]/);
  assert.match(script, /BACK_PALETTE/);
  const backAlphaMatch = script.match(/BACK_PALETTE\[[^\]]+\]\s*=\s*`rgba\(\$\{rgb\},\$\{\(([\d.]+)\+f\*([\d.]+)\)/);
  assert.ok(backAlphaMatch, 'BACK_PALETTE must precompute alpha ramp');
  const maxBackAlpha = Number(backAlphaMatch[1]) + Number(backAlphaMatch[2]);
  assert.ok(maxBackAlpha >= 0.6 && maxBackAlpha <= 0.82, `BACK_PALETTE peak alpha (${maxBackAlpha.toFixed(2)}) should be brighter than 0.44 while staying below head cloud 1.0`);

  const drawBody = script.slice(script.indexOf('function draw('), script.indexOf('function stop('));
  assert.match(drawBody, /bCtx!?\.fillStyle\s*=\s*BACK_PALETTE\[/);
  assert.doesNotMatch(drawBody, /bCtx!?\.fillStyle\s*=\s*`rgba\(/, 'behind layer must not allocate per-glyph rgba() strings');
  // Must render multi-glyph trails per stream (inner trail loop)
  assert.match(drawBody, /for\s*\(\s*let\s+j\s*=\s*0\s*;/, 'behind layer draw() must iterate trail glyphs per stream');
});

test('HeroGlow centralises head geometry via CSS custom properties on .hero-glow-stage', () => {
  const hero = read('src/components/site/HeroGlow.astro');
  const css = read('src/styles/site.css');
  const cover = read('scripts/check-cover-layout.mjs');
  const script = hero.match(/<script>([\s\S]*?)<\/script>/)[1];

  const stageRule = css.match(/\.hero-glow-stage\s*\{([^}]*)\}/);
  assert.ok(stageRule, '.hero-glow-stage rule must exist');
  for (const prop of ['--head-x', '--head-y', '--head-rx', '--head-ry']) {
    assert.match(stageRule[1], new RegExp(`${prop}:\\s*[\\d.]+`), `.hero-glow-stage must define ${prop}`);
  }
  const afterRule = css.match(/\.hero-glow-stage::after\s*\{([^}]*)\}/);
  assert.ok(afterRule, '.hero-glow-stage::after rule must exist');
  assert.match(afterRule[1], /var\(--head-x\)/);
  assert.match(afterRule[1], /var\(--head-y\)/);
  assert.match(script, /getComputedStyle[\s\S]*--head-x/);
  assert.match(cover, /--head-x/);
});

test('browser check scripts enforce first-screen CTA visibility and non-pinned hero scene offsets', () => {
  const cover = read('scripts/check-cover-layout.mjs');
  const pages = read('scripts/check-pages.mjs');
  assert.match(cover, /hero-cta/);
  assert.match(cover, /m\.cta\.bottom\s*>\s*ih/);
  assert.match(cover, /m\.links\.bottom\s*>\s*ih/);
  assert.match(cover, /hero-stat-label/, 'check:cover must measure stat labels for single-line fit');
  assert.match(cover, /rectsOverlap\(m\.backCanvas,\s*m\.copy\)/, 'check:cover must reject back canvas overlapping copy');
  assert.match(cover, /rectsOverlap\(m\.backCanvas,\s*m\.stats\)/, 'check:cover must reject back canvas overlapping stats');
  assert.doesNotMatch(pages, /02-hero-mid[\s\S]*?1\.7/);
  assert.doesNotMatch(pages, /03-hero-done[\s\S]*?1\.7/);
});

function runHeroGlowSim({ innerWidth, bW, bH, sW, sH, dpr = 2, coarse = false, reducedMotion = false, frames = 12 }) {
  const hero = read('src/components/site/HeroGlow.astro');
  const tsCode = hero.match(/<script>([\s\S]*?)<\/script>/)[1];
  const jsCode = ts.transpileModule(tsCode, {
    compilerOptions: { target: ts.ScriptTarget.ES2022 },
  }).outputText;

  const makeCtx = (record) => ({
    fillStyle: '',
    font: '',
    textAlign: '',
    textBaseline: '',
    setTransform() {},
    clearRect() {
      if (record) record.push([]);
    },
    fillText(ch, x, y) {
      if (record && record.length) {
        const m = String(this.fillStyle).match(/rgba\(([^,]+),([^,]+),([^,]+),([\d.]+)\)/);
        record[record.length - 1].push({
          ch,
          x,
          y,
          a: m ? Number(m[4]) : 1,
          style: String(this.fillStyle),
        });
      }
    },
    createRadialGradient() {
      return { addColorStop() {} };
    },
    beginPath() {},
    arc() {},
    fill() {},
  });

  const backFrames = [];
  const frontFrames = [];
  const backCanvas = {
    width: 640,
    height: 768,
    getContext: () => makeCtx(backFrames),
    getBoundingClientRect: () => ({ width: bW, height: bH, left: 0, top: 0, right: bW, bottom: bH }),
  };
  const frontCanvas = {
    width: 640,
    height: 768,
    getContext: () => makeCtx(frontFrames),
    getBoundingClientRect: () => ({ width: sW, height: sH, left: (bW - sW) / 2, top: 0, right: (bW + sW) / 2, bottom: sH }),
  };
  const stageEl = {};
  const heroEl = {};

  let rafId = 0;
  const rafQueue = new Map();
  let canceledIds = 0;
  const listeners = new Map();
  const docListeners = new Map();
  let ioCallback = null;

  const doc = {
    readyState: 'complete',
    hidden: false,
    querySelector(sel) {
      if (sel === '.hero-glow-stage') return stageEl;
      if (sel === '.hero-glow') return heroEl;
      if (sel === '[data-glyph-field]') return frontCanvas;
      if (sel === '[data-glyph-back]') return backCanvas;
      return null;
    },
    addEventListener(ev, fn) {
      docListeners.set(ev, fn);
    },
  };

  const sandbox = {
    Math,
    Int32Array,
    Uint8Array,
    Float32Array,
    Array,
    Number,
    parseFloat,
    innerWidth,
    devicePixelRatio: dpr,
    document: doc,
    getComputedStyle: () => ({ getPropertyValue: () => '' }),
    matchMedia(q) {
      const matches =
        q.includes('prefers-reduced-motion') ? reducedMotion :
        q.includes('pointer: coarse') ? coarse :
        false;
      return { matches, addEventListener() {}, removeEventListener() {} };
    },
    requestAnimationFrame(cb) {
      const id = ++rafId;
      rafQueue.set(id, cb);
      return id;
    },
    cancelAnimationFrame(id) {
      if (rafQueue.delete(id)) canceledIds++;
    },
    requestIdleCallback(cb) {
      cb();
      return 1;
    },
    setTimeout(cb) {
      cb();
      return 1;
    },
    clearTimeout() {},
    addEventListener(ev, fn) {
      listeners.set(ev, fn);
    },
    IntersectionObserver: class {
      constructor(cb) { ioCallback = cb; }
      observe() {}
    },
    ResizeObserver: class {
      observe() {}
    },
  };
  sandbox.window = sandbox;

  vm.runInNewContext(jsCode, sandbox);

  const initialRafScheduled = rafQueue.size > 0;
  let now = 0;
  // Advance 60Hz ticks until we collect `frames` rendered back frames (or hit safety limit)
  for (let tick = 0; tick < frames * 6 && backFrames.length < frames && rafQueue.size > 0; tick++) {
    now += 1000 / 60;
    const batch = [...rafQueue.entries()];
    rafQueue.clear();
    for (const [, cb] of batch) cb(now);
  }

  return {
    backFrames,
    frontFrames,
    backCanvas,
    frontCanvas,
    initialRafScheduled,
    get activeRafs() { return rafQueue.size; },
    get canceledIds() { return canceledIds; },
    setIntersecting(flag) {
      ioCallback?.([{ isIntersecting: flag }]);
    },
    setHidden(flag) {
      doc.hidden = flag;
      docListeners.get('visibilitychange')?.();
    },
  };
}

test('HeroGlow mobile back layer delivers denser, brighter, side-weighted glyphs while preserving desktop and mobile caps', () => {
  const hero = read('src/components/site/HeroGlow.astro');
  const css = read('src/styles/site.css');
  const script = hero.match(/<script>([\s\S]*?)<\/script>/)[1];

  // Mobile CSS keeps back canvas strictly in grid row 3 below stats (top: 0)
  const mobBlock = css.match(/@media\s*\(max-width:\s*999px\)\s*\{([\s\S]*?)\n\}/);
  assert.ok(mobBlock, '@media (max-width: 999px) block must exist');
  const mobBackRule = mobBlock[1].match(/\.hero-glow-back\s*\{([^}]*)\}/);
  assert.ok(mobBackRule, 'mobile .hero-glow-back rule must exist');
  assert.match(mobBackRule[1], /grid-row:\s*3\s*\/\s*4;/);
  assert.match(mobBackRule[1], /top:\s*0;/);

  // Mobile uses a brighter precomputed palette without per-glyph rgba() allocations in draw()
  const drawBody = script.slice(script.indexOf('function draw('), script.indexOf('function stop('));
  assert.doesNotMatch(drawBody, /bCtx!?\.fillStyle\s*=\s*`rgba\(/, 'mobile back layer must not allocate per-glyph rgba() strings');

  const m390 = runHeroGlowSim({ innerWidth: 390, bW: 350, bH: 288, sW: 220, sH: 264, dpr: 3, coarse: true, frames: 18 });
  const m360 = runHeroGlowSim({ innerWidth: 360, bW: 320, bH: 275, sW: 209, sH: 251, dpr: 3, coarse: true, frames: 18 });
  const desk = runHeroGlowSim({ innerWidth: 1280, bW: 510, bH: 610, sW: 448, sH: 538, dpr: 2, coarse: false, frames: 12 });

  // DPR caps preserved: 1.5 on mobile (even at 3x screen), 2 on desktop
  assert.equal(m390.backCanvas.width, Math.round(350 * 1.5), 'mobile back canvas must cap DPR at 1.5');
  assert.equal(m360.backCanvas.width, Math.round(320 * 1.5), '360px back canvas must cap DPR at 1.5');
  assert.equal(desk.backCanvas.width, Math.round(510 * 2), 'desktop back canvas must keep DPR up to 2');

  const analyze = (frames, bW, bH) => {
    let onCanvas = 0;
    let sideVisible = 0;
    let centerBand = 0;
    let alphaSum = 0;
    for (const f of frames) {
      for (const g of f) {
        if (g.x >= 0 && g.x <= bW && g.y >= 0 && g.y <= bH) {
          onCanvas++;
          alphaSum += g.a;
          const nx = g.x / bW;
          // Approximate opaque torso span on mobile: nx in [0.42, 0.68] and y in [0.15*bH, 0.88*bH]
          const inTorso = nx >= 0.42 && nx <= 0.68 && g.y >= bH * 0.15 && g.y <= bH * 0.88;
          if (inTorso) centerBand++;
          else sideVisible++;
        }
      }
    }
    const n = frames.length;
    return {
      avgOnCanvas: onCanvas / n,
      avgSideVisible: sideVisible / n,
      avgCenter: centerBand / n,
      avgAlpha: onCanvas ? alphaSum / onCanvas : 0,
    };
  };

  const s390 = analyze(m390.backFrames, 350, 288);
  const s360 = analyze(m360.backFrames, 320, 275);
  const sDesk = analyze(desk.backFrames, 510, 610);

  // Target: ~80 to 110 visible back glyphs per frame on mobile (beside figure + on-canvas)
  assert.ok(s390.avgSideVisible >= 80 && s390.avgSideVisible <= 115, `390px visible back glyphs beside figure (${s390.avgSideVisible.toFixed(1)}) must be in 80..115`);
  assert.ok(s360.avgSideVisible >= 80 && s360.avgSideVisible <= 115, `360px visible back glyphs beside figure (${s360.avgSideVisible.toFixed(1)}) must be in 80..115`);
  assert.ok(s390.avgOnCanvas >= 80 && s390.avgOnCanvas <= 125, `390px on-canvas back glyphs (${s390.avgOnCanvas.toFixed(1)}) must stay within mobile budget`);
  assert.ok(s360.avgOnCanvas >= 80 && s360.avgOnCanvas <= 125, `360px on-canvas back glyphs (${s360.avgOnCanvas.toFixed(1)}) must stay within mobile budget`);

  // Streams must favor falling beside the figure rather than behind the opaque torso
  assert.ok(s390.avgSideVisible / s390.avgOnCanvas >= 0.85, `at least 85% of 390px drawn glyphs should fall outside torso (got ${((s390.avgSideVisible / s390.avgOnCanvas) * 100).toFixed(1)}%)`);
  assert.ok(s360.avgSideVisible / s360.avgOnCanvas >= 0.85, `at least 85% of 360px drawn glyphs should fall outside torso (got ${((s360.avgSideVisible / s360.avgOnCanvas) * 100).toFixed(1)}%)`);

  // Mobile glyphs must be noticeably brighter than desktop
  assert.ok(s390.avgAlpha > sDesk.avgAlpha + 0.12, `390px avg alpha (${s390.avgAlpha.toFixed(3)}) must be noticeably brighter than desktop (${sDesk.avgAlpha.toFixed(3)})`);
  assert.ok(s360.avgAlpha > sDesk.avgAlpha + 0.12, `360px avg alpha (${s360.avgAlpha.toFixed(3)}) must be noticeably brighter than desktop (${sDesk.avgAlpha.toFixed(3)})`);

  // Desktop density must stay unchanged (do not make desktop denser)
  assert.ok(sDesk.avgOnCanvas >= 590 && sDesk.avgOnCanvas <= 670, `desktop back glyph count (${sDesk.avgOnCanvas.toFixed(1)}) must stay unchanged (~620-650)`);

  // Reduced-motion mobile renders one static frame (no rAF) with the same denser mobile count
  const r390 = runHeroGlowSim({ innerWidth: 390, bW: 350, bH: 288, sW: 220, sH: 264, dpr: 2, coarse: true, reducedMotion: true, frames: 5 });
  const r360 = runHeroGlowSim({ innerWidth: 360, bW: 320, bH: 275, sW: 209, sH: 251, dpr: 2, coarse: true, reducedMotion: true, frames: 5 });
  assert.equal(r390.initialRafScheduled, false, 'reduced-motion 390px must not start rAF');
  assert.equal(r360.initialRafScheduled, false, 'reduced-motion 360px must not start rAF');
  assert.equal(r390.backFrames.length, 1, 'reduced-motion 390px must draw exactly one static frame');
  assert.equal(r360.backFrames.length, 1, 'reduced-motion 360px must draw exactly one static frame');
  const rs390 = analyze(r390.backFrames, 350, 288);
  const rs360 = analyze(r360.backFrames, 320, 275);
  assert.ok(rs390.avgSideVisible >= 80 && rs390.avgSideVisible <= 115, `reduced-motion 390px static frame (${rs390.avgSideVisible.toFixed(1)}) must match denser mobile target`);
  assert.ok(rs360.avgSideVisible >= 80 && rs360.avgSideVisible <= 115, `reduced-motion 360px static frame (${rs360.avgSideVisible.toFixed(1)}) must match denser mobile target`);

  // Offscreen and hidden-tab pause still stop the rAF loop on mobile
  assert.ok(m390.activeRafs > 0, 'active mobile hero should have rAF running');
  m390.setIntersecting(false);
  assert.equal(m390.activeRafs, 0, 'offscreen hero must pause rAF');
  m390.setIntersecting(true);
  assert.ok(m390.activeRafs > 0, 'visible hero must resume rAF');
  m390.setHidden(true);
  assert.equal(m390.activeRafs, 0, 'hidden tab must pause rAF');
});
