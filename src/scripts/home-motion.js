// Home only: Anime.js v5 trial. Everything here is an enhancement on a page that is complete
// and static without it. Nothing is ever hidden before it animates.
//   1. hero copy settles up a few pixels on load, staggered, always fully opaque
//      (skipped when the script arrives late or the page opens or is restored scrolled)
//   2. the projects heading and cards rise in once, as the cards actually enter the viewport
//      from below (they carry no `.reveal`, so site-motion.js never touches them)
//   3. the hero's secondary link nudges right on mouse hover or keyboard focus
// The hero button keeps its CSS press (`.btn:active`); nothing here scales it.
// Only transform and opacity change. Reduced motion, before or during the visit, gets the static
// page: every animation is stopped and its inline styles removed.
import { animate } from 'animejs/animation';
import { onScroll } from 'animejs/events';
import { remove, stagger } from 'animejs/utils';

const mq = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
const narrow = window.matchMedia ? window.matchMedia('(max-width: 760px)') : null;
let reduced = !mq || mq.matches;

const all = (selector) => Array.from(document.querySelectorAll(selector));
const heroParts = all('.hero-glow-copy > *, .hero-glow-stats .hero-stat');
const projects = document.querySelector('.projects');
const projectParts = projects ? all('.projects .projects-head > *, .projects .pcard') : [];
const secondary = document.querySelector('.hero-secondary');

const touched = new Set();
const observers = [];
const ease = 'out(4)';
// small offsets: phones get no more than 7px so nothing clips or leaves the viewport
const rise = (desktop, phone) => (narrow && narrow.matches ? phone : desktop);

// Put an element back to its stylesheet state: stop its animations, drop the inline styles.
function settle(targets) {
  targets.forEach((el) => {
    if (!touched.has(el)) return;
    remove(el);
    el.style.removeProperty('opacity');
    el.style.removeProperty('transform');
    touched.delete(el);
  });
}

function settleAll() {
  observers.splice(0).forEach((observer) => observer.revert());
  settle(Array.from(touched));
}

// Run after the browser has had its chance to restore a scroll position.
function afterLoad(fn) {
  const run = () => requestAnimationFrame(() => requestAnimationFrame(fn));
  if (document.readyState === 'complete') run();
  else window.addEventListener('load', run, { once: true });
}

// 1. Hero entrance: translate only, so the copy is readable from first paint
function heroEntrance() {
  if (!heroParts.length) return;
  // late script or a restored scroll position: the page is already in use, leave it alone
  if (performance.now() > 1500 || window.scrollY > 0) return;
  heroParts.forEach((el) => touched.add(el));
  animate(heroParts, {
    translateY: [rise(6, 4), 0],
    duration: 500,
    delay: stagger(45),
    ease,
    onComplete: () => settle(heroParts),
  });
  // scroll restored after we started: stop at once
  afterLoad(() => window.scrollY > 0 && settle(heroParts));
}

// 2. Projects heading and cards, once, as the cards actually enter the viewport from below.
// Nothing is pre-hidden: the dip in opacity only starts inside onEnter.
function projectsReveal() {
  if (!projects || !projectParts.length) return;
  // the card row, not the section: its padding would fire the reveal before any card shows
  const track = projects.querySelector('.projects-track, .projects-grid') || projects;
  // decided after load so a restored scroll position is known; already on screen or above
  // it (restored scroll, short viewport): no reveal
  if (track.getBoundingClientRect().top < window.innerHeight) return;
  let done = false;
  const observer = onScroll({
    target: track,
    // the cards' top edge 10% up into the viewport
    enter: 'bottom-=10% top',
    repeat: false,
    onEnter: (self) => {
      // one shot, whatever the direction or progress: scrolling back never replays it
      if (done) return;
      done = true;
      // stop observing once this scroll event has been handled
      queueMicrotask(() => {
        self.revert();
        const i = observers.indexOf(self);
        if (i > -1) observers.splice(i, 1);
      });
      // only rising in from the bottom edge counts; a row passed from above stays static
      if (self.backward) return;
      if (reduced || projects.contains(document.activeElement)) return;
      // anything already in the top half of the viewport stays as it is
      const entering = projectParts.filter(
        (el) => el.getBoundingClientRect().top >= window.innerHeight * 0.5,
      );
      if (!entering.length) return;
      entering.forEach((el) => touched.add(el));
      animate(entering, {
        opacity: [0.35, 1],
        translateY: [rise(14, 7), 0],
        duration: 550,
        delay: stagger(50),
        ease,
        onComplete: () => settle(entering),
      });
    },
  });
  observers.push(observer);
  // keyboard focus must never land on something mid-animation
  projects.addEventListener('focusin', () => settle(projectParts));
}

// 3. Secondary hero link: a small nudge on mouse hover or keyboard focus, back on leave/blur.
// Mouse only (no touch or pen hover), and no press effect, so right clicks do nothing extra.
function secondaryNudge() {
  if (!secondary) return;
  const to = (x, duration) => {
    if (reduced) return;
    touched.add(secondary);
    animate(secondary, {
      translateX: x,
      duration,
      ease: 'out(3)',
      onComplete: () => x === 0 && settle([secondary]),
    });
  };
  secondary.addEventListener('pointerenter', (e) => e.pointerType === 'mouse' && to(4, 260));
  secondary.addEventListener('pointerleave', (e) => e.pointerType === 'mouse' && touched.has(secondary) && to(0, 320));
  secondary.addEventListener('focus', () => secondary.matches(':focus-visible') && to(4, 260));
  secondary.addEventListener('blur', () => touched.has(secondary) && to(0, 320));
}

if (!reduced) {
  heroEntrance();
  afterLoad(projectsReveal);
  secondaryNudge();
  mq?.addEventListener?.('change', (event) => {
    if (!event.matches) return;
    reduced = true;
    settleAll();
  });
}
