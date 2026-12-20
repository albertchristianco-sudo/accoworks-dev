// Home only: Anime.js v5 trial. Everything here is an enhancement on a page that is complete
// and static without it. Nothing is ever hidden before it animates.
//   1. hero copy settles up a few pixels on load, staggered, always fully opaque
//      (skipped when the script arrives late or the page opens scrolled)
//   2. the projects heading and cards rise in once when the section scrolls into view
//      (they carry no `.reveal`, so site-motion.js never touches them)
//   3. a press on the hero button
// Only transform and opacity change. Reduced motion, before or during the visit, gets the static
// page: every animation is stopped and its inline styles removed.
import { animate } from 'animejs/animation';
import { onScroll } from 'animejs/events';
import { remove, stagger } from 'animejs/utils';

const mq = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
let reduced = !mq || mq.matches;

const all = (selector) => Array.from(document.querySelectorAll(selector));
const heroParts = all('.hero-glow-copy > *, .hero-glow-stats .hero-stat');
const projects = document.querySelector('.projects');
const projectParts = projects ? all('.projects .projects-head > *, .projects .pcard') : [];
const cta = document.querySelector('.hero-cta');

const touched = new Set();
const observers = [];
const ease = 'out(4)';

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

// 1. Hero entrance: translate only, so the copy is readable from first paint
function heroEntrance() {
  if (!heroParts.length) return;
  // late script or a restored scroll position: the page is already in use, leave it alone
  if (performance.now() > 1500 || window.scrollY > 0) return;
  heroParts.forEach((el) => touched.add(el));
  animate(heroParts, {
    translateY: [9, 0],
    duration: 500,
    delay: stagger(45),
    ease,
    onComplete: () => settle(heroParts),
  });
}

// 2. Projects heading and cards, once, as the section comes into view.
// Nothing is pre-hidden: the dip in opacity only starts inside onEnter.
function projectsReveal() {
  if (!projects || !projectParts.length) return;
  // already on screen (restored scroll, short viewport): no reveal
  if (projects.getBoundingClientRect().top < window.innerHeight) return;
  const observer = onScroll({
    target: projects,
    enter: 'bottom-=12% top',
    repeat: false,
    onEnter: () => {
      if (reduced || projects.contains(document.activeElement)) return;
      projectParts.forEach((el) => touched.add(el));
      animate(projectParts, {
        opacity: [0.35, 1],
        translateY: [14, 0],
        duration: 550,
        delay: stagger(50),
        ease,
        onComplete: () => settle(projectParts),
      });
    },
  });
  observers.push(observer);
  // keyboard focus must never land on something mid-animation
  projects.addEventListener('focusin', () => settle(projectParts));
}

// 3. Hero button press: a small give on press, a settle on release
function ctaPress() {
  if (!cta) return;
  const to = (scale, duration, easing) => {
    if (reduced) return;
    touched.add(cta);
    animate(cta, { scale, duration, ease: easing, onComplete: () => scale === 1 && settle([cta]) });
  };
  cta.addEventListener('pointerdown', () => to(0.96, 120, 'out(2)'));
  ['pointerup', 'pointerleave', 'pointercancel'].forEach((type) =>
    cta.addEventListener(type, () => touched.has(cta) && to(1, 520, 'outBack(2.2)')),
  );
}

if (!reduced) {
  heroEntrance();
  projectsReveal();
  ctaPress();
  mq?.addEventListener?.('change', (event) => {
    if (!event.matches) return;
    reduced = true;
    settleAll();
  });
}
