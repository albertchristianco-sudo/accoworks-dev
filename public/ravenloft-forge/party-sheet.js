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
   nobody chosen goes to the roster to choose. Spells show name, level,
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
  function inventory(R, sheet) {
    var eq = R && R.equipment, ac = (R && R.ac) || {}, groups = [];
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
    group('Class equipment' + (pkg && pkg.label ? ' (option ' + pkg.label + ')' : ''),
      (eq.items || []).map(function (n) { return { name: n, note: '' }; }));
    group('Background equipment', (eq.bgItems || []).map(function (n) { return { name: n, note: '' }; }));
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

  function model(R, sheet, D) {
    var abilities = ((D && D.ABILITIES) || []).map(function (a) {
      var save = (R.saves && R.saves[a.key]) || { value: 0, prof: false };
      return { key: a.key, name: a.name, score: R.scores[a.key], mod: R.mods[a.key], save: save.value, saveProf: !!save.prof };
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
      inventory: inventory(R, sheet)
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

  window.RF_HUB = { pendingFeats: pendingFeats, access: hubAccess, model: model, inventory: inventory, spells: spells, spellLink: spellLink };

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
    $('[data-hub-readonly]').hidden = write;
    $('[data-hub-readonly]').textContent = 'Viewing ' + rosterName + '. Only ' + rosterName + ' or the DM can change this sheet.';
    $('[data-hub-portrait]').replaceWith(window.RF_PARTY_PORTRAIT(slug));
    $('[data-hub-name]').textContent = rosterName;
    document.title = rosterName + ' · Play sheet';

    var state = null, loading = null, again = false;
    var panel = window.RF_PARTY_LIVE({
      slug: slug, canWrite: write,
      name: function () { return state ? state.name : rosterName; },
      ready: function () { return !!state; },
      maxima: function () {
        if (!state) return null;
        try { return window.RF_PARTY_MAXIMA(state.R); } catch (e) { return null; }
      },
      say: say,
      newer: function (v) {
        if (!state || v <= state.version) return false;
        load();
        return true;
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
      fill('[data-hub-abilities]', m.abilities.map(function (a) {
        var d = el('div', { class: 'ability' });
        d.appendChild(el('span', { class: 'ab-name' }, a.name));
        d.appendChild(el('strong', {}, signed(a.mod)));
        d.appendChild(el('span', { class: 'ab-score' }, 'Score ' + a.score));
        d.appendChild(el('span', { class: 'ab-save' + (a.saveProf ? ' trained' : '') }, 'Save ' + signed(a.save)));
        return d;
      }));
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
    }

    function renderFeatures(m) {
      var nodes = [];
      m.features.groups.forEach(function (g) {
        nodes.push(el('h3', {}, g.label));
        g.items.forEach(function (f) {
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

    function renderGear(m) {
      var inv = m.inventory, nodes = [];
      if (inv.coin) {
        var c = el('p', { class: 'coin' });
        c.appendChild(el('span', {}, 'Coin'));
        c.appendChild(el('strong', {}, inv.coin));
        nodes.push(c);
      }
      if (inv.wearing) nodes.push(el('p', { class: 'wearing' }, 'Wearing: ' + inv.wearing));
      inv.groups.forEach(function (g) {
        nodes.push(el('h3', {}, g.label));
        var ul = el('ul', { class: 'gear' });
        g.items.forEach(function (i) {
          var li = el('li');
          li.appendChild(el('span', {}, i.name));
          if (i.note) li.appendChild(el('small', {}, i.note));
          ul.appendChild(li);
        });
        nodes.push(ul);
      });
      if (!inv.groups.length && !inv.coin) nodes.push(empty('No gear on this sheet.'));
      fill('[data-hub-gear]', nodes);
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
      var m = model(state.R, state.saved, window.RF_DATA);
      m.header.name = state.name;
      renderHeader(m);
      renderAbilities(m);
      renderSkills(m, m.features.training);
      renderAttacks(m);
      renderSpells(m);
      renderFeatures(m);
      renderGear(m);
      renderFeats();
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
            name: r.data.name || saved.name || rosterName, feats: r.data.feats
          };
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
