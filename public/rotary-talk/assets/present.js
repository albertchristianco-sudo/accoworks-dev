/* Presenter page for the Rotary talk deck (/rotary-talk/present/).
   1. Ask for the presenter key; keep it in sessionStorage for this tab only (never a cookie,
      never the URL).
   2. Load the slides from the audience page, then start deck.js in "present" mode.
   3. Every slide change POSTs the slide number to /api/rotary-talk, which caps the audience.
      While all slides are released, slide changes stay local; only "Lock" resumes publishing.
      Each POST times out after POST_TIMEOUT_MS and is retried, so one hung request on venue
      wifi cannot hold the queue.
   4. The presenter's slide and mode are kept in sessionStorage. On reload the page resumes
      from there and re-sends it; the API (which can lag ~60s behind) is only the fallback.
   An optional notes JSON can be loaded from the presenter's own disk. It is read in memory,
   rendered through an allow-list of tags, and never uploaded. */
(function () {
  'use strict';

  var API = '/api/rotary-talk';
  var DECK_URL = '/rotary-talk/';
  var STORE = 'rotaryPresenterKey';
  var SPOT = 'rotaryPresenterSpot'; // { slide, mode } for this tab
  var MIN_GAP_MS = 1100; // KV takes about one write per second per key
  var POST_TIMEOUT_MS = 5000;
  var TOO_MANY = 'Too many attempts from this network. Wait a few minutes, then paste the key again.';

  var $ = function (id) { return document.getElementById(id); };
  var gate = $('gate');
  var gateKey = $('gate-key');
  var gateMsg = $('gate-msg');
  var stage = $('stage');
  var panel = $('panel');
  var btnPanel = $('btn-panel');
  var statusEl = $('p-status');
  var notesEl = $('p-notes');

  var key = '';
  try { key = sessionStorage.getItem(STORE) || ''; } catch (err) { key = ''; }
  var notes = null; // { "1": DocumentFragment builder input, ... }
  var started = false;
  var quiet = false;
  var knownMode = null; // 'follow' | 'released' once known
  var needsSync = false; // the start-up read was refused; redo it once a key is accepted

  // Read before deck.js fires its first show event, which would overwrite it.
  var savedSpot = readSpot();

  function readSpot() {
    try {
      var v = JSON.parse(sessionStorage.getItem(SPOT) || 'null');
      if (v && Number.isInteger(v.slide) && v.slide >= 1) {
        return { slide: v.slide, mode: v.mode === 'released' ? 'released' : 'follow' };
      }
    } catch (err) { /* private mode or junk */ }
    return null;
  }

  function saveSpot() {
    if (!window.__deck) return;
    try {
      sessionStorage.setItem(SPOT, JSON.stringify({ slide: window.__deck.index + 1, mode: knownMode || 'follow' }));
    } catch (err) { /* private mode */ }
  }

  function setKnownMode(m) {
    knownMode = m;
    saveSpot();
  }

  // fetch with an abort timer; an abort rejects like a network error.
  function timedFetch(url, opts) {
    var ctl = typeof AbortController === 'function' ? new AbortController() : null;
    var timer = ctl ? setTimeout(function () { ctl.abort(); }, POST_TIMEOUT_MS) : 0;
    if (ctl) opts.signal = ctl.signal;
    return fetch(url, opts).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (d) { return { r: r, d: d }; });
    }).then(function (res) { clearTimeout(timer); return res; }, function (err) { clearTimeout(timer); throw err; });
  }

  function forgetKey(msg) {
    key = '';
    try { sessionStorage.removeItem(STORE); } catch (err) { /* private mode */ }
    gateMsg.textContent = msg || '';
    stage.hidden = true;
    gate.hidden = false;
    gateKey.value = '';
    gateKey.focus();
  }

  function setStatus(text, ok) {
    statusEl.textContent = text;
    statusEl.classList.toggle('is-bad', ok === false);
    statusEl.classList.toggle('is-good', ok === true);
  }

  function clock() {
    var d = new Date();
    return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  }

  /* ---------- Publishing (latest position wins, at most one request in flight) ----------
     A queued action (lock / release-all) goes out before a queued slide, so "Lock" then a
     quick Next still reaches the server in that order. */

  var wantedAction = null;
  var wantedSlide = null;
  var sending = false;
  var lastSent = 0;
  var pumpTimer = 0;
  var retryAt = 0; // after a failure, nothing is sent before this time

  function publish(body) {
    if (body.action) {
      needsSync = false; // an explicit Lock / Release beats a pending start-up read
      savedSpot = null;
      wantedAction = body;
      wantedSlide = null; // lock resets to slide 1; release-all opens everything
      setKnownMode(body.action === 'release-all' ? 'released' : 'follow');
    } else {
      wantedSlide = body;
    }
    pump();
  }

  function requeue(body) {
    if (body.action) { if (!wantedAction) wantedAction = body; }
    else if (!wantedSlide && !wantedAction) wantedSlide = body; // a newer position wins
  }

  function pump() {
    if (sending || (!wantedAction && !wantedSlide) || !key) return;
    var wait = Math.max(MIN_GAP_MS - (Date.now() - lastSent), retryAt - Date.now());
    if (wait > 0) {
      clearTimeout(pumpTimer);
      pumpTimer = setTimeout(pump, wait);
      return;
    }
    var body = wantedAction || wantedSlide;
    if (body === wantedAction) wantedAction = null;
    else wantedSlide = null;
    sending = true;
    lastSent = Date.now();
    setStatus('Sending ' + describe(body) + '...');
    timedFetch(API, {
      method: 'POST',
      cache: 'no-store',
      credentials: 'omit',
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + key },
      body: JSON.stringify(body),
    }).then(function (res) {
      if (res.r.ok) {
        // The server returns the state it just wrote (after a lock: follow at 1). A newer
        // queued action has already set the mode it implies, so it wins.
        if (!wantedAction && (res.d.mode === 'released' || res.d.mode === 'follow')) setKnownMode(res.d.mode);
        var mode = res.d.mode === 'released' ? 'all slides released' : 'audience capped at slide ' + res.d.slide;
        setStatus('OK ' + clock() + ': ' + mode + '.', true);
        return;
      }
      if (res.r.status === 401) {
        // Keep the position: it goes out as soon as a key is accepted.
        requeue(body);
        forgetKey('That key was not accepted. Paste it again.');
        return;
      }
      if (res.r.status === 429) {
        requeue(body);
        forgetKey(TOO_MANY);
        return;
      }
      setStatus('Failed ' + clock() + ' (' + res.r.status + '): ' + (res.d.error || 'server error') + ' Retrying.', false);
      retry(body);
    }).catch(function (err) {
      var why = err && err.name === 'AbortError' ? 'no answer in ' + (POST_TIMEOUT_MS / 1000) + 's' : 'no connection';
      setStatus('Failed ' + clock() + ': ' + why + '. Retrying.', false);
      retry(body);
    }).then(function () {
      sending = false;
      pump();
    });
  }

  function retry(body) {
    requeue(body);
    retryAt = Date.now() + 2000; // pump() waits for this, so the 2 s back-off really holds
  }

  function describe(body) {
    if (body.action === 'lock') return 'lock to slide 1';
    if (body.action === 'release-all') return 'release all';
    return 'slide ' + body.slide;
  }

  /* ---------- Notes (local file, in memory only) ---------- */

  var ALLOWED = { UL: 'ul', OL: 'ol', LI: 'li', P: 'p', STRONG: 'strong', B: 'strong', EM: 'em', I: 'em', BR: 'br' };

  // Rebuild the notes HTML from text nodes and an allow-list of tags. Attributes, scripts,
  // links and anything else are dropped, so a notes file cannot run code on this page.
  function safeCopy(src, dst) {
    Array.prototype.forEach.call(src.childNodes, function (n) {
      if (n.nodeType === 3) { dst.appendChild(document.createTextNode(n.nodeValue)); return; }
      if (n.nodeType !== 1) return;
      var tag = ALLOWED[n.tagName];
      if (n.tagName === 'SCRIPT' || n.tagName === 'STYLE' || n.tagName === 'TEMPLATE') return;
      if (!tag) { safeCopy(n, dst); return; }
      var el = document.createElement(tag);
      dst.appendChild(el);
      if (tag !== 'br') safeCopy(n, el);
    });
  }

  function parseNotes(text) {
    var data = JSON.parse(text);
    var map = data && typeof data.slides === 'object' ? data.slides : data;
    if (!map || typeof map !== 'object') throw new Error('no slides');
    var out = {};
    var count = 0;
    Object.keys(map).forEach(function (k) {
      if (!/^\d+$/.test(k)) return;
      var v = map[k];
      var html = typeof v === 'string' ? v : (v && typeof v.html === 'string' ? v.html : '');
      if (!html) return;
      out[k] = html;
      count++;
    });
    if (!count) throw new Error('no slides');
    return out;
  }

  function renderNotes() {
    if (!notes || !window.__deck) return;
    var html = notes[String(window.__deck.index + 1)];
    notesEl.replaceChildren();
    if (!html) {
      var p = document.createElement('p');
      p.textContent = 'Nothing for this slide.';
      notesEl.appendChild(p);
    } else {
      var doc = new DOMParser().parseFromString('<body>' + html + '</body>', 'text/html');
      safeCopy(doc.body, notesEl);
    }
    notesEl.scrollTop = 0;
  }

  $('p-file').addEventListener('change', function (e) {
    var f = e.target.files && e.target.files[0];
    if (!f) return;
    f.text().then(function (text) {
      notes = parseNotes(text);
      notesEl.hidden = false;
      renderNotes();
      setStatus('Loaded ' + f.name + ' (stays on this laptop).', true);
    }).catch(function () {
      setStatus('Could not read ' + f.name + '. Pick the notes.json file.', false);
    });
    e.target.value = '';
  });

  /* ---------- Panel ---------- */

  function setPanel(open) {
    panel.hidden = !open;
    btnPanel.setAttribute('aria-expanded', String(open));
  }
  btnPanel.addEventListener('click', function () { setPanel(panel.hidden); });
  $('p-hide').addEventListener('click', function () { setPanel(false); btnPanel.focus(); });
  document.addEventListener('keydown', function (e) {
    if (e.altKey || e.ctrlKey || e.metaKey || !started) return;
    if (e.target && e.target.closest && e.target.closest('input, textarea, select')) return;
    if (!$('help').hidden) return;
    if (e.key === 'p' || e.key === 'P') { e.preventDefault(); setPanel(panel.hidden); }
  });

  function goQuiet(i) {
    quiet = true;
    try { window.__deck.go(i); } finally { quiet = false; }
  }

  $('p-prev').addEventListener('click', function () { window.__deck.go(window.__deck.index - 1); });
  $('p-next').addEventListener('click', function () { window.__deck.go(window.__deck.index + 1); });
  $('p-lock').addEventListener('click', function () {
    goQuiet(0);
    publish({ action: 'lock' });
  });
  $('p-release').addEventListener('click', function () {
    var n = window.__deck ? window.__deck.total : document.querySelectorAll('#deck > .slide').length;
    if (!window.confirm('Release all ' + (n > 0 ? n + ' ' : '') + 'slides to the audience? Use this after the talk.')) return;
    publish({ action: 'release-all' });
  });
  $('p-signout').addEventListener('click', function () { forgetKey('Key forgotten for this tab.'); });

  function onShow(e) {
    var i = e.detail.index;
    $('p-slide').textContent = String(i + 1);
    if (window.__deck) $('p-total').textContent = String(window.__deck.total);
    var s = document.querySelectorAll('#deck > .slide')[i];
    $('p-title').textContent = s ? '(' + (s.getAttribute('data-title') || '') + ')' : '';
    renderNotes();
    // A real move by the presenter beats a start-up read that has not come back yet.
    if (!quiet && needsSync && key) { needsSync = false; savedSpot = null; }
    if (started && !needsSync && window.__deck) saveSpot();
    if (quiet) return;
    if (knownMode === 'released') {
      setStatus('All slides are released, so slide changes are not sent. Lock to slide 1 to resume.');
      return;
    }
    publish({ slide: i + 1 });
  }

  /* ---------- Start ---------- */

  function loadScript(src) {
    return new Promise(function (resolve, reject) {
      var s = document.createElement('script');
      s.src = src;
      s.onload = resolve;
      s.onerror = reject;
      document.body.appendChild(s);
    });
  }

  function start() {
    gate.hidden = true;
    stage.hidden = false;
    if (started) return;
    started = true;
    setStatus('Loading slides...');
    fetch(DECK_URL, { cache: 'no-store', credentials: 'omit' })
      .then(function (r) { if (!r.ok) throw new Error('deck ' + r.status); return r.text(); })
      .then(function (html) {
        // DOMParser documents are inert: nothing in them loads or runs.
        var src = new DOMParser().parseFromString(html, 'text/html').getElementById('deck');
        if (!src) throw new Error('no deck');
        var deck = $('deck');
        Array.prototype.forEach.call(src.children, function (n) {
          if (n.matches('section.slide')) deck.appendChild(document.importNode(n, true));
        });
        return loadScript('assets/deck.js');
      })
      .then(function () {
        if (!window.__deck) throw new Error('deck did not start');
        document.addEventListener('deck:show', onShow);
        // Label the panel for the slide deck.js opened on; the presenter has not moved yet.
        // needsSync keeps this first show from overwriting the saved spot.
        needsSync = true;
        quiet = true;
        try { onShow({ detail: { index: window.__deck.index } }); } finally { quiet = false; }
        sync();
      })
      .catch(function (err) {
        setStatus('Could not start: ' + (err && err.message ? err.message : 'error') + '. Reload the page.', false);
      });
  }

  // Where to stand after (re)loading. This tab's own last slide wins: it is newer than
  // anything KV can return. Without one, ask the API with the key (skips the edge cache,
  // may still trail by up to ~60s).
  function sync() {
    var total = document.querySelectorAll('#deck > .slide').length;
    if (savedSpot && savedSpot.slide <= total) {
      var spot = savedSpot;
      savedSpot = null;
      needsSync = false;
      goQuiet(spot.slide - 1);
      if (spot.mode === 'released') {
        setKnownMode('released');
        setStatus('Resumed at slide ' + spot.slide + '. All slides are released. Lock to slide 1 to resume.', true);
      } else {
        setKnownMode('follow');
        publish({ slide: spot.slide }); // re-send: KV may still hold an older slide
      }
      return;
    }
    if (!key) return; // the gate is showing; sync runs again after a key is accepted
    timedFetch(API, {
      cache: 'no-store',
      credentials: 'omit',
      headers: { authorization: 'Bearer ' + key },
    }).then(function (res) {
      if (res.r.status === 401) { forgetKey('That key was not accepted. Paste it again.'); return; }
      if (res.r.status === 429) { forgetKey(TOO_MANY); return; }
      if (!needsSync) return; // the presenter already moved and published; keep that
      needsSync = false;
      var st = res.r.ok ? res.d : null;
      if (st && Number.isInteger(st.slide)) {
        // Released is shown and keeps slide changes local, but Lock always publishes and
        // switches back to follow, so a stale "released" never blocks it.
        if (!wantedAction && (st.mode === 'released' || st.mode === 'follow')) knownMode = st.mode;
        if (st.mode === 'follow') goQuiet(st.slide - 1);
        saveSpot();
        setStatus(st.mode === 'released'
          ? 'Connected. All slides are released. Lock to slide 1 before the talk.'
          : 'Connected. Audience is at slide ' + st.slide + '.', true);
      } else {
        saveSpot();
        setStatus('Slides loaded, but the audience position could not be read.', false);
      }
    }).catch(function () {
      if (!needsSync) return;
      needsSync = false;
      saveSpot();
      setStatus('Slides loaded, but the audience position could not be read.', false);
    });
  }

  gate.addEventListener('submit', function (e) {
    e.preventDefault();
    var v = gateKey.value.trim();
    if (!v) { gateMsg.textContent = 'Paste the presenter key.'; return; }
    key = v;
    gateKey.value = '';
    try { sessionStorage.setItem(STORE, key); } catch (err) { /* private mode: key lives in memory */ }
    gateMsg.textContent = '';
    start();
    if (needsSync && window.__deck) sync();
    pump(); // anything queued while the key was missing
  });

  if (key) start();
  else gateKey.focus();
})();
