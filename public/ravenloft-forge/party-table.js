/* Barovia table (party/table/): every character's HP and the initiative
   order. Only the DM choice can change initiative. Names are written with
   textContent only. Max HP comes from the Forge engine's compute(), loaded
   from the Forge page itself, exactly as party sheets compute it. */
(function () {
  'use strict';

  var SCRIPT = document.currentScript;
  var BASE = SCRIPT && SCRIPT.src ? SCRIPT.src : location.href;
  var access = window.RF_PARTY_ACCESS;
  if (!access.actor) { location.replace(new URL('party/', BASE).href); return; }
  access.watch();
  var call = access.call;
  var POLL_VISIBLE_MS = 3000, POLL_HIDDEN_MS = 15000;

  var $ = function (s) { return document.querySelector(s); };
  var msg = $('[data-msg]'), main = $('[data-table]');
  var rows = {};
  document.querySelectorAll('article[data-slug]').forEach(function (card) {
    var slug = card.getAttribute('data-slug');
    card.prepend(window.RF_PARTY_PORTRAIT(slug));
    rows[slug] = { card: card, max: null, version: null, live: null };
  });

  var role = '', init = null, timer = 0;
  var busy = false, initOff = false, retry = $('[data-retry]');

  function say(text, warn) { msg.textContent = text || ''; msg.className = warn ? 'warn' : 'muted'; }

  function errorText(r) {
    if (r.status === 403) return r.data.error || 'Only the DM can do that.';
    if (r.status === 429) return 'Too many tries from this connection. Wait a few minutes.';
    return (r.data && r.data.error) || 'The party server did not answer.';
  }

  /* The Forge engine (RF_DATA + RF_APP), from the Forge page's own inline
     scripts (party.js loads it). Without it the table still shows damage taken. */
  function loadEngine() { return window.RF_PARTY_ENGINE(); }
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
    rows[slug].loading = Promise.all([loadEngine(), call('GET', 'c/' + slug)]).then(function (x) {
      var APP = x[0], r = x[1];
      if (r.status !== 200) return;
      rows[slug].version = r.data.sheetVersion;
      var img = rows[slug].card.querySelector('img[data-portrait]');
      if (img) window.RF_PARTY_PORTRAIT_SET(img, slug, r.data.portrait);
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
    return call('POST', 'initiative', next).then(function (r) {
      setBusy(false);
      if (r.status !== 200) { say(errorText(r), true); return false; }
      say('');
      init = r.data.initiative;
      renderInit();
      return true;
    }, function () { setBusy(false); say('Not sent. Check the connection.', true); return false; });
  }

  /* ---------- the DM's change log (player edits, GET changes) ---------- */

  var FIELD_LABEL = {
    str: 'Strength', dex: 'Dexterity', con: 'Constitution', int: 'Intelligence', wis: 'Wisdom', cha: 'Charisma',
    cantrips: 'Cantrips', prepared: 'Prepared spells', spellbook: 'Spellbook', portrait: 'Portrait'
  };
  var changesBusy = false, changesAt = 0;
  function whoName(by) {
    if (by === 'dm') return 'DM';
    var c = window.RF_PARTY_ROSTER.filter(function (x) { return x.slug === by; })[0];
    return c ? c.name.replace(/^Doctor /, '').split(' ')[0] : String(by);
  }
  function when(at) {
    var d = new Date(at);
    if (isNaN(d.getTime())) return '';
    try { return d.toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }); } catch (e) { return String(at).slice(0, 16); }
  }
  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined) n.textContent = String(text);
    return n;
  }
  function renderChanges(list) {
    var ol = $('[data-changes-list]');
    ol.textContent = '';
    $('[data-changes-msg]').textContent = list.length ? '' : 'No player edits yet.';
    list.forEach(function (c) {
      var li = el('li');
      if (c.field === 'magic' || c.field === 'inventory') {
        li.appendChild(el('span', 'what', whoName(c.actor) + (c.slug ? ' on ' + whoName(c.slug) : '') + ' · ' + c.note));
        li.appendChild(el('small', '', when(c.at)));
        ol.appendChild(li);
        return;
      }
      var field = FIELD_LABEL[c.field] || c.field;
      var spells = c.field === 'cantrips' || c.field === 'prepared' || c.field === 'spellbook';
      var who = c.actor === c.slug ? whoName(c.actor) + ' (own sheet)' : whoName(c.actor) + ' on ' + whoName(c.slug);
      li.appendChild(el('span', 'what', who + ' · ' + field + ': ' + (spells || c.field === 'portrait' ? c.note : c.oldValue + ' to ' + c.newValue)));
      li.appendChild(el('small', '', [when(c.at), spells ? '' : c.field === 'portrait' ? c.oldValue + ' to ' + c.newValue : c.note].filter(Boolean).join(' · ')));
      if (spells) {
        var d = el('details');
        d.appendChild(el('summary', '', 'Lists'));
        d.appendChild(el('p', '', 'Before: ' + c.oldValue));
        d.appendChild(el('p', '', 'After: ' + c.newValue));
        li.appendChild(d);
      }
      ol.appendChild(li);
    });
  }
  function loadChanges() {
    if (role !== 'dm' || changesBusy) return;
    changesBusy = true;
    changesAt = Date.now();
    var c = $('[data-changes-filter]').value;
    call('GET', 'changes?limit=100' + (c ? '&c=' + encodeURIComponent(c) : ''), undefined, false).then(function (r) {
      changesBusy = false;
      if (r.status === 200) renderChanges(r.data.changes || []);
      else $('[data-changes-msg]').textContent = r.status === 503 ? 'The change log needs the player edits migration.' : errorText(r);
    }, function () { changesBusy = false; $('[data-changes-msg]').textContent = 'The change log did not load.'; });
  }
  $('[data-changes-filter]').addEventListener('change', loadChanges);
  $('[data-changes-refresh]').addEventListener('click', loadChanges);

  function cannotOpen(text) {
    clearTimeout(timer);
    main.hidden = true; retry.hidden = false;
    say(text, true);
  }

  function schedule() {
    clearTimeout(timer);
    timer = setTimeout(poll, document.hidden ? POLL_HIDDEN_MS : POLL_VISIBLE_MS);
  }
  function poll() {
    if (main.hidden) return;
    var skip = Promise.resolve({ status: 0 });
    Promise.all([call('GET', 'poll?since=0', undefined, true), initOff ? skip : call('GET', 'initiative', undefined, true)]).then(function (x) {
      var p = x[0], i = x[1];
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
        var changed = false;
        p.data.sheets.forEach(function (s) {
          if (rows[s.slug] && rows[s.slug].version !== s.sheetVersion) { if (rows[s.slug].version !== null) changed = true; loadSheet(s.slug); }
        });
        /* Edits bump the sheet version (portraits do not): refresh then, and every 30 s. */
        if (role === 'dm' && (changed || Date.now() - changesAt > 30000)) loadChanges();
      }
      if (i.status === 200 && !busy && (!init || i.data.initiative.rev !== init.rev)) { init = i.data.initiative; renderInit(); }
      say(p.status === 200 && (i.status === 200 || i.status === 0) ? '' : errorText(p.status === 200 ? i : p), true);
      return true;
    }, function () { say('Lost the connection; retrying.', true); return true; }).then(function (again) { if (again && !main.hidden) schedule(); });
  }

  function open() {
    clearTimeout(timer);
    retry.hidden = true; initOff = false;
    say('Opening the table…');
    return call('GET', 'initiative').then(function (r) {
      /* Initiative not set up (503): HP still shows, through the live route. */
      if (r.status !== 503) return r;
      initOff = true;
      return call('GET', 'c/' + Object.keys(rows)[0] + '/live').then(function (l) {
        return l.status !== 200 ? l : { status: 200, data: { role: '', initiative: { round: 1, turn: 0, order: [], rev: -1 } } };
      });
    }).then(function (r) {
      if (r.status !== 200) { cannotOpen(errorText(r)); return; }
      main.hidden = false;
      role = r.data.role; init = r.data.initiative;
      $('[data-changes]').hidden = role !== 'dm';
      if (role === 'dm' && window.mountBank) window.mountBank(null, loadChanges);
      loadChanges();
      $('[data-setup]').open = !init.order.length;
      renderInit();
      Object.keys(rows).forEach(loadSheet);
      poll();
    }, function () { cannotOpen('The party server did not answer.'); });
  }

  retry.addEventListener('click', open);
  $('[data-actor]').textContent = access.name;
  $('[data-switch]').addEventListener('click', access.logout);
  document.addEventListener('visibilitychange', function () { if (!document.hidden) poll(); });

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

  open();
})();
