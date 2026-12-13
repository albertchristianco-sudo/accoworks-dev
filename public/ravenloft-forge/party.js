/* Character Forge: party mode for the Barovia table.
   The public root opens the local builder. The party starts at /party/.
   Shared sheets use ?c=<slug> and the Forge's own
   save() and load() hand over to window.RF_PARTY, leaving solo data intact.
   "Save to party" sends the sheet with the version it was loaded at; if
   someone saved in between, the server answers 409 and nothing is
   overwritten.

   Players select one character on the roster. Anyone can select DM.
   Feat status remains server-owned and only the DM choice can change it.
   A decision carries the signature (a SHA-256 hash, sent back exactly as
   loaded) of the choice the DM was shown; if the
   player has changed it since, the server answers 409 and nothing changes.
   A stored sheet the Forge cannot read is reported, with Reload still
   available, instead of breaking the page.

   ?c= also takes a name: "Kaelen", "kaelen nightshade", "SILAS" or
   "doctor_silas_crane" open the party sheet (resolveCharacter() below, against
   the static ROSTER). A name that is not
   a party character leaves the solo Forge exactly as it is; a name that fits
   more than one character shows a chooser instead of guessing.

   The Table panel (live play state) shows current/max HP, temp HP, death
   saves, spell slots, Pact Magic, hit dice and the rests. Maximums are never
   stored on the server: they come from the saved sheet through the Forge's
   own compute() (liveMaxima()) and go with each operation. Every change is
   an operation the server applies atomically, so two players' damage adds
   up. Other browsers pick changes up by polling (about every 3 s while the
   tab is visible, 15 s while hidden; polling stops on 503). All text
   goes in with textContent. */
(function () {
  'use strict';

  var SCRIPT = document.currentScript;
  var BASE = SCRIPT && SCRIPT.src ? SCRIPT.src : location.href;
  var API = new URL('api/forge/', BASE).href;
  var ACTOR_KEY = 'forge-party-actor';
  var SLUG_RE = /^[a-z0-9-]{1,40}$/;
  var STATUS_LABEL = { pending: 'Pending DM approval', approved: 'DM approved', rejected: 'Rejected by the DM' };
  var POLL_VISIBLE_MS = 3000, POLL_HIDDEN_MS = 15000;

  /* The party, as the roster page and the seed list it (tests check all
     three agree). Names only. The API supplies the current sheet details. */
  var ROSTER = [
    { slug: 'karne-blackbeard', name: 'Karne Blackbeard' },
    { slug: 'baldwin-eisenstrom', name: 'Baldwin Eisenstrom' },
    { slug: 'erwin-eisenstrom', name: 'Erwin Eisenstrom' },
    { slug: 'eldrad-eldradsson', name: 'Eldrad Eldradsson' },
    { slug: 'kaelen-nightshade', name: 'Kaelen Nightshade' },
    { slug: 'silas-crane', name: 'Doctor Silas Crane' }
  ];

  /* ?c= text as a key: lower case, spaces, underscores and hyphens as one
     hyphen. */
  function nameKey(text) {
    return String(text || '').toLowerCase().trim().replace(/[\s_-]+/g, '-').replace(/^-+|-+$/g, '');
  }
  /* { slug } for one party character, { choices: [slugs] } when a name fits
     more than one (never guessed), or null (not a party character: solo
     Forge). A slug or a whole name (with or without a title such as
     "Doctor") is exact; one word matches a first name or a surname. */
  function resolveCharacter(query, roster) {
    var q = nameKey(query);
    if (!q || !/^[a-z0-9-]{1,80}$/.test(q)) return null;
    var exact = roster.filter(function (c) { return c.slug === q || nameKey(c.name) === q; });
    if (exact.length === 1) return { slug: exact[0].slug };
    if (exact.length > 1) return { choices: exact.map(function (c) { return c.slug; }) };
    if (q.indexOf('-') !== -1) return null;
    var words = roster.filter(function (c) { return c.slug.split('-').indexOf(q) !== -1; });
    if (words.length === 1) return { slug: words[0].slug };
    if (words.length > 1) return { choices: words.map(function (c) { return c.slug; }) };
    return null;
  }
  window.RF_PARTY_ROSTER = ROSTER;
  window.RF_PARTY_RESOLVE = resolveCharacter;

  /* The live maximums from compute(): max HP, slots per spell level, Warlock
     Pact Magic apart ({ slots, level }), hit dice, die size and Con modifier
     (for spending hit dice). */
  function liveMaxima(R) {
    var slots = {}, pact = null, c = R.caster;
    if (c && c.slots) {
      if (c.pact) {
        var n = c.slots[c.pactLevel];
        if (n === undefined) n = Object.keys(c.slots).reduce(function (t, k) { return t + c.slots[k]; }, 0);
        pact = { slots: n, level: c.pactLevel };
      } else {
        Object.keys(c.slots).forEach(function (k) { if (c.slots[k] > 0) slots[k] = c.slots[k]; });
      }
    }
    var hd = /^(\d+)d(\d+)$/.exec(R.hp.hitDice || '');
    return { hp: R.hp.max, slots: slots, pact: pact, hitDice: hd ? Number(hd[1]) : R.level, die: hd ? Number(hd[2]) : R.hp.die, con: R.mods.con };
  }
  window.RF_PARTY_MAXIMA = liveMaxima;

  // Shared by the sheet and dashboard. Temporary HP is a separate pool.
  function health(max, live) {
    if (!live) return { label: 'Loading', value: '…', percent: 0 };
    if (!(max > 0)) return { label: 'Damage taken', value: '−' + live.hpDamage, percent: 0 };
    var left = Math.max(0, max - live.hpDamage);
    return {
      label: !left ? 'Down' : left * 2 <= max ? 'Bloodied' : left === max ? 'Unhurt' : 'Wounded',
      value: left + ' / ' + max,
      percent: left / max * 100
    };
  }
  window.RF_PARTY_HEALTH = health;

  // Both views use the canonical roster slug. The adjacent heading names the hero.
  // v is the uploaded portrait's version (GET party / c/<slug> portrait): its
  // address changes with every upload, so a browser never shows a stale one.
  // Without one, or when it fails to load, the default portrait shows.
  function portraitSrc(slug, v) {
    if (!SLUG_RE.test(slug)) return '';
    if (typeof v === 'string' && /^[0-9a-f]{16}$/.test(v)) return API + 'c/' + slug + '/portrait?v=' + v;
    return new URL('party/' + slug + '.webp', BASE).href;
  }
  var brokenPortrait = {};
  function setPortrait(img, slug, v) {
    var fallback = portraitSrc(slug, null), src = portraitSrc(slug, v);
    /* An upload that failed to load once stays on the default, no retry loop. */
    if (brokenPortrait[src]) src = fallback;
    img.onerror = src === fallback ? null : function () { img.onerror = null; brokenPortrait[src] = true; img.src = fallback; };
    if (!img.getAttribute || img.getAttribute('src') !== src) img.src = src;
    return img;
  }
  function portrait(slug, v) {
    return setPortrait(el('img', { class: 'portrait', alt: '', 'data-portrait': slug }), slug, v);
  }
  window.RF_PARTY_PORTRAIT = portrait;
  window.RF_PARTY_PORTRAIT_SET = setPortrait;

  function signed(value) { return value >= 0 ? '+' + value : String(value); }

  function buildReference(slug, name, R, portraitV) {
    var hero = el('header', { class: 'party-hero' });
    hero.appendChild(portrait(slug, portraitV));
    var title = el('div');
    title.appendChild(el('span', { class: 'caption' }, 'Level ' + R.level + ' · ' + R.species + ' ' + R.cls));
    title.appendChild(el('h1', {}, name));
    title.appendChild(el('span', {}, [R.subclass, R.background].filter(Boolean).join(' · ')));
    hero.appendChild(title);

    var stats = el('dl', { class: 'party-stats' });
    [['Armor class', R.ac.value], ['Initiative', signed(R.initiative)], ['Speed', R.speed.value + ' ft'],
     ['Proficiency', signed(R.pb)], ['Passive perception', R.passivePerception]].forEach(function (pair) {
      var item = el('div');
      item.appendChild(el('dt', {}, pair[0]));
      item.appendChild(el('dd', {}, pair[1]));
      stats.appendChild(item);
    });
    hero.appendChild(stats);

    var checks = el('section', { class: 'party-checks' });
    checks.appendChild(el('h2', {}, 'Abilities & saving throws'));
    var abilities = el('div', { class: 'abilities' });
    window.RF_DATA.ABILITIES.forEach(function (a) {
      var save = R.saves[a.key], item = el('div');
      item.appendChild(el('span', {}, a.name));
      item.appendChild(el('strong', {}, signed(R.mods[a.key])));
      item.appendChild(el('span', {}, 'Score ' + R.scores[a.key]));
      item.appendChild(el('span', { class: save.prof ? 'trained' : '' }, 'Save ' + signed(save.value)));
      abilities.appendChild(item);
    });
    checks.appendChild(abilities);
    var skills = el('details');
    skills.appendChild(el('summary', {}, 'Skills (' + R.skills.length + ')'));
    var list = el('ul');
    R.skills.forEach(function (s) {
      var item = el('li', { class: s.prof || s.exp ? 'trained' : '' });
      item.appendChild(el('span', {}, s.name));
      item.appendChild(el('small', {}, (s.exp ? 'Expertise · ' : s.jack ? 'Jack · ' : '') + s.ability.toUpperCase()));
      item.appendChild(el('strong', {}, signed(s.value)));
      list.appendChild(item);
    });
    skills.appendChild(list);
    checks.appendChild(skills);
    checks.appendChild(el('p', { class: 'muted' }, '◆ Proficient · Values reflect the saved sheet.'));
    return [hero, checks];
  }

  // A public device choice, never a credential. Keep each page tied to the choice
  // it opened with so an old tab cannot inherit a different player's writes.
  function readActor() {
    var value;
    try { value = localStorage.getItem(ACTOR_KEY); } catch (e) { return ''; }
    return value === 'dm' || ROSTER.some(function (c) { return c.slug === value; }) ? value : '';
  }

  var actor = readActor();
  var selected = ROSTER.find(function (c) { return c.slug === actor; });
  var landing = new URL('party/', BASE).href;

  function canEdit(slug) { return actor === 'dm' || (!!actor && actor === slug); }

  function watchChoice(onChange) {
    function check() {
      var changed = actor !== readActor();
      if (onChange) onChange(changed);
      else if (changed) location.replace(landing);
    }
    window.addEventListener('storage', check);
    window.addEventListener('pageshow', check);
  }

  function logout() {
    try { if (actor === readActor()) localStorage.removeItem(ACTOR_KEY); } catch (e) { /* storage disabled */ }
    location.replace(landing);
  }

  function call(method, path, body, background) {
    if (method !== 'GET' && (!actor || actor !== readActor())) {
      return Promise.resolve({ status: 403, data: { error: 'Your selection changed. Reopen the party roster.' } });
    }
    var init = { method: method, headers: {}, cache: 'no-store' };
    if (actor) init.headers['x-forge-actor'] = actor;
    if (background) init.headers['x-forge-poll'] = '1';
    /* A Blob (a portrait) goes as raw bytes; the server reads its type from them. */
    if (typeof Blob !== 'undefined' && body instanceof Blob) { init.headers['content-type'] = body.type || 'application/octet-stream'; init.body = body; }
    else if (body !== undefined) { init.headers['content-type'] = 'application/json'; init.body = JSON.stringify(body); }
    return fetch(API + path, init).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (data) { return { status: res.status, data: data }; });
    });
  }

  window.RF_PARTY_ACCESS = {
    actor: actor, name: selected ? selected.name : actor === 'dm' ? 'Dungeon Master' : '',
    canEdit: canEdit, watch: watchChoice, logout: logout, call: call
  };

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
    if (r.status === 403) return (r.data && r.data.error) || 'This action needs a different selection.';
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
    '.party-feats{flex:1 1 100%; display:grid; gap:8px; margin-top:4px}' +
    '.party-feat{display:flex; flex-wrap:wrap; gap:8px 12px; align-items:center; background:var(--paper); border-radius:var(--r-inner); padding:10px 14px}' +
    '.party-feat .what{flex:1 1 240px}' +
    '.party-feat .why{flex:1 1 100%; color:var(--slate); font-size:14px; margin:0; white-space:pre-wrap}' +
    '.party-feat .st{font-size:14px; font-weight:600}' +
    '.party-table{background:var(--white); border-radius:var(--r-tile); padding:16px 20px; margin:0 0 18px; display:grid; gap:14px}' +
    '.party-table h2{font-size:20px; margin:0; letter-spacing:-.02em}' +
    '.party-table .row{display:flex; flex-wrap:wrap; gap:8px 10px; align-items:center}' +
    '.party-table .hp{font-size:32px; font-weight:600; letter-spacing:-.03em; font-variant-numeric:tabular-nums}' +
    '.party-table .temp{font-size:16px; font-weight:600}' +
    '.party-table .lbl{min-width:8.5em; font-weight:600}' +
    '.party-table input[type=number], .party-table input[type=text]{width:6.5em; min-height:44px}' +
    '.party-table input.rolls{width:9em}' +
    '.party-table .pips{display:inline-flex; gap:4px}' +
    '.party-table .pip{width:14px; height:14px; border-radius:50%; border:2px solid var(--ink); display:inline-block}' +
    '.party-table .pip.on{background:var(--ink)}' +
    '.party-table .left{color:var(--slate); font-size:14px; font-variant-numeric:tabular-nums}' +
    '.party-table button{min-height:44px}' +
    '.party-table .live-msg{margin:0; font-size:14px}' +
    '.party-table .live-msg.warn{font-weight:600}' +
    '.party-choose{display:flex; flex-wrap:wrap; gap:8px; flex:1 1 100%}' +
    '@media print{.party-bar, .party-table{display:none}}';

  function addStyle() {
    document.head.appendChild(el('style', { 'data-party': '' }, STYLE));
    document.head.appendChild(el('link', { rel: 'stylesheet', media: 'screen', href: new URL('party/sheet.css', BASE).href }));
  }

  /* ================= Live panel (HP, slots, rests) =================
     Shared by the Forge's party sheet and the play-sheet hub
     (party/sheet/). ctx: { slug, canWrite, name(), ready(), maxima(),
     say(text, warn), newer(version, editVersion) -> true once handled,
     magicHost? }. editVersion is the last version that changed the sheet
     itself (a loot or coin change on the hub bumps only the version).
     Without canWrite the values show and the controls stay hidden (the
     server refuses those writes anyway). magicHost, when given, takes the
     spell slot block instead of the panel. */
  function livePanel(ctx) {
    var slug = ctx.slug, canWrite = ctx.canWrite !== false;
    var root, status, meter, hpEl, tempEl, amountIn, deathEl, slotsEl, hdEl, countIn, rollsIn, liveMsg, longBtn, longWhy;
    var live = null, clock = 0, timer = 0, stopped = false, started = false, busy = 0, newerShown = 0;
    var controls = [];

    function max() { return ctx.maxima(); }
    function note(text, warn) { liveMsg.textContent = text || ''; liveMsg.className = 'live-msg' + (warn ? ' warn' : ' muted'); liveMsg.hidden = !text; }
    function pips(box, total, used) {
      var p = el('span', { class: 'pips', 'aria-hidden': 'true' });
      for (var i = 0; i < total; i++) p.appendChild(el('span', { class: 'pip' + (i < total - used ? ' on' : '') }));
      box.appendChild(p);
    }
    function slotRow(key, label, total) {
      var used = Math.min(total, (live.slotsUsed && live.slotsUsed[key]) || 0);
      var row = el('div', { class: 'row', 'data-live-slot': key });
      row.appendChild(el('span', { class: 'lbl' }, label));
      pips(row, total, used);
      row.appendChild(el('span', { class: 'left', 'data-live-left': '' }, (total - used) + ' of ' + total + ' left'));
      if (canWrite) {
        var use = el('button', { type: 'button', 'data-live-use': key }, 'Use');
        use.disabled = used >= total;
        use.addEventListener('click', function () { send({ op: 'slot_use', level: key }); });
        var back = el('button', { type: 'button', class: 'ghost', 'data-live-restore': key }, 'Restore');
        back.disabled = used <= 0;
        back.addEventListener('click', function () { send({ op: 'slot_restore', level: key }); });
        var actions = el('div', { class: 'slot-actions', role: 'group', 'aria-label': label });
        actions.appendChild(use);
        actions.appendChild(back);
        row.appendChild(actions);
      }
      slotsEl.appendChild(row);
    }
    function render() {
      if (!root) return;
      var m = max();
      root.hidden = !(ctx.ready() && live && m);
      if (root.hidden) return;
      var hp = health(m.hp, live);
      hpEl.textContent = hp.value + ' HP';
      status.textContent = hp.label;
      meter.value = hp.percent;
      meter.setAttribute('data-health', hp.label);
      tempEl.textContent = live.tempHp ? '+' + live.tempHp + ' temp' : '';
      tempEl.hidden = !live.tempHp;
      deathEl.querySelector('[data-live-ds="s"]').textContent = 'Successes ' + live.deathSaves.successes + ' of 3';
      deathEl.querySelector('[data-live-ds="f"]').textContent = 'Failures ' + live.deathSaves.failures + ' of 3';
      slotsEl.textContent = '';
      Object.keys(m.slots).sort().forEach(function (k) { slotRow(k, 'Level ' + k + ' slots', m.slots[k]); });
      if (m.pact) slotRow('pact', 'Pact Magic (level ' + m.pact.level + ')', m.pact.slots);
      slotsEl.parentNode.hidden = !slotsEl.firstChild;
      var hdUsed = Math.min(m.hitDice, live.hitDiceUsed), left = m.hitDice - hdUsed;
      hdEl.textContent = 'Hit dice: ' + left + ' of ' + m.hitDice + ' d' + m.die + ' left';
      countIn.max = String(left);
      if (Number(countIn.value) > left) countIn.value = String(left);
      // A Long Rest needs at least 1 HP (the server refuses it too).
      var down = live.hpDamage >= m.hp;
      longBtn.disabled = down;
      longWhy.hidden = !down || !canWrite;
    }
    function take(l) {
      if (!l) return;
      if (!live || l.rev >= live.rev) live = l;
      render();
    }

    function stop(text) {
      stopped = true;
      clearTimeout(timer);
      if (!text) return;
      if (root && !root.hidden) note(text, true); else ctx.say(text, true);
    }
    function failText(r) {
      if (r.status === 503) return 'Live play is not set up on the party server yet. The sheet itself still works.';
      return errorText(r, slug);
    }
    function send(body) {
      var m = max();
      if (!m || !live || !canWrite) return;
      if (body.op === 'damage' || body.op === 'heal' || body.op === 'hitdie' || body.op === 'short_rest' || body.op === 'long_rest') body.maxHp = m.hp;
      if (body.op === 'hitdie' || body.op === 'short_rest') body.con = m.con;
      if (body.op === 'slot_use') body.max = body.level === 'pact' ? m.pact.slots : m.slots[body.level];
      busy++;
      note('');
      return call('POST', 'c/' + slug + '/live', body).then(function (r) {
        busy--;
        if (r.status === 200) { take(r.data.live); return; }
        if (r.status === 409) { take(r.data.live); note((r.data && r.data.error) || 'Not changed.', true); return; }
        if (r.status === 403 || r.status === 503) { stop(failText(r)); return; }
        note(failText(r), true);
      }, function () { busy--; note('Not sent. ' + errorText({ status: 0 }), true); });
    }
    function amount() {
      var n = Number(amountIn.value);
      if (!amountIn.value || !isFinite(n) || Math.floor(n) !== n || n < 0 || n > 9999) { note('Type a whole number first.', true); amountIn.focus(); return null; }
      return n;
    }
    function shortRest() {
      var count = Number(countIn.value || 0);
      if (Math.floor(count) !== count || count < 0) { note('Hit dice to spend must be a whole number.', true); return; }
      var body = { op: 'short_rest', count: count };
      var text = rollsIn.value.trim();
      if (text) {
        var rolls = text.split(/[\s,]+/).map(Number);
        if (rolls.length !== count || rolls.some(function (x) { return !isFinite(x) || Math.floor(x) !== x; })) {
          note('Give one roll per hit die (' + count + '), or leave Rolls empty to use the average.', true);
          return;
        }
        body.rolls = rolls;
      }
      send(body);
      rollsIn.value = '';
      countIn.value = '0';
    }

    function schedule() {
      clearTimeout(timer);
      if (stopped) return;
      timer = setTimeout(poll, document.hidden ? POLL_HIDDEN_MS : POLL_VISIBLE_MS);
    }
    function poll() {
      if (stopped) return;
      if (busy) { schedule(); return; }
      call('GET', 'poll?since=' + clock, undefined, true).then(function (r) {
        if (r.status === 503) { stop(failText(r)); return; }
        if (r.status === 200) {
          clock = Math.max(clock, r.data.clock || 0);
          (r.data.live || []).forEach(function (x) { if (x.slug === slug) take(x); });
          (r.data.sheets || []).forEach(function (x) {
            if (x.slug !== slug || x.sheetVersion === newerShown) return;
            if (ctx.newer(x.sheetVersion, x.editVersion)) newerShown = x.sheetVersion;
          });
        }
        schedule();
      }, function () { schedule(); });
    }
    function refresh() {
      call('GET', 'c/' + slug + '/live').then(function (r) {
        if (r.status !== 200) { stop(failText(r)); return; }
        clock = Math.max(clock, r.data.clock || 0);
        live = null; take(r.data.live);
        stopped = false;
        schedule();
      }, function () { stop('Live updates unavailable. Press Reload to retry.'); });
    }
    function control(n) { controls.push(n); return n; }

    function build() {
      root = el('section', { class: 'party-table noprint', 'aria-label': 'Table: hit points, slots and rests', 'data-party-table': '' });
      root.hidden = true;
      var vitality = el('div', { class: 'vitality' });
      var recovery = el('div', { class: 'recovery' });
      root.appendChild(vitality);
      root.appendChild(recovery);
      vitality.appendChild(el('h2', {}, 'Hit points'));

      var hpRow = el('div', { class: 'row' });
      hpEl = el('span', { class: 'hp', 'data-live-hp': '', 'aria-live': 'polite' });
      tempEl = el('span', { class: 'temp', 'data-live-temp': '' });
      hpRow.appendChild(hpEl); hpRow.appendChild(tempEl);
      status = el('span', { class: 'condition' });
      hpRow.appendChild(status);
      vitality.appendChild(hpRow);
      meter = el('progress', { max: '100', 'aria-label': 'Hit points remaining' });
      vitality.appendChild(meter);

      var amtRow = control(el('div', { class: 'row' }));
      amountIn = el('input', { type: 'number', min: '0', max: '9999', step: '1', inputmode: 'numeric', 'aria-label': 'Amount', placeholder: 'Amount', 'data-live-amount': '' });
      amtRow.appendChild(amountIn);
      [['damage', 'Damage', ''], ['heal', 'Heal', ''], ['temp', 'Set temp HP', 'ghost']].forEach(function (b) {
        var btn = el('button', { type: 'button', 'data-live': b[0] }, b[1]);
        if (b[2]) btn.className = b[2];
        btn.addEventListener('click', function () {
          var n = amount();
          if (n === null) return;
          if (b[0] !== 'temp' && n < 1) { note('Type an amount of 1 or more.', true); return; }
          send({ op: b[0], amount: n });
          amountIn.value = '';
        });
        amtRow.appendChild(btn);
      });
      vitality.appendChild(amtRow);

      deathEl = el('div', { class: 'row', 'data-live-death': '' });
      deathEl.appendChild(el('span', { class: 'lbl' }, 'Death saves'));
      deathEl.appendChild(el('span', { class: 'left', 'data-live-ds': 's' }));
      deathEl.appendChild(el('span', { class: 'left', 'data-live-ds': 'f' }));
      [['success', '+ Success'], ['failure', '+ Failure']].forEach(function (b) {
        var btn = control(el('button', { type: 'button', class: 'ghost', 'data-live-death-add': b[0] }, b[1]));
        btn.addEventListener('click', function () { send({ op: 'death_save', result: b[0] }); });
        deathEl.appendChild(btn);
      });
      var clear = control(el('button', { type: 'button', class: 'ghost', 'data-live-death-clear': '' }, 'Clear'));
      clear.addEventListener('click', function () { send({ op: 'death_clear' }); });
      deathEl.appendChild(clear);
      vitality.appendChild(deathEl);

      slotsEl = el('div', { class: 'slots', 'data-live-slots': '' });
      var magic = el('section', { class: 'magic' });
      magic.appendChild(el('h2', {}, 'Spell slots'));
      magic.appendChild(slotsEl);
      if (ctx.magicHost) { magic.hidden = true; ctx.magicHost.appendChild(magic); } else recovery.appendChild(magic);
      recovery.appendChild(el('h2', {}, 'Rest & recovery'));

      hdEl = el('div', { class: 'row', 'data-live-hd': '' });
      recovery.appendChild(hdEl);

      var rest = control(el('div', { class: 'row rest' }));
      var cl = el('label', {}, 'Hit dice to spend ');
      countIn = el('input', { type: 'number', min: '0', step: '1', value: '0', inputmode: 'numeric', 'data-live-count': '' });
      cl.appendChild(countIn);
      var rl = el('label', {}, 'Rolls ');
      rollsIn = el('input', { type: 'text', class: 'rolls', placeholder: 'average', inputmode: 'numeric', 'data-live-rolls': '' });
      rl.appendChild(rollsIn);
      var sr = el('button', { type: 'button', 'data-live-short': '' }, 'Short Rest');
      sr.addEventListener('click', shortRest);
      var lr = longBtn = el('button', { type: 'button', 'data-live-long': '', 'aria-describedby': 'party-long-why' }, 'Long Rest');
      lr.addEventListener('click', function () {
        if (!window.confirm('Long Rest for ' + ctx.name() + '? All HP, spell slots and hit dice come back; temp HP and death saves clear.')) return;
        send({ op: 'long_rest' });
      });
      var restActions = el('div', { class: 'rest-actions' });
      restActions.appendChild(sr);
      restActions.appendChild(lr);
      [cl, rl, restActions].forEach(function (n) { rest.appendChild(n); });
      recovery.appendChild(rest);
      longWhy = el('p', { class: 'muted', id: 'party-long-why', 'data-live-long-why': '' }, 'Long Rest needs at least 1 HP. Heal first; a Short Rest or hit dice still work at 0 HP.');
      longWhy.hidden = true;
      recovery.appendChild(longWhy);

      liveMsg = el('p', { class: 'live-msg muted', role: 'status', 'aria-live': 'polite', 'data-live-msg': '' });
      liveMsg.hidden = true;
      root.appendChild(liveMsg);
      if (!canWrite) controls.forEach(function (n) { n.hidden = true; });
      return root;
    }

    document.addEventListener('visibilitychange', function () {
      if (!started || stopped) return;
      if (!document.hidden) poll(); else schedule();
    });

    return {
      build: build,
      sheetChanged: render,
      start: function () {
        started = true;
        refresh();
      },
      stop: function () { stop(''); }
    };
  }
  window.RF_PARTY_LIVE = livePanel;

  /* The Forge engine (RF_DATA + RF_APP) from the Forge page's own inline
     scripts, for pages other than the Forge (the table and the hub).
     Resolves to RF_APP, or null when it cannot load. The Forge only boots
     its editor where #steps exists, so nothing else runs. */
  var engine = null;
  function loadEngine() {
    if (window.RF_APP) return Promise.resolve(window.RF_APP);
    if (engine) return engine;
    engine = fetch(new URL('./', BASE).href, { cache: 'no-store' }).then(function (res) {
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return res.text();
    }).then(function (html) {
      var code = [], re = /<script>([\s\S]*?)<\/script>/g, m;
      while ((m = re.exec(html))) code.push(m[1]);
      var s = document.createElement('script');
      s.textContent = code.join('\n;\n');
      document.head.appendChild(s);
      return window.RF_APP || null;
    }).catch(function () { return null; }).then(function (app) {
      /* A failed load is not kept: the next call (Retry) fetches again. */
      if (!app) engine = null;
      return app;
    });
    return engine;
  }
  window.RF_PARTY_ENGINE = loadEngine;

  /* ================= Forge page: ?c=<slug> ================= */

  function forgePage(slug) {
    var APP = window.RF_APP;
    var state = { loaded: false, saving: false, version: 0, role: '', feats: [], baseline: '', name: slug, saved: null };

    /* The Forge calls changed() from save(), on every redraw and keystroke. */
    window.RF_PARTY = { active: true, slug: slug, changed: function () { if (state.loaded) showDirty(); } };

    var reference, bar, msg, dirtyEl, metaEl, titleEl, featsEl, saveBtn;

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
      document.body.classList.add('party-open');
      var expanded = reference.querySelector('details[open]');
      var parts = buildReference(slug, state.name, APP.compute(state.saved), state.portrait);
      reference.replaceChildren(parts[0], parts[1]);
      if (expanded) reference.querySelector('details').open = true;
      titleEl.textContent = 'Character Forge';
      metaEl.textContent = 'Party sheet, version ' + state.version + (state.role === 'dm' ? ' · DM' : '');
      document.body.classList.remove('party-locked');
      bar.querySelectorAll('[data-party-loaded]').forEach(function (n) { n.hidden = false; });
      renderFeats();
      showDirty();
      mountLevelUp();
    }

    /* The level-up screen (levelup.js) is loaded here, on party sheets only,
       so the Forge page keeps its one script tag. */
    var levelUpScript = null;
    function mountLevelUp() {
      /* Only this character, or the DM, has a level-up screen here. */
      if (!canEdit(slug)) return;
      function go() {
        if (!window.RF_LEVELUP || !state.loaded) return;
        window.RF_LEVELUP.mount({
          slug: slug, role: state.role, sheet: state.saved, APP: APP, D: window.RF_DATA, bar: bar,
          call: function (method, path, body) { return call(method, path, body); },
          reload: reload
        });
      }
      if (window.RF_LEVELUP) { go(); return; }
      if (!levelUpScript) {
        levelUpScript = el('script', { src: new URL('levelup.js', BASE).href });
        levelUpScript.addEventListener('load', go);
        document.head.appendChild(levelUpScript);
      }
    }

    /* The sheet arrived but the Forge cannot read it: keep what was on the
       page, say so, and leave Reload and Switch within reach. The DM can
       restore an earlier version (data/barovia/forge-party.md). */
    function unreadable(detail) {
      say('This party sheet could not be read' + (detail ? ': ' + detail + (/[.!?]$/.test(detail) ? '' : '.') : '.') +
        ' Press Reload to try again. If it keeps failing, ask the DM to restore an earlier version.', true);
      bar.querySelector('[data-party-reload]').hidden = false;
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
      state.portrait = data.portrait || null;
      state.baseline = snapshot();
      state.saved = JSON.parse(JSON.stringify(APP.getState()));
      state.loaded = true;
      showSheet();
      table.sheetChanged();
      return true;
    }

    function openSheet() {
      say('Opening the party sheet…');
      return call('GET', 'c/' + slug).then(function (r) {
        if (r.status !== 200) {
          bar.querySelector('[data-party-reload]').hidden = false;
          say(errorText(r, slug), true);
          return;
        }
        if (apply(r.data)) { say(''); table.start(); }
      }, function () { bar.querySelector('[data-party-reload]').hidden = false; say(errorText({ status: 0 }), true); });
    }

    function save() {
      state.saving = true;
      saveBtn.disabled = true;
      say('Saving…');
      /* Put builder improvement edits back unless the server said level-ups
         are not set up (then it does not lock them either). */
      var kept = state.role !== 'dm' && !(window.RF_LEVELUP && window.RF_LEVELUP.notSetUp()) ? keepImprovements() : false;
      var keptNote = kept ? ' Ability Score Increase and feat changes in the builder were put back: use the Level up button, and the DM approves it.' : '';
      var sheet = APP.getState();
      call('PUT', 'c/' + slug + '/sheet', { sheet: sheet, expectedVersion: state.version }).then(function (r) {
        state.saving = false;
        saveBtn.disabled = actor !== readActor();
        if (r.status === 200) {
          state.version = r.data.sheetVersion;
          state.feats = r.data.feats || [];
          overlayStatuses();
          state.baseline = snapshot();
          state.saved = JSON.parse(JSON.stringify(APP.getState()));
          showSheet();
          table.sheetChanged();
          say('Saved to the party as version ' + state.version + '.' + keptNote);
          return;
        }
        if (r.status === 409) {
          say('Not saved. Someone saved ' + state.name + ' after you opened it (now version ' + r.data.sheetVersion +
            '). Export JSON to keep your changes, then press Reload to get theirs.' + keptNote, true);
          return;
        }
        say('Not saved. ' + errorText(r, slug) + keptNote, true);
      }, function () {
        state.saving = false;
        saveBtn.disabled = actor !== readActor();
        say('Not saved. ' + errorText({ status: 0 }) + keptNote, true);
      });
    }

    /* As a player (not the DM), improvements are picked on the level-up screen and
       the server refuses a save that changes them. Put any builder change to
       a slot back to the saved choice first, so the rest of the save goes
       through. True when something was put back. */
    var IMPROVEMENT_SLOTS = ['asi', 'asi2', 'asi8', 'asi12', 'asi16', 'asi19'];
    function keepImprovements() {
      var S = APP.getState(), saved = state.saved || {}, put = false, lv = APP.levelOf(S);
      var reach = { asi: 4, asi8: 8, asi12: 12, asi16: 16, asi19: 19, asi2: APP.extraASILevel(S) };
      IMPROVEMENT_SLOTS.forEach(function (slot) {
        if (!reach[slot] || reach[slot] > lv) return; /* not a choice at this level */
        var changed = ['Mode', 'BumpA', 'BumpB', 'Feat'].some(function (p) {
          return String(S[slot + p] == null ? '' : S[slot + p]) !== String(saved[slot + p] == null ? '' : saved[slot + p]);
        });
        if (!changed) return;
        ['Mode', 'BumpA', 'BumpB', 'Feat', 'FeatOpts'].forEach(function (p) {
          var v = saved[slot + p];
          if (v === undefined) delete S[slot + p]; else S[slot + p] = JSON.parse(JSON.stringify(v));
        });
        if (saved.featNotes && saved.featNotes[slot]) {
          if (!S.featNotes || typeof S.featNotes !== 'object') S.featNotes = {};
          S.featNotes[slot] = JSON.parse(JSON.stringify(saved.featNotes[slot]));
        } else if (S.featNotes) delete S.featNotes[slot];
        put = true;
      });
      if (put) { try { APP.render(); } catch (e) { /* the save still goes */ } }
      return put;
    }

    function reload() {
      if (isDirty() && !window.confirm('Reload ' + state.name + ' from the party? Your unsaved changes here will be lost.')) return;
      openSheet();
    }

    function decide(f, status, btn) {
      var slot = f.slot;
      btn.disabled = true;
      call('POST', 'c/' + slug + '/feat/' + slot, { status: status, signature: f.signature }).then(function (r) {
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

    var table = livePanel({
      slug: slug, canWrite: true,
      name: function () { return state.name; },
      ready: function () { return state.loaded; },
      maxima: function () {
        if (!state.saved) return null;
        try { return liveMaxima(APP.compute(state.saved)); } catch (e) { return null; }
      },
      say: say,
      newer: function (v, edit) {
        if (v <= state.version) return false;
        /* Only loot or coin changed (the hub): nothing here is out of date,
           and Save to party still works (the server keeps the inventory). */
        if (typeof edit === 'number' && edit <= state.version) return true;
        say('Someone saved a newer version of ' + state.name + ' (version ' + v + '). Press Reload to get it.', true);
        return true;
      }
    });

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
      var switchBtn = el('button', { type: 'button', class: 'ghost', 'data-switch': '' }, 'Switch / log out');
      var roster = el('a', { href: 'party/', class: 'party-meta' }, 'Party roster');
      var dashboard = el('a', { href: 'party/table/', class: 'party-meta' }, 'Table');
      var playSheet = el('a', { href: 'party/sheet/?c=' + encodeURIComponent(slug), class: 'party-meta', 'data-party-hub': '' }, 'Play sheet');
      [saveBtn, reloadBtn].forEach(function (b) { b.hidden = true; });

      var choiceAlert = el('p', { class: 'party-msg warn', role: 'alert', 'data-choice-changed': '' },
        'Your selection changed in another tab. Your edits are still here. Select ' + window.RF_PARTY_ACCESS.name +
        ' again in that tab to save, or export JSON to keep a copy.');
      choiceAlert.hidden = true;
      msg = el('p', { class: 'party-msg muted', role: 'status', 'aria-live': 'polite' });
      msg.hidden = true;
      featsEl = el('div', { class: 'party-feats', 'data-party-feats': '' });
      featsEl.hidden = true;

      [titleEl, metaEl, roster, dashboard, playSheet, el('span', { class: 'spacer' }), dirtyEl, saveBtn, reloadBtn, switchBtn, choiceAlert, msg, featsEl].forEach(function (n) { bar.appendChild(n); });
      var toolbar = document.querySelector('.toolbar');
      toolbar.parentNode.insertBefore(bar, toolbar);
      reference = el('div', { class: 'party-reference noprint' });
      toolbar.parentNode.insertBefore(reference, toolbar);
      var panel = table.build();
      toolbar.parentNode.insertBefore(panel, toolbar);
      // Mobile browsers may skip beforeunload. Keep dirty sheets available
      // for export and resume edits if the same role is selected again.
      watchChoice(function (changed) {
        if (changed && !isDirty()) { location.replace(landing); return; }
        choiceAlert.hidden = !changed;
        saveBtn.disabled = changed || state.saving;
        reloadBtn.disabled = changed;
        panel.inert = featsEl.inert = changed;
      });
      toolbar.parentNode.insertBefore(el('h2', { class: 'editor-title noprint' }, 'Character editor'), toolbar);

      // The solo builder scrolls to the page top after changing steps. In party
      // mode the editor starts below the live reference and table controls.
      document.addEventListener('click', function (event) {
        if (state.loaded && event.target.matches('.pstep, #btn-next, #btn-back, #btn-review')) {
          toolbar.scrollIntoView({ block: 'start' });
        }
      });

      saveBtn.addEventListener('click', save);
      reloadBtn.addEventListener('click', reload);
      switchBtn.addEventListener('click', function () {
        if (isDirty() && !window.confirm('Switch or log out? Your unsaved changes here will be lost.')) return;
        state.loaded = false; table.stop(); logout();
      });
      window.addEventListener('beforeunload', function (e) { if (isDirty()) { e.preventDefault(); e.returnValue = ''; } });

      var foot = document.querySelector('.foot');
      if (foot) foot.textContent = 'Character Forge, party sheet. Changes stay in this tab until you press Save to party.';
      var steps = document.getElementById('steps');
      if (steps) new MutationObserver(lockStatusFields).observe(steps, { childList: true, subtree: true });

      openSheet();
    }

    /* After the Forge's own boot, which also waits for DOMContentLoaded. */
    if (document.readyState === 'complete') build();
    else document.addEventListener('DOMContentLoaded', build);
  }

  /* ================= Roster page ================= */

  function rosterPage(list) {
    watchChoice();
    var message = document.querySelector('[data-choice-message]');
    var login = document.querySelector('[data-login-dm]');
    var session = document.querySelector('[data-session]');
    var params = new URLSearchParams(location.search);
    var requested = params.get('character');
    /* Sent here from a builder link (?c=) with no choice yet: choosing that
       character goes back to the builder, not the play sheet. */
    var backToBuilder = params.get('to') === 'builder';

    function choose(value, href) {
      if (actor !== readActor()) { location.reload(); return; }
      try {
        localStorage.setItem(ACTOR_KEY, value);
      } catch (e) {
        message.textContent = 'Allow site storage in this browser to choose a character or the DM.';
        return;
      }
      location.assign(href);
    }

    if (actor) {
      login.hidden = true;
      session.hidden = false;
      message.textContent = selected
        ? 'Playing as ' + selected.name + '. Switch to choose another character or the DM.'
        : 'Dungeon Master · Open a play sheet. Feat choices waiting for you link to the builder.';
      session.querySelector('button').addEventListener('click', logout);
    } else {
      login.addEventListener('click', function () { choose('dm', 'table/'); });
    }
    list.querySelectorAll('[data-slug]').forEach(function (item) {
      var slug = item.getAttribute('data-slug'), link = item.querySelector('a');
      if (actor && !canEdit(slug)) { item.hidden = true; return; }
      link.prepend(portrait(slug));
      if (!actor) {
        if (slug === requested) link.setAttribute('aria-current', 'true');
        link.addEventListener('click', function (event) {
          event.preventDefault();
          choose(slug, slug === requested && backToBuilder ? new URL('./?c=' + encodeURIComponent(slug), BASE).href : link.href);
        });
      }
    });
    call('GET', 'party').then(function (r) {
      if (r.status !== 200) return;
      r.data.characters.forEach(function (c) {
        if (!SLUG_RE.test(c.slug)) return;
        var img = list.querySelector('[data-slug="' + c.slug + '"] img[data-portrait]');
        if (img) setPortrait(img, c.slug, c.portrait);
        var meta = list.querySelector('[data-slug="' + c.slug + '"] [data-roster-meta]');
        if (!meta) return;
        var line = 'Level ' + c.level + ' ' + c.cls + (c.subclass ? ' · ' + c.subclass : '');
        if (c.pendingChoices) line += ' · ' + c.pendingChoices + ' waiting for the DM';
        if (c.pendingLevelUps) line += ' · level-up pick waiting for the DM';
        meta.textContent = line;
      });
    }, function () { /* the static list still works */ });
  }


  /* ?c= named more than one party character: offer them, load none. */
  function choosePage(slugs) {
    function show() {
      addStyle();
      var bar = el('section', { class: 'party-bar noprint', 'aria-label': 'Choose a party sheet', 'data-party-choose': '' });
      bar.appendChild(el('span', { class: 'party-title' }, 'Which party sheet?'));
      var list = el('div', { class: 'party-choose' });
      slugs.forEach(function (s) {
        var c = ROSTER.filter(function (x) { return x.slug === s; })[0];
        var a = el('a', { class: 'btn', href: '?c=' + encodeURIComponent(s) }, c ? c.name : s);
        list.appendChild(a);
      });
      list.appendChild(el('a', { href: 'party/', class: 'party-meta' }, 'Party roster'));
      bar.appendChild(list);
      var toolbar = document.querySelector('.toolbar');
      if (toolbar) toolbar.parentNode.insertBefore(bar, toolbar);
    }
    if (document.readyState === 'complete') show();
    else document.addEventListener('DOMContentLoaded', show);
  }

  function redirectFromBuilder(url) {
    // The builder autosaves on its first render, even while a navigation
    // is pending. Leave the solo character untouched during the redirect.
    window.RF_PARTY = { active: true, changed: function () {} };
    location.replace(url);
  }

  var asked = new URLSearchParams(location.search).get('c') || '';
  var roster = document.querySelector('[data-party-roster]');
  if (roster) rosterPage(roster);
  else if (asked && window.RF_APP) {
    var found = resolveCharacter(asked, ROSTER);
    if (found && found.slug && SLUG_RE.test(found.slug)) {
      if (!canEdit(found.slug)) {
        redirectFromBuilder(landing + '?character=' + found.slug + '&to=builder');
        return;
      }
      /* Show the canonical slug in the address bar. */
      if (found.slug !== asked && window.history && history.replaceState) {
        try {
          var u = new URL(location.href);
          u.searchParams.set('c', found.slug);
          history.replaceState(history.state, '', u.pathname + u.search + u.hash);
        } catch (e) { /* the address keeps the name; the sheet still opens */ }
      }
      forgePage(found.slug);
    } else if (found && found.choices) {
      choosePage(found.choices);
    }
  }
})();
