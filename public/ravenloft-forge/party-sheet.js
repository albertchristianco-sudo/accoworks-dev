/* Character Forge: the play-sheet hub (party/sheet/?c=<slug>).

   One character's whole sheet for the table: header, key stats, abilities
   and saves, skills, live HP and rests, attacks, spells with slots,
   features and traits, and gear. It is a play sheet, not the builder:
   species, class, subclass and background are shown locked, and nothing
   about the build changes here.

   Every number comes from the saved sheet (GET c/<slug>) run through the
   Forge's own parseImport(), normalize() and compute(), loaded from the
   Forge page by party.js (RF_PARTY_ENGINE), so the hub and the builder
   always agree. HP, slots, hit dice and rests are party.js's shared live
   panel (RF_PARTY_LIVE) on the existing live routes and rules. The
   level-up badge is levelup.js, mounted as the builder mounts it.

   Who sees what: the character and the DM get every control and a
   secondary "Open in builder" link; another character reads the sheet and
   its live HP without controls (the server refuses their writes anyway);
   nobody chosen goes to the roster to choose.

   Player edits (the character or the DM only): the six ability scores,
   the spell lists and the portrait. They apply at once, with no DM
   approval, and the server logs each one for the DM screen. A score edit
   moves sheet.scoreAdjust, which the Forge's compute() adds to the score,
   so every derived number follows. Species, class, subclass, background
   and level stay locked. Spells show name, level,
   school, Concentration and Ritual tags and a 5e.tools link, never rules
   text. All text goes in with textContent. */
(function () {
  'use strict';

  var SCRIPT = document.currentScript;
  var BASE = SCRIPT && SCRIPT.src ? SCRIPT.src : location.href;
  var NONE = 'Not chosen';

  function signed(v) { return v >= 0 ? '+' + v : String(v); }
  function has(list, x) { return Array.isArray(list) && list.indexOf(x) !== -1; }
  function uniq(list) {
    var seen = {};
    return (Array.isArray(list) ? list : []).filter(function (x) {
      if (typeof x !== 'string' || !x || seen[x]) return false;
      seen[x] = true;
      return true;
    });
  }

  /* ---------- pure model (tested in tests/forge-hub.test.mjs) ---------- */

  /* What this actor may do on this character's hub. The server enforces
     the same rule on every write. */
  function hubAccess(actor, slug) {
    if (!actor) return { choose: true, write: false, levelUp: false, builder: false };
    var own = actor === 'dm' || actor === slug;
    return { choose: false, write: own, levelUp: own, builder: own };
  }

  var ABILITY_KEYS = ['str', 'dex', 'con', 'int', 'wis', 'cha'];
  /* The score edit to send (POST c/<slug>/scores) from the typed values:
     only abilities whose value changed, each with the score shown and the
     stored adjustment the server compares against. */
  function scoreChanges(R, sheet, inputs) {
    var adj = sheet && isObj(sheet.scoreAdjust) ? sheet.scoreAdjust : {};
    var changes = [];
    for (var i = 0; i < ABILITY_KEYS.length; i++) {
      var a = ABILITY_KEYS[i], raw = inputs ? inputs[a] : undefined;
      if (raw === undefined || raw === null || String(raw).trim() === '') continue;
      var n = Number(raw);
      if (n === R.scores[a]) continue;
      if (!wholeIn(n, 1, 30)) return { error: 'A score must be a whole number from 1 to 30.' };
      if (n === R.scores[a]) continue;
      var change = { ability: a, from: R.scores[a], to: n, adjust: wholeIn(adj[a], -29, 29) ? adj[a] : 0 };
      /* The score before the adjustment: the shown one can be clamped to 1..30. */
      if (R.scoreBase && wholeIn(R.scoreBase[a], 0, 30)) change.base = R.scoreBase[a];
      changes.push(change);
    }
    if (!changes.length) return { error: 'Nothing changed.' };
    return { changes: changes };
  }

  /* Spells the picker offers for one list: known to the Forge, the right
     level (cantrips, or 1 to the highest castable level), on the class's
     list unless "any class" is ticked, not already held. A Wizard prepares
     from the spellbook. The server accepts any known spell of the right
     level; this is the sensible default. */
  function spellOptions(D, sheet, list, maxLevel, anyClass) {
    var held = (sheet && sheet[list]) || [];
    var abbr = String((sheet && sheet.cls) || '').slice(0, 2);
    var spells = (D && D.SPELLS) || [];
    var level = {};
    spells.forEach(function (x) { level[x.n] = x.l; });
    if (list === 'prepared' && sheet.cls === 'Wizard') {
      return uniq((sheet.spellbook || []).concat(sheet.savant || []))
        .filter(function (n) { return !has(held, n) && level[n] >= 1 && level[n] <= maxLevel; }).sort();
    }
    return spells.filter(function (x) {
      if (list === 'cantrips' ? x.l !== 0 : !(x.l >= 1 && x.l <= maxLevel)) return false;
      if (list === 'spellbook' && has(sheet.savant, x.n)) return false;
      return (anyClass || has(x.cl, abbr)) && !has(held, x.n);
    }).map(function (x) { return x.n; }).sort();
  }

  function spellLink(name) {
    return 'https://5e.tools/spells.html#' + encodeURIComponent(String(name).toLowerCase()) + '_xphb';
  }
  function spellInfo(D, name) {
    var n = (D && D.SPELL_ALIASES && D.SPELL_ALIASES[name]) || name;
    var list = (D && D.SPELLS) || [];
    for (var i = 0; i < list.length; i++) if (list[i].n === n) return list[i];
    return null;
  }
  function spellEntry(D, s, cantrip) {
    var info = spellInfo(D, s.name);
    var current = (D && D.SPELL_ALIASES && D.SPELL_ALIASES[s.name]) || s.name;
    return {
      name: s.name, source: s.source || '',
      level: cantrip ? 0 : info ? info.l : null,
      school: info ? info.s : '', conc: !!(info && info.c), ritual: !!(info && info.r),
      link: spellLink(current)
    };
  }

  function spells(R, D) {
    var out = { caster: null, cantrips: [], levels: [], other: [], spellbook: [], innate: [] };
    if (R.caster) {
      out.caster = {
        ability: R.caster.abilityName, dc: R.caster.dc, attack: R.caster.attack,
        pact: !!R.caster.pact, focus: R.caster.focus || ''
      };
    }
    out.cantrips = (R.cantrips || []).map(function (s) { return spellEntry(D, s, true); });
    var byLevel = {};
    (R.sheetSpells || []).forEach(function (s) {
      var e = spellEntry(D, s, false);
      if (!(e.level >= 1)) { out.other.push(e); return; }
      (byLevel[e.level] = byLevel[e.level] || []).push(e);
    });
    out.levels = Object.keys(byLevel).map(Number).sort(function (a, b) { return a - b; })
      .map(function (l) { return { level: l, spells: byLevel[l] }; });
    var onSheet = (R.sheetSpells || []).map(function (s) { return s.name; });
    out.spellbook = uniq(R.spellbook).filter(function (n) { return !has(onSheet, n); });
    out.innate = (R.innate || []).map(function (b) {
      return { label: b.label, ability: b.abilityName, dc: b.dc, attack: b.attack, spells: uniq(b.spells) };
    });
    return out;
  }

  /* The gear: class package, background package, worn armor and shield,
     weapons added beyond the package, anything else bought, and coin.
     A bought piece is listed once, with its price. */
  /* Loot, rewards and coin (sheet.inventory, owned by the server: see
     POST c/<slug>/inventory). Read defensively: anything malformed is
     left out. */
  var DENOMS = ['pp', 'gp', 'ep', 'sp', 'cp'];
  var CP_PER = { pp: 1000, gp: 100, ep: 50, sp: 10, cp: 1 };
  function wholeIn(v, lo, hi) { return typeof v === 'number' && Math.floor(v) === v && v >= lo && v <= hi; }
  function isObj(v) { return v !== null && typeof v === 'object' && !Array.isArray(v); }
  function inventoryIn(v) {
    var inv = { items: [], coins: null, used: [], log: [] };
    if (!isObj(v)) return inv;
    if (Array.isArray(v.items)) {
      inv.items = v.items.filter(function (x) {
        return isObj(x) && typeof x.id === 'string' && /^i\d{1,6}$/.test(x.id) && typeof x.name === 'string' && wholeIn(x.qty, 1, 9999);
      }).map(function (x) { return { id: x.id, name: x.name, qty: x.qty, ...(x.magic ? { magic: true } : {}), note: typeof x.note === 'string' ? x.note : '' }; });
    }
    if (isObj(v.coins) && DENOMS.every(function (d) { return wholeIn(v.coins[d], 0, 999999); })) {
      inv.coins = {};
      DENOMS.forEach(function (d) { inv.coins[d] = v.coins[d]; });
    }
    if (Array.isArray(v.used)) inv.used = v.used.filter(function (x) { return typeof x === 'string'; });
    if (Array.isArray(v.log)) {
      inv.log = v.log.filter(function (x) { return isObj(x) && typeof x.text === 'string' && typeof x.by === 'string' && typeof x.at === 'string'; })
        .map(function (x) { return { at: x.at, by: x.by, text: x.text, reason: typeof x.reason === 'string' ? x.reason : '' }; });
    }
    return inv;
  }
  /* The starting coin the builder's gear step leaves (R.equipment.gp), in
     GP, SP and CP: the purse until the first coin change seeds it. */
  function startCoins(R) {
    var gp = R && R.equipment && typeof R.equipment.gp === 'number' ? R.equipment.gp : 0;
    var cp = Math.max(0, Math.round(gp * 100));
    return { pp: 0, gp: Math.floor(cp / 100), ep: 0, sp: Math.floor((cp % 100) / 10), cp: cp % 10 };
  }
  function purse(R, inv) {
    var start = startCoins(R), coins = inv && inv.coins ? inv.coins : start;
    var total = DENOMS.reduce(function (t, d) { return t + coins[d] * CP_PER[d]; }, 0);
    var gp = total / 100;
    return { coins: coins, start: start, seeded: !!(inv && inv.coins), totalGp: String(Math.round(gp * 100) / 100) };
  }
  function isCoinLine(name) { return /^\d+\s*(pp|gp|ep|sp|cp)$/i.test(name) || /^nothing but coin$/i.test(name); }

  function inventory(R, sheet, inv) {
    var eq = R && R.equipment, ac = (R && R.ac) || {}, groups = [];
    inv = inv || inventoryIn(null);
    if (!eq) return { groups: [], coin: '', wearing: '' };
    var bought = {};
    (eq.bought || []).forEach(function (b) { bought[b.name] = b.price; });
    var unowned = eq.unowned || [], listed = {};
    function note(name) {
      if (Object.prototype.hasOwnProperty.call(bought, name)) return 'bought, ' + bought[name];
      return has(unowned, name) ? 'not on the gear ledger' : '';
    }
    function group(label, items) {
      if (items.length) groups.push({ label: label, items: items });
    }
    var pkg = eq.pkg;
    /* Starting gear keeps its package; an item can only be marked used up
       (its id in inventory.used), never edited. Coin lines are coin. */
    function start(kind) {
      return function (n) {
        /* The id the server stores: whitespace runs as one space, trimmed. */
        var id = kind + ':' + String(n).replace(/\s+/g, ' ').trim();
        return { name: n, note: '', pkg: isCoinLine(n) ? '' : id, used: has(inv.used, id) };
      };
    }
    group('Class equipment' + (pkg && pkg.label ? ' (option ' + pkg.label + ')' : ''), (eq.items || []).map(start('class')));
    group('Background equipment', (eq.bgItems || []).map(start('bg')));
    /* What is worn is said once, in a line; it is listed as an item only
       when no package already lists it (bought, or added by hand). */
    var worn = [], packages = (eq.items || []).concat(eq.bgItems || []);
    if (ac.armor && ac.armor !== 'None') worn.push(ac.armor);
    if (ac.shield) worn.push('Shield');
    group('Worn', worn.filter(function (n) { return !has(packages, n); })
      .map(function (n) { listed[n] = true; return { name: n, note: note(n) }; }));
    var packed = (pkg && pkg.weapons) || [];
    group('Added weapons', uniq(sheet && sheet.extraWeapons).filter(function (n) { return !has(packed, n) && !has(packages, n); })
      .map(function (n) { listed[n] = true; return { name: n, note: note(n) }; }));
    group('Bought', (eq.bought || []).filter(function (b) { return !listed[b.name]; })
      .map(function (b) { return { name: b.name, note: b.price }; }));
    return { groups: groups, coin: eq.coin || '', wearing: worn.join(' and ') || 'No armor or Shield' };
  }

  function features(R) {
    var groups = [];
    function group(label, items) { if (items.length) groups.push({ label: label, items: items }); }
    var names = { focus: 'Focus points', martialArts: 'Martial Arts die', inspiration: 'Bardic Inspiration',
      masteries: 'Weapon Mastery', invocations: 'Invocations', layOnHands: 'Lay On Hands', channelDivinity: 'Channel Divinity' };
    group('Class resources', Object.keys(R.resources || {}).map(function (key) {
      return { name: names[key] + ' · ' + R.resources[key], meta: R.cls, text: key === 'masteries'
        ? (R.masteries || []).map(function (m) { return m.name + ' (' + m.mastery + ')'; }).join(', ') : '' };
    }));
    group('Class and subclass features', (R.features || []).map(function (f) {
      return { name: f.name, meta: 'Level ' + f.level + (f.source ? ' · ' + f.source : ''), text: f.text || '' };
    }));
    group('Species traits', (R.speciesTraits || []).map(function (t) {
      return { name: t[0], meta: R.species || '', text: t[1] || '' };
    }));
    group('Feats', (R.feats || []).map(function (f) {
      return {
        name: f.name, meta: [f.source, f.statusLabel].filter(Boolean).join(' · '),
        text: f.custom ? 'Not calculated by the Forge; effects applied by hand.' : (f.text || ''),
        link: /^https?:\/\//i.test(f.link || '') ? f.link : ''
      };
    }));
    group('Eldritch invocations', (R.invocations || []).map(function (v) {
      return { name: v.name + (v.target ? ': ' + v.target : ''), meta: '', text: v.text || '' };
    }));
    var p = R.proficiencies || {};
    var training = [['Armor', p.armor], ['Weapons', p.weapons], ['Tools', p.tools], ['Saving throws', p.saves]]
      .filter(function (x) { return x[1]; }).map(function (x) { return { label: x[0], value: x[1] }; });
    return { groups: groups, training: training };
  }

  function model(R, sheet, D, rawInventory) {
    var inv = inventoryIn(rawInventory);
    var abilities = ((D && D.ABILITIES) || []).map(function (a) {
      var save = (R.saves && R.saves[a.key]) || { value: 0, prof: false };
      var adj = R.scoreAdjust && R.scoreAdjust[a.key];
      return { key: a.key, name: a.name, score: R.scores[a.key], mod: R.mods[a.key], save: save.value, saveProf: !!save.prof, adjust: adj || 0 };
    });
    var notes = [];
    if (R.martialArts) notes.push(R.martialArts.note);
    if (R.sneakAttack) notes.push('Sneak Attack: ' + R.sneakAttack);
    if (R.extraAttack) notes.push('Extra Attack: two attacks when you take the Attack action.');
    return {
      header: {
        name: (sheet && sheet.name) || 'Unnamed', level: R.level,
        locked: [['Species', R.species], ['Class', R.cls], ['Subclass', R.subclass], ['Background', R.background]]
          .map(function (x) { return { label: x[0], value: x[1] || NONE }; })
      },
      stats: [
        { label: 'Armor class', value: String(R.ac.value) },
        { label: 'Initiative', value: signed(R.initiative) },
        { label: 'Speed', value: R.speed.value + ' ft' },
        { label: 'Proficiency', value: signed(R.pb) },
        { label: 'Passive perception', value: String(R.passivePerception) }
      ],
      abilities: abilities,
      skills: (R.skills || []).map(function (s) {
        return { name: s.name, ability: String(s.ability).toUpperCase(), value: s.value, prof: !!(s.prof || s.exp), exp: !!s.exp, jack: !!s.jack };
      }),
      attacks: (R.attacks || []).map(function (a) {
        return {
          name: a.name, attack: a.attack, damage: a.line, prof: !!a.prof,
          props: a.props && a.props !== 'None' ? a.props : '', mastery: a.mastery || '', notes: (a.notes || []).slice()
        };
      }),
      combatNotes: notes,
      spells: spells(R, D),
      features: features(R),
      inventory: inventory(R, sheet, inv),
      purse: purse(R, inv),
      loot: inv.items,
      log: inv.log
    };
  }

  /* Feat choices the DM still has to decide (GET c/<slug> feats[]). The
     decision itself stays in the builder, where the DM sees the full choice
     and its signature. */
  function pendingFeats(feats) {
    return (Array.isArray(feats) ? feats : []).filter(function (f) { return f && f.status === 'pending'; })
      .map(function (f) {
        return (f.level ? 'Level ' + f.level + ' ' : '') + (f.kind === 'feat' ? 'feat: ' : 'ability scores: ') + String(f.featName || '');
      });
  }

  window.RF_HUB = { scoreChanges: scoreChanges, spellOptions: spellOptions, inventoryIn: inventoryIn, purse: purse, startCoins: startCoins, pendingFeats: pendingFeats, access: hubAccess, model: model, inventory: inventory, spells: spells, spellLink: spellLink };

  /* ---------- the page ---------- */

  if (document.querySelector('[data-hub-page]')) page();

  function page() {
    var access = window.RF_PARTY_ACCESS, call = access.call;
    var landing = new URL('party/', BASE).href;
    var $ = function (s) { return document.querySelector(s); };
    var msg = $('[data-hub-msg]'), main = $('[data-hub]'), retry = $('[data-hub-retry]');

    function el(tag, attrs, text) {
      var n = document.createElement(tag);
      Object.keys(attrs || {}).forEach(function (k) { n.setAttribute(k, attrs[k]); });
      if (text !== undefined && text !== null) n.textContent = String(text);
      return n;
    }
    function say(text, warn) { msg.textContent = text || ''; msg.className = warn ? 'warn' : 'muted'; }
    function errText(r) {
      if (r.status === 404) return 'There is no party character called that.';
      if (r.status === 429) return 'Too many tries from this connection. Wait a few minutes and try again.';
      if (r.status === 503) return 'The party sheets are not set up on the server yet.';
      return (r.data && r.data.error) || 'The party server did not answer. Check the connection and try again.';
    }

    var asked = new URLSearchParams(location.search).get('c') || '';
    var found = asked ? window.RF_PARTY_RESOLVE(asked, window.RF_PARTY_ROSTER) : null;
    if (!found || !found.slug) {
      say(found && found.choices ? 'That name fits more than one character. Choose one:' : 'Choose a character from the party roster.', true);
      var list = $('[data-hub-choices]');
      ((found && found.choices) || []).forEach(function (s) {
        var c = window.RF_PARTY_ROSTER.filter(function (x) { return x.slug === s; })[0];
        list.appendChild(el('a', { href: '?c=' + encodeURIComponent(s) }, c ? c.name : s));
      });
      list.appendChild(el('a', { href: landing }, 'Party roster'));
      list.hidden = false;
      return;
    }
    var slug = found.slug;
    var can = hubAccess(access.actor, slug), write = can.write;
    if (can.choose) { location.replace(landing + '?character=' + encodeURIComponent(slug)); return; }
    access.watch();
    if (slug !== asked && window.history && history.replaceState) {
      try {
        var u = new URL(location.href);
        u.searchParams.set('c', slug);
        history.replaceState(history.state, '', u.pathname + u.search + u.hash);
      } catch (e) { /* the address keeps the name; the sheet still opens */ }
    }

    var rosterName = (window.RF_PARTY_ROSTER.filter(function (x) { return x.slug === slug; })[0] || {}).name || slug;
    var bar = $('[data-hub-bar]');
    $('[data-actor]').textContent = access.name;
    $('[data-switch]').addEventListener('click', access.logout);
    var builder = $('[data-hub-builder]');
    builder.href = new URL('./?c=' + encodeURIComponent(slug), BASE).href;
    builder.hidden = !can.builder;
    if (write && window.mountBank) window.mountBank(send);
    $('[data-hub-readonly]').hidden = write;
    $('[data-hub-readonly]').textContent = 'Viewing ' + rosterName + '. Only ' + rosterName + ' or the DM can change this sheet.';
    var portraitImg = window.RF_PARTY_PORTRAIT(slug);
    $('[data-hub-portrait]').replaceWith(portraitImg);
    $('[data-hub-name]').textContent = rosterName;
    document.title = rosterName + ' · Play sheet';

    var state = null, loading = null, again = false, triedVersion = 0;
    var panel = window.RF_PARTY_LIVE({
      slug: slug, canWrite: write,
      name: function () { return state ? state.name : rosterName; },
      ready: function () { return !!state; },
      maxima: function () {
        if (!state) return null;
        try { return window.RF_PARTY_MAXIMA(state.R); } catch (e) { return null; }
      },
      say: say,
      /* Never marked as handled here, so a reload still running when v
         arrived is followed by another; a reload that failed for v is not
         repeated on every poll (Retry is shown), only when a newer one comes. */
      newer: function (v) {
        if (!state || v <= state.version || v === triedVersion || loading) return false;
        triedVersion = v;
        load();
        return false;
      },
      magicHost: $('[data-hub-slots]')
    });
    $('[data-hub-live]').appendChild(panel.build());
    var started = false;

    /* ---------- render ---------- */

    function fill(sel, nodes) {
      var box = $(sel);
      box.textContent = '';
      nodes.forEach(function (n) { if (n) box.appendChild(n); });
    }
    function empty(text) { return el('p', { class: 'muted empty' }, text); }

    function renderHeader(m) {
      $('[data-hub-name]').textContent = m.header.name;
      $('[data-hub-level]').textContent = 'Level ' + m.header.level + ' · Play sheet';
      fill('[data-hub-locked]', m.header.locked.map(function (x) {
        var d = el('div');
        d.appendChild(el('dt', {}, x.label));
        d.appendChild(el('dd', {}, x.value));
        return d;
      }));
      fill('[data-hub-stats]', m.stats.map(function (s) {
        var d = el('div');
        d.appendChild(el('dt', {}, s.label));
        d.appendChild(el('dd', {}, s.value));
        return d;
      }));
    }

    function renderAbilities(m) {
      /* A poll-driven reload re-renders while the editor is open: keep what was typed. */
      var typed = {};
      document.querySelectorAll('[data-score][data-dirty]').forEach(function (i) { typed[i.getAttribute('data-score')] = i.value; });
      fill('[data-hub-abilities]', m.abilities.map(function (a) {
        var d = el('div', { class: 'ability' + (a.adjust ? ' edited' : '') });
        d.appendChild(el('span', { class: 'ab-name' }, a.name));
        d.appendChild(el('strong', {}, signed(a.mod)));
        if (editing.scores) {
          var l = el('label', { class: 'ab-input' });
          l.appendChild(el('span', {}, 'Score'));
          var i = el('input', { type: 'number', min: '1', max: '30', step: '1', inputmode: 'numeric', value: typed[a.key] !== undefined ? typed[a.key] : String(a.score),
            'data-score': a.key, 'aria-label': a.name + ' score' });
          /* Only values the player typed survive a reload; the rest show the new score. */
          if (typed[a.key] !== undefined) i.setAttribute('data-dirty', '');
          i.addEventListener('input', function () { i.setAttribute('data-dirty', ''); });
          l.appendChild(i);
          d.appendChild(l);
        } else {
          d.appendChild(el('span', { class: 'ab-score' }, 'Score ' + a.score));
        }
        d.appendChild(el('span', { class: 'ab-save' + (a.saveProf ? ' trained' : '') }, 'Save ' + signed(a.save)));
        if (a.adjust) d.appendChild(el('small', { class: 'ab-edited', title: 'Changed by hand on the play sheet' }, 'Edited ' + signed(a.adjust)));
        return d;
      }));
      renderScoreBar();
    }

    function renderSkills(m, training) {
      var ul = el('ul', { class: 'skills' });
      m.skills.forEach(function (s) {
        var li = el('li', { class: s.prof ? 'trained' : '' });
        li.appendChild(el('span', {}, s.name));
        li.appendChild(el('small', {}, (s.exp ? 'Expertise · ' : s.jack ? 'Jack · ' : '') + s.ability));
        li.appendChild(el('strong', {}, signed(s.value)));
        ul.appendChild(li);
      });
      var dl = el('dl', { class: 'training' });
      training.forEach(function (t) {
        var d = el('div');
        d.appendChild(el('dt', {}, t.label));
        d.appendChild(el('dd', {}, t.value));
        dl.appendChild(d);
      });
      fill('[data-hub-skills]', [m.skills.length ? ul : empty('No skills on this sheet.'), training.length ? dl : null]);
    }

    function renderAttacks(m) {
      var nodes = [];
      if (!m.attacks.length) nodes.push(empty('No weapon attacks on this sheet.'));
      else {
        var ul = el('ul', { class: 'attacks' });
        m.attacks.forEach(function (a) {
          var li = el('li');
          li.appendChild(el('span', { class: 'at-name' }, a.name));
          li.appendChild(el('strong', { class: 'at-hit', title: 'To hit' }, signed(a.attack)));
          li.appendChild(el('span', { class: 'at-dmg' }, a.damage));
          var extra = [a.props, a.mastery ? 'Mastery: ' + a.mastery : '', a.prof ? '' : 'Not proficient'].concat(a.notes).filter(Boolean);
          if (extra.length) li.appendChild(el('small', { class: 'at-more' }, extra.join(' · ')));
          ul.appendChild(li);
        });
        nodes.push(ul);
      }
      var c = m.spells.caster;
      if (c) nodes.push(el('p', { class: 'at-spell' }, 'Spell attack ' + signed(c.attack) + ' · Save DC ' + c.dc + ' (' + c.ability + ')'));
      m.combatNotes.forEach(function (n) { nodes.push(el('p', { class: 'muted' }, n)); });
      fill('[data-hub-attacks]', nodes);
    }

    function spellList(list) {
      var ul = el('ul', { class: 'spells' });
      list.forEach(function (s) {
        var li = el('li');
        var a = el('a', { href: s.link, target: '_blank', rel: 'noopener noreferrer' }, s.name);
        li.appendChild(a);
        var tags = el('span', { class: 'tags' });
        if (s.conc) tags.appendChild(el('abbr', { class: 'tag', title: 'Concentration' }, 'Concentration'));
        if (s.ritual) tags.appendChild(el('abbr', { class: 'tag', title: 'Ritual' }, 'Ritual'));
        li.appendChild(tags);
        li.appendChild(el('small', {}, [s.school, s.source].filter(Boolean).join(' · ')));
        ul.appendChild(li);
      });
      return ul;
    }
    function renderSpells(m) {
      var S = m.spells, nodes = [];
      if (S.caster) {
        nodes.push(el('p', { class: 'caster' }, (S.caster.pact ? 'Pact Magic' : 'Spellcasting') + ' · ' + S.caster.ability +
          ' · Save DC ' + S.caster.dc + ' · Spell attack ' + signed(S.caster.attack) + (S.caster.focus ? ' · Focus: ' + S.caster.focus : '')));
      }
      if (S.cantrips.length) { nodes.push(el('h3', {}, 'Cantrips')); nodes.push(spellList(S.cantrips)); }
      S.levels.forEach(function (l) { nodes.push(el('h3', {}, 'Level ' + l.level)); nodes.push(spellList(l.spells)); });
      if (S.other.length) { nodes.push(el('h3', {}, 'Other spells')); nodes.push(spellList(S.other)); }
      if (S.spellbook.length) {
        nodes.push(el('h3', {}, 'Also in the spellbook'));
        nodes.push(el('p', { class: 'muted' }, S.spellbook.join(', ')));
      }
      S.innate.forEach(function (b) {
        nodes.push(el('p', { class: 'muted' }, b.label + ': ' + b.ability + ', save DC ' + b.dc + ', attack ' + signed(b.attack) + '. ' + b.spells.join(', ') + '.'));
      });
      if (!S.caster && !S.cantrips.length && !S.levels.length && !S.other.length && !S.innate.length && !S.spellbook.length) {
        nodes.push(empty('No spells on this sheet.'));
      }
      else nodes.push(el('p', { class: 'muted small' }, 'Spell names link to 5e.tools for the rules.'));
      fill('[data-hub-spells]', nodes);
      renderSpellEditor();
    }

    function renderFeatures(m) {
      var nodes = [];
      m.features.groups.forEach(function (g) {
        nodes.push(el('h3', {}, g.label));
        g.items.forEach(function (f) {
          if (g.label === 'Class resources') {
            nodes.push(el('p', {}, f.name + (f.text ? ' · ' + f.text : '')));
            return;
          }
          var d = el('details', { class: 'feature' });
          var s = el('summary');
          s.appendChild(el('span', {}, f.name));
          if (f.meta) s.appendChild(el('small', {}, f.meta));
          d.appendChild(s);
          d.appendChild(el('p', {}, f.text || 'No summary stored for this one.'));
          if (f.link) d.appendChild(el('a', { href: f.link, target: '_blank', rel: 'noopener noreferrer' }, 'Rules link'));
          nodes.push(d);
        });
      });
      if (!nodes.length) nodes.push(empty('No features on this sheet yet.'));
      fill('[data-hub-features]', nodes);
    }

    function whoName(by) {
      if (by === 'dm') return 'DM';
      var c = window.RF_PARTY_ROSTER.filter(function (x) { return x.slug === by; })[0];
      return c ? c.name.replace(/^Doctor /, '').split(' ')[0] : by;
    }
    function when(at) {
      var d = new Date(at);
      if (isNaN(d.getTime())) return '';
      try { return d.toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }); } catch (e) { return at.slice(0, 16); }
    }
    function small(text, cls) { return el('button', { type: 'button', class: 'mini' + (cls ? ' ' + cls : '') }, text); }

    function renderGear(m) {
      var inv = m.inventory, P = m.purse, nodes = [];
      var purseBox = el('div', { class: 'purse', 'data-hub-purse': '' });
      var head = el('p', { class: 'coin' });
      head.appendChild(el('span', {}, 'Purse'));
      head.appendChild(el('strong', { 'data-hub-total': '' }, P.totalGp + ' gp'));
      head.appendChild(el('span', { class: 'muted small' }, 'in all'));
      purseBox.appendChild(head);
      var coins = el('ul', { class: 'coins', 'aria-label': 'Coins' });
      DENOMS.forEach(function (d) {
        var li = el('li', { 'data-coin': d });
        li.appendChild(el('strong', {}, String(P.coins[d])));
        li.appendChild(el('span', {}, d.toUpperCase()));
        coins.appendChild(li);
      });
      purseBox.appendChild(coins);
      if (!P.seeded) purseBox.appendChild(el('p', { class: 'muted small' }, 'Starting coin from the builder. Changes made here are kept on the party server.'));
      nodes.push(purseBox);
      if (inv.wearing) nodes.push(el('p', { class: 'wearing' }, 'Wearing: ' + inv.wearing));

      nodes.push(el('h3', {}, 'Loot and rewards (added)'));
      if (!m.loot.length) nodes.push(empty(can.write ? 'Nothing added yet. Add loot or rewards below.' : 'Nothing added yet.'));
      else {
        var ul = el('ul', { class: 'gear loot', 'data-hub-loot': '' });
        m.loot.forEach(function (it) {
          var li = el('li', { 'data-item': it.id });
          var name = el('span', { class: 'loot-name' }, it.name);
          li.appendChild(name);
          if (it.note) li.appendChild(el('small', {}, it.note));
          var qty = el('span', { class: 'qty' });
          if (can.write && (!it.magic || access.actor === 'dm')) {
            var less = small('−', 'step');
            less.setAttribute('aria-label', 'One fewer ' + it.name);
            less.disabled = it.qty <= 1;
            less.addEventListener('click', function () { send({ op: 'item_qty', id: it.id, delta: -1 }); });
            var more = small('+', 'step');
            more.setAttribute('aria-label', 'One more ' + it.name);
            more.addEventListener('click', function () { send({ op: 'item_qty', id: it.id, delta: 1 }); });
            qty.appendChild(less);
            qty.appendChild(el('strong', { 'data-qty': '' }, String(it.qty)));
            qty.appendChild(more);
            var drop = small('Remove', 'ghost');
            drop.setAttribute('aria-label', 'Remove ' + it.name);
            drop.addEventListener('click', function () {
              if (!window.confirm('Remove ' + it.qty + ' ' + it.name + ' from the pack?')) return;
              send({ op: 'item_remove', id: it.id, expectedQty: it.qty });
            });
            li.appendChild(qty);
            li.appendChild(drop);
          } else {
            qty.appendChild(el('strong', { 'data-qty': '' }, '× ' + it.qty));
            li.appendChild(qty);
          }
          ul.appendChild(li);
        });
        nodes.push(ul);
      }

      var markable = can.write && inv.groups.some(function (g) { return g.items.some(function (i) { return i.pkg; }); });
      if (markable) {
        var toggle = el('button', { type: 'button', class: 'ghost pkg-toggle', 'aria-pressed': String(pkgEdit), 'data-pkg-edit': '' },
          pkgEdit ? 'Done marking starting gear' : 'Mark starting gear used up');
        toggle.addEventListener('click', function () {
          pkgEdit = !pkgEdit;
          renderGear(model(state.R, state.saved, window.RF_DATA, state.inv));
        });
        nodes.push(toggle);
      }
      inv.groups.forEach(function (g) {
        var starting = g.items.some(function (i) { return i.pkg !== undefined; });
        nodes.push(el('h3', {}, g.label + (starting ? ' (starting gear)' : '')));
        var ul = el('ul', { class: 'gear' });
        g.items.forEach(function (i) {
          var li = el('li', { class: i.used ? 'used' : '' });
          li.appendChild(el('span', {}, i.name));
          if (i.used) li.appendChild(el('small', { class: 'used-tag' }, 'used up'));
          if (i.note) li.appendChild(el('small', {}, i.note));
          if (can.write && i.pkg && pkgEdit) {
            var b = small(i.used ? 'Put back' : 'Used up', 'ghost');
            b.setAttribute('aria-label', (i.used ? 'Put back ' : 'Mark used up: ') + i.name);
            b.setAttribute('data-pkg', i.pkg);
            b.addEventListener('click', function () { send({ op: 'pkg_used', item: i.pkg, used: !i.used }); });
            li.appendChild(b);
          }
          ul.appendChild(li);
        });
        nodes.push(ul);
      });

      var log = el('details', { class: 'loot-log', 'data-hub-log': '', open: '' });
      log.appendChild(el('summary', {}, 'Loot log (' + m.log.length + ')'));
      if (!m.log.length) log.appendChild(empty('No loot or coin changes yet.'));
      else {
        var ol = el('ol');
        m.log.forEach(function (e) {
          var li = el('li');
          li.appendChild(el('span', { class: 'what' }, whoName(e.by) + ': ' + e.text));
          li.appendChild(el('small', {}, [e.reason, when(e.at)].filter(Boolean).join(' · ')));
          ol.appendChild(li);
        });
        log.appendChild(ol);
      }
      fill('[data-hub-gear]', nodes);
      var keepOpen = $('[data-hub-log]');
      if (keepOpen && !keepOpen.open) log.open = false;
      fill('[data-hub-log-box]', [log]);
    }

    /* ---------- loot and coin changes (character or DM only) ---------- */

    var gearMsg = $('[data-hub-gear-msg]'), gearBusy = false;
    /* Starting gear's Used up / Put back buttons show only while marking. */
    var pkgEdit = false;
    function gearSay(text, warn) { gearMsg.textContent = text || ''; gearMsg.className = 'gear-msg ' + (warn ? 'warn' : 'muted'); }
    /* One change at a time: the gear buttons are off until it is answered,
       so a quick second tap is never silently dropped. */
    function setGearBusy(on) {
      gearBusy = on;
      var section = $('[data-hub-gear-section]');
      if (on) section.setAttribute('aria-busy', 'true'); else section.removeAttribute('aria-busy');
      section.querySelectorAll('button').forEach(function (b) {
        if (on) { if (!b.disabled) { b.disabled = true; b.setAttribute('data-busy-off', ''); } }
        else if (b.hasAttribute('data-busy-off')) { b.disabled = false; b.removeAttribute('data-busy-off'); }
      });
    }
    function send(body) {
      if (!can.write || !state || gearBusy) return Promise.resolve(false);
      setGearBusy(true);
      gearSay('Saving…');
      return call('POST', 'c/' + slug + '/inventory', body).then(function (r) {
        setGearBusy(false);
        var inv = r.data && r.data.inventory;
        if (inv && state) {
          state.inv = inv;
          /* Take the server's version only when the sheet itself has not
             changed since this page loaded it (inventory.base, the last
             version that changed the sheet); otherwise reload everything. */
          if (typeof r.data.sheetVersion === 'number' && r.data.sheetVersion > state.version) {
            if (typeof inv.base === 'number' && inv.base <= state.version) state.version = r.data.sheetVersion;
            else load();
          }
          renderGear(model(state.R, state.saved, window.RF_DATA, state.inv));
        }
        if (r.status === 200) { gearSay(''); return true; }
        gearSay((r.data && r.data.error) || errText(r), true);
        return false;
      }, function () {
        setGearBusy(false);
        gearSay('Not saved. Check the connection and try again.', true);
        return false;
      });
    }
    function field(label, attrs) {
      var l = el('label', { class: 'fld' });
      l.appendChild(el('span', {}, label));
      attrs.autocomplete = 'off';
      var i = el('input', attrs);
      l.appendChild(i);
      return { label: l, input: i };
    }
    function buildGearForms() {
      var box = $('[data-hub-gear-forms]');
      if (!can.write || box.firstChild) return;
      box.hidden = false;

      var coin = el('form', { class: 'gear-form', 'data-hub-coin-form': '', autocomplete: 'off' });
      coin.appendChild(el('h3', {}, 'Coin'));
      var amt = field('Amount', { type: 'number', min: '1', max: '99999', step: '1', inputmode: 'numeric', required: '', 'data-coin-amount': '' });
      var dl = el('label', { class: 'fld' });
      dl.appendChild(el('span', {}, 'Coin'));
      var denom = el('select', { 'data-coin-denom': '' });
      DENOMS.forEach(function (d) {
        var o = el('option', { value: d }, d.toUpperCase());
        if (d === 'gp') o.selected = true;
        denom.appendChild(o);
      });
      dl.appendChild(denom);
      var cr = field('Reason (optional)', { type: 'text', maxlength: '80', placeholder: 'e.g. sold the candlesticks', 'data-coin-reason': '' });
      var row = el('div', { class: 'gear-row' });
      [amt.label, dl, cr.label].forEach(function (n) { row.appendChild(n); });
      coin.appendChild(row);
      var acts = el('div', { class: 'gear-actions' });
      var addC = el('button', { type: 'submit', class: 'primary', value: 'add', 'data-coin-add': '' }, 'Add coin');
      var spend = el('button', { type: 'submit', value: 'spend', 'data-coin-spend': '' }, 'Spend');
      acts.appendChild(addC);
      acts.appendChild(spend);
      coin.appendChild(acts);
      coin.addEventListener('submit', function (e) {
        e.preventDefault();
        var change = e.submitter && e.submitter.value === 'spend' ? 'spend' : 'add';
        var n = Number(amt.input.value);
        if (!wholeIn(n, 1, 99999)) { gearSay('Type a whole amount from 1 to 99999.', true); amt.input.focus(); return; }
        var coins = {};
        coins[denom.value] = n;
        /* The server refuses a spend past zero too; this just says so first. */
        var have = purse(state.R, inventoryIn(state.inv)).coins[denom.value];
        if (change === 'spend' && n > have) {
          gearSay('Not enough ' + denom.value.toUpperCase() + ': there ' + (have === 1 ? 'is ' : 'are ') + have + '.', true);
          return;
        }
        var body = { op: 'coin', change: change, coins: coins, start: startCoins(state.R) };
        if (cr.input.value.trim()) body.reason = cr.input.value.trim().slice(0, 80);
        send(body).then(function (ok) { if (ok) { amt.input.value = ''; cr.input.value = ''; } });
      });

      var item = el('form', { class: 'gear-form', 'data-hub-item-form': '', autocomplete: 'off' });
      item.appendChild(el('h3', {}, 'Add loot or a reward'));
      var nm = field('Item', { type: 'text', maxlength: '60', required: '', placeholder: 'e.g. Rope (50 ft)', 'data-item-name': '' });
      var q = field('Qty', { type: 'number', min: '1', max: '9999', step: '1', value: '1', inputmode: 'numeric', 'data-item-qty': '' });
      var nt = field('Note (optional)', { type: 'text', maxlength: '80', 'data-item-note': '' });
      var ir = field('Reason (optional)', { type: 'text', maxlength: '80', placeholder: 'e.g. found in a chest', 'data-item-reason': '' });
      var row2 = el('div', { class: 'gear-row' });
      [nm.label, q.label, nt.label, ir.label].forEach(function (n) { row2.appendChild(n); });
      item.appendChild(row2);
      var acts2 = el('div', { class: 'gear-actions' });
      acts2.appendChild(el('button', { type: 'submit', class: 'primary', 'data-item-add': '' }, 'Add item'));
      item.appendChild(acts2);
      item.addEventListener('submit', function (e) {
        e.preventDefault();
        var name = nm.input.value.replace(/\s+/g, ' ').trim(), n = Number(q.input.value || 1);
        if (!name) { gearSay('Name the item first.', true); nm.input.focus(); return; }
        if (!wholeIn(n, 1, 9999)) { gearSay('Quantity must be a whole number from 1 to 9999.', true); q.input.focus(); return; }
        var body = { op: 'item_add', name: name.slice(0, 60), qty: n };
        if (nt.input.value.trim()) body.note = nt.input.value.trim().slice(0, 80);
        if (ir.input.value.trim()) body.reason = ir.input.value.trim().slice(0, 80);
        send(body).then(function (ok) {
          if (!ok) return;
          nm.input.value = ''; q.input.value = '1'; nt.input.value = ''; ir.input.value = '';
        });
      });
      box.appendChild(item);
      box.appendChild(coin);
    }

    /* ---------- player edits: scores, spells, portrait (character or DM only) ---------- */

    var editing = { scores: false, spells: false, anyClass: false }, editBusy = false, lastAdd = null;
    /* After a reload: an added spell the Forge trimmed again (the stored list
       was already full) is reported instead of a quiet "Saved." */
    function checkLastAdd() {
      if (!lastAdd || editBusy || !state) return;
      var a = lastAdd;
      lastAdd = null;
      if (!has(state.saved[a.list], a.spell)) editSay('spell', a.spell + ' was saved but the Forge drops it: the list is full for this level. Remove one, then add it again.', true);
    }
    function editSay(which, text, warn) {
      var p = $('[data-hub-' + which + '-msg]');
      if (!p) return;
      p.textContent = text || '';
      p.className = 'edit-msg ' + (warn ? 'warn' : 'muted');
    }
    function editErr(r) {
      if (r.status === 409) return ((r.data && r.data.error) || 'This sheet changed.') + ' The sheet has been reloaded.';
      return (r.data && r.data.error) || errText(r);
    }
    /* One edit at a time; the sheet reloads after each, so every number on
       the page comes from compute() of what the server stored. */
    function sendEdit(which, method, path, body) {
      if (!can.write || !state || editBusy) return Promise.resolve(false);
      editBusy = true;
      editSay(which, 'Saving…');
      return call(method, path, body).then(function (r) {
        editBusy = false;
        if (r.status === 200) { editSay(which, 'Saved.'); load(); return r; }
        lastAdd = null;
        editSay(which, editErr(r), true);
        if (r.status === 409) load();
        return false;
      }, function () {
        editBusy = false;
        lastAdd = null;
        editSay(which, 'Not saved. Check the connection and try again.', true);
        return false;
      });
    }

    function renderScoreBar() {
      var bar = $('[data-hub-score-bar]');
      bar.textContent = '';
      bar.hidden = !can.write;
      if (!can.write) return;
      if (!editing.scores) {
        var start = el('button', { type: 'button', class: 'ghost', 'data-edit-scores': '' }, 'Edit scores');
        start.addEventListener('click', function () { editing.scores = true; editSay('score', ''); render(); });
        bar.appendChild(start);
        return;
      }
      var save = el('button', { type: 'button', class: 'primary', 'data-save-scores': '' }, 'Save scores');
      var cancel = el('button', { type: 'button', class: 'ghost' }, 'Cancel');
      save.addEventListener('click', function () {
        var inputs = {};
        document.querySelectorAll('[data-score][data-dirty]').forEach(function (i) { inputs[i.getAttribute('data-score')] = i.value; });
        var plan = scoreChanges(state.R, state.saved, inputs);
        if (plan.error) { editSay('score', plan.error, true); return; }
        sendEdit('score', 'POST', 'c/' + slug + '/scores', { expectedVersion: state.version, changes: plan.changes })
          .then(function (ok) { if (ok) editing.scores = false; });
      });
      cancel.addEventListener('click', function () { editing.scores = false; editSay('score', ''); render(); });
      bar.appendChild(save);
      bar.appendChild(cancel);
      bar.appendChild(el('span', { class: 'muted small' }, 'Scores 1 to 30. Modifiers, saves, skills and spell numbers follow. The DM sees every change.'));
    }

    var LIST_LABEL = { cantrips: 'Cantrips', prepared: 'Prepared spells', spellbook: 'Spellbook' };
    /* Would the Forge keep this spell? Runs the edited sheet through its
       normalize() (which trims lists to the class's counts) and restores. */
    function forgeKeeps(list, spell) {
      var APP = state.APP, next = JSON.parse(JSON.stringify(state.saved));
      next[list] = (next[list] || []).concat([spell]);
      try {
        var parsed = APP.parseImport(JSON.stringify(next));
        if (!parsed.ok) return false;
        APP.setState(parsed.state);
        APP.normalize();
        return has(APP.getState()[list], spell);
      } catch (e) { return false; } finally { APP.setState(JSON.parse(JSON.stringify(state.saved))); }
    }
    function spellLists() {
      var APP = state.APP, st = state.saved, out = [];
      var ci = APP.casterInfo(st);
      if (APP.cantripCount(st) > 0 || (st.cantrips || []).length) out.push('cantrips');
      if (ci || (st.prepared || []).length) out.push('prepared');
      if (st.cls === 'Wizard') out.push('spellbook');
      return out;
    }
    function renderSpellEditor() {
      var bar = $('[data-hub-spell-bar]'), box = $('[data-hub-spell-edit]');
      bar.textContent = ''; box.textContent = '';
      var lists = can.write && state ? spellLists() : [];
      bar.hidden = !lists.length;
      box.hidden = !(lists.length && editing.spells);
      if (!lists.length) return;
      var toggle = el('button', { type: 'button', class: 'ghost', 'aria-pressed': String(editing.spells), 'data-edit-spells': '' },
        editing.spells ? 'Done editing spells' : 'Edit spells');
      toggle.addEventListener('click', function () { editing.spells = !editing.spells; editSay('spell', ''); renderSpellEditor(); });
      bar.appendChild(toggle);
      if (!editing.spells) return;
      var top = state.APP.maxSpellLevel(state.saved);
      var any = el('label', { class: 'any-class' });
      var anyBox = el('input', { type: 'checkbox', 'data-any-class': '' });
      anyBox.checked = editing.anyClass;
      anyBox.addEventListener('change', function () { editing.anyClass = anyBox.checked; renderSpellEditor(); });
      any.appendChild(anyBox);
      any.appendChild(el('span', {}, 'Offer spells from any class'));
      box.appendChild(any);
      lists.forEach(function (list) {
        var sec = el('div', { class: 'spell-list', 'data-spell-list': list });
        sec.appendChild(el('h3', {}, LIST_LABEL[list]));
        var held = uniq(state.saved[list]);
        var ul = el('ul', { class: 'gear' });
        if (!held.length) ul.appendChild(el('li', { class: 'muted' }, 'None.'));
        held.forEach(function (n) {
          var li = el('li');
          li.appendChild(el('span', {}, n));
          var rm = small('Remove', 'ghost');
          rm.setAttribute('aria-label', 'Remove ' + n + ' from ' + LIST_LABEL[list].toLowerCase());
          rm.addEventListener('click', function () {
            sendEdit('spell', 'POST', 'c/' + slug + '/spells', { op: 'remove', list: list, spell: n });
          });
          li.appendChild(rm);
          ul.appendChild(li);
        });
        sec.appendChild(ul);
        var opts = spellOptions(window.RF_DATA, state.saved, list, list === 'cantrips' ? 0 : top, editing.anyClass);
        if (opts.length) {
          var row = el('div', { class: 'gear-row' });
          var lab = el('label', { class: 'fld' });
          lab.appendChild(el('span', {}, 'Add to ' + LIST_LABEL[list].toLowerCase()));
          var sel = el('select', { 'data-spell-add': list });
          opts.forEach(function (n) { sel.appendChild(el('option', { value: n }, n)); });
          lab.appendChild(sel);
          row.appendChild(lab);
          var add = el('button', { type: 'button', class: 'primary' }, 'Add');
          add.addEventListener('click', function () {
            var n = sel.value;
            if (!n) return;
            if (!forgeKeeps(list, n)) {
              editSay('spell', 'No room for ' + n + ': the ' + LIST_LABEL[list].toLowerCase() + ' list is full for this level. Remove one first.', true);
              return;
            }
            lastAdd = { list: list, spell: n };
            sendEdit('spell', 'POST', 'c/' + slug + '/spells', { op: 'add', list: list, spell: n });
          });
          row.appendChild(add);
          sec.appendChild(row);
        }
        box.appendChild(sec);
      });
    }

    /* The portrait: shrunk in the browser (at most 768 px, WebP or JPEG)
       before upload; the server checks the bytes again and is the authority. */
    var portraitPick = 0;
    var PORTRAIT_TYPES = ['image/png', 'image/jpeg', 'image/webp'], PORTRAIT_MAX = 1024 * 1024;
    function shrink(file) {
      return new Promise(function (resolve) {
        var url = URL.createObjectURL(file), img = new Image();
        img.onload = function () { URL.revokeObjectURL(url); resolve(img); };
        img.onerror = function () { URL.revokeObjectURL(url); resolve(null); };
        img.src = url;
      }).then(async function (img) {
        if (!img) return null;
        var w = img.naturalWidth, h = img.naturalHeight;
        if (!w || !h) return null;
        try {
          var k = Math.min(1, 768 / Math.max(w, h)), c = document.createElement('canvas');
          c.width = Math.max(1, Math.round(w * k)); c.height = Math.max(1, Math.round(h * k));
          c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
          function encode(type) {
            return new Promise(function (resolve) { c.toBlob(resolve, type, 0.86); });
          }
          var b = await encode('image/webp');
          if (b && b.type === 'image/webp') return b;
          var j = await encode('image/jpeg');
          return j && j.type === 'image/jpeg' ? j : null;
        } catch (e) {
          // The original file can still be uploaded if it fits.
          return null;
        }
      });
    }
    function renderPortraitEdit() {
      var box = $('[data-hub-portrait-edit]');
      box.textContent = '';
      box.hidden = !can.write;
      if (!can.write) return;
      var pick = el('input', { type: 'file', accept: PORTRAIT_TYPES.join(','), class: 'visually-hidden', id: 'hub-portrait-file', 'data-portrait-file': '' });
      var lab = el('label', { for: 'hub-portrait-file', class: 'btn-like' }, state && state.portrait ? 'Change portrait' : 'Upload portrait');
      function savePending() {
        if (editBusy) editSay('portrait', 'Wait for the current save to finish, then try again.', true);
        return editBusy;
      }
      pick.addEventListener('change', function () {
        var pickId = ++portraitPick;
        var f = pick.files && pick.files[0];
        pick.value = '';
        if (!f || savePending()) return;
        if (PORTRAIT_TYPES.indexOf(f.type) === -1) { editSay('portrait', 'Choose a PNG, JPEG or WebP image.', true); return; }
        editSay('portrait', 'Preparing…');
        shrink(f).then(function (b) {
          if (pickId !== portraitPick || savePending()) return;
          var blob = b || f;
          if (!b && f.size > PORTRAIT_MAX) { editSay('portrait', 'This browser could not prepare that image, and it is over 1 MB. Try a different file.', true); return; }
          if (blob.size > PORTRAIT_MAX) { editSay('portrait', 'That image is still too large after shrinking (at most 1 MB). Try a smaller picture.', true); return; }
          sendEdit('portrait', 'PUT', 'c/' + slug + '/portrait', blob);
        }, function (e) {
          if (pickId !== portraitPick) return;
          console.error(e);
          editSay('portrait', 'Could not prepare that image. Try a different PNG, JPEG or WebP file.', true);
        });
      });
      box.appendChild(pick);
      box.appendChild(lab);
      if (state && state.portrait) {
        var rm = el('button', { type: 'button', class: 'ghost', 'data-portrait-remove': '' }, 'Use default portrait');
        rm.addEventListener('click', function () {
          if (!window.confirm('Remove the uploaded portrait and use the default one?')) return;
          sendEdit('portrait', 'DELETE', 'c/' + slug + '/portrait');
        });
        box.appendChild(rm);
      }
    }

    function renderFeats() {
      var box = $('[data-hub-feats]'), list = can.write ? pendingFeats(state.feats) : [];
      box.textContent = '';
      box.hidden = !list.length;
      if (!list.length) return;
      box.appendChild(el('span', {}, (access.actor === 'dm' ? 'Waiting for your decision: ' : 'Waiting for the DM: ') + list.join('; ') + '. '));
      if (access.actor === 'dm') box.appendChild(el('a', { href: builder.href, 'data-hub-decide': '' }, 'Approve or reject in the builder'));
    }

    function render() {
      var m = model(state.R, state.saved, window.RF_DATA, state.inv);
      m.header.name = state.name;
      renderHeader(m);
      renderAbilities(m);
      renderSkills(m, m.features.training);
      renderAttacks(m);
      renderSpells(m);
      renderFeatures(m);
      renderGear(m);
      buildGearForms();
      renderFeats();
      renderPortraitEdit();
      checkLastAdd();
      main.hidden = false;
      main.setAttribute('data-hub-ready', '');
    }

    /* ---------- load ---------- */

    function mountLevelUp(APP) {
      if (!can.levelUp) return;
      function go() {
        if (!window.RF_LEVELUP || !state) return;
        window.RF_LEVELUP.mount({
          slug: slug, role: state.role, sheet: state.saved, APP: APP, D: window.RF_DATA, bar: bar,
          call: function (method, path, body) { return call(method, path, body); },
          reload: load
        });
      }
      if (window.RF_LEVELUP) { go(); return; }
      var s = document.querySelector('script[data-hub-levelup]');
      if (s) { s.addEventListener('load', go); return; }
      s = el('script', { src: new URL('levelup.js', BASE).href, 'data-hub-levelup': '' });
      s.addEventListener('load', go);
      /* A failed download says so; Retry loads the sheet and this again. */
      s.addEventListener('error', function () {
        s.remove();
        failed('The level-up screen did not load. Press Retry.');
      });
      document.head.appendChild(s);
    }

    function load() {
      /* A newer version reported mid-load is fetched once this one ends. */
      if (loading) { again = true; return loading; }
      retry.hidden = true;
      if (!state) say('Opening ' + rosterName + '…');
      loading = Promise.all([window.RF_PARTY_ENGINE(), call('GET', 'c/' + slug)]).then(function (x) {
        var APP = x[0], r = x[1];
        if (r.status !== 200) { failed(errText(r)); return; }
        if (!APP) { failed('The Forge did not load. Check the connection and try again.'); return; }
        var parsed;
        try {
          parsed = APP.parseImport(JSON.stringify(window.RF_PARTY_CLEAN(r.data.sheet)));
          if (!parsed.ok) throw new Error(parsed.error);
          APP.setState(parsed.state);
          APP.normalize();
          var saved = JSON.parse(JSON.stringify(APP.getState()));
          state = {
            saved: saved, R: APP.compute(saved), version: r.data.sheetVersion, role: r.data.role,
            name: r.data.name || saved.name || rosterName, feats: r.data.feats,
            inv: r.data.sheet && r.data.sheet.inventory, APP: APP, portrait: r.data.portrait || null
          };
          window.RF_PARTY_PORTRAIT_SET(portraitImg, slug, state.portrait);
        } catch (e) {
          failed('This party sheet could not be read' + (e && e.message ? ': ' + String(e.message).slice(0, 200) : '') +
            '. Ask the DM to restore an earlier version.');
          return;
        }
        try {
          render();
          panel.sheetChanged();
        } catch (e) {
          failed('This party sheet could not be shown' + (e && e.message ? ': ' + String(e.message).slice(0, 200) : '') + '.');
          return;
        }
        say('');
        if (!started) { started = true; panel.start(); }
        mountLevelUp(APP);
      }, function () { failed('The party server did not answer. Check the connection and try again.'); })
        .then(function () { loading = null; }, function () { loading = null; })
        .then(function () { if (again) { again = false; load(); } });
      return loading;
    }
    function failed(text) {
      say(text, true);
      retry.hidden = false;
    }
    retry.addEventListener('click', load);
    load();
  }
})();
