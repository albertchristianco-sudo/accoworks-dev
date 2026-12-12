/* Character Forge: party mode for the Barovia table.
   Loaded by the Forge page and the party roster. It does nothing on the Forge
   page unless the address has ?c=<slug>, so solo use is unchanged.

   With ?c=<slug> the sheet comes from the party server (api/forge) after the
   party PIN (or the DM PIN) is entered, instead of from this browser's
   storage. The Forge's own save() and load() hand over to window.RF_PARTY in
   that mode, so the solo character in localStorage is never touched.
   "Save to party" sends the sheet with the version it was loaded at; if
   someone saved in between, the server answers 409 and nothing is
   overwritten.

   The PIN is kept in sessionStorage (this tab only) and sent as
   Authorization: Bearer. The feat step's own Status field is locked here:
   the server owns each choice's status (featNotes[slot].status and
   featNoteFor), and only the DM PIN can change it, from the panel below.
   A decision carries the signature (a SHA-256 hash, sent back exactly as
   loaded) of the choice the DM was shown; if the
   player has changed it since, the server answers 409 and nothing changes.
   A stored sheet the Forge cannot read is reported, with Reload still
   available, instead of breaking the page. */
(function () {
  'use strict';

  var SCRIPT = document.currentScript;
  var API = new URL('api/forge/', SCRIPT && SCRIPT.src ? SCRIPT.src : location.href).href;
  var PIN_KEY = 'forge-party-pin';
  var SLUG_RE = /^[a-z0-9-]{1,40}$/;
  var STATUS_LABEL = { pending: 'Pending DM approval', approved: 'DM approved', rejected: 'Rejected by the DM' };

  function getPin() { try { return sessionStorage.getItem(PIN_KEY) || ''; } catch (e) { return ''; } }
  function setPin(p) { try { if (p) sessionStorage.setItem(PIN_KEY, p); else sessionStorage.removeItem(PIN_KEY); } catch (e) { /* private mode */ } }

  function call(method, path, pin, body) {
    var init = { method: method, headers: { authorization: 'Bearer ' + pin }, cache: 'no-store' };
    if (body !== undefined) { init.headers['content-type'] = 'application/json'; init.body = JSON.stringify(body); }
    return fetch(API + path, init).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (data) { return { status: res.status, data: data }; });
    });
  }

  /* A sheet from the server is someone else's input: the Forge writes the
     rolled scores, point-buy values and assignments into its markup as
     numbers, so anything that is not a number is dropped here, before
     parseImport()/hydrate() (the server refuses such a sheet too). The step
     is this tab's own. */
  function isObj(v) { return v !== null && typeof v === 'object' && !Array.isArray(v); }
  function isInt(v) { return typeof v === 'number' && Math.floor(v) === v && isFinite(v); }
  function cleanSheet(sheet) {
    if (!isObj(sheet)) return sheet;
    var s = JSON.parse(JSON.stringify(sheet));
    s.step = 0;
    ['rolls', 'hpRolls'].forEach(function (k) {
      if (s[k] !== undefined) s[k] = Array.isArray(s[k]) ? s[k].filter(isInt) : [];
    });
    if (s.pointBuy !== undefined) {
      if (!isObj(s.pointBuy)) delete s.pointBuy;
      else Object.keys(s.pointBuy).forEach(function (a) { if (!isInt(s.pointBuy[a])) s.pointBuy[a] = 8; });
    }
    if (s.assign !== undefined) {
      if (!isObj(s.assign)) delete s.assign;
      else Object.keys(s.assign).forEach(function (a) {
        var x = s.assign[a];
        if (!(x === '' || isInt(x) || (typeof x === 'string' && /^[0-5]$/.test(x)))) s.assign[a] = '';
      });
    }
    return s;
  }
  window.RF_PARTY_CLEAN = cleanSheet;

  function el(tag, attrs, text) {
    var n = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (k) { n.setAttribute(k, attrs[k]); });
    if (text !== undefined) n.textContent = text;
    return n;
  }

  function errorText(r, what) {
    if (r.status === 401) return 'That PIN is not right.';
    if (r.status === 403) return 'Only the DM can do that.';
    if (r.status === 404) return 'There is no party character called "' + what + '".';
    if (r.status === 429) return 'Too many tries from this connection. Wait a few minutes and try again.';
    if (r.status === 503) return 'The party sheets are not set up on the server yet.';
    return (r.data && r.data.error) || 'The party server did not answer. Check the connection and try again.';
  }

  var STYLE =
    '.party-locked .toolbar, .party-locked #progress, .party-locked #steps{display:none}' +
    '.party-bar{background:var(--white); border-radius:var(--r-tile); padding:16px 20px; margin:0 0 18px; display:flex; flex-wrap:wrap; gap:10px 14px; align-items:center}' +
    '.party-bar .party-title{font-weight:600}' +
    '.party-bar .party-meta{color:var(--slate); font-size:14px}' +
    '.party-bar .spacer{flex:1 1 auto}' +
    '.party-bar .party-msg{flex:1 1 100%; margin:0; font-size:14px}' +
    '.party-bar .party-msg.warn{color:var(--ink); font-weight:600}' +
    '.party-bar .party-dirty{color:var(--ink); font-size:14px; font-weight:600}' +
    '.party-pin{display:flex; flex-wrap:wrap; gap:10px; align-items:flex-end; flex:1 1 100%}' +
    '.party-pin .field{margin:0; min-width:min(260px, 100%)}' +
    '.party-feats{flex:1 1 100%; display:grid; gap:8px; margin-top:4px}' +
    '.party-feat{display:flex; flex-wrap:wrap; gap:8px 12px; align-items:center; background:var(--paper); border-radius:var(--r-inner); padding:10px 14px}' +
    '.party-feat .what{flex:1 1 240px}' +
    '.party-feat .why{flex:1 1 100%; color:var(--slate); font-size:14px; margin:0; white-space:pre-wrap}' +
    '.party-feat .st{font-size:14px; font-weight:600}' +
    '@media print{.party-bar{display:none}}';

  function addStyle() { document.head.appendChild(el('style', { 'data-party': '' }, STYLE)); }

  /* ================= Forge page: ?c=<slug> ================= */

  function forgePage(slug) {
    var APP = window.RF_APP;
    var state = { loaded: false, version: 0, role: '', feats: [], baseline: '', name: slug };

    /* The Forge calls changed() from save(), on every redraw and keystroke. */
    window.RF_PARTY = { active: true, slug: slug, changed: function () { if (state.loaded) showDirty(); } };

    var bar, msg, dirtyEl, metaEl, titleEl, featsEl, saveBtn;

    function snapshot() {
      var s = JSON.parse(JSON.stringify(APP.getState()));
      delete s.step;
      delete s.featNoteFor; /* server-owned, like the status */
      if (s.featNotes) Object.keys(s.featNotes).forEach(function (k) { if (s.featNotes[k]) delete s.featNotes[k].status; });
      return JSON.stringify(s);
    }
    function isDirty() { return state.loaded && snapshot() !== state.baseline; }
    function showDirty() { if (dirtyEl) dirtyEl.hidden = !isDirty(); }
    function say(text, warn) { msg.textContent = text || ''; msg.className = 'party-msg' + (warn ? ' warn' : ' muted'); msg.hidden = !text; }

    /* The server owns each feat's status: put it on the sheet's notes, and
       the approved feat name on featNoteFor, as the feat step expects. */
    function overlayStatuses() {
      var S = APP.getState();
      if (!S.featNotes || typeof S.featNotes !== 'object') return;
      var anchors = {};
      state.feats.forEach(function (f) {
        if (f.kind !== 'feat' || !S.featNotes[f.slot]) return;
        var ok = f.status === 'approved';
        S.featNotes[f.slot].status = ok ? 'approved' : 'pending';
        if (ok) anchors[f.slot] = f.featName;
      });
      if (Object.keys(anchors).length) S.featNoteFor = anchors; else delete S.featNoteFor;
    }

    /* A player cannot set the status on the sheet: the DM decides it here. */
    function lockStatusFields() {
      var steps = document.getElementById('steps');
      if (!steps) return;
      steps.querySelectorAll('select[data-featnote$=".status"]').forEach(function (s) {
        s.disabled = true;
        s.title = 'Set by the DM on the party server';
      });
    }

    function renderFeats() {
      featsEl.textContent = '';
      featsEl.hidden = !state.feats.length;
      if (featsEl.hidden) return;
      state.feats.forEach(function (f) {
        var row = el('div', { class: 'party-feat', 'data-party-feat': f.slot });
        var label = (f.level ? 'Level ' + f.level + ' ' : '') + (f.kind === 'feat' ? 'feat: ' : 'ability scores: ') + f.featName;
        row.appendChild(el('span', { class: 'what' }, label));
        row.appendChild(el('span', { class: 'st', 'data-status': f.status }, STATUS_LABEL[f.status] || f.status));
        if (f.link) {
          var a = el('a', { href: f.link, target: '_blank', rel: 'noopener noreferrer' }, 'Rules link');
          if (/^https?:\/\//i.test(f.link)) row.appendChild(a);
        }
        if (state.role === 'dm') {
          [['approved', 'Approve'], ['rejected', 'Reject']].forEach(function (p) {
            if (f.status === p[0]) return;
            var b = el('button', { type: 'button', 'data-decide': p[0] }, p[1]);
            b.addEventListener('click', function () { decide(f, p[0], b); });
            row.appendChild(b);
          });
        }
        if (f.why) row.appendChild(el('p', { class: 'why' }, 'Why: ' + f.why));
        featsEl.appendChild(row);
      });
    }

    function showSheet() {
      titleEl.textContent = state.name;
      metaEl.textContent = 'Party sheet, version ' + state.version + (state.role === 'dm' ? ' · DM' : '');
      document.body.classList.remove('party-locked');
      bar.querySelector('.party-pin').hidden = true;
      bar.querySelectorAll('[data-party-loaded]').forEach(function (n) { n.hidden = false; });
      renderFeats();
      showDirty();
    }

    /* The sheet arrived but the Forge cannot read it: keep what was on the
       page, say so, and leave Reload and Forget PIN within reach. The DM can
       restore an earlier version (data/barovia/forge-party.md). */
    function unreadable(detail) {
      say('This party sheet could not be read' + (detail ? ': ' + detail + (/[.!?]$/.test(detail) ? '' : '.') : '.') +
        ' Press Reload to try again. If it keeps failing, ask the DM to restore an earlier version.', true);
      bar.querySelector('.party-pin').hidden = true;
      bar.querySelectorAll('[data-party-reload], [data-party-lock]').forEach(function (n) { n.hidden = false; });
    }

    function apply(data) {
      var prev = APP.getState(), wasLoaded = state.loaded;
      state.loaded = false;
      try {
        var r = APP.parseImport(JSON.stringify(cleanSheet(data.sheet)));
        if (!r.ok) throw new Error(r.error);
        APP.setState(r.state);
        APP.normalize();
        APP.render();
      } catch (e) {
        APP.setState(prev);
        state.loaded = wasLoaded;
        try { APP.render(); } catch (e2) { /* the party bar still works */ }
        unreadable(e && e.message ? String(e.message).slice(0, 200) : '');
        return false;
      }
      state.version = data.sheetVersion; state.role = data.role; state.feats = data.feats || []; state.name = data.name || slug;
      state.baseline = snapshot();
      state.loaded = true;
      showSheet();
      return true;
    }

    function open(pin) {
      say('Opening the party sheet…');
      return call('GET', 'c/' + slug, pin).then(function (r) {
        if (r.status !== 200) {
          if (r.status === 401) setPin('');
          say(errorText(r, slug), true);
          return;
        }
        setPin(pin);
        if (apply(r.data)) say('');
      }, function () { say(errorText({ status: 0 }), true); });
    }

    function save() {
      var pin = getPin();
      if (!pin) { say('Enter the PIN again to save.', true); return; }
      saveBtn.disabled = true;
      say('Saving…');
      var sheet = APP.getState();
      call('PUT', 'c/' + slug + '/sheet', pin, { sheet: sheet, expectedVersion: state.version }).then(function (r) {
        saveBtn.disabled = false;
        if (r.status === 200) {
          state.version = r.data.sheetVersion;
          state.feats = r.data.feats || [];
          overlayStatuses();
          state.baseline = snapshot();
          showSheet();
          say('Saved to the party as version ' + state.version + '.');
          return;
        }
        if (r.status === 409) {
          say('Not saved. Someone saved ' + state.name + ' after you opened it (now version ' + r.data.sheetVersion +
            '). Export JSON to keep your changes, then press Reload to get theirs.', true);
          return;
        }
        say('Not saved. ' + errorText(r, slug), true);
      }, function () { saveBtn.disabled = false; say('Not saved. ' + errorText({ status: 0 }), true); });
    }

    function reload() {
      if (isDirty() && !window.confirm('Reload ' + state.name + ' from the party? Your unsaved changes here will be lost.')) return;
      var pin = getPin();
      if (!pin) { location.reload(); return; }
      open(pin);
    }

    function decide(f, status, btn) {
      var slot = f.slot;
      btn.disabled = true;
      call('POST', 'c/' + slug + '/feat/' + slot, getPin(), { status: status, signature: f.signature }).then(function (r) {
        btn.disabled = false;
        if (r.status === 409) {
          say('Not changed. The player changed this choice after you opened it. Press Reload to see it, then decide again.', true);
          return;
        }
        if (r.status !== 200) { say(errorText(r, slug), true); return; }
        state.feats = state.feats.map(function (f) { return f.slot === slot ? r.data.feat : f; });
        var clean = !isDirty();
        overlayStatuses();
        if (clean) state.baseline = snapshot();
        renderFeats();
        showDirty();
        say((status === 'approved' ? 'Approved' : 'Rejected') + '. The player sees it when they reload.');
      }, function () { btn.disabled = false; say(errorText({ status: 0 }), true); });
    }

    function build() {
      addStyle();
      document.body.classList.add('party-locked');
      bar = el('section', { class: 'party-bar noprint', 'aria-label': 'Party sheet', 'data-party-bar': '' });
      titleEl = el('span', { class: 'party-title' }, 'Party sheet');
      metaEl = el('span', { class: 'party-meta' }, slug);
      dirtyEl = el('span', { class: 'party-dirty', 'data-party-dirty': '' }, 'Unsaved changes');
      dirtyEl.hidden = true;
      saveBtn = el('button', { type: 'button', class: 'primary', 'data-party-save': '', 'data-party-loaded': '' }, 'Save to party');
      var reloadBtn = el('button', { type: 'button', 'data-party-reload': '', 'data-party-loaded': '' }, 'Reload');
      var lockBtn = el('button', { type: 'button', class: 'ghost', 'data-party-lock': '', 'data-party-loaded': '' }, 'Forget PIN');
      var roster = el('a', { href: 'party/', class: 'party-meta' }, 'Party roster');
      [saveBtn, reloadBtn, lockBtn].forEach(function (b) { b.hidden = true; });

      var form = el('form', { class: 'party-pin', autocomplete: 'off' });
      var field = el('div', { class: 'field' });
      field.appendChild(el('label', { for: 'party-pin-input' }, 'Party PIN (the DM enters the DM PIN)'));
      var input = el('input', { type: 'password', id: 'party-pin-input', autocomplete: 'current-password', required: '' });
      field.appendChild(input);
      form.appendChild(field);
      form.appendChild(el('button', { type: 'submit', class: 'primary' }, 'Open sheet'));
      form.addEventListener('submit', function (e) { e.preventDefault(); if (input.value) open(input.value); });

      msg = el('p', { class: 'party-msg muted', role: 'status', 'aria-live': 'polite' });
      msg.hidden = true;
      featsEl = el('div', { class: 'party-feats', 'data-party-feats': '' });
      featsEl.hidden = true;

      [titleEl, metaEl, roster, el('span', { class: 'spacer' }), dirtyEl, saveBtn, reloadBtn, lockBtn, form, msg, featsEl].forEach(function (n) { bar.appendChild(n); });
      var toolbar = document.querySelector('.toolbar');
      toolbar.parentNode.insertBefore(bar, toolbar);

      saveBtn.addEventListener('click', save);
      reloadBtn.addEventListener('click', reload);
      lockBtn.addEventListener('click', function () {
        if (isDirty() && !window.confirm('Forget the PIN? Your unsaved changes here will be lost.')) return;
        state.loaded = false; setPin(''); location.reload();
      });
      window.addEventListener('beforeunload', function (e) { if (isDirty()) { e.preventDefault(); e.returnValue = ''; } });

      var foot = document.querySelector('.foot');
      if (foot) foot.textContent = 'Character Forge, party sheet. Changes stay in this tab until you press Save to party.';
      var steps = document.getElementById('steps');
      if (steps) new MutationObserver(lockStatusFields).observe(steps, { childList: true, subtree: true });

      var pin = getPin();
      if (pin) open(pin); else input.focus();
    }

    /* After the Forge's own boot, which also waits for DOMContentLoaded. */
    if (document.readyState === 'complete') build();
    else document.addEventListener('DOMContentLoaded', build);
  }

  /* ================= Roster page ================= */

  function rosterPage(list) {
    var pin = getPin();
    if (!pin) return;
    call('GET', 'party', pin).then(function (r) {
      if (r.status !== 200) return;
      r.data.characters.forEach(function (c) {
        var meta = list.querySelector('[data-slug="' + c.slug + '"] [data-roster-meta]');
        if (!meta) return;
        var line = 'Level ' + c.level + ' ' + c.cls + (c.subclass ? ' (' + c.subclass + ')' : '');
        if (c.pendingChoices) line += ' · ' + c.pendingChoices + ' waiting for the DM';
        meta.textContent = line;
      });
    }, function () { /* the static list still works */ });
  }

  var slug = new URLSearchParams(location.search).get('c') || '';
  var roster = document.querySelector('[data-party-roster]');
  if (roster) rosterPage(roster);
  else if (slug && SLUG_RE.test(slug) && window.RF_APP) forgePage(slug);
})();
