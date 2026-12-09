// Site motion. Everything here is an enhancement: with this file missing every page is
// complete and static.
//   1. section entrances (IntersectionObserver)
//   2. nav: dark theme over black sections, close the phone menu, compact state for the fallback
//   3. scrub fallback for browsers without CSS scroll-driven animations
//   4. fact counters, run once
//   5. keyboard focus inside pinned scenes
// Under reduced motion only the nav theme and the menu closing run.
const root = document.documentElement;
const reduce = !window.matchMedia || matchMedia('(prefers-reduced-motion: reduce)').matches;
const sda = root.classList.contains('sda');
const hasIO = 'IntersectionObserver' in window;

const all = (selector, scope = document) => Array.from(scope.querySelectorAll(selector));
const clamp01 = (n) => (n < 0 ? 0 : n > 1 ? 1 : n);

// 1. Entrances. The hidden start state only exists once `anim` is set here.
const reveals = all('.reveal');
if (!reduce && hasIO && reveals.length) {
  root.classList.add('anim');
  const revealIO = new IntersectionObserver(
    (entries) => {
      entries.forEach((entry) => {
        if (!entry.isIntersecting) return;
        entry.target.classList.add('is-in');
        revealIO.unobserve(entry.target);
      });
    },
    { rootMargin: '0px 0px -8% 0px', threshold: 0.08 },
  );
  reveals.forEach((el) => revealIO.observe(el));
}

// 2. Nav
const darkSections = all('[data-nav="dark"]');
function navTheme() {
  const line = 44;
  let dark = false;
  for (const section of darkSections) {
    const r = section.getBoundingClientRect();
    if (r.top <= line && r.bottom > line) {
      dark = true;
      break;
    }
  }
  root.classList.toggle('nav-dark', dark);
}

const menu = document.querySelector('.nav-menu');
if (menu) {
  menu.addEventListener('click', (event) => {
    if (event.target.closest('.nav-sheet a')) menu.open = false;
  });
  document.addEventListener('click', (event) => {
    if (menu.open && !menu.contains(event.target)) menu.open = false;
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && menu.open) {
      menu.open = false;
      menu.querySelector('summary').focus();
    }
  });
}

// 3. Scrub fallback: one rAF-throttled scroll handler writing --p and --v.
const scrub = !reduce && !sda;
let pins = [];
let views = [];
let progress = null;
if (scrub) {
  root.classList.add('motion', 'scrub');
  pins = all('[data-scrub="pin"]');
  views = all('[data-scrub="view"]');
  progress = document.querySelector('.progress');
}
const last = {};
function put(el, name, value, key) {
  const v = Math.round(value * 1000) / 1000;
  if (last[key] === v) return;
  last[key] = v;
  el.style.setProperty(name, v);
}
function scrubFrame() {
  const vh = window.innerHeight;
  const rects = pins.map((el) => el.getBoundingClientRect());
  const vrects = views.map((el) => el.getBoundingClientRect());
  rects.forEach((r, i) => {
    const travel = r.height - vh;
    put(pins[i], '--p', travel > 1 ? clamp01(-r.top / travel) : 1, `p${i}`);
    // distance scrolled past the end of the pin, in px and as a share of the screen
    const past = travel > 1 ? Math.min(vh, Math.max(0, vh - r.bottom)) : 0;
    put(pins[i], '--x', past, `x${i}`);
    put(pins[i], '--xo', past / vh, `xo${i}`);
  });
  vrects.forEach((r, i) => {
    put(views[i], '--v', clamp01((vh - r.top) / (vh + r.height)), `v${i}`);
    put(views[i], '--e', clamp01((vh - r.top) / Math.max(1, r.height)), `e${i}`);
  });
  if (progress) {
    // reading progress on a Field Note, where scroll-driven CSS cannot draw it
    const room = document.documentElement.scrollHeight - vh;
    // a page that cannot scroll draws no bar, like the scroll-driven version
    put(progress, '--read', room > 0 ? clamp01(window.scrollY / room) : 0, 'read');
  }
  root.classList.toggle('is-scrolled', window.scrollY > 70);
}

let ticking = false;
function onScroll() {
  if (ticking) return;
  ticking = true;
  window.requestAnimationFrame(() => {
    ticking = false;
    navTheme();
    if (scrub) scrubFrame();
  });
}
window.addEventListener('scroll', onScroll, { passive: true });
window.addEventListener('resize', onScroll, { passive: true });
// images and fonts change the page height after this runs
window.addEventListener('load', onScroll);
navTheme();
if (scrub) scrubFrame();

// 4. Counters: the real number is already in the HTML, this only plays up to it once.
const counters = all('[data-count]');
function runCount(el) {
  const to = Number(el.getAttribute('data-count'));
  const from = Number(el.getAttribute('data-from') || 0);
  let start = null;
  const duration = 900 + Math.min(600, (to - from) * 45);
  function step(now) {
    if (start === null) start = now;
    const t = clamp01((now - start) / duration);
    const eased = 1 - Math.pow(1 - t, 3);
    el.textContent = String(Math.round(from + (to - from) * eased));
    if (t < 1) window.requestAnimationFrame(step);
    else el.textContent = String(to);
  }
  el.textContent = String(from);
  window.requestAnimationFrame(step);
}
if (!reduce && hasIO && counters.length) {
  const countIO = new IntersectionObserver(
    (entries) => {
      entries.forEach((entry) => {
        if (!entry.isIntersecting) return;
        countIO.unobserve(entry.target);
        runCount(entry.target);
      });
    },
    { threshold: 0.6 },
  );
  counters.forEach((el) => countIO.observe(el));
}

// 5. Keyboard focus inside pinned scenes: bring the page to where the target is on screen.
// Only keyboard focus moves the page: a click, or focus coming back with the window, does not.
const byKeyboard = (el) => {
  try {
    return el.matches(':focus-visible');
  } catch (e) {
    return true;
  }
};
if (root.classList.contains('motion')) {
  const hero = document.querySelector('.hero[data-scrub="pin"]');
  if (hero) {
    hero.addEventListener('focusin', (event) => {
      if (!event.target.closest('.hero-copy') || !byKeyboard(event.target)) return;
      const end = hero.offsetTop + hero.offsetHeight - window.innerHeight;
      // the links finish fading in at the very end of the pin, so anything short of it is too early
      if (Math.abs(window.scrollY - end) > 1) window.scrollTo({ top: end, behavior: 'instant' });
    });
  }
  const projects = document.querySelector('.projects');
  const track = document.querySelector('.projects-track');
  if (projects && track) {
    projects.addEventListener('focusin', (event) => {
      const card = event.target.closest('.pcard');
      if (!card || !byKeyboard(event.target) || window.matchMedia('(max-width: 760px)').matches) return;
      const travel = projects.offsetHeight - window.innerHeight;
      const maxShift = Math.max(1, track.offsetWidth - document.documentElement.clientWidth);
      const wanted = card.offsetLeft - track.offsetLeft - parseFloat(getComputedStyle(track).paddingLeft || 0);
      if (travel <= 0) return;
      window.scrollTo({ top: projects.offsetTop + travel * clamp01(wanted / maxShift), behavior: 'instant' });
    });
  }
}
