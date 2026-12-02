/* Presenter page for the Rotary talk deck (/rotary-talk/present/).
   1. Ask for the presenter key; keep it in sessionStorage for this tab only (never a cookie,
      never the URL).
   2. Load the slides from the audience page, then start deck.js in "present" mode.
   3. Every slide change POSTs the slide number to /api/rotary-talk, which caps the audience.
      While all slides are released, slide changes stay local; only "Lock" resumes publishing.
   An optional notes JSON can be loaded from the presenter's own disk. It is read in memory,
   rendered through an allow-list of tags, and never uploaded. */
(function () {
  'use strict';

  var API = '/api/rotary-talk';
  var DECK_URL = '/rotary-talk/';
  var STORE = 'rotaryPresenterKey';
  var MIN_GAP_MS = 1100; // KV takes about one write per second per key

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

  function publish(body) {
    if (body.action) {
      wantedAction = body;
      wantedSlide = null; // lock resets to slide 1; release-all opens everything
      knownMode = body.action === 'release-all' ? 'released' : 'follow';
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
    var wait = MIN_GAP_MS - (Date.now() - lastSent);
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
    fetch(API, {
      method: 'POST',
      cache: 'no-store',
      credentials: 'omit',
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + key },
      body: JSON.stringify(body),
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (d) { return { r: r, d: d }; });
    }).then(function (res) {
      if (res.r.ok) {
        if (!wantedAction && (res.d.mode === 'released' || res.d.mode === 'follow')) knownMode = res.d.mode;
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
      setStatus('Failed ' + clock() + ' (' + res.r.status + '): ' + (res.d.error || 'server error') + ' Retrying.', false);
      retry(body);
    }).catch(function () {
      setStatus('Failed ' + clock() + ': no connection. Retrying.', false);
      retry(body);
    }).then(function () {
      sending = false;
      pump();
    });
  }

  function retry(body) {
    requeue(body);
    clearTimeout(pumpTimer);
    pumpTimer = setTimeout(pump, 2000);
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
    if (!window.confirm('Release all 25 slides to the audience? Use this after the talk.')) return;
    publish({ action: 'release-all' });
  });
  $('p-signout').addEventListener('click', function () { forgetKey('Key forgotten for this tab.'); });

  function onShow(e) {
    var i = e.detail.index;
    $('p-slide').textContent = String(i + 1);
    var s = document.querySelectorAll('#deck > .slide')[i];
    $('p-title').textContent = s ? '(' + (s.getAttribute('data-title') || '') + ')' : '';
    renderNotes();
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
        quiet = true;
        try { onShow({ detail: { index: window.__deck.index } }); } finally { quiet = false; }
        return fetch(API, { cache: 'no-store', credentials: 'omit' }).then(function (r) { return r.ok ? r.json() : null; });
      })
      .then(function (st) {
        if (st && Number.isInteger(st.slide)) {
          if (!wantedAction && (st.mode === 'released' || st.mode === 'follow')) knownMode = st.mode;
          if (st.mode === 'follow') goQuiet(st.slide - 1);
          setStatus(st.mode === 'released'
            ? 'Connected. All slides are released. Lock to slide 1 before the talk.'
            : 'Connected. Audience is at slide ' + st.slide + '.', true);
        } else {
          setStatus('Slides loaded, but the audience position could not be read.', false);
        }
      })
      .catch(function (err) {
        setStatus('Could not start: ' + (err && err.message ? err.message : 'error') + '. Reload the page.', false);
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
    pump(); // anything queued while the key was missing
  });

  if (key) start();
  else gateKey.focus();
})();
