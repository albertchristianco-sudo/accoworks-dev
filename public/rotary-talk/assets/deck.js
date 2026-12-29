/* Rotary talk deck engine. Anime.js is bundled beside this file. */
(() => {
'use strict';
const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
const W = 1920, H = 1080;
const stage = $('#stage'), slides = $$('.slide'), notes = window.DECK_NOTES || [];
const calm = matchMedia('(prefers-reduced-motion: reduce)');
let reduced = calm.matches;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const smooth = t => t * t * (3 - 2 * t);
let cur = -1, step = 0, scale = 1;
const stepsOf = i => +slides[i].dataset.steps || 0;

/* ---------- built-up markup ---------- */
// Department cards enter by row, with each column starting two beats later.
$$('.s-solo .col p').forEach(card => {
  const column = Number(card.parentElement.style.getPropertyValue('--c'));
  const row = Number(card.style.getPropertyValue('--n'));
  card.style.setProperty('--i', 4 + column * 2 + row);
});
$('.roll').innerHTML = '<i></i>'.repeat(16);
{ // January 2027 starts on a Friday
  let h = '<i></i>'.repeat(5);
  for (let d = 1; d <= 31; d++) {
    const dow = (4 + d) % 7, wk = dow === 0 || dow === 6 || d === 1;
    h += `<i class="${wk ? 'wk' : ''}${d === 21 ? ' pick' : ''}" style="--k:${d}"><span>${d}</span>${wk ? '' : '<small class="p-no">Full</small>'}${d === 21 ? '<small class="p-yes">Open</small>' : ''}</i>`;
  }
  $('.days').innerHTML = h;
}
$('.rest').innerHTML = Array.from({ length: 20 }, (_, k) => `<i style="--k:${k}"></i>`).join('');
$('.mor').innerHTML = ['S', 'A'].map(c => Array.from({ length: 8 }, (_, n) => `<i class="${c}" style="--n:${n};--sg:${n % 2 ? 1 : -1}">${c}</i>`).join('')).join('');
{ // the morning pile
  const N = [['Gmail', '12 unread messages'], ['CrossFit Subtero', 'Is the 7am class full?'], ['Flame & Finish', 'New quote request'], ['Messenger', 'Hi, how much po?'], ['Reminder', 'Call the supplier back'], ['Viber', '38 new in Coaches'],
    ['Flame & Finish', 'Invoice needs approval'], ['Calendar', 'Meeting moved to 3pm'], ['Gmail', 'Statement is ready'], ['Instagram', '9 new comments'], ['CrossFit Subtero', 'Pause my membership?'], ['Supplier', 'Shipment date update'],
    ['Reminder', 'Renew gym permits'], ['Messenger', 'Do you have oak panels?'], ['Viber', 'Sir, good morning po'], ['Gmail', 'Re: Re: Fwd: delivery'], ['Calendar', 'Three events today'], ['Flame & Finish', 'Release request waiting']];
  $('.noise').innerHTML = N.map(([a, b], k) => {
    const c = k % 3, r = Math.floor(k / 3);
    const x = 640 + c * 360 + ((k * 67) % 70) - 20, y = 262 + r * 116 + ((k * 41) % 46) - 8;
    return `<p style="--k:${k};--x:${x}px;--y:${y}px;--ty:${330 + (k % 3) * 232}px;--ro:${(((k * 37) % 13) - 6) * .8}deg"><b>${a.replace('&', '&amp;')}</b><span>${b}</span></p>`;
  }).join('');
}
$$('.fly li').forEach((li, n) => { // where each grocery lands in the cart
  const c = n % 3, r = Math.floor(n / 3), cw = (762 - 40) / 3;
  li.style.setProperty('--fx', `${1004 + c * (cw + 20) + 26 - 268}px`);
  li.style.setProperty('--fy', `${372 + 132 + r * 168 + 30 - (494 + n * 88)}px`);
  li.style.setProperty('--fs', n === 2 ? '.72' : '.84');
});

/* ---------- the gold line: one stroke that reshapes itself from slide to slide ---------- */
const Thread = (() => {
  const cv = $('#thread'), cx = cv.getContext('2d'), N = 260, DUR = 510, LAG = 130;
  const probe = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  const cache = new Map();
  let from = null, to = null, now = new Float32Array(N * 2), t0 = 0, raf = 0, dir = 1, wF = 7, wT = 7, w = 7, pulse = false, k = 1;
  const sample = d => {
    if (cache.has(d)) return cache.get(d);
    probe.setAttribute('d', d);
    const L = probe.getTotalLength(), a = new Float32Array(N * 2);
    for (let i = 0; i < N; i++) { const p = probe.getPointAtLength(L * i / (N - 1)); a[i * 2] = p.x; a[i * 2 + 1] = p.y; }
    cache.set(d, a); return a;
  };
  const ease = t => t >= 1 ? 1 : 1 - Math.pow(1 - t, 4) * Math.cos(t * 5.2);
  const draw = t => {
    cx.setTransform(k, 0, 0, k, 0, 0); cx.clearRect(0, 0, W, H);
    cx.lineWidth = w; cx.lineCap = 'round'; cx.lineJoin = 'round';
    cx.strokeStyle = stage.classList.contains('dark') ? '#E3AE4A' : '#C8912B';
    cx.beginPath(); cx.moveTo(now[0], now[1]);
    for (let i = 1; i < N; i++) cx.lineTo(now[i * 2], now[i * 2 + 1]);
    cx.stroke();
    if (pulse && !reduced) {
      cx.fillStyle = stage.classList.contains('dark') ? '#FFF3D6' : '#17150F';
      for (let j = 0; j < 3; j++) {
        const u = ((t / 4200 + j / 3) % 1) * (N - 1), i = Math.min(N - 2, u | 0), f = u - i;
        cx.beginPath(); cx.arc(now[i * 2] + (now[i * 2 + 2] - now[i * 2]) * f, now[i * 2 + 1] + (now[i * 2 + 3] - now[i * 2 + 1]) * f, 10, 0, 7); cx.fill();
      }
    }
  };
  const tick = t => {
    raf = 0;
    const e = t - t0, end = e >= DUR + LAG || reduced;
    if (to) {
      for (let i = 0; i < N; i++) {
        const u = dir > 0 ? 1 - i / (N - 1) : i / (N - 1), p = end ? 1 : ease(clamp((e - u * LAG) / DUR, 0, 1));
        now[i * 2] = from[i * 2] + (to[i * 2] - from[i * 2]) * p; now[i * 2 + 1] = from[i * 2 + 1] + (to[i * 2 + 1] - from[i * 2 + 1]) * p;
      }
      w = end ? wT : wF + (wT - wF) * smooth(clamp(e / DUR, 0, 1));
      if (end) to = null;
    }
    draw(t);
    if (to || (pulse && !reduced)) raf = requestAnimationFrame(tick);
  };
  return {
    size() { k = clamp(scale * devicePixelRatio, .25, 2); cv.width = Math.round(W * k); cv.height = Math.round(H * k); if (!raf) raf = requestAnimationFrame(tick); },
    go(d, o) {
      const s = sample(d);
      if (!from) { now.fill(0); for (let i = 0; i < N; i++) { now[i * 2] = -40; now[i * 2 + 1] = s[1]; } }
      from = now.slice(); to = s; dir = o.dir; wF = w; wT = o.w || 7; pulse = o.pulse; t0 = performance.now();
      if (reduced) { cancelAnimationFrame(raf); tick(t0); }
      else if (!raf) raf = requestAnimationFrame(tick);
    }
  };
})();
const threadFor = (el, s) => { for (let n = s; n > 0; n--) if (el.dataset['thread-' + n] || el.getAttribute('data-thread-' + n)) return el.getAttribute('data-thread-' + n); return el.dataset.thread; };

/* Transient styles belong to one build. Finish them before applying the next
   state, even when a click arrives during a stagger or a reverse transition. */
const { animate, spring, stagger } = DeckMotion;
const settle = spring({ duration: 550, bounce: .14 }).ease;
const running = new Set();
function tween(duration, update, done, delay = 0, ease = settle) {
  const state = { p: 0 };
  update(0);
  const job = animate(state, {
    p: 1, duration, delay, ease,
    onUpdate: () => update(state.p),
    onComplete: () => { running.delete(job); done(); }
  });
  running.add(job);
}
function finishBuild() {
  for (const job of running) job.complete();
}

const tone = document.createElement('div');
tone.className = 'tone';
$('#tones').append(tone);
let wash;
function setTone(name) {
  const color = getComputedStyle(stage).getPropertyValue('--' + name).trim();
  stage.classList.toggle('dark', name === 'obsidian');
  if (tone.dataset.t === name && !reduced) return;
  wash?.cancel();
  if (!tone.dataset.t || reduced) tone.style.backgroundColor = color;
  else wash = animate(tone, { backgroundColor: color, duration: 460, ease: 'inOutQuad' });
  tone.dataset.t = name;
}

function reveal(r, show, delay, bookend) {
  const kind = r.dataset.r;
  const line = kind === 'line' || r.matches('h2, h2 > span:not([data-r])');
  const x = { left: -36, right: 36, card: -50, slidein: 42, deal: 48 }[kind] || 0;
  const y = x || ['scene', 'fade', 'iris', 'wipe', 'print'].includes(kind) ? 0 : line ? 28 : 18;
  const duration = show ? (bookend && line ? 650 : 530) : 230;
  const style = r.style;
  if (!show) r.classList.add('exiting');
  tween(duration, p => {
    const gap = show ? 1 - p : p;
    style.opacity = 1 - gap;
    style.translate = x * gap + 'px ' + y * gap * (show ? 1 : -1) + 'px';
    if (kind === 'pop' || kind === 'stamp') style.scale = 1 + gap * (kind === 'pop' ? -.1 : .14);
    if (!show) return;
    if (line) style.clipPath = `inset(-10% -5% ${135 * gap - 25}% -5%)`;
    if (kind === 'wipe') style.clipPath = `inset(0 ${100 * gap}% 0 0)`;
    if (kind === 'iris') style.clipPath = `inset(0 ${50 * gap}%)`;
    if (kind === 'print') style.clipPath = `inset(-60px -60px calc(${100 * gap}% - ${60 * p}px) -60px)`;
  }, () => {
    style.opacity = style.translate = style.scale = style.clipPath = '';
    if (!show) {
      r.classList.remove('exiting');
      if (r.matches('.ans')) typeOut(false);
    }
  }, delay, show ? settle : 'inQuad');
}

/* Expose one continuous value while the decorative columns reserve the
   final glyph widths. Restore the original text node on finish or skip. */
function roll(el, delay, clock = false) {
  const node = el.firstChild;
  if (clock) node.data = '00:00';
  if (reduced) return;
  const digits = [], color = getComputedStyle(el).color;
  const parts = Array.from(node.data, char => {
    if (!/\d/.test(char)) return document.createTextNode(char);
    const col = document.createElement('i');
    col.className = 'digit';
    col.textContent = char;
    col.style.setProperty('--ink-digit', color);
    digits.push(col);
    return col;
  });
  const value = document.createElement('span');
  value.className = 'metric-value';
  value.textContent = node.data;
  const faces = document.createElement('span');
  faces.setAttribute('aria-hidden', 'true');
  faces.append(...parts);
  node.replaceWith(value, faces);
  const face = (col, a, b, fraction) => {
    col.dataset.a = a;
    col.dataset.b = b;
    col.style.setProperty('--shift', (a === b ? 0 : -1.2 * fraction) + 'em');
  };
  const time = tick => {
    const seconds = Math.max(0, 600 - tick * 15);
    return String(Math.floor(seconds / 60)).padStart(2, '0') + String(seconds % 60).padStart(2, '0');
  };
  const offset = stagger(55);
  const duration = clock ? 5200 : 660 + (digits.length - 1) * 55;
  tween(duration, p => {
    if (clock) {
      // Hold each quarter-minute briefly, then roll only the changed columns.
      const t = 40 * p, k = Math.floor(t), a = time(k), b = time(k + 1);
      const fraction = smooth(clamp((t - k - .45) / .55, 0, 1));
      digits.forEach((col, i) => face(col, a[i], b[i], fraction));
      const visible = fraction < .5 ? a : b;
      const label = visible.slice(0, 2) + ':' + visible.slice(2);
      if (value.textContent !== label) value.textContent = label;
    } else {
      digits.forEach((col, i) => {
        const u = clamp((p * duration - offset(col, i, digits.length)) / 660, 0, 1);
        const t = +col.textContent + 10 - 4 * (1 - u) ** 2;
        face(col, Math.floor(t) % 10, (Math.floor(t) + 1) % 10, t % 1);
      });
    }
  }, () => {
    value.replaceWith(node);
    faces.remove();
  }, delay, 'linear');
}

/* ---------- 16: a day of sun ---------- */
const Solar = (() => {
  const cv = $('#solar'), cx = cv.getContext('2d'), cloud = $('.cloud'), st = $('#solstate'), stp = $('.state');
  const X0 = 110, X1 = 1810, Y0 = 850, AMP = 470, M = 400, D = 9000; let raf = 0, k = 1, last = 1;
  const bell = u => Math.pow(Math.max(0, Math.sin(Math.PI * clamp((u - .04) / .92, 0, 1))), 1.35);
  const dip = u => 1 - .8 * Math.exp(-Math.pow((u - .63) / .047, 4));
  const harv = Float32Array.from({ length: M + 1 }, (_, i) => { const u = i / M; return bell(u) * dip(u) * (1 + .012 * Math.sin(u * 70)); });
  const MIN = .3, chg = new Float32Array(M + 1);
  for (let i = 0, v = 0; i <= M; i++) { const want = harv[i] > MIN ? harv[i] - .12 : 0; v += clamp(want - v, -.09, .035); chg[i] = v < .004 ? 0 : v; }
  const x = i => X0 + (X1 - X0) * i / M, y = v => Y0 - v * AMP;
  const line = (a, n) => { cx.beginPath(); cx.moveTo(x(0), y(a[0])); for (let i = 1; i <= n; i++) cx.lineTo(x(i), y(a[i])); };
  function paint(p) {
    last = p; const n = Math.max(1, Math.round(M * p));
    cx.setTransform(k, 0, 0, k, 0, 0); cx.clearRect(0, 0, W, H);
    line(harv, n); cx.lineTo(x(n), Y0); cx.lineTo(x(0), Y0); cx.fillStyle = 'rgba(227,174,74,.17)'; cx.fill();
    line(chg, n); cx.lineTo(x(n), Y0); cx.lineTo(x(0), Y0); cx.fillStyle = 'rgba(244,238,225,.2)'; cx.fill();
    cx.lineJoin = cx.lineCap = 'round';
    line(harv, n); cx.strokeStyle = '#E3AE4A'; cx.lineWidth = 9; cx.stroke();
    line(chg, n); cx.strokeStyle = '#F4EEE1'; cx.lineWidth = 7; cx.stroke();
    cx.font = '600 34px "Schibsted Grotesk",sans-serif';
    if (p > .3) { cx.globalAlpha = clamp((p - .3) * 12, 0, 1); cx.fillStyle = '#E3AE4A'; cx.textAlign = 'right'; cx.fillText('Solar harvest', 545, 500); cx.fillStyle = '#F4EEE1'; cx.textAlign = 'left'; cx.fillText('Tesla charging', 745, 640); cx.globalAlpha = 1; }
    cx.font = '500 26px "Spline Sans Mono",monospace'; cx.fillStyle = '#B9AF9B'; cx.textAlign = 'left'; cx.fillText('6 am', X0, 892); cx.textAlign = 'center'; cx.fillText('noon', 960, 892); cx.textAlign = 'right'; cx.fillText('6 pm', X1, 892);
    // sun
    if (p < 1) { const sx = x(p * M), sy = y(harv[n]); cx.fillStyle = '#FFF3D6'; cx.beginPath(); cx.arc(sx, sy, 17, 0, 7); cx.fill(); const q = chg[n]; cx.fillStyle = '#F4EEE1'; cx.beginPath(); cx.arc(sx, y(q), 11, 0, 7); cx.fill(); }
    // the cloud arrives with the dip and stays as a marker
    const c = smooth(clamp((p - .42) / .2, 0, 1));
    cloud.style.opacity = c; cloud.style.transform = `translate3d(${1960 - c * (1960 - 1052)}px,0,0)`;
    const s = p >= 1 ? ['Charged on sunshine', 'on-c'] : chg[n] > 0 && harv[n] > MIN ? ['Charging', 'on-c'] : p > .4 && p < .8 ? ['Paused for a cloud', 'off-c'] : p >= .8 ? ['Sun is down, charging stops', ''] : ['Waiting for sun', ''];
    if (st.textContent !== s[0]) { st.textContent = s[0]; stp.className = stp.className.replace(/ ?(on|off)-c/g, '') + (s[1] ? ' ' + s[1] : ''); }
  }
  return {
    size() { k = clamp(scale * devicePixelRatio, .25, 2); cv.width = Math.round(W * k); cv.height = Math.round(H * k); paint(last); },
    run() { cancelAnimationFrame(raf); if (reduced) return paint(1); const t0 = performance.now() + 700; paint(0); (function f(t) { const p = clamp((t - t0) / D, 0, 1); paint(p); if (p < 1) raf = requestAnimationFrame(f); })(performance.now()); },
    stop() { cancelAnimationFrame(raf); }
  };
})();

/* ---------- 21: the question types itself ---------- */
const typed = $('#typed'), QUESTION = typed.textContent; let typeT = 0;
function typeOut(run) {
  clearTimeout(typeT); const box = $('.ans');
  if (!run || reduced) { typed.textContent = QUESTION; box.parentNode.classList.toggle('typed', !!run); return; }
  box.parentNode.classList.remove('typed'); typed.textContent = '\u00a0'; let n = 0;
  (function f() { typed.textContent = QUESTION.slice(0, ++n); typeT = setTimeout(n < QUESTION.length ? f : () => box.parentNode.classList.add('typed'), n < QUESTION.length ? 34 : 420); })();
}

/* ---------- 10: Suzy ---------- */
const Video = (() => {
  const box = $('#vbox'), v = $('#suzy'), seek = $('#vseek'), time = $('#vtime'), I = slides.findIndex(s => s.contains(v)); let peekT = 0, played = false;
  const f = s => '0:' + String(Math.floor(s || 0)).padStart(2, '0');
  const active = () => cur === I && step === 0;
  const cine = on => { box.classList.toggle('cine', on); stage.classList.toggle('cinema', on); };
  const sync = () => { const p = v.duration ? v.currentTime / v.duration : 0; seek.value = p * 1000; seek.style.setProperty('--p', p * 100 + '%'); time.textContent = f(v.currentTime) + ' / ' + f(v.duration || 15); };
  const toggle = () => {
    if (!active()) return;
    if (v.paused) { if (v.ended) v.currentTime = 0; v.play().catch(() => cine(false)); } else v.pause();
  };
  v.addEventListener('play', () => { played = true; box.classList.add('playing'); cine(true); });
  v.addEventListener('pause', () => { box.classList.remove('playing'); cine(false); });
  v.addEventListener('ended', () => { cine(false); });
  v.addEventListener('timeupdate', sync); v.addEventListener('loadedmetadata', sync);
  v.addEventListener('click', toggle); $('#vbig').onclick = toggle; $('#vplay').onclick = toggle;
  seek.oninput = () => { if (v.duration) { v.currentTime = seek.value / 1000 * v.duration; sync(); } };
  seek.addEventListener('keydown', e => { if (e.key.startsWith('Arrow') || e.key === ' ') e.preventDefault(); });
  $('#vmute').onclick = () => { v.muted = !v.muted; box.classList.toggle('muted', v.muted); };
  box.addEventListener('pointermove', () => { box.classList.add('peek'); clearTimeout(peekT); peekT = setTimeout(() => box.classList.remove('peek'), 1800); });
  return { active, toggle, fresh: () => active() && !played, done: () => v.ended, leave() { if (!v.paused) v.pause(); cine(false); }, reset() { played = false; if (v.currentTime) v.currentTime = 0; sync(); } };
})();

/* ---------- 9: drag the wipe ---------- */
{
  const s = $('.s-slop'), g = $('.grip'), ad = $('.ad');
  const set = px => { const x = clamp(px, 60, 1860); ad.style.setProperty('--sp', x / W * 100 + '%'); g.style.setProperty('--gx', x + 'px'); g.setAttribute('aria-valuenow', Math.round(x / W * 100)); };
  g.addEventListener('pointerdown', e => { g.setPointerCapture(e.pointerId); s.classList.add('drag'); e.stopPropagation(); });
  g.addEventListener('pointermove', e => { if (s.classList.contains('drag')) set((e.clientX - stage.getBoundingClientRect().left) / scale); });
  const up = () => s.classList.remove('drag'); g.addEventListener('pointerup', up); g.addEventListener('pointercancel', up);
  document.addEventListener('dragstart', e => e.preventDefault());
  s._reset = () => set(960);
}

/* ---------- navigation ---------- */
const hooks = {
  's-uther': s => {
    if (s === 0) roll($('#count'), 900, true);
    else $('#count').textContent = '00:00';
  },
  's-solar': (s, p, enter) => { if (enter) Solar.run(); },
  's-aeo': (s, p, enter) => {
    if (s >= 2 && (enter || p < 2)) typeOut(true);
    else if ($('.ans.exiting')) clearTimeout(typeT); // Keep the current result until the fade ends.
    else if (s < 2) typeOut(false);
  },
  's-site': s => { if (s === 3) roll($('.tally .num'), 100); },
  's-trust': (s, p, enter) => { if (s >= 1 && (enter || !p)) roll($('.money'), 180); },
  's-gap': s => { if (!s) roll($('.behind'), 900); },
  's-org': (s, p, enter) => { if (enter) roll($('.tot b'), 150); },
  's-slop': (s, p, enter) => { if (enter) slides[8]._reset(); },
  's-suzy': (s, p, enter) => { if (s > 0) Video.leave(); if (enter && s === 0) Video.reset(); }
};
function applyStep(el, s, prev, enter) {
  const n = stepsOf(slides.indexOf(el));
  for (let i = 1; i <= Math.max(n, 5); i++) el.classList.toggle('s' + i, s >= i);
  const bookend = el.matches('.s-title,.s-close');
  const spacing = bookend ? 65 : 50;
  for (const r of $$('[data-r]', el)) {
    const was = r.classList.contains('on');
    const a = +r.dataset.s || 0, z = r.dataset.until ? +r.dataset.until : 99;
    const show = s >= a && s < z;
    r.classList.toggle('on', show);
    if (reduced || was === show) continue;
    if (r.parentElement.closest('[data-r=scene]:not(.on)')) continue;
    if (s && r.matches('.s-solo .col p')) continue; // Already folded into the agent cards.
    const delay = show ? (enter ? 60 : 100) + spacing * Number(r.style.getPropertyValue('--i')) : 0;
    const lines = r.matches('h2') ? $$(':scope > span', r) : [];
    if (show && lines.length) lines.forEach((line, i) => reveal(line, true, delay + i * spacing, bookend));
    else reveal(r, show, delay, bookend);
  }
  const key = [...el.classList].find(c => hooks[c]); if (key) hooks[key](s, prev, enter);
}
function go(i, s, dir) {
  i = clamp(i, 0, slides.length - 1); s = clamp(s, 0, stepsOf(i));
  const el = slides[i], prev = step, same = i === cur;
  if (same && s === step) return;
  finishBuild();
  dir = dir || (i > cur || (same && s > step) ? 1 : -1);
  if (!same) {
    const old = slides[cur];
    if (old) {
      if (old.contains($('#suzy'))) Video.leave();
      if (old.classList.contains('s-solar')) Solar.stop();
      if (old.classList.contains('s-aeo')) clearTimeout(typeT);
      old.classList.remove('active');
      const hide = () => {
        old.style.opacity = old.style.translate = '';
        old.classList.remove('leaving');
        if (old.classList.contains('s-aeo')) typeOut(false);
        strip(old);
      };
      if (reduced) hide();
      else {
        old.classList.add('leaving');
        tween(280, p => {
          old.style.translate = -dir * 44 * p + 'px';
          old.style.opacity = 1 - p;
        }, hide, 0, 'inQuad');
      }
    }
    cur = i; step = s;
    el.classList.add('active');
    setTone(el.dataset.tone);
    applyStep(el, s, 0, true);
    if (!reduced) tween(560, p => {
      el.style.translate = dir * 38 * (1 - p) + 'px';
      el.style.opacity = p;
    }, () => { el.style.translate = el.style.opacity = ''; });
    preload(i + 1); preload(i + 2);
  } else { step = s; applyStep(el, s, prev, false); }
  moveThread(el, s, dir);
  chrome(); if (location.hash !== '#slide-' + (i + 1)) history.replaceState(null, '', '#slide-' + (i + 1));
}
function moveThread(el, s, dir) {
  Thread.go(threadFor(el, s), { dir, w: +el.dataset.tw || 7, pulse: el.dataset.pulse === '1' && !(el.classList.contains('s-close') && s > 1) });
}
calm.addEventListener('change', event => {
  reduced = event.matches;
  if (cur < 0) return;
  const el = slides[cur];
  moveThread(el, step, 1);
  if (!reduced) return;
  finishBuild();
  setTone(el.dataset.tone);
  if (el.classList.contains('s-solar')) Solar.run();
  if (el.classList.contains('s-aeo')) typeOut(step >= 2);
  chrome();
});
function strip(el) {
  el.classList.remove('active', 's1', 's2', 's3', 's4', 's5', 'typed');
  $$('[data-r].on', el).forEach(r => r.classList.remove('on'));
}
// On the Suzy slide the first Next plays the clip, so a stage clicker is enough
const next = () => Video.fresh() ? Video.toggle() : step < stepsOf(cur) ? go(cur, step + 1, 1) : cur < slides.length - 1 && go(cur + 1, 0, 1);
const back = () => step > 0 ? go(cur, step - 1, -1) : cur > 0 && go(cur - 1, stepsOf(cur - 1), -1);
const rest = i => slides[i].dataset.rest ? +slides[i].dataset.rest : stepsOf(i);
function preload(i) { if (slides[i]) $$('img', slides[i]).forEach(m => m.decode && m.decode().catch(() => {})); }

/* ---------- counter, notes, overview ---------- */
const PLATES = { 's-shop': 'plate-l', 's-flow': 'plate-l', 's-site': 'plate-l plate-r', 's-slop': 'plate-l plate-r', 's-suzy': '', 's-brief': 'plate-l', 's-aeo': '' };
let advance;
$('#bar i').style.transform = 'scaleX(0)';
function chrome() {
  const el = slides[cur], n = cur + 1, c = $('#chrome');
  $('#num').textContent = n + ' / ' + slides.length;
  const pips = $('#pips');
  if (pips.dataset.slide !== String(n)) {
    pips.dataset.slide = n;
    pips.innerHTML = '<i></i>'.repeat(stepsOf(cur));
  }
  $$('i', pips).forEach((dot, i) => {
    if (dot.classList.contains('d') === (i < step)) return;
    dot.classList.toggle('d', i < step);
    if (!reduced) tween(340, p => {
      dot.style.scale = .72 + .28 * p;
      dot.style.setProperty('--fill', i < step ? p : 1 - p);
    }, () => { dot.style.scale = ''; dot.style.removeProperty('--fill'); });
  });
  const bar = $('#bar i'), target = (n - 1 + (step + 1) / (stepsOf(cur) + 1)) / slides.length;
  advance?.cancel();
  if (reduced) bar.style.transform = `scaleX(${target})`;
  else advance = animate(bar, { scaleX: target, duration: 560, ease: settle });
  const sec = n >= 4 && n <= 8 ? 0 : n <= 10 && n > 8 ? 1 : n >= 11 && n <= 17 ? 2 : -1, k = $('#kinds');
  k.classList.toggle('show', sec >= 0 && !(n === 4 && step === 0)); if (sec >= 0) $$('li', k).forEach((l, i) => l.classList.toggle('cur', i === sec));
  const key = Object.keys(PLATES).find(x => el.classList.contains(x));
  c.className = key && !(key === 's-suzy' && step !== 1) ? PLATES[key] : '';
  if (key === 's-suzy' && step === 1) c.className = 'plate-l';
  if (n === 1 || (n === slides.length && step >= 2) || (n === 21 && step === 3) || (n === 20 && step >= 4)) c.className = 'quiet';
  document.title = `${n}. ${el.dataset.title} | Albert "AC" Co, Rotary Club of Cebu`;
  $('#folio h2').textContent = el.dataset.title; $('#folio p').textContent = el.dataset.key;
  renderNotes();
}
let shown = -1;
function renderNotes() {
  const d = notes[cur], b = $('#n-body'); if (!d) return;
  if (shown !== cur) {
    shown = cur;
    $('#n-title').textContent = slides[cur].dataset.title; $('#n-time').textContent = `Beat ${d.beat}, ${d.time}`;
    b.replaceChildren(...d.script.map(t => {
      const p = document.createElement('p'); if (/^\*\*/.test(t)) { p.className = 'cue'; const k = document.createElement('mark'); k.textContent = 'Press next'; p.append(k); }
      t.replace(/\*\*/g, '').split(/(\{\d\})/).forEach(x => { const m = x.match(/^\{(\d)\}$/); if (m) { const k = document.createElement('mark'); k.dataset.n = m[1]; k.textContent = 'Press next'; p.append(k); } else p.append(x); });
      return p;
    })); b.scrollTop = 0;
  }
  $$('mark', b).forEach(m => m.classList.toggle('did', (+m.dataset.n || 1) <= step));
  if (step) { const m = $(`mark[data-n="${step}"]`, b); if (m) b.scrollTo({ top: m.offsetTop - b.offsetTop - 90, behavior: reduced ? 'auto' : 'smooth' }); }
  $('#n-next').textContent = cur + 1 < slides.length ? 'Up next: ' + slides[cur + 1].dataset.title : 'Last slide';
}
const grid = $('#grid'); let gridFrom = null;
$('.g-in').innerHTML = slides.map((s, i) => `<button type="button" data-i="${i}"><img src="assets/thumbs/${String(i + 1).padStart(2, '0')}.jpg" alt="" loading="lazy" width="480" height="270"><span>${i + 1}. ${s.dataset.title.replace('&', '&amp;')}</span><small>Beat ${notes[i] ? notes[i].beat : ''}</small></button>`).join('');
function toggleGrid(on = grid.hidden) {
  if (on) { Video.leave(); gridFrom = document.activeElement; }
  grid.hidden = !on; $('#app').inert = on;
  if (on) { $$('.g-in button').forEach((b, i) => b.classList.toggle('cur', i === cur)); $$('.g-in button')[cur].focus(); } else if (gridFrom && gridFrom.focus) gridFrom.blur();
}
grid.addEventListener('click', e => { const b = e.target.closest('button'); if (b) { toggleGrid(false); go(+b.dataset.i, 0); } else toggleGrid(false); });
function toggleNotes() { const on = document.body.classList.toggle('notes'); $('#notes').inert = !on; if (!on && document.activeElement) document.activeElement.blur(); fit(true); }
function full() { const d = document; if (d.fullscreenElement || d.webkitFullscreenElement) (d.exitFullscreen || d.webkitExitFullscreen).call(d); else { const e = d.documentElement; (e.requestFullscreen || e.webkitRequestFullscreen || (() => {})).call(e); } }

/* ---------- input ---------- */
addEventListener('keydown', e => {
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  const k = e.key;
  if (!grid.hidden) {
    const b = $$('.g-in button'), i = b.indexOf(document.activeElement), cols = getComputedStyle($('.g-in')).gridTemplateColumns.split(' ').length;
    const mv = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: cols, ArrowUp: -cols }[k];
    if (mv) { e.preventDefault(); b[clamp(i + mv, 0, b.length - 1)].focus(); }
    else if (k === 'Escape' || k.toLowerCase() === 'g') { e.preventDefault(); toggleGrid(false); }
    return;
  }
  const onBtn = document.activeElement && document.activeElement.matches('button:focus-visible');
  if (k === ' ' || k === 'Spacebar') { if (onBtn && !Video.active()) return; e.preventDefault(); if (e.repeat) return; if (Video.active() && !Video.done()) Video.toggle(); else e.shiftKey ? back() : next(); return; }
  const act = { ArrowRight: next, ArrowDown: next, PageDown: next, ArrowLeft: back, ArrowUp: back, PageUp: back, Home: () => go(0, 0), End: () => go(slides.length - 1, 0), p: () => Video.toggle(), n: toggleNotes, g: () => toggleGrid(true), f: full, Escape: () => document.body.classList.contains('notes') && toggleNotes() }[k.length === 1 ? k.toLowerCase() : k];
  if (act) { e.preventDefault(); act(); }
});
$('#next').onclick = e => { next(); e.currentTarget.blur(); }; $('#prev').onclick = e => { back(); e.currentTarget.blur(); };
document.addEventListener('click', e => { const b = e.target.closest('[data-do]'); if (b) ({ next, prev: back, notes: toggleNotes, grid: () => toggleGrid(true) })[b.dataset.do](); });
let tx = null, ty = 0;
$('#app').addEventListener('touchstart', e => { tx = e.touches.length === 1 && !e.target.closest('.grip,#vbar,#notes') ? e.touches[0].clientX : null; ty = e.touches[0].clientY; }, { passive: true });
$('#app').addEventListener('touchend', e => { if (tx === null) return; const dx = e.changedTouches[0].clientX - tx, dy = e.changedTouches[0].clientY - ty; tx = null; if (Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(dy) * 1.4) dx < 0 ? next() : back(); }, { passive: true });
let idleT = 0; addEventListener('pointermove', () => { document.body.classList.remove('idle'); clearTimeout(idleT); idleT = setTimeout(() => document.body.classList.add('idle'), 2500); }, { passive: true });

/* ---------- fit the stage ---------- */
function fit(anim) {
  const port = matchMedia('(orientation:portrait) and (max-width:820px)').matches, w = innerWidth - (document.body.classList.contains('notes') && innerWidth > 1000 ? 520 : 0), h = innerHeight;
  scale = port ? innerWidth / W : Math.min(w / W, h / H);
  const x = port ? 0 : (w - W * scale) / 2, y = port ? 0 : (h - H * scale) / 2;
  stage.style.transition = anim === true ? 'transform .5s cubic-bezier(.16,1,.3,1)' : 'none';
  stage.style.transform = `translate(${x}px,${y}px) scale(${scale})`;
  Thread.size(); Solar.size();
}
addEventListener('resize', fit); document.addEventListener('fullscreenchange', fit);

/* #slide-8 or #8 opens a slide with its builds shown; #slide-8/1 opens one exact build */
function fromHash() {
  const m = location.hash.match(/^#(?:slide-)?(\d+)(?:\/(\d+))?$/);
  if (!m) return false;
  const i = clamp(+m[1] - 1, 0, slides.length - 1); go(i, m[2] !== undefined ? +m[2] : rest(i), 1); return true;
}
addEventListener('hashchange', fromHash);
const start = () => { fit(); if (!fromHash()) go(0, 0, 1); };
Promise.race([document.fonts.ready, new Promise(r => setTimeout(r, 1500))]).then(start, start);
document.fonts.ready.then(() => { if (cur >= 0) Solar.size(); });
window.deck = { go: (n, s) => go(n - 1, s || 0), next, back, get at() { return [cur + 1, step]; }, slides: slides.map((_, i) => stepsOf(i)) };
})();
