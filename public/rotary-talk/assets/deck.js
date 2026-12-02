/* Rotary talk deck. Vanilla JS, no libraries. The only network calls are the deck's own
   files and, on the audience page, a same-origin poll of /api/rotary-talk.

   Two modes, picked by <html data-deck-mode>:
   - audience (default): slides are capped at the presenter's current slide. The cap starts
     at 1 and only rises when /api/rotary-talk says so. Images and the video for slides
     above the cap are never requested.
   - present: every slide is open; each slide change fires a "deck:show" event that the
     presenter page turns into a POST. */
(function () {
  'use strict';

  var deck = document.getElementById('deck');
  if (!deck) return;
  var slides = Array.prototype.slice.call(deck.querySelectorAll(':scope > .slide'));
  var total = slides.length;
  var current = -1;
  var presenting = document.documentElement.getAttribute('data-deck-mode') === 'present';
  var API = '/api/rotary-talk';
  var POLL_MS = 1500;
  var RELEASED_POLL_MS = 60000; // everything is open; only watch for a later "lock"
  // Number of slides the viewer may see (1-based count). Audience starts locked to slide 1.
  var cap = presenting ? total : 1;

  var counter = document.getElementById('counter');
  var progressBar = document.querySelector('.progress__bar');
  var btnPrev = document.getElementById('btn-prev');
  var btnNext = document.getElementById('btn-next');
  var btnHelp = document.getElementById('btn-help');
  var btnHelpClose = document.getElementById('btn-help-close');
  var btnFs = document.getElementById('btn-fs');
  var help = document.getElementById('help');
  var themeMetas = document.querySelectorAll('meta[name="theme-color"]');
  var follow = document.getElementById('follow');

  function clamp(n) { return Math.max(0, Math.min(cap - 1, total - 1, n)); }
  function released(i) { return i >= 0 && i < cap; }

  /* ---------- Images: try the real file, keep the labeled placeholder if it is missing ---------- */

  // Each placeholder is tried up to 3 times (once per visit), so a flaky network
  // during preload does not leave a placeholder up for the whole talk.
  function loadImages(slide, preload) {
    if (!slide || !released(slides.indexOf(slide))) return; // never fetch past the cap
    var els = slide.querySelectorAll('[data-img]');
    Array.prototype.forEach.call(els, function (el) {
      var tries = +(el.dataset.imgTries || 0);
      if (el.classList.contains('has-img') || el.dataset.imgPending || tries >= 3) return;
      // Neighbor preloads only make the first attempt; retries happen when the slide is shown.
      if (preload && el.dataset.imgTried) return;
      el.dataset.imgTried = '1';
      if (!preload) el.dataset.imgTries = String(tries + 1);
      el.dataset.imgPending = '1';
      var img = new Image();
      img.decoding = 'async';
      img.addEventListener('error', function () { delete el.dataset.imgPending; }, { once: true });
      img.addEventListener('load', function () {
        delete el.dataset.imgPending;
        img.className = 'ph__img';
        img.alt = el.getAttribute('data-alt') || '';
        el.appendChild(img);
        el.classList.add('has-img');
        var wrap = el.closest('.suzy-wrap');
        if (wrap) wrap.classList.add('has-img-inside');
        if (el.getAttribute('role') === 'img') {
          el.removeAttribute('role');
          el.removeAttribute('aria-label');
        }
      }, { once: true });
      // A failed load leaves the labeled placeholder in place.
      img.src = el.getAttribute('data-img');
    });
  }

  /* ---------- Video (slide 15) ---------- */

  var videoBox = deck.querySelector('.video-box');
  var video = videoBox ? videoBox.querySelector('video') : null;
  var iframe = null;
  var videoMissing = videoBox ? videoBox.querySelector('.video-missing') : null;

  function embedSrc(raw) {
    var u;
    try { u = new URL(raw, location.href); } catch (err) { return null; }
    if (u.protocol !== 'https:') return null;
    var host = u.hostname.toLowerCase().replace(/^(www|m)\./, '');
    var id = null;
    var m;
    if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
      if (u.pathname === '/watch') id = u.searchParams.get('v');
      else if ((m = u.pathname.match(/^\/(?:embed|shorts|live)\/([\w-]+)/))) id = m[1];
    } else if (host === 'youtu.be') {
      id = u.pathname.slice(1).split('/')[0];
    }
    if (id) {
      return /^[\w-]{6,20}$/.test(id) ? 'https://www.youtube-nocookie.com/embed/' + id + '?playsinline=1&rel=0' : null;
    }
    var hash = '';
    if (host === 'vimeo.com') {
      m = u.pathname.match(/^\/(\d+)(?:\/([0-9a-f]+))?\/?$/);
      if (m) { id = m[1]; hash = m[2] || ''; }
    } else if (host === 'player.vimeo.com') {
      m = u.pathname.match(/^\/video\/(\d+)\/?$/);
      if (m) { id = m[1]; hash = (u.searchParams.get('h') || '').replace(/[^0-9a-f]/g, ''); }
    }
    if (id) return 'https://player.vimeo.com/video/' + id + '?playsinline=1&dnt=1' + (hash ? '&h=' + hash : '');
    return null;
  }

  function hideVideoMissing() {
    if (!video || !videoMissing || videoMissing.hidden) return;
    videoMissing.hidden = true;
    video.setAttribute('controls', '');
    video.removeAttribute('aria-hidden');
    video.removeAttribute('tabindex');
  }

  function showVideoMissing() {
    if (!video || !videoMissing) return;
    videoMissing.hidden = false;
    video.removeAttribute('controls');
    video.setAttribute('aria-hidden', 'true');
    video.tabIndex = -1;
  }

  // The markup carries data-src / data-poster only, so the clip, its poster and any
  // embed load once the video slide is on screen and released, not a moment earlier.
  var videoIndex = videoBox ? slides.findIndex(function (sl) { return sl.contains(videoBox); }) : -1;
  var videoArmed = false;
  var videoSource = video ? video.querySelector('source[data-src]') : null;
  // Two takes of the same clip: 9:16 for narrow portrait screens (phones), 16:9 for the rest.
  var portraitMq = window.matchMedia ? window.matchMedia('(max-aspect-ratio: 3/4)') : null;
  var videoVariant = null; // 'portrait' | 'wide', the variant the frame is sized for

  function wantedVariant() {
    return portraitMq && portraitMq.matches && videoSource && videoSource.getAttribute('data-src-portrait') ? 'portrait' : 'wide';
  }

  function setVideoVariant(force) {
    if (!videoBox || !video) return;
    var want = wantedVariant();
    if (want === videoVariant && !force) return;
    // Never swap under a playing clip; the 'pause' and 'ended' listeners retry later.
    if (videoArmed && !video.paused && !video.ended) return;
    videoVariant = want;
    videoBox.classList.toggle('is-portrait', want === 'portrait');
    if (!videoArmed) return; // frame shape only; nothing is fetched before the slide is armed
    var suffix = want === 'portrait' ? '-portrait' : '';
    var src = videoSource.getAttribute('data-src' + suffix) || videoSource.getAttribute('data-src');
    var poster = video.getAttribute('data-poster' + suffix) || video.getAttribute('data-poster');
    if (poster) {
      video.poster = poster;
      videoBox.style.setProperty('--video-poster', 'url("' + poster + '")');
    }
    if (videoSource.getAttribute('src') === src) return;
    var resumeAt = video.ended ? 0 : video.currentTime || 0;
    videoSource.src = src;
    video.load();
    if (resumeAt > 0) {
      video.addEventListener('loadedmetadata', function () {
        try { video.currentTime = resumeAt; } catch (e) { /* ignore */ }
      }, { once: true });
    }
  }

  function onViewportChange() { setVideoVariant(false); }

  if (video && videoSource) {
    setVideoVariant(true);
    if (portraitMq) {
      if (portraitMq.addEventListener) portraitMq.addEventListener('change', onViewportChange);
      else if (portraitMq.addListener) portraitMq.addListener(onViewportChange);
    }
    window.addEventListener('resize', onViewportChange);
    window.addEventListener('orientationchange', onViewportChange);
    video.addEventListener('pause', onViewportChange);
    video.addEventListener('ended', onViewportChange);
  }

  function armVideo() {
    if (videoArmed || !videoBox || !released(videoIndex) || current !== videoIndex) return;
    videoArmed = true;
    var embedUrl = (videoBox.getAttribute('data-embed-url') || '').trim();
    var src = embedUrl ? embedSrc(embedUrl) : null;
    if (src && video) {
      iframe = document.createElement('iframe');
      iframe.src = src;
      iframe.title = 'Suzy video clip';
      iframe.setAttribute('allow', 'fullscreen; picture-in-picture');
      iframe.setAttribute('allowfullscreen', '');
      iframe.setAttribute('playsinline', '');
      // YouTube refuses to play without a referrer; the page itself sends none.
      iframe.setAttribute('referrerpolicy', 'strict-origin-when-cross-origin');
      videoBox.classList.remove('is-portrait'); // embeds are 16:9
      video.replaceWith(iframe);
      video = null;
      return;
    }
    if (!video || !videoSource) return;
    videoSource.addEventListener('error', showVideoMissing);
    video.addEventListener('error', showVideoMissing);
    video.addEventListener('loadedmetadata', hideVideoMissing);
    setVideoVariant(true); // attaches the chosen file and poster, then load()
    // If the element still looks sourceless, confirm with a HEAD request before
    // showing the overlay.
    setTimeout(function () {
      if (!video || video.readyState > 0 || video.networkState !== HTMLMediaElement.NETWORK_NO_SOURCE || !videoSource.src) return;
      fetch(videoSource.src, { method: 'HEAD', cache: 'no-store' })
        .then(function (r) { if (!r.ok && video && video.readyState === 0) showVideoMissing(); })
        .catch(function () {});
    }, 300);
  }

  function videoUsable() {
    return !!video && (!videoMissing || videoMissing.hidden);
  }

  function toggleVideo() {
    if (!videoUsable()) return;
    if (video.paused || video.ended) {
      var p = video.play();
      if (p && p.catch) p.catch(function () {});
    } else {
      video.pause();
    }
  }

  function leaveSlide(slide) {
    if (video && slide.contains(video) && !video.paused) video.pause();
    if (iframe && slide.contains(iframe)) iframe.src = iframe.src; // stops playback
  }

  /* ---------- Slides ---------- */

  function show(i) {
    i = clamp(i);
    if (i === current) return;
    var prev = slides[current];
    var hadFocus = !!(prev && prev.contains(document.activeElement));
    if (prev) {
      prev.classList.remove('is-active');
      prev.hidden = true;
      prev.inert = true;
      prev.setAttribute('aria-hidden', 'true');
      leaveSlide(prev);
    }
    var s = slides[i];
    current = i;
    s.hidden = false;
    s.inert = false;
    s.removeAttribute('aria-hidden');
    s.scrollTop = 0;
    s.classList.add('is-active');
    counter.textContent = (i + 1) + ' / ' + total;
    progressBar.style.width = ((i + 1) / total * 100) + '%';
    var dark = s.classList.contains('s-dark');
    document.body.classList.toggle('theme-dark', dark);
    // Each slide is a flat colour field; the control bar and the browser chrome take its colour.
    var field = getComputedStyle(s).backgroundColor || (dark ? '#121212' : '#faf9f6');
    document.documentElement.style.setProperty('--field-now', field);
    Array.prototype.forEach.call(themeMetas, function (m) { m.setAttribute('content', field); });
    if (hadFocus) deck.focus({ preventScroll: true });
    armVideo(); // only does anything on the video slide, once it is released
    loadImages(s);
    loadImages(slides[i + 1], true);
    loadImages(slides[i - 1], true);
    document.dispatchEvent(new CustomEvent('deck:show', { detail: { index: i, slide: i + 1 } }));
  }

  function rawHashIndex() {
    var m = /^#(\d+)$/.exec(location.hash);
    return m ? parseInt(m[1], 10) - 1 : null;
  }
  function indexFromHash() {
    var r = rawHashIndex();
    return r === null ? 0 : clamp(r);
  }
  function syncHash() {
    if (location.hash !== '#' + (current + 1)) history.replaceState(null, '', '#' + (current + 1));
  }

  function go(i) {
    i = clamp(i);
    if (i === current) return;
    // Show now (rapid key presses never drop a step), then record a history entry
    // so browser back and forward walk the slides.
    show(i);
    location.hash = '#' + (i + 1);
  }
  function next() { go(current + 1); }
  function prev() { go(current - 1); }

  slides.forEach(function (s, i) {
    s.setAttribute('aria-label', (i + 1) + ' of ' + total + ': ' + (s.getAttribute('data-title') || ''));
    s.hidden = true;
    s.inert = true;
    s.setAttribute('aria-hidden', 'true');
  });
  // A deep link is remembered until the first cap arrives, so #7 still works once 7 is released.
  var pendingIndex = presenting ? null : rawHashIndex();
  markLocked();
  armVideo();
  show(indexFromHash());
  if (location.hash && (presenting || pendingIndex === null)) syncHash();
  window.addEventListener('hashchange', function () {
    if (location.hash && !/^#\d+$/.test(location.hash)) return; // e.g. the skip link (#deck)
    show(indexFromHash());
    syncHash();
  });

  window.addEventListener('beforeprint', function () { slides.forEach(function (sl) { loadImages(sl, false); }); });

  /* ---------- Presenter cap (audience only) ---------- */

  function markLocked() {
    slides.forEach(function (sl, i) { sl.classList.toggle('is-locked', !released(i)); });
  }

  function setCap(n) {
    n = Math.max(1, Math.min(total, n));
    if (n === cap) return;
    cap = n;
    markLocked();
    armVideo();
    if (current > cap - 1) { show(cap - 1); syncHash(); }
    else loadImages(slides[current + 1], true);
  }

  function jump(i) { show(clamp(i)); syncHash(); }

  var synced = false;
  var lastSlide = null;
  var lastMode = null;
  function applyState(st) {
    var first = !synced;
    synced = true;
    var changed = st.slide !== lastSlide || st.mode !== lastMode;
    lastSlide = st.slide;
    lastMode = st.mode;
    setCap(st.mode === 'released' ? total : st.slide);
    if (follow) follow.hidden = st.mode !== 'follow';
    var want = pendingIndex;
    pendingIndex = null;
    if (first && want !== null) { jump(Math.min(want, cap - 1)); return; } // deep link, clamped
    if (st.mode === 'follow' && changed) { jump(st.slide - 1); return; }
    if (first) syncHash();
  }

  var polling = false;
  function poll() {
    if (polling || document.hidden) return;
    polling = true;
    var ctl = typeof AbortController === 'function' ? new AbortController() : null;
    var timer = setTimeout(function () { if (ctl) ctl.abort(); }, 5000);
    fetch(API, { cache: 'no-store', credentials: 'omit', signal: ctl ? ctl.signal : undefined })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (d) {
        // Anything unexpected keeps the last known cap: a failure never unlocks slides.
        if (!d || !Number.isInteger(d.slide) || d.slide < 1 || d.slide > total) return;
        applyState({ slide: d.slide, mode: d.mode === 'released' ? 'released' : 'follow' });
      })
      .catch(function () {})
      .then(function () { clearTimeout(timer); polling = false; schedulePoll(); });
  }

  // Fast poll while following the presenter, slow once all slides are released. The next
  // poll is scheduled when the last one finishes, so a "lock" switches back to fast at once.
  var pollTimer = 0;
  function schedulePoll() {
    if (presenting) return;
    clearTimeout(pollTimer);
    pollTimer = setTimeout(function () {
      if (polling || document.hidden) schedulePoll(); // poll() would skip; keep the loop alive
      else poll();
    }, lastMode === 'released' ? RELEASED_POLL_MS : POLL_MS);
  }

  if (!presenting) {
    if (follow) follow.hidden = false;
    poll();
    document.addEventListener('visibilitychange', function () { if (!document.hidden) poll(); });
    window.addEventListener('focus', poll);
  }

  var skip = document.querySelector('.skip');
  if (skip) skip.addEventListener('click', function (e) { e.preventDefault(); deck.focus(); });

  /* ---------- Buttons ---------- */

  btnPrev.addEventListener('click', prev);
  btnNext.addEventListener('click', next);

  /* ---------- Fullscreen ---------- */

  var root = document.documentElement;
  var canFs = !!(document.fullscreenEnabled || document.webkitFullscreenEnabled) &&
    !!(root.requestFullscreen || root.webkitRequestFullscreen);
  function fsElement() { return document.fullscreenElement || document.webkitFullscreenElement || null; }
  function toggleFs() {
    if (!canFs) return;
    try {
      var r = fsElement()
        ? (document.exitFullscreen || document.webkitExitFullscreen).call(document)
        : (root.requestFullscreen || root.webkitRequestFullscreen).call(root);
      if (r && r.catch) r.catch(function () {});
    } catch (err) { /* not allowed here */ }
  }
  if (canFs) {
    btnFs.hidden = false;
    btnFs.addEventListener('click', toggleFs);
  }

  // In fullscreen, hide the bar after the mouse rests (projector mode).
  var idleTimer = 0;
  function wake() {
    document.body.classList.remove('idle');
    clearTimeout(idleTimer);
    if (fsElement()) idleTimer = setTimeout(function () { document.body.classList.add('idle'); }, 2500);
  }
  document.addEventListener('mousemove', wake);
  document.addEventListener('fullscreenchange', wake);
  document.addEventListener('webkitfullscreenchange', wake);

  /* ---------- Help ---------- */

  var helpReturn = null;
  function setHelp(open) {
    if (open) {
      helpReturn = document.activeElement;
      help.hidden = false;
      btnHelpClose.focus();
    } else {
      help.hidden = true;
      if (helpReturn && helpReturn.focus) helpReturn.focus();
    }
  }
  btnHelp.addEventListener('click', function () { setHelp(true); });
  btnHelpClose.addEventListener('click', function () { setHelp(false); });
  help.addEventListener('click', function (e) { if (e.target === help) setHelp(false); });

  /* ---------- Keyboard ---------- */

  // Capture phase: runs before the native video controls can swallow arrow keys.
  window.addEventListener('keydown', function (e) {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    var t = e.target && e.target.closest ? e.target : document.body;
    var key = e.key;

    if (!help.hidden) {
      if (key === 'Escape' || key === '?' || key === 'h' || key === 'H') { e.preventDefault(); setHelp(false); }
      else if (key === 'Tab') { e.preventDefault(); btnHelpClose.focus(); }
      return;
    }
    if (t.closest('input, textarea, select, [contenteditable]')) return;
    var onControl = !!t.closest('button, a[href], summary');
    var onVideoSlide = !!(videoBox && slides[current].contains(videoBox));

    switch (key) {
      case 'ArrowRight':
      case 'PageDown':
        e.preventDefault(); next(); break;
      case 'ArrowLeft':
      case 'PageUp':
        e.preventDefault(); prev(); break;
      case 'ArrowDown':
      case 'ArrowUp':
        if (t.closest('.mail')) return; // let the email card scroll
        e.preventDefault();
        if (key === 'ArrowDown') next(); else prev();
        break;
      case ' ':
      case 'Spacebar':
        if (onControl) return; // Space presses the focused button
        e.preventDefault();
        if (onVideoSlide && video) { toggleVideo(); break; }
        if (onVideoSlide) break; // embedded player: never skip the slide by accident
        if (e.shiftKey) prev(); else next();
        break;
      case 'Home':
        e.preventDefault(); go(0); break;
      case 'End':
        e.preventDefault(); go(total - 1); break;
      case 'f':
      case 'F':
        e.preventDefault(); toggleFs(); break;
      case '?':
      case 'h':
      case 'H':
        e.preventDefault(); setHelp(true); break;
      default:
        break;
    }
  }, true);

  /* ---------- Tap zones and swipe ---------- */

  var NO_NAV = 'a, button, video, iframe, input, select, textarea, label, summary, .video-box, .mail, [data-no-tap]';
  var suppressClick = false;
  function zoomed() { return !!(window.visualViewport && window.visualViewport.scale > 1.05); }

  deck.addEventListener('click', function (e) {
    if (suppressClick) { suppressClick = false; return; }
    if (e.detail === 0) return; // keyboard-generated click
    if (e.target.closest(NO_NAV)) return;
    if (zoomed()) return;
    var sel = window.getSelection && window.getSelection();
    if (sel && !sel.isCollapsed) return;
    var w = window.innerWidth;
    if (e.clientX < w / 3) prev();
    else if (e.clientX > w * 2 / 3) next();
  });

  var swipe = null;
  var down = new Set();
  deck.addEventListener('pointerdown', function (e) {
    down.add(e.pointerId);
    if (e.pointerType === 'mouse' || down.size > 1 || e.target.closest(NO_NAV)) { swipe = null; return; }
    swipe = { id: e.pointerId, x: e.clientX, y: e.clientY, t: Date.now() };
  });
  function endPointer(e, cancelled) {
    down.delete(e.pointerId);
    if (!swipe || e.pointerId !== swipe.id) return;
    var s = swipe;
    swipe = null;
    if (cancelled || zoomed()) return;
    var dx = e.clientX - s.x;
    var dy = e.clientY - s.y;
    if (Math.abs(dx) >= 50 && Math.abs(dx) > Math.abs(dy) * 1.5 && Date.now() - s.t < 1000) {
      suppressClick = true;
      setTimeout(function () { suppressClick = false; }, 450);
      if (dx < 0) next(); else prev();
    }
  }
  window.addEventListener('pointerup', function (e) { endPointer(e, false); });
  window.addEventListener('pointercancel', function (e) { endPointer(e, true); });

  // Expose a tiny hook for automated checks.
  window.__deck = { go: go, get index() { return current; }, get cap() { return cap; }, total: total };
})();
