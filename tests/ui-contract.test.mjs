import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { checkDist, isExecutableScript } from '../scripts/check-no-react.mjs';
import { nextRace, raceDay } from '../src/scripts/next-race.mjs';

const root = new URL('../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');
const exists = (path) => existsSync(new URL(path, root));

// One design system for every page: SiteLayout + site.css. The Power pages keep
// their page styles in their own files, on the same tokens.
const css = read('src/styles/site.css');
const layout = read('src/layouts/SiteLayout.astro');
const motionScript = read('src/scripts/site-motion.js');
const home = read('src/pages/index.astro');
const hero = read('src/components/site/Hero.astro');
const statement = read('src/components/site/Statement.astro');
const facts = read('src/components/site/Facts.astro');
const bento = read('src/components/site/NotesBento.astro');
const profile = read('src/components/site/Profile.astro');
const nextRaceComponent = read('src/components/site/NextRace.astro');
const projectsPage = read('src/pages/projects.astro');
const projectsFeature = read('src/components/site/ProjectsFeature.astro');
const projectsData = read('src/data/projects.ts');
const notes = read('src/pages/field-notes/index.astro');
const post = read('src/pages/field-notes/[slug].astro');
const noteList = read('src/components/site/NoteList.astro');
const coaching = read('src/pages/coaching.astro');
const links = read('src/pages/links.astro');
const power = read('src/pages/power.astro');
const powerUpdate = read('src/pages/power/update.astro');
const forge = read('public/ravenloft-forge/index.html');

const pkg = JSON.parse(read('package.json'));
const astroConfig = read('astro.config.mjs');

function luminance(hex) {
  const channels = hex.match(/[a-f\d]{2}/gi).map((value) => Number.parseInt(value, 16) / 255);
  const linear = channels.map((value) => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
  return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
}

function contrast(foreground, background) {
  const values = [luminance(foreground), luminance(background)].sort((a, b) => b - a);
  return (values[0] + 0.05) / (values[1] + 0.05);
}

const token = (name) => css.match(new RegExp(`--${name}:\\s*#([A-Fa-f0-9]{6})`))?.[1];

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}

const srcFiles = (pattern) => walk(new URL('src', root).pathname).filter((name) => pattern.test(name));

// Every style rule in a stylesheet as { selector, body }, comments removed and
// @media / @supports wrappers flattened. @keyframes blocks are skipped.
function styleRules(source) {
  const text = source.replace(/\/\*[\s\S]*?\*\//g, '');
  const rules = [];
  const visit = (chunk) => {
    let depth = 0;
    let start = 0;
    let open = 0;
    for (let i = 0; i < chunk.length; i++) {
      if (chunk[i] === '{') {
        if (depth === 0) open = i;
        depth++;
      } else if (chunk[i] === '}') {
        depth--;
        if (depth === 0) {
          const prelude = chunk.slice(start, open).trim();
          const body = chunk.slice(open + 1, i);
          if (/^@(media|supports)\b/.test(prelude)) visit(body);
          else if (!prelude.startsWith('@')) rules.push({ selector: prelude, body });
          start = i + 1;
        }
      }
    }
    assert.equal(depth, 0, 'stylesheet braces must balance');
  };
  visit(text);
  return rules;
}

test('self-hosts Inter and loads no font from Google or a CDN', () => {
  assert.match(css, /font-family:\s*"Inter Variable"[\s\S]*?src:\s*url\("\/fonts\/inter-latin-opsz-normal\.woff2"\)/);
  assert.match(css, /font-display:\s*swap/);
  assert.match(css, /--font:\s*"Inter Variable", -apple-system/);
  assert.ok(exists('public/fonts/inter-latin-opsz-normal.woff2'));
  assert.ok(exists('public/fonts/inter-OFL.txt'), 'the Inter licence ships with the font');
  assert.match(layout, /rel="preload" href="\/fonts\/inter-latin-opsz-normal\.woff2" as="font" type="font\/woff2" crossorigin/);
  for (const source of [css, layout, power, powerUpdate, forge]) {
    assert.doesNotMatch(source, /fonts\.googleapis|fonts\.gstatic|Space Mono/);
  }
  // The retired faces are gone from the pages and from the dependencies.
  for (const source of [css, layout, power, powerUpdate]) {
    assert.doesNotMatch(source, /Gloock|Schibsted|Barlow|IBM Plex|JetBrains Mono|@fontsource/);
  }
  assert.deepEqual(Object.keys(pkg.dependencies).filter((name) => name.startsWith('@fontsource')), []);
});

test('does not include TechText or React Bits code', () => {
  const files = [...walk(new URL('src', root).pathname), ...walk(new URL('public', root).pathname)];
  assert.deepEqual(files.filter((file) => /techtext|react-?bits/i.test(file)), []);
  for (const file of files.filter((name) => /\.(astro|css|mjs|js|ts|html)$/.test(name))) {
    assert.doesNotMatch(readFileSync(file, 'utf8'), /techtext|react-?bits/i, file);
  }
  assert.doesNotMatch(JSON.stringify(pkg), /techtext|react-?bits/i);
});

test('ships no animation or scroll library', () => {
  assert.doesNotMatch(JSON.stringify(pkg), /gsap|lenis|locomotive|framer-motion|"motion"/i);
  for (const file of srcFiles(/\.(astro|css|mjs|js|ts)$/)) {
    assert.doesNotMatch(readFileSync(file, 'utf8'), /\bgsap\b|ScrollTrigger|\blenis\b|locomotive/i, file);
  }
});

test('registers @astrojs/react for future islands while pages ship no React', () => {
  assert.ok(pkg.dependencies['@astrojs/react'], '@astrojs/react must be a dependency');
  assert.ok(pkg.dependencies.react && pkg.dependencies['react-dom']);
  assert.match(astroConfig, /import react from '@astrojs\/react'/);
  assert.match(astroConfig, /integrations:\s*\[[^\]]*react\(\)/);
  assert.equal(pkg.scripts['check:no-react'], 'node scripts/check-no-react.mjs dist');
  // No island is used yet, so no page may hydrate a component.
  for (const file of srcFiles(/\.astro$/)) {
    assert.doesNotMatch(readFileSync(file, 'utf8'), /client:(load|idle|visible|media|only)/, file);
  }
  for (const dependency of ['@tsparticles/engine', '@tsparticles/react', '@tsparticles/slim']) {
    assert.equal(pkg.dependencies?.[dependency], undefined, `${dependency} must stay removed`);
  }
  assert.doesNotMatch(home, /Sparkles|hero-sparkles/);
  assert.equal(exists('src/components/Sparkles.tsx'), false);
});

test('check:no-react fails a page that loads React and passes a clean build', () => {
  const dist = mkdtempSync(join(tmpdir(), 'no-react-'));
  try {
    mkdirSync(join(dist, '_astro'));
    mkdirSync(join(dist, 'clean'));
    writeFileSync(join(dist, '_astro', 'client.js'), 'const e=Symbol.for("react.transitional.element");export{e};');
    writeFileSync(join(dist, '_astro', 'page.js'), 'console.log("hi")');
    writeFileSync(join(dist, '_astro', 'island.js'), 'import"./client.js";');
    writeFileSync(join(dist, 'clean', 'index.html'), '<script type="module" src="/_astro/page.js"></script>');
    assert.deepEqual(checkDist(dist).problems, []);

    writeFileSync(join(dist, 'index.html'), '<script type="module" src="/_astro/island.js"></script>');
    const { problems, reactChunks } = checkDist(dist);
    assert.deepEqual(reactChunks, ['client.js']);
    assert.equal(problems.length, 1);
    assert.match(problems[0], /^index\.html: loads \/_astro\/island\.js which reaches React/);
  } finally {
    rmSync(dist, { recursive: true, force: true });
  }
});

// Island markup exactly as Astro 6 emits it for <Hi client:load n={1} /> with
// @astrojs/react: the renderer URL is a hashed chunk with no "react" in it, and
// the runtime is loaded later through import(this.getAttribute(...)).
const ASTRO_ISLAND_PAGE = '<html><head><style>astro-island,astro-slot,astro-static-slot{display:contents}</style>'
  + '<script>(()=>{var e=async t=>{await(await t())()};(self.Astro||(self.Astro={})).load=e;window.dispatchEvent(new Event("astro:load"));})();</script>'
  + '</head><body><astro-island uid="2uJanX" prefix="r1" component-url="/_astro/Hi.tqv9BQlb.js" component-export="default" '
  + 'renderer-url="/_astro/client.CP0hKK24.js" props="{&quot;n&quot;:[0,1]}" ssr client="load" '
  + 'opts="{&quot;name&quot;:&quot;Hi&quot;,&quot;value&quot;:true}" await-children><b>hi <!-- -->1</b></astro-island></body></html>';

test('check:no-react fails real Astro island markup and passes the clean case', () => {
  const dist = mkdtempSync(join(tmpdir(), 'no-react-island-'));
  try {
    mkdirSync(join(dist, '_astro'));
    writeFileSync(join(dist, '_astro', 'client.CP0hKK24.js'), 'import{h as r}from"./index.Bx1.js";export default r;');
    writeFileSync(join(dist, '_astro', 'index.Bx1.js'), 'const h=()=>{};export{h};var s=Symbol.for("react.transitional.element");');
    writeFileSync(join(dist, '_astro', 'Hi.tqv9BQlb.js'), 'import{j as e}from"./jsx.Cq2.js";export default function(){return e("b",{})}');
    writeFileSync(join(dist, '_astro', 'jsx.Cq2.js'), 'export const j=()=>Symbol.for("react.transitional.element");');
    writeFileSync(join(dist, 'index.html'), '<html><body><main><h1>Clean</h1></main></body></html>');
    const clean = checkDist(dist);
    assert.equal(clean.pages, 1);
    assert.deepEqual(clean.problems, []);

    mkdirSync(join(dist, 'island'));
    writeFileSync(join(dist, 'island', 'index.html'), ASTRO_ISLAND_PAGE);
    const { problems } = checkDist(dist);
    assert.ok(problems.some((p) => /^island\/index\.html: island renderer-url \/_astro\/client\.CP0hKK24\.js reaches React \(_astro\/index\.Bx1\.js\)$/.test(p)), problems.join('\n'));
    assert.ok(problems.some((p) => /^island\/index\.html: island component-url \/_astro\/Hi\.tqv9BQlb\.js reaches React/.test(p)), problems.join('\n'));
    assert.ok(problems.some((p) => /^island\/index\.html: has 1 astro-island\(s\) but is not in ALLOWED_PAGES$/.test(p)), problems.join('\n'));

    // Any island fails outside ALLOWED_PAGES, even one whose chunks are not React.
    writeFileSync(join(dist, '_astro', 'client.CP0hKK24.js'), 'export default ()=>{};');
    writeFileSync(join(dist, '_astro', 'Hi.tqv9BQlb.js'), 'export default ()=>{};');
    assert.deepEqual(checkDist(dist).problems, ['island/index.html: has 1 astro-island(s) but is not in ALLOWED_PAGES']);
  } finally {
    rmSync(dist, { recursive: true, force: true });
  }
});

test('check:no-react scans inline JavaScript but not inline data scripts', () => {
  for (const attrs of ['', ' type=""', ' type="module"', " type='text/javascript'", ' type=application/javascript', ' type="TEXT/ECMASCRIPT"']) {
    assert.equal(isExecutableScript(attrs), true, attrs);
  }
  for (const attrs of [' type="application/ld+json"', ' type="application/json"', ' type="importmap"', ' type="text/template"', ' type="speculationrules"']) {
    assert.equal(isExecutableScript(attrs), false, attrs);
  }
  // Only a real type attribute counts, not data-type or "type=" inside another value.
  for (const attrs of [' data-type="x"', ' data-note="type=json"', " data-note='type=json'", ' data-type="application/json" type="module"']) {
    assert.equal(isExecutableScript(attrs), true, attrs);
  }
  assert.equal(isExecutableScript(' data-type="module" type="application/json"'), false);
  assert.equal(isExecutableScript('\ttype="application/json"'), false);

  const dist = mkdtempSync(join(tmpdir(), 'no-react-inline-'));
  try {
    const mention = 'A post about hydrateRoot and react-dom.';
    writeFileSync(join(dist, 'index.html'), `<script type="application/ld+json">{"description":"${mention}"}</script>`);
    assert.deepEqual(checkDist(dist).problems, []);

    for (const type of ['', ' type="module"', ' type="text/javascript"']) {
      writeFileSync(join(dist, 'index.html'), `<script${type}>/* ${mention} */</script>`);
      assert.deepEqual(checkDist(dist).problems, ['index.html: inline script contains React runtime code'], type);
    }
    // data-src is not src: the inline body is still scanned.
    for (const attrs of [' data-src="/x.js"', ' data-type="application/json"', ' data-note="src=\'/x.js\'"']) {
      writeFileSync(join(dist, 'index.html'), `<script${attrs}>/* ${mention} */</script>`);
      assert.deepEqual(checkDist(dist).problems, ['index.html: inline script contains React runtime code'], attrs);
    }
  } finally {
    rmSync(dist, { recursive: true, force: true });
  }
});

test('check:no-react runs from a path with a space and fails on an empty dist', () => {
  const dir = mkdtempSync(join(tmpdir(), 'no react '));
  try {
    const script = join(dir, 'check-no-react.mjs');
    writeFileSync(script, read('scripts/check-no-react.mjs'));
    mkdirSync(join(dir, 'empty dist'));
    const empty = spawnSync(process.execPath, [script, join(dir, 'empty dist')], { encoding: 'utf8' });
    assert.equal(empty.status, 1, empty.stdout + empty.stderr);
    assert.match(empty.stderr, /no HTML pages found/);

    mkdirSync(join(dir, 'dist'));
    writeFileSync(join(dir, 'dist', 'index.html'), '<h1>Clean</h1>');
    const clean = spawnSync(process.execPath, [script, join(dir, 'dist')], { encoding: 'utf8' });
    assert.equal(clean.status, 0, clean.stdout + clean.stderr);
    assert.match(clean.stdout, /check:no-react passed: 1 HTML pages scanned/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// The approved apple-motion palette: Paper and Black grounds, one blue for actions.
const PALETTE = {
  paper: 'F5F5F7',
  black: '000000',
  ink: '111113',
  white: 'FFFFFF',
  graphite: '161618',
  slate: '6B6B72',
  'slate-on-black': 'A3A3AB',
  blue: '0B62E4',
  'blue-press': '0950BE',
  'blue-on-black': '5AA2FF',
  error: 'B3261E',
};

test('defines the Paper, Black and Mactan blue palette as tokens', () => {
  for (const [name, hex] of Object.entries(PALETTE)) {
    assert.equal(token(name)?.toUpperCase(), hex, `--${name}`);
  }
  // The retired edition tokens stay gone.
  assert.doesNotMatch(css, /--(sea|hibiscus|hibiscus-deep|sand|shallow|ink-sand|accent-ink|photo-tint|on-accent)\b/);
  // Section grounds carry the per-ground roles, so a component never names a colour.
  for (const ground of ['.s-light', '.s-dark']) {
    const body = styleRules(css).find((rule) => rule.selector === ground)?.body ?? '';
    for (const role of ['--fg', '--muted', '--card', '--accent', '--soft', '--soft-hover']) {
      assert.ok(body.includes(`${role}:`), `${ground} sets ${role}`);
    }
  }
  // The browser chrome colour is read from --paper, not written out.
  assert.match(layout, /<meta name="theme-color" content=\{themeColor\} \/>/);
  assert.match(layout, /const themeColor = siteCss\.match\(\/--paper:/);
});

test('uses accessible solid text colors without gradient clipping', () => {
  // [foreground, background, minimum]: 4.5 for text, 3 for focus rings.
  const pairs = [
    ['ink', 'paper', 4.5],
    ['ink', 'white', 4.5],
    ['slate', 'paper', 4.5],
    ['slate', 'white', 4.5],
    // Links and the accent button label.
    ['blue', 'paper', 4.5],
    ['blue', 'white', 4.5],
    ['white', 'blue', 4.5],
    ['white', 'blue-press', 4.5],
    // Dark sections and Graphite cards.
    ['paper', 'black', 4.5],
    ['paper', 'graphite', 4.5],
    ['slate-on-black', 'black', 4.5],
    ['slate-on-black', 'graphite', 4.5],
    ['blue-on-black', 'black', 4.5],
    ['blue-on-black', 'graphite', 4.5],
    ['error', 'paper', 4.5],
    ['error', 'white', 4.5],
    // Focus rings: blue on the light grounds, light blue on the dark ones.
    ['blue', 'paper', 3],
    ['blue-on-black', 'black', 3],
  ];
  for (const [fg, bg, min] of pairs) {
    const ratio = contrast(token(fg), token(bg));
    assert.ok(ratio >= min, `--${fg} on --${bg} is ${ratio.toFixed(2)}:1, needs ${min}:1`);
  }
  // The deep blue is for light grounds only: on black it would fail as text.
  assert.ok(contrast(token('blue'), token('black')) < 4.5);
  const dark = styleRules(css).find((rule) => rule.selector === '.s-dark').body;
  assert.match(dark, /--accent:\s*var\(--blue-on-black\)/);
  assert.match(css, /:focus-visible \{\s*outline: 3px solid var\(--accent, var\(--blue\)\);/);
  assert.match(css, /\.filter input:focus-visible \+ label \{ outline: 3px solid var\(--accent\);/);
  // The blue Power card puts white text on --blue and a white ring on it.
  assert.match(css, /\.pcard-power \{ background: var\(--blue\); color: var\(--white\); --accent: var\(--white\); \}/);
  for (const source of [css, power, powerUpdate]) {
    assert.doesNotMatch(source, /background-clip:\s*text|-webkit-text-fill-color:\s*transparent/);
  }
});

test('provides a skip link and a stable main-content target', () => {
  assert.match(layout, /href="#main-content"[^>]*>\s*Skip to content/);
  assert.match(layout, /viewport-fit=cover/);
  assert.equal(layout.match(/<main\b/g).length, 1, 'one main');
  assert.match(layout, /<main id="main-content">/);
  assert.equal(layout.match(/id="main-content"/g).length, 1);
  // main is not focusable, so a click in it focuses nothing.
  assert.doesNotMatch(layout, /<main\b[^>]*tabindex/);
  assert.match(css, /\.skip \{[^}]*background: var\(--ink\);[^}]*color: var\(--white\);/);
  assert.match(css, /\.skip:focus \{ translate: 0 0; \}/);
});

test('keeps head essentials and drops the concept preview robots tag', () => {
  for (const tag of [/<link rel="canonical"/, /property="og:image"/, /name="twitter:card"/, /rel="icon"/, /rel="apple-touch-icon"/, /name="theme-color"/, /<meta name="description"/]) {
    assert.match(layout, tag);
  }
  // robots noindex only when a page opts in: the unlisted coaching page and the private Power form.
  assert.match(layout, /\{noindex && <meta name="robots"/);
  assert.match(layout, /noindex = false/);
  for (const source of [home, notes, post, projectsPage, links, power, read('src/pages/about.astro'), read('src/pages/contact.astro')]) {
    assert.doesNotMatch(source, /noindex|name="robots"/);
  }
  assert.match(coaching, /<SiteLayout\s+noindex\b/);
  assert.match(powerUpdate, /<SiteLayout[^>]*\bnoindex\b/);
  // The Power tool keeps its own share image.
  assert.match(power, /<SiteLayout[^>]*image="\/og-power\.png"/);
});

test('puts every page on the one layout and the one stylesheet', () => {
  const pages = srcFiles(/src\/pages\/.*\.astro$/);
  assert.ok(pages.length >= 10);
  for (const file of pages) {
    const source = readFileSync(file, 'utf8');
    assert.match(source, /import SiteLayout from '[./]+\/layouts\/SiteLayout\.astro'/, file);
    assert.doesNotMatch(source, /BaseLayout|EditionLayout|edition\.css|global\.css/, file);
  }
  for (const gone of ['src/layouts/BaseLayout.astro', 'src/layouts/EditionLayout.astro', 'src/styles/global.css', 'src/styles/edition.css', 'src/scripts/edition-motion.js']) {
    assert.equal(exists(gone), false, `${gone} is retired`);
  }
  assert.match(layout, /import '\.\.\/styles\/site\.css'/);
  assert.match(layout, /<SiteNav \/>/);
  assert.match(layout, /<SiteFooter \/>/);
});

test('keeps content visible without JavaScript and honours reduced motion', () => {
  // The base stylesheet is the final, static page. Motion is opted into through classes
  // on <html>, and each class is only set when the visitor has no reduced-motion preference.
  const inline = layout.match(/<script is:inline>([\s\S]*?)<\/script>/)?.[1] ?? '';
  assert.match(inline, /matchMedia\('\(prefers-reduced-motion: no-preference\)'\)\.matches &&/);
  assert.match(inline, /CSS\.supports\('\(animation-timeline: scroll\(\)\) and \(animation-range: 0% 100%\)'\)/);
  assert.match(inline, /if \(ok\) d\.documentElement\.className \+= ' motion sda';/);

  assert.match(motionScript, /const reduce = [^;]*matchMedia\('\(prefers-reduced-motion: reduce\)'\)\.matches;/);
  assert.match(motionScript, /if \(!reduce && hasIO && reveals\.length\) \{\s*root\.classList\.add\('anim'\);/);
  assert.match(motionScript, /const scrub = !reduce && !sda;/);
  assert.match(motionScript, /if \(scrub\) \{\s*root\.classList\.add\('motion', 'scrub'\);/);
  assert.match(motionScript, /if \(!reduce && hasIO && counters\.length\)/);
  // Those are the only places a motion class is added.
  assert.equal(motionScript.match(/classList\.add\('(anim|motion|scrub|sda)'/g).length, 2);
  assert.equal((layout + motionScript).match(/motion sda/g).length, 1);

  const GATE = /^html\.(sda|scrub|anim|motion)\b/;
  const gated = (selector) => selector.split(',').every((part) => GATE.test(part.trim()));
  let gatedRules = 0;
  for (const { selector, body } of styleRules(css)) {
    if (gated(selector)) {
      gatedRules++;
      continue;
    }
    // Nothing animates, pins with scroll travel, or starts hidden outside the gates.
    assert.doesNotMatch(body, /(^|[;\s])animation(-name|-timeline|-range)?\s*:/, `${selector} animates without a motion class`);
    assert.doesNotMatch(body, /view-timeline|will-change/, `${selector} needs a motion class`);
    assert.doesNotMatch(body, /\+ (170|140)vh|\+ var\(--shift\)/, `${selector} adds pin travel without a motion class`);
    if (/\.reveal\b/.test(selector)) assert.doesNotMatch(body, /opacity:\s*0/, `${selector} hides content without html.anim`);
    assert.doesNotMatch(body, /scroll-behavior:\s*smooth/, `${selector} smooth scrolls without html.motion`);
  }
  assert.ok(gatedRules > 30, 'the motion rules exist');
  assert.match(css, /html\.anim \.reveal \{\s*opacity: 0;/);
  // The reading progress bar on a post has a driver in both modes, not only with scroll-driven CSS.
  assert.match(css, /html\.sda \.progress \{\s*display: block;/);
  assert.match(css, /html\.scrub \.progress \{ display: block; transform: scaleX\(var\(--read, 0\)\); \}/);
  assert.match(motionScript, /put\(progress, '--read', /);
  assert.match(css, /html\.motion \.hero \{ height: calc\(100 \* var\(--svh\) \+ 170vh\); \}/);
  // The first-screen name line is a sighted-only copy that exists only with motion on.
  assert.match(css, /\.hero-intro \{\s*display: none;/);
  assert.match(css, /html\.motion \.hero-intro \{ display: block; \}/);
  assert.match(hero, /<p class="hero-intro" aria-hidden="true">/);
  assert.match(hero, /<p class="hero-name">Albert Christian Co\. Goes by Ac\.<\/p>/);

  // No source markup starts in a revealed or hidden state: is-in is only added by the script.
  for (const file of srcFiles(/\.astro$/)) {
    assert.doesNotMatch(readFileSync(file, 'utf8'), /class(:list)?=["{][^"}]*\bis-in\b/, file);
  }
  // Nothing hijacks the wheel or touch scrolling.
  assert.doesNotMatch(motionScript + css, /preventDefault|\bwheel\b|touchmove|overflow:\s*hidden;\s*\}\s*body/i);
  // The Power pages have no scroll-driven motion of their own.
  for (const source of [power, powerUpdate]) assert.doesNotMatch(source, /animation-timeline|view-timeline/);
});

test('pins and scrubs only where the concept does, with a native scroller at rest', () => {
  // Hero, statement and the projects row are the pinned scenes; the bento, the About
  // photo and the closing name are view-linked.
  assert.match(hero, /<section class="hero s-light" data-scrub="pin">/);
  assert.match(statement, /<section class="statement s-dark" data-scrub="pin" data-nav="dark"/);
  assert.match(projectsFeature, /data-scrub=\{row \? 'pin' : undefined\}/);
  assert.match(bento, /<ul class="bento" data-scrub="view">/);
  assert.match(profile, /<figure class="about-photo reveal" data-scrub="view">/);
  // At rest, on phones and under reduced motion the projects row is a native sideways scroller.
  const viewport = styleRules(css).find((rule) => rule.selector === '.projects-viewport').body;
  assert.match(viewport, /overflow-x: auto;/);
  assert.match(viewport, /scroll-snap-type: x mandatory;/);
  assert.match(css, /@media \(min-width: 761px\) \{\s*html\.motion \.projects \{ height: calc\(100 \* var\(--svh\) \+ var\(--shift\)\); padding-block: 0; \}/);
  // The pin travel follows the number of cards, which comes from the data.
  assert.match(projectsFeature, /style=\{`--n:\$\{cards\.length \+ 1\}`\}/);
  assert.match(css, /--shift: max\(0px, calc\(var\(--n, 8\) \* var\(--cw\)/);
  // The statement lights each word in reading order; the step follows the word count.
  assert.match(statement, /const step = words\.length > 1 \? 86 \/ \(words\.length - 1\) : 0;/);
  assert.match(css, /animation-range: contain calc\(var\(--i\) \* var\(--step, 2\.3%\)\) contain calc\(var\(--i\) \* var\(--step, 2\.3%\) \+ 7%\);/);
  // The /projects/ page uses the same cards in a plain grid, never the pin.
  assert.match(projectsPage, /<ProjectsFeature level=\{1\} layout="grid" \/>/);
  assert.match(projectsFeature, /class:list=\{\[row \? 'projects' : 'projects-page', 's-dark'\]\}/);
});

test('uses responsive modern formats for the hero photo and preloads it', () => {
  assert.match(hero, /<picture>/);
  assert.match(hero, /type="image\/avif" srcset=\{heroSrcset\('avif'\)\} sizes=\{HERO_SIZES\}/);
  assert.match(hero, /type="image\/webp" srcset=\{heroSrcset\('webp'\)\} sizes=\{HERO_SIZES\}/);
  assert.match(hero, /\[640, 1280, 1920, 2560\]\.map\(\(width\) => `\/hero-\$\{width\}\.\$\{format\} \$\{width\}w`\)/);
  for (const width of [640, 1280, 1920, 2560]) {
    for (const format of ['avif', 'webp', 'jpg']) assert.ok(exists(`public/hero-${width}.${format}`), `hero-${width}.${format}`);
  }
  // The photo box is 100vw x 114svh with object-fit: cover and the photo is 3:2, so below a
  // 171:100 screen it is fitted by height: 114 x 1280/852 = 171.3vh wide.
  assert.match(hero, /export const HERO_SIZES = '\(max-aspect-ratio: 171\/100\) 172vh, 100vw';/);
  assert.equal((114 * 1280 / 852).toFixed(1), '171.3');
  assert.match(css, /--box: calc\(114 \* var\(--svh\)\);/);
  assert.match(hero, /src="\/hero-1280\.jpg"\s+srcset=\{heroSrcset\('jpg'\)\}\s+sizes=\{HERO_SIZES\}\s+width="1280"\s+height="852"/);
  assert.match(hero, /loading="eager"/);
  assert.match(hero, /fetchpriority="high"/);
  // LCP: the hero is the only high-priority image, and home preloads the same candidates.
  const highPriority = srcFiles(/\.astro$/).filter((file) => /<img\b[^>]*fetchpriority="high"/s.test(readFileSync(file, 'utf8')));
  assert.deepEqual(highPriority.map((file) => file.split('/src/')[1]), ['components/site/Hero.astro']);
  assert.match(layout, /<link rel="preload" as="image" imagesrcset=\{preloadImage\.srcset\} imagesizes=\{preloadImage\.sizes\} type=\{preloadImage\.type\} fetchpriority="high" \/>/);
  assert.match(home, /preloadImage=\{\{ srcset: heroSrcset\('avif'\), sizes: HERO_SIZES, type: 'image\/avif' \}\}/);
  assert.doesNotMatch(hero + profile, /cover-\d+|field-coach|photo-\d+|placeholder/);
});

test('sizes the About photo to its layout widths and loads it lazily on home', () => {
  // 5 of 11 columns of the 1240px wrap above 900px, the full wrap below.
  assert.match(profile, /const sizes = '\(max-width: 900px\) 92vw, min\(42vw, 530px\)';/);
  for (const width of [640, 960, 1440]) {
    for (const format of ['avif', 'webp', 'jpg']) {
      assert.match(profile, new RegExp(`/about-${width}\\.${format} ${width}w`));
      assert.ok(exists(`public/about-${width}.${format}`));
    }
  }
  assert.match(profile, /width="960"\s+height="1200"/);
  // Below the fold on home (lazy); the first image on /about/ (eager).
  assert.match(profile, /loading=\{level === 1 \? 'eager' : 'lazy'\}/);
  assert.match(css, /\.about-photo \{[^}]*aspect-ratio: 4 \/ 5;/);
  assert.match(projectsFeature, /<img [^>]*loading="lazy" decoding="async" \/>/);
});

test('marks the nav item as the current page only on an exact match', () => {
  const nav = read('src/components/site/SiteNav.astro');
  assert.match(nav, /if \(path === href \|\| path === href\.slice\(0, -1\)\) return 'page';/);
  assert.match(nav, /if \(path\.startsWith\(href\)\) return 'true';/);
  assert.doesNotMatch(nav, /startsWith\(href\) \? 'page'/);
  // The four section links appear in the bar and again in the phone menu, which is a
  // details element so it opens without JavaScript.
  for (const label of ['Writing', 'Projects', 'About', 'Contact']) assert.match(nav, new RegExp(`label: '${label}'`));
  assert.match(nav, /<nav class="nav-links" aria-label="Main">/);
  assert.match(nav, /<details class="nav-menu">\s*<summary>Menu<\/summary>\s*<nav class="nav-sheet" aria-label="Menu">/);
  assert.match(nav, /href="\/power\/" aria-current=\{onPower \? 'page' : undefined\}>Power</);
  assert.match(css, /@media \(max-width: 760px\) \{[\s\S]*?\.nav-links \{ display: none; \}\s*\.nav-menu \{ display: block; \}/);
  // No backdrop-filter: the plate turns nearly opaque instead.
  assert.match(css, /@supports not \(\(backdrop-filter: blur\(1px\)\) or \(-webkit-backdrop-filter: blur\(1px\)\)\)/);
});

test('gives every image alt text and explicit dimensions', () => {
  let count = 0;
  for (const file of srcFiles(/\.astro$/)) {
    for (const img of readFileSync(file, 'utf8').matchAll(/<img\b[^>]*>/gs)) {
      count++;
      assert.match(img[0], /\balt=("[^"]+"|\{[^}]+\})/, `${file}: ${img[0]}`);
      assert.match(img[0], /\bwidth="\d+"/, `${file}: ${img[0]}`);
      assert.match(img[0], /\bheight="\d+"/, `${file}: ${img[0]}`);
    }
  }
  assert.ok(count >= 5);
});

test('builds home from real data: notes, projects, the lede and the race line', () => {
  assert.match(home, /const notes = await getNotes\(\)/);
  assert.match(home, /<NotesBento notes=\{notes\} \/>/);
  assert.match(bento, /const tiles = Astro\.props\.notes\.slice\(0, 6\);/);
  assert.match(bento, /href=\{noteHref\(note\)\}/);
  // The Field Notes count is counted, not typed.
  assert.match(home, /<Facts noteCount=\{notes\.length\} \/>/);
  assert.match(facts, /<span data-count=\{noteCount\}>\{noteCount\}<\/span>/);
  // Every counter already shows its real value in the HTML; the script only plays up to it.
  for (const [, to, shown] of facts.matchAll(/data-count="(\d+)"[^>]*>(\d+)</g)) assert.equal(to, shown);
  // The other facts restate the About copy and the projects data.
  assert.match(profile, /I've coached CrossFit for more than ten years, hold the Level 3 credential/);
  assert.match(profile, /two gyms in Cebu City/);
  assert.match(projectsData, /character builder for levels 1 to 6/);
  // Projects come from the data file, lead first.
  assert.match(projectsFeature, /import \{ atHome, leadProject, projects, type Project \} from '\.\.\/\.\.\/data\/projects';/);
  assert.match(home, /I run two CrossFit gyms in Cebu, serve as Country Manager for CrossFit Philippines, and operate a building materials business\./);
  assert.match(home, /<Statement text=\{lede\} \/>/);

  assert.match(home, /<NextRace \/>/);
  assert.match(nextRaceComponent, /const race = nextRace\(\)/);
  assert.match(nextRaceComponent, /\{race && \(/);
  // No race is typed into the markup (the hero photo's alt text names where it was taken).
  assert.doesNotMatch(home + nextRaceComponent, /HYROX|Singapore|Nov 28|2026-11-28/);
  assert.doesNotMatch(hero, /Next race|Nov 28|2026-11-28/);

  const races = JSON.parse(read('src/data/races.json'));
  assert.deepEqual(races, [{ name: 'HYROX Singapore', date: '2026-11-28', venue: 'Singapore EXPO' }]);
  assert.equal(nextRace(races, '2026-10-12')?.name, 'HYROX Singapore');
  assert.equal(nextRace(races, '2026-11-28')?.name, 'HYROX Singapore');
  assert.equal(nextRace(races, '2026-11-29'), undefined);
  assert.equal(raceDay(races[0]), 'Nov 28');
});

test('removes a stale race line in the browser once the Asia/Manila date is past race day', () => {
  assert.match(nextRaceComponent, /<p class="flash" data-until=\{race\.date\}>/);
  const inline = nextRaceComponent.match(/<script is:inline>([\s\S]*?)<\/script>/)?.[1];
  assert.ok(inline, 'the race line carries a tiny inline script');
  assert.match(inline, /timeZone:'Asia\/Manila'/);
  // The date comes from formatToParts, not from a locale's string format.
  assert.match(inline, /formatToParts/);
  assert.doesNotMatch(inline, /en-CA/);

  const run = (isoNow) => {
    let removed = false;
    const flash = { dataset: { until: '2026-11-28' }, remove: () => { removed = true; } };
    const RealDate = Date;
    const FakeDate = class extends RealDate { constructor(...args) { super(...(args.length ? args : [isoNow])); } };
    new Function('document', 'Date', inline)({ currentScript: { previousElementSibling: flash } }, FakeDate);
    return removed;
  };
  assert.equal(run('2026-10-12T04:00:00Z'), false);
  assert.equal(run('2026-11-28T15:59:00Z'), false, 'still race day in Manila (23:59)');
  assert.equal(run('2026-11-28T16:00:00Z'), true, 'Nov 29 00:00 in Manila');
});

test('does not describe Ac as an operator anywhere a visitor reads', () => {
  const files = [...srcFiles(/\.(astro|ts)$/), ...srcFiles(/src\/content\/.*\.mdx?$/)];
  for (const file of files) {
    // Identifiers such as operatorState in the Power data wiring, and code comments, are not copy.
    const text = readFileSync(file, 'utf8')
      .replace(/^\s*\/\/.*$/gm, '')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/\b\w*[oO]perator(State|Summary)\w*|MAP_OPERATOR\w*/g, '');
    assert.doesNotMatch(text, /\boperators?\b/i, file);
  }
});

test('filters Field Notes by label without JavaScript', () => {
  assert.doesNotMatch(notes, /<script/);
  for (const id of ['f-all', 'f-training', 'f-building', 'f-operating']) assert.match(notes, new RegExp(`id: '${id}'`));
  assert.match(notes, /type="radio" name="label"/);
  assert.match(notes, /<NoteList notes=\{notes\} labelled level=\{2\} \/>/);
  // A count would be wrong under a filter, and the filter has no JS to update it.
  assert.match(notes, /<p class="filter-note meta">Newest first\.<\/p>/);
  assert.match(noteList, /data-label=\{labelled \? note\.data\.label : undefined\}/);
  for (const label of ['Training', 'Building', 'Operating']) {
    assert.match(css, new RegExp(`\\.archive:has\\(#f-${label.toLowerCase()}:checked\\) \\.note-item:not\\(\\[data-label='${label}'\\]\\)`));
  }
  // Without :has() support the filter is hidden and every note stays listed.
  assert.match(css, /\.filter \{ display: none;/);
  assert.match(css, /@supports selector\(:has\(\*\)\) \{\s*\.filter \{ display: block; \}/);
  // Selected is ink on paper against the soft unselected chip: a lightness change, not
  // hue alone. The weight does not change, so selecting a chip does not change its width.
  const selected = css.match(/\.filter input:checked \+ label \{([^}]*)\}/)[1];
  assert.match(selected, /background: var\(--ink\);/);
  assert.match(selected, /color: var\(--white\);/);
  assert.doesNotMatch(selected, /font-weight/);
  const hover = css.match(/\.filter label:hover \{([^}]*)\}/)[1];
  assert.doesNotMatch(hover, /box-shadow|font-weight/);
});

test('keeps Field Notes canonical and redirects the concept /writing/ paths', () => {
  assert.ok(exists('src/pages/field-notes/[slug].astro'));
  assert.match(post, /<LikeButton slug=\{slug\} \/>/);
  assert.match(post, /More Field Notes/);
  // Related notes sit after the post's <article>, not inside it, and headings do not skip a level.
  assert.ok(post.indexOf('</article>') < post.indexOf('More Field Notes'), 'More Field Notes after the article');
  assert.match(css, /@media print \{\s*html\.anim \.reveal \{ opacity: 1; translate: none; \}/);
  assert.match(post, /Back to all Field Notes/);
  assert.match(css, /\.field-note-image/);
  // Lists inside a post get their markers back from the global reset.
  assert.match(css, /\.article-body ul \{ padding-left: 1\.2em; list-style: disc; \}/);
  const redirects = read('public/_redirects');
  assert.match(redirects, /^\/writing\/ \/field-notes\/ 301$/m);
  assert.match(redirects, /^\/writing\/:slug\/ \/field-notes\/:slug\/ 301$/m);
});

test('removes decorative terminal pills, gradient headings, and static card grids', () => {
  assert.doesNotMatch(home + notes + links, /command-line|gradient-title|gword/);
  assert.doesNotMatch(home, /card-grid/);
  assert.doesNotMatch(projectsPage + projectsFeature, /card-grid|card--link/);
  // One gradient on the whole site: the neutral scrim behind the hero name line.
  const gradients = styleRules(css).filter((rule) => /gradient\(/.test(rule.body)).map((rule) => rule.selector);
  assert.deepEqual([...new Set(gradients)].sort(), ['.coach__form select', 'html.motion .hero-media::after']);
  assert.doesNotMatch(css, /box-shadow|text-shadow|drop-shadow/);
});

test('uses honest evidence-led projects and only verified public destinations', () => {
  const projectSources = projectsPage + projectsFeature + projectsData;
  assert.doesNotMatch(projectSources, /dark theme|Claude Statusbar|Agents \u{B7} TypeScript|Discuss a project|Project%20Inquiry|pricing|book a call/iu);
  assert.match(projectsData, /status:/);
  assert.match(projectsData, /summary:/);
  const githubLinks = [...projectSources.matchAll(/https:\/\/github\.com\/[^'"\s]+/g)].map((match) => match[0]);
  assert.deepEqual(githubLinks, ['https://github.com/albertchristianco-sudo/accoworks-dev']);
  // Private, internal and local work stays unlinked.
  for (const name of ['Cortex Orchestrator', 'Life Dashboard', 'Flame & Finish systems', 'Gym programming automation']) {
    const entry = projectsData.slice(projectsData.indexOf(`name: '${name}'`)).split('},')[0];
    assert.doesNotMatch(entry, /link:/, `${name} must not be linked`);
  }
});

test('keeps the reaction control honest and announced with or without JavaScript', () => {
  const likeButton = read('src/components/LikeButton.astro');
  assert.match(likeButton, /<div class="like"[^>]*hidden/);
  assert.match(likeButton, /role="status" aria-live="polite"/);
  assert.match(likeButton, /data-like-status/);
  assert.match(likeButton, /aria-busy/);
  assert.match(css, /\.like\[hidden\] \{ display: none; \}/);
  assert.match(css, /\.like__btn\.is-liked \{ background: var\(--blue\); color: var\(--white\); \}/);
});

test('keeps public service paths focused on coaching and uses semantic link-group headings', () => {
  assert.doesNotMatch(links, /AI solutions|Business systems|tools & automation for your business/i);
  assert.match(links, /Coaching/);
  assert.match(links, /<h2 class="group-label"/);
  assert.doesNotMatch(links, /<p class="group-label"/);
  assert.equal(links.match(/<h1\b/g)?.length, 1);
});

test('keeps the Power pages wired to their data and behaviour', () => {
  // The restyle must not cut the tool off from its sources or its script hooks.
  assert.match(power, /import \{ FRANCHISE, fold \} from '\.\.\/scripts\/franchise\.mjs';/);
  assert.match(power, /<datalist id="barangays">/);
  for (const hook of ['data-form', 'data-search', 'data-check', 'data-locate', 'data-verdict', 'data-verdict-head', 'data-answer-announcement', 'data-evidence', 'data-fyi-panel', 'data-browse', 'data-toolbar', 'data-chips', 'data-fortnight', 'data-feed', 'data-empty', 'data-updated']) {
    assert.match(power, new RegExp(`\\b${hook}\\b`), hook);
  }
  for (const endpoint of ['/api/outages', '/api/fyi']) assert.ok(power.includes(endpoint), endpoint);
  assert.equal(power.match(/<h1\b/g)?.length, 1);
  assert.match(power, /<h1 id="outage-title"[^>]*>Will I have a power interruption in my area\?<\/h1>/);
  for (const hook of ['data-form', 'data-token', 'data-source', 'data-text', 'data-quick', 'data-submit', 'data-replace', 'data-clear', 'data-status', 'data-result', 'data-list', 'data-ingest']) {
    assert.match(powerUpdate, new RegExp(`\\b${hook}\\b`), hook);
  }
});

test('restyles the Character Forge without touching its engine', () => {
  // tests/character-forge.test.mjs loads the same two script blocks and checks their output.
  assert.equal(forge.match(/<script>/g).length, 2);
  assert.equal(forge.match(/<script\b/g).length, 2, 'no new script tag');
  assert.match(forge, /font-family:\s*"Inter Variable"/);
  assert.match(forge, /url\("fonts\/inter-latin-opsz-normal\.woff2"\)/);
  assert.ok(exists('public/ravenloft-forge/fonts/inter-latin-opsz-normal.woff2'));
  for (const hex of ['#F5F5F7', '#111113', '#0B62E4']) assert.ok(forge.toUpperCase().includes(hex.toUpperCase()), hex);
  assert.match(forge, /@media print/);
  assert.match(forge, /id="print-header"/);
});

test('puts the unlisted coaching page on the site layout and keeps its intake contract', () => {
  assert.match(coaching, /import SiteLayout from '\.\.\/layouts\/SiteLayout\.astro'/);
  // No page styles; the one inline rule hides the form when JavaScript is off.
  assert.doesNotMatch(coaching.replace(/<noscript>[\s\S]*?<\/noscript>/, ''), /BaseLayout|global\.css|<style/);
  // Still out of search results: the robots meta tag and the edge header.
  assert.match(coaching, /<SiteLayout\s+noindex\b/);
  const headers = read('public/_headers');
  assert.match(headers, /^\/coaching\/\*\n  X-Robots-Tag: noindex, nofollow$/m);
  assert.match(headers, /^\/coaching\n  X-Robots-Tag: noindex, nofollow$/m);
  assert.equal(coaching.match(/<h1\b/g)?.length, 1, 'exactly one h1');
  // The intake form contract read by functions/api/coaching.js.
  assert.match(coaching, /<form class="[^"]*" id="intake-form" novalidate>/);
  for (const [id, name, tag] of [['in-name', 'name', 'input'], ['in-email', 'email', 'input'], ['in-experience', 'experience', 'select'], ['in-training', 'training', 'textarea'], ['in-goal', 'goal', 'textarea'], ['in-why', 'why', 'textarea'], ['in-company', 'company', 'input']]) {
    assert.match(coaching, new RegExp(`<${tag} id="${id}" name="${name}"`), name);
  }
  for (const name of ['name', 'email']) assert.match(coaching, new RegExp(`name="${name}"[^>]*required maxlength="200"`), name);
  for (const name of ['training', 'goal']) assert.match(coaching, new RegExp(`name="${name}" required maxlength="2000"`), name);
  assert.match(coaching, /name="why" maxlength="2000"/);
  assert.match(coaching, /<div class="field visually-hidden" aria-hidden="true">[\s\S]*?name="company" type="text" tabindex="-1" autocomplete="off"/);
  assert.match(css, /\.vh, \.visually-hidden \{/);
  assert.match(coaching, /fetch\('\/api\/coaching', \{\s*method: 'POST'/);
  assert.match(coaching, /data-status role="status" aria-live="polite"/);
  assert.match(coaching, /data-done hidden tabindex="-1"/);
  assert.match(css, /\.coach__form\[hidden\], \.coach__done\[hidden\] \{ display: none; \}/);
  // Without JavaScript the form cannot send, so the page says where to email.
  assert.match(coaching, /<noscript>[\s\S]*?mailto:ac@accoworks\.dev[\s\S]*?<\/noscript>/);
  // And the form is hidden there, so a no-JS submit cannot GET personal data into the URL.
  assert.match(coaching, /<noscript>\s*<style is:inline>\.coach__form\{display:none\}<\/style>/);
  // The done box is a named region that takes focus; it has no entrance, so it is never hidden.
  assert.match(coaching, /data-done hidden tabindex="-1" role="region" aria-labelledby="coach-done-title"/);
  assert.match(coaching, /id="coach-done-title">Received</);
  assert.doesNotMatch(coaching.match(/<div class="[^"]*coach__done[^"]*"/)[0], /\breveal\b/);
  // A server error (bad email, rate limit) is shown when present.
  assert.match(coaching, /\(await response\.json\(\)\.catch\(\(\) => null\)\)\?\.error/);
  // Either one is enough: training on their own, or the equipment.
  assert.match(coaching, /people who can train on their own, or who have the equipment they need/);
  // The real terms, written plainly: no approximation glyph, no back arrow.
  assert.match(coaching, /\$150 USD per month/);
  assert.match(coaching, /About \u{20B1}9,300 per month/u);
  assert.match(coaching, /3-month commitment/);
  assert.match(coaching, /1 slot open/);
  assert.match(coaching, /I read every submission myself/);
  assert.match(coaching, /reply within 48 hours/);
  assert.doesNotMatch(coaching, /\u{2248}|&larr;|&rarr;|One athlete/u);
});

test('does not animate layout properties', () => {
  for (const source of [css, power, powerUpdate]) {
    assert.doesNotMatch(source, /transition:[^;]*(padding|margin|width|height|top|left)/);
  }
});

test('defines coarse-pointer touch targets at 44px or larger', () => {
  assert.match(css, /@media\s*\(pointer:\s*coarse\)/);
  assert.match(css, /min-height:\s*44px/);
  // Buttons are 44px by default; the nav items grow to it on touch screens.
  assert.match(css, /\.btn \{[^}]*min-height: 44px;/);
  assert.match(css, /@media \(pointer: coarse\) \{\s*\.nav-links a, \.nav-menu summary, \.nav-action \{ min-height: 44px; \}/);
});

test('adds no em dashes, en dashes, arrows, or middle dots to site files', () => {
  // The Power tool's script predates this rule (its runtime strings are covered by
  // tests/power-view.test.mjs), so only its markup and styles are checked here.
  const beforeScript = (source) => source.slice(0, source.indexOf('\n<script>'));
  const files = ['src/pages', 'src/components', 'src/layouts', 'src/styles', 'src/data', 'src/lib']
    .flatMap((dir) => walk(new URL(dir, root).pathname))
    .concat([new URL('src/scripts/site-motion.js', root).pathname, new URL('src/scripts/next-race.mjs', root).pathname]);
  assert.ok(files.length > 10);
  for (const file of files) {
    const source = readFileSync(file, 'utf8');
    const text = /src\/pages\/power(\.astro|\/update\.astro)$/.test(file) ? beforeScript(source) : source;
    // en dash, em dash, arrows block, right guillemet, middle dot
    assert.doesNotMatch(text, /[\u{2013}\u{2014}\u{2190}-\u{21FF}\u{BB}\u{B7}]/u, file);
  }
  // The Forge's static copy follows the same rule (its engine strings are not copy we edit here).
  const forgeStatic = forge.slice(forge.indexOf('<body>'), forge.indexOf('<script>'));
  assert.doesNotMatch(forgeStatic, /[\u{2013}\u{2014}\u{2190}-\u{21FF}\u{BB}\u{B7}]|&middot;|&mdash;|&ndash;|&rarr;/u);
});

test('gates production deployment on tests and Astro diagnostics', () => {
  const workflow = read('.github/workflows/deploy.yml');
  assert.match(workflow, /run: npm test/);
  assert.match(workflow, /run: npx astro check/);
  assert.ok(workflow.indexOf('run: npm test') < workflow.indexOf('wrangler pages deploy'));
  assert.ok(workflow.indexOf('run: npx astro check') < workflow.indexOf('wrangler pages deploy'));
});

test('keeps the browser layout check and its documentation', () => {
  // The rendered check of the hero, nav and overflow (needs Chrome, so not in npm test).
  assert.equal(pkg.scripts['check:cover'], 'node scripts/check-cover-layout.mjs dist');
  assert.ok(exists('scripts/check-cover-layout.mjs'));
  assert.match(read('AGENTS.md'), /npm run check:cover/);
  assert.match(read('AGENTS.md'), /SiteLayout\.astro/);
});

test('keeps wide content inside the viewport', () => {
  // The facts numerals and the closing name are sized off their column, and their
  // sections clip, so a wide glyph can never add a sideways scrollbar.
  assert.match(css, /\.facts \{ padding-block: var\(--section\); overflow: hidden; overflow: clip; \}/);
  assert.match(css, /\.contact \{ padding-top: var\(--section\); overflow: hidden; overflow: clip; \}/);
  assert.match(css, /\.facts-grid \{\s*container-type: inline-size;/);
  assert.match(css, /\.closing \{\s*container-type: inline-size;/);
  // Long words in a post and long handles on /links/ wrap.
  assert.match(css, /\.article-body \{[^}]*overflow-wrap: break-word;/);
  assert.match(css, /\.links-sub \{ overflow-wrap: anywhere; \}/);
});
