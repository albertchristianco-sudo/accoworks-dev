/* Barovia table (party/table/): every character's HP and the initiative
   order, read through the live state API with the party PIN, then kept up
   to date with the poll token (no PIN check per poll). Only the DM PIN can
   change initiative; the server enforces it. Names are written with
   textContent only. Max HP comes from the Forge engine's compute(), loaded
   from the Forge page itself, exactly as party sheets compute it. */
(function () {
  'use strict';

  var SCRIPT = document.currentScript;
  var BASE = SCRIPT && SCRIPT.src ? SCRIPT.src : location.href;
  var API = new URL('api/forge/', BASE).href;
  var FORGE = new URL('./', BASE).href;
  var PIN_KEY = 'forge-party-pin';
  var POLL_VISIBLE_MS = 3000, POLL_HIDDEN_MS = 15000;

  var $ = function (s) { return document.querySelector(s); };
  var msg = $('[data-msg]'), form = $('[data-pin-form]'), input = $('#table-pin'), main = $('[data-table]');
  var rows = {};
  document.querySelectorAll('article[data-slug]').forEach(function (card) {
    var slug = card.getAttribute('data-slug');
    card.prepend(window.RF_PARTY_PORTRAIT(slug));
    rows[slug] = { card: card, max: null, version: null, live: null };
  });

  var pin = '', token = '', role = '', init = null, timer = 0, engine = null;
  var busy = false, initOff = false, retry = $('[data-retry]');

  function getPin() { try { return sessionStorage.getItem(PIN_KEY) || ''; } catch (e) { return ''; } }
  function setPin(p) { try { if (p) sessionStorage.setItem(PIN_KEY, p); else sessionStorage.removeItem(PIN_KEY); } catch (e) { /* private mode */ } }
  function say(text, warn) { msg.textContent = text || ''; msg.className = warn ? 'warn' : 'muted'; }

  function call(method, path, opts) {
    var h = {};
    if (opts.token) h['x-forge-poll'] = opts.token; else h.authorization = 'Bearer ' + pin;
    var init2 = { method: method, headers: h, cache: 'no-store' };
    if (opts.body !== undefined) { h['content-type'] = 'application/json'; init2.body = JSON.stringify(opts.body); }
    return fetch(API + path, init2).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (data) { return { status: res.status, data: data }; });
    });
  }
  function errorText(r) {
    if (r.status === 401) return 'That PIN is not right.';
    if (r.status === 403) return 'Only the DM can do that.';
    if (r.status === 429) return 'Too many tries from this connection. Wait a few minutes.';
    return (r.data && r.data.error) || 'The party server did not answer.';
  }

  /* The Forge engine (RF_DATA + RF_APP), from the Forge page's own inline
     scripts. Without it the table still shows damage taken. */
  function loadEngine() {
    if (engine) return engine;
    engine = fetch(FORGE, { cache: 'no-store' }).then(function (res) { return res.text(); }).then(function (html) {
      var code = [], re = /<script>([\s\S]*?)<\/script>/g, m;
      while ((m = re.exec(html))) code.push(m[1]);
      var s = document.createElement('script');
      s.textContent = code.join('\n;\n');
      document.head.appendChild(s);
      return window.RF_APP || null;
    }).catch(function () { return null; });
    return engine;
  }
  function sheetStats(APP, sheet) {
    try {
      var r = APP.parseImport(JSON.stringify(window.RF_PARTY_CLEAN(sheet)));
      if (!r.ok) return null;
      APP.setState(r.state);
      APP.normalize();
      var stats = APP.compute(APP.getState());
      return { max: window.RF_PARTY_MAXIMA(stats).hp, label: 'Level ' + stats.level + ' ' + stats.cls };
    } catch (e) { return null; }
  }
  function loadSheet(slug) {
    if (rows[slug].loading) return rows[slug].loading;
    rows[slug].loading = Promise.all([loadEngine(), call('GET', 'c/' + slug, {})]).then(function (x) {
      var APP = x[0], r = x[1];
      if (r.status !== 200) return;
      rows[slug].version = r.data.sheetVersion;
      var stats = APP && sheetStats(APP, r.data.sheet);
      rows[slug].max = stats ? stats.max : null;
      rows[slug].card.querySelector('[data-class]').textContent = stats ? stats.label : '';
      renderHp(slug);
    }).then(function () { rows[slug].loading = null; }, function () { rows[slug].loading = null; });
    return rows[slug].loading;
  }

  function renderHp(slug) {
    var row = rows[slug], card = row.card, live = row.live;
    var hp = window.RF_PARTY_HEALTH(row.max, live);
    card.setAttribute('data-health', hp.label);
    card.querySelector('[data-hp]').textContent = hp.value;
    card.querySelector('[data-temp]').textContent = live && live.tempHp ? '+' + live.tempHp + ' temp' : '';
    card.querySelector('progress').value = hp.percent;
    card.querySelector('[data-condition]').textContent = hp.label;
    var saves = live && live.deathSaves;
    card.querySelector('[data-saves]').textContent = hp.label === 'Down' && saves
      ? saves.successes + ' saves · ' + saves.failures + ' failed' : '';
  }

  function renderInit() {
    var list = $('[data-order]'), dm = role === 'dm';
    list.textContent = '';
    $('[data-round]').textContent = String(init.round);
    $('[data-empty]').hidden = init.order.length > 0;
    init.order.forEach(function (o, i) {
      var li = document.createElement('li');
      if (i === init.turn) { li.className = 'now'; li.setAttribute('aria-current', 'true'); }
      var n = document.createElement('span'); n.className = 'n'; n.textContent = o.name;
      var v = document.createElement('span'); v.className = 'i'; v.textContent = String(o.init);
      li.appendChild(n); li.appendChild(v);
      if (dm) {
        var x = document.createElement('button');
        x.type = 'button'; x.textContent = '×'; x.title = 'Remove ' + o.name; x.setAttribute('aria-label', 'Remove ' + o.name);
        x.addEventListener('click', function () {
          var order = init.order.slice(); order.splice(i, 1);
          var turn = i < init.turn ? init.turn - 1 : init.turn;
          send({ round: init.round, turn: Math.min(turn, Math.max(order.length - 1, 0)), order: order });
        });
        li.appendChild(x);
      }
      list.appendChild(li);
    });
    $('[data-dm]').hidden = !dm;
  }

  /* One DM change at a time: controls are off while a POST is in flight. */
  function setBusy(on) {
    busy = on;
    document.querySelectorAll('[data-dm] button, [data-dm] input, [data-order] button').forEach(function (b) { b.disabled = on; });
  }
  /* Resolves true when the server took the change. */
  function send(next) {
    if (busy) return Promise.resolve(false);
    setBusy(true);
    return call('POST', 'initiative', { body: next }).then(function (r) {
      setBusy(false);
      if (r.status === 401) { lockOut(errorText(r)); return false; }
      if (r.status !== 200) { say(errorText(r), true); return false; }
      say('');
      init = r.data.initiative;
      renderInit();
      return true;
    }, function () { setBusy(false); say('Not sent. Check the connection.', true); return false; });
  }

  /* A refused PIN or token: stop polling and ask for the PIN again, so a
     stale PIN never keeps counting as a wrong one. */
  function lockOut(text) {
    clearTimeout(timer);
    pin = ''; token = '';
    setPin('');
    form.hidden = false; main.hidden = true; retry.hidden = true;
    say(text, true);
  }
  /* open() failed for another reason (429, 5xx, network): PIN form + Retry. */
  function cannotOpen(text) {
    clearTimeout(timer);
    token = '';
    form.hidden = false; main.hidden = true; retry.hidden = !pin;
    say(text, true);
  }

  function schedule() {
    clearTimeout(timer);
    timer = setTimeout(poll, document.hidden ? POLL_HIDDEN_MS : POLL_VISIBLE_MS);
  }
  function poll() {
    if (!token) return;
    var skip = Promise.resolve({ status: 0 });
    Promise.all([call('GET', 'poll?since=0', { token: token }), initOff ? skip : call('GET', 'initiative', { token: token })]).then(function (x) {
      var p = x[0], i = x[1];
      if (p.status === 401 || p.status === 403 || i.status === 401 || i.status === 403) { lockOut('Enter the PIN again.'); return false; }
      if (p.status === 503) { clearTimeout(timer); say(errorText(p), true); return false; }
      if (i.status === 503) initOff = true;
      if (p.status === 200) {
        // since=0 omits characters without a live row. Only assume zero
        // damage for them after the first successful poll.
        p.data.live.forEach(function (l) { if (rows[l.slug]) rows[l.slug].live = l; });
        Object.keys(rows).forEach(function (slug) {
          if (!rows[slug].live) rows[slug].live = { hpDamage: 0, tempHp: 0 };
          renderHp(slug);
        });
        p.data.sheets.forEach(function (s) { if (rows[s.slug] && rows[s.slug].version !== s.sheetVersion) loadSheet(s.slug); });
      }
      if (i.status === 200 && !busy && (!init || i.data.initiative.rev !== init.rev)) { init = i.data.initiative; renderInit(); }
      say(p.status === 200 && (i.status === 200 || i.status === 0) ? '' : errorText(p.status === 200 ? i : p), true);
      return true;
    }, function () { say('Lost the connection; retrying.', true); return true; }).then(function (again) { if (again && token) schedule(); });
  }

  function open() {
    clearTimeout(timer);
    retry.hidden = true; initOff = false;
    say('Opening the table…');
    return call('GET', 'initiative', {}).then(function (r) {
      /* Initiative not set up (503): HP still shows, through the live route's token. */
      if (r.status !== 503) return r;
      initOff = true;
      return call('GET', 'c/' + Object.keys(rows)[0] + '/live', {}).then(function (l) {
        return l.status !== 200 ? l : { status: 200, data: { role: '', pollToken: l.data.pollToken, initiative: { round: 1, turn: 0, order: [], rev: -1 } } };
      });
    }).then(function (r) {
      if (r.status === 401 || r.status === 403) { lockOut(errorText(r)); return; }
      if (r.status !== 200) { cannotOpen(errorText(r)); return; }
      setPin(pin);
      form.hidden = true; main.hidden = false;
      role = r.data.role; token = r.data.pollToken; init = r.data.initiative;
      $('[data-setup]').open = !init.order.length;
      renderInit();
      Object.keys(rows).forEach(loadSheet);
      poll();
    }, function () { cannotOpen('The party server did not answer.'); });
  }

  form.addEventListener('submit', function (e) { e.preventDefault(); if (input.value) { pin = input.value; open(); } });
  retry.addEventListener('click', function () { if (pin) open(); });
  $('[data-forget]').addEventListener('click', function () { setPin(''); location.reload(); });
  document.addEventListener('visibilitychange', function () { if (token && !document.hidden) poll(); });

  $('[data-next]').addEventListener('click', function () {
    if (!init.order.length) return;
    var t = init.turn + 1, r = init.round;
    if (t >= init.order.length) { t = 0; r = Math.min(r + 1, 9999); }
    send({ round: r, turn: t, order: init.order });
  });
  $('[data-prev]').addEventListener('click', function () {
    if (!init.order.length) return;
    var t = init.turn - 1, r = init.round;
    if (t < 0) { if (r <= 1) return; t = init.order.length - 1; r -= 1; }
    send({ round: r, turn: t, order: init.order });
  });
  $('[data-add]').addEventListener('submit', function (e) {
    e.preventDefault();
    var name = $('[data-add-name]').value.trim(), n = Number($('[data-add-init]').value);
    if (!name || !isFinite(n) || Math.floor(n) !== n) return;
    send({ round: init.round, turn: init.turn, order: init.order.concat([{ name: name, init: n }]) }).then(function (saved) {
      if (!saved) return;
      $('[data-add-name]').value = ''; $('[data-add-init]').value = ''; $('[data-add-name]').focus();
    });
  });
  $('[data-sort]').addEventListener('click', function () {
    /* Sorting starts the order from the top. */
    var order = init.order.slice().sort(function (a, b) { return b.init - a.init; });
    send({ round: init.round, turn: 0, order: order });
  });
  $('[data-clear]').addEventListener('click', function () {
    if (window.confirm('Clear the whole initiative order?')) send({ round: 1, turn: 0, order: [] });
  });

  pin = getPin();
  if (pin) open(); else { form.hidden = false; input.focus(); }
})();
