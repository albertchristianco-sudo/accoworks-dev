/* Character Forge: the level-up screen for party sheets.
   party.js mounts it after a party sheet loads (window.RF_LEVELUP.mount).
   It does nothing on the solo Forge.

   Players can complete outstanding choices or request the next level.
   Improvements at levels 4, 8, 12, 16 and 19 have independent decisions. The screen walks
   through what the level brought (hit points, feature names, spell picks
   still open), then an Ability Score Increase (+2 to one score, or +1 to
   two, never above 20) or a feat (a name and a link). Confirming sends the
   pick to the server as pending: nothing on the sheet changes until the DM
   approves it. Signed in as the DM, the badge opens the list of
   pending picks to approve or reject. Race, class, subclass and background
   are shown locked. All text goes in with textContent. */
(function () {
  'use strict';

  var SCRIPT = document.currentScript;
  var BASE = SCRIPT && SCRIPT.src ? SCRIPT.src : location.href;
  var NAMES = { str: 'Strength', dex: 'Dexterity', con: 'Constitution', int: 'Intelligence', wis: 'Wisdom', cha: 'Charisma' };
  var KEYS = ['str', 'dex', 'con', 'int', 'wis', 'cha'];
  var STEPS = ['Level', 'Choose', 'Pick', 'Confirm'];

  function el(tag, attrs, text) {
    var n = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (k) { n.setAttribute(k, attrs[k]); });
    if (text !== undefined && text !== null) n.textContent = String(text);
    return n;
  }
  function button(text, cls, onClick) {
    var b = el('button', { type: 'button', class: cls || '' }, text);
    if (onClick) b.addEventListener('click', onClick);
    return b;
  }
  function addStyle() {
    if (document.querySelector('link[data-levelup]')) return;
    document.head.appendChild(el('link', { rel: 'stylesheet', href: new URL('party/levelup.css', BASE).href, 'data-levelup': '' }));
  }

  /* A 5e.tools link for a 2024 General feat the Forge knows, else ''. */
  function suggestedLink(D, name) {
    if (!D || !D.GENERAL_FEATS || !Object.prototype.hasOwnProperty.call(D.GENERAL_FEATS, name)) return '';
    return 'https://5e.tools/feats.html#' + encodeURIComponent(name.toLowerCase()) + '_xphb';
  }

  /* What the level brought, from the Forge's own data and compute(): hit
     points gained, the names of new class and subclass features, and any
     spell picks the Spells step still asks for. Names only, no rules text. */
  function levelFacts(o, level) {
    var out = { hp: null, features: [], spells: [] };
    var APP = o.APP, D = o.D, s = o.sheet;
    try {
      var now = JSON.parse(JSON.stringify(s)), before = JSON.parse(JSON.stringify(s));
      now.level = level; before.level = level - 1;
      var a = APP.compute(now).hp.max, b = APP.compute(before).hp.max;
      if (a > b) out.hp = a - b;
    } catch (e) { /* shown without HP */ }
    var c = D && D.CLASSES ? D.CLASSES[s.cls] : null;
    if (c) {
      (c.features || []).forEach(function (f) { if (f[0] === level) out.features.push(f[1]); });
      var sub = c.subclasses && s.subclass ? c.subclasses[s.subclass] : null;
      if (sub) (sub.features || []).forEach(function (f) { if (f[0] === level) out.features.push(f[1] + ' (' + s.subclass + ')'); });
    }
    try {
      if (Number(s.level) === level) {
        (APP.stepIssues(s, 'spells') || []).forEach(function (t) { if (/^Choose /.test(t)) out.spells.push(t); });
      }
    } catch (e) { /* no spell note */ }
    return out;
  }

  var ui = { badge: null, note: null, dialog: null, opts: null, data: null };

  function close() {
    if (ui.dialog && ui.dialog.open) ui.dialog.close();
  }

  function dialogShell(title) {
    if (!ui.dialog) {
      ui.dialog = el('dialog', { class: 'levelup', 'aria-label': 'Level up' });
      ui.dialog.addEventListener('cancel', function () { /* Esc closes */ });
      document.body.appendChild(ui.dialog);
    }
    ui.dialog.textContent = '';
    ui.dialog.scrollTop = 0;
    var head = el('div', { class: 'lu-head' });
    head.appendChild(el('h2', {}, title));
    head.appendChild(button('Close', 'lu-close ghost', close));
    ui.dialog.appendChild(head);
    var body = el('div', { class: 'lu-body' });
    ui.dialog.appendChild(body);
    if (!ui.dialog.open) ui.dialog.showModal();
    return body;
  }

  function progress(body, at) {
    var ol = el('ol', { class: 'lu-steps', 'aria-label': 'Step ' + (at + 1) + ' of ' + STEPS.length });
    STEPS.forEach(function (name, i) {
      var li = el('li', { class: i < at ? 'done' : i === at ? 'now' : '' }, name);
      if (i === at) li.setAttribute('aria-current', 'step');
      ol.appendChild(li);
    });
    body.appendChild(ol);
  }

  function locked(body) {
    var s = ui.opts.sheet, row = el('ul', { class: 'lu-locked', 'aria-label': 'Locked choices' });
    [s.species, s.cls, s.subclass, s.background].filter(Boolean).forEach(function (t) {
      row.appendChild(el('li', {}, t));
    });
    body.appendChild(row);
  }

  function nav(body, back, next, nextLabel, nextOk) {
    var bar = el('div', { class: 'lu-nav' });
    if (back) bar.appendChild(button('Back', 'ghost', back));
    else bar.appendChild(el('span'));
    if (next) {
      var b = button(nextLabel || 'Next', 'primary', next);
      b.disabled = nextOk === false;
      bar.appendChild(b);
    }
    body.appendChild(bar);
    return bar;
  }

  /* ---------- player flow ---------- */

  function openFlow(slot) {
    var pick = { slot: slot.slot, level: slot.level, mode: '', a: '', b: '', feat: '', link: '' };
    var scores = ui.data.scores[slot.slot] || {};
    var max = ui.data.maxScore || 20;

    function stepLevel() {
      var body = dialogShell('Level ' + slot.level);
      progress(body, 0);
      var hero = el('div', { class: 'lu-reveal' });
      hero.appendChild(el('p', { class: 'lu-kicker' }, 'Level reached'));
      hero.appendChild(el('p', { class: 'lu-big' }, String(slot.level)));
      body.appendChild(hero);
      locked(body);
      var f = levelFacts(ui.opts, slot.level);
      var list = el('ul', { class: 'lu-gains' });
      if (f.hp) list.appendChild(el('li', {}, '+' + f.hp + ' hit points'));
      list.appendChild(el('li', {}, slot.level === 19 ? 'Epic Boon or another feat of your choice' : 'Ability Score Improvement: an increase or a feat, your pick'));
      f.features.forEach(function (n) { list.appendChild(el('li', {}, n)); });
      body.appendChild(list);
      if (f.features.length) body.appendChild(el('p', { class: 'lu-muted' }, 'Each feature is described on your sheet.'));
      if (ui.data.progress && ui.data.progress.level === ui.data.level) {
        var sp = el('div', { class: 'lu-spells' });
        sp.appendChild(button('Finish level ' + ui.data.level + ' choices', 'ghost', openProgress));
        body.appendChild(sp);
      }
      if (slot.pick && slot.pick.status === 'rejected') {
        body.appendChild(el('p', { class: 'lu-warn' }, 'The DM sent back your last pick (' + slot.pick.label + '). Choose again.'));
      }
      nav(body, null, stepChoose, 'Start');
    }

    function stepChoose() {
      var body = dialogShell('Level ' + slot.level + ': choose');
      progress(body, 1);
      var cards = el('div', { class: 'lu-cards' });
      [['asi', 'Ability Score Increase', '+2 to one score, or +1 to two scores. No score above ' + max + '.'],
        ['feat', slot.level === 19 ? 'Epic Boon or other feat' : 'Feat', 'Name a feat that fits your hero. The DM approves it.']].forEach(function (c) {
        var b = el('button', { type: 'button', class: 'lu-card' + ((c[0] === 'feat') === (pick.mode === 'feat') && pick.mode ? ' on' : '') });
        b.appendChild(el('strong', {}, c[1]));
        b.appendChild(el('span', {}, c[2]));
        b.addEventListener('click', function () {
          if (c[0] === 'feat') { pick.mode = 'feat'; pick.a = pick.b = ''; }
          else { if (pick.mode === 'feat' || !pick.mode) pick.mode = 'plus2'; pick.feat = pick.link = ''; }
          stepPick();
        });
        cards.appendChild(b);
      });
      body.appendChild(cards);
      nav(body, stepLevel, null);
    }

    function asiReady() { return pick.mode === 'plus2' ? !!pick.a : pick.mode === 'plus1plus1' ? !!(pick.a && pick.b) : false; }
    function featReady() { return !!pick.feat.trim() && pick.feat.trim().length <= 120; }

    function stepPick(focusKey) {
      var body = dialogShell(pick.mode === 'feat' ? 'Pick a feat' : 'Raise your scores');
      progress(body, 2);
      var nextBtn;
      if (pick.mode === 'feat') {
        var f1 = el('div', { class: 'lu-field' });
        f1.appendChild(el('label', { for: 'lu-feat' }, 'Feat name'));
        var name = el('input', { id: 'lu-feat', type: 'text', maxlength: '120', autocomplete: 'off', list: 'lu-feat-list', enterkeyhint: 'next' });
        name.value = pick.feat;
        f1.appendChild(name);
        var dl = el('datalist', { id: 'lu-feat-list' });
        Object.keys((ui.opts.D && ui.opts.D.GENERAL_FEATS) || {}).forEach(function (n) { dl.appendChild(el('option', { value: n })); });
        f1.appendChild(dl);
        var f2 = el('div', { class: 'lu-field' });
        f2.appendChild(el('label', { for: 'lu-link' }, 'Link (optional)'));
        var link = el('input', { id: 'lu-link', type: 'url', maxlength: '500', autocomplete: 'off', placeholder: 'https://', inputmode: 'url' });
        link.value = pick.link;
        f2.appendChild(link);
        body.appendChild(f1);
        body.appendChild(f2);
        body.appendChild(el('p', { class: 'lu-muted' }, 'Any feat that fits your hero is allowed. The DM approves it before it goes on your sheet.'));
        name.addEventListener('input', function () {
          pick.feat = name.value;
          var auto = suggestedLink(ui.opts.D, name.value.trim());
          if (auto && (!link.value || link.dataset.auto === '1')) { link.value = auto; link.dataset.auto = '1'; pick.link = auto; }
          else if (!auto && link.dataset.auto === '1') { link.value = ''; link.dataset.auto = ''; pick.link = ''; }
          nextBtn.disabled = !featReady();
        });
        link.addEventListener('input', function () { link.dataset.auto = ''; pick.link = link.value.trim(); });
      } else {
        var seg = el('div', { class: 'lu-seg', role: 'group', 'aria-label': 'Increase' });
        [['plus2', '+2 to one'], ['plus1plus1', '+1 to two']].forEach(function (m) {
          var b = button(m[1], pick.mode === m[0] ? 'on' : '', function () { pick.mode = m[0]; pick.a = pick.b = ''; stepPick('mode-' + m[0]); });
          b.setAttribute('data-k', 'mode-' + m[0]);
          b.setAttribute('aria-pressed', String(pick.mode === m[0]));
          seg.appendChild(b);
        });
        body.appendChild(seg);
        var grid = el('div', { class: 'lu-abilities' });
        KEYS.forEach(function (k) {
          var chosen = pick.a === k || pick.b === k;
          var inc = pick.mode === 'plus2' ? 2 : 1;
          var base = Number(scores[k]) || 0;
          var b = el('button', { type: 'button', class: 'lu-ability' + (chosen ? ' on' : ''), 'aria-pressed': String(chosen), 'data-k': k });
          b.appendChild(el('span', { class: 'k' }, k.toUpperCase()));
          b.appendChild(el('strong', {}, chosen ? String(base + inc) : String(base)));
          b.appendChild(el('span', { class: 'n' }, chosen ? NAMES[k] + ' +' + inc : NAMES[k]));
          b.disabled = !chosen && base + inc > max;
          if (b.disabled) b.title = 'Already at ' + base + ': a score cannot go above ' + max + '.';
          b.addEventListener('click', function () {
            if (pick.mode === 'plus2') pick.a = chosen ? '' : k;
            else if (chosen) { if (pick.a === k) { pick.a = pick.b; } pick.b = ''; }
            else if (!pick.a) pick.a = k;
            else if (!pick.b) pick.b = k;
            else { pick.a = pick.b; pick.b = k; }
            stepPick(k);
          });
          grid.appendChild(b);
        });
        body.appendChild(grid);
        body.appendChild(el('p', { class: 'lu-muted' }, pick.mode === 'plus2' ? 'Tap one score.' : 'Tap two different scores.'));
      }
      var bar = nav(body, stepChoose, stepConfirm, 'Review', pick.mode === 'feat' ? featReady() : asiReady());
      nextBtn = bar.querySelector('.primary');
      /* The step is rebuilt on every tap: keep the keyboard on the tile tapped. */
      var keep = focusKey && body.querySelector('[data-k="' + focusKey + '"]');
      if (keep) keep.focus();
    }

    function label() {
      if (pick.mode === 'feat') return pick.feat.trim();
      if (pick.mode === 'plus2') return '+2 ' + NAMES[pick.a];
      return '+1 ' + NAMES[pick.a] + ', +1 ' + NAMES[pick.b];
    }

    function stepConfirm() {
      var body = dialogShell('Confirm level ' + slot.level);
      progress(body, 3);
      var sum = el('dl', { class: 'lu-summary' });
      function row(k, v) { var d = el('div'); d.appendChild(el('dt', {}, k)); d.appendChild(el('dd', {}, v)); sum.appendChild(d); }
      row('Level', String(slot.level));
      row(pick.mode === 'feat' ? 'Feat' : 'Ability Score Increase', label());
      if (pick.mode === 'feat' && pick.link) row('Link', pick.link);
      body.appendChild(sum);
      body.appendChild(el('p', { class: 'lu-muted' }, 'This goes to the DM as pending. Your sheet changes once the DM approves it.'));
      var msg = el('p', { class: 'lu-warn', role: 'status' });
      msg.hidden = true;
      body.appendChild(msg);
      var bar = nav(body, stepPick, function () {
        var send = bar.querySelector('.primary');
        send.disabled = true;
        send.textContent = 'Sending…';
        var payload = pick.mode === 'feat' ? { mode: 'feat', feat: pick.feat.trim(), link: pick.link }
          : pick.mode === 'plus2' ? { mode: 'plus2', a: pick.a } : { mode: 'plus1plus1', a: pick.a, b: pick.b };
        ui.opts.call('POST', 'c/' + ui.opts.slug + '/levelup/' + slot.slot, payload).then(function (r) {
          if (r.status === 200) { celebrate(r.data.pick); refresh(); return; }
          send.disabled = false;
          send.textContent = 'Confirm';
          msg.hidden = false;
          msg.textContent = 'Not sent. ' + ((r.data && r.data.error) || 'Something went wrong.');
        }, function () {
          send.disabled = false;
          send.textContent = 'Confirm';
          msg.hidden = false;
          msg.textContent = 'Not sent. No connection to the party server.';
        });
      }, 'Confirm');
    }

    function celebrate(p) {
      var body = dialogShell('Level ' + slot.level);
      var c = el('div', { class: 'lu-done', role: 'status' });
      var burst = el('div', { class: 'lu-burst', 'aria-hidden': 'true' });
      for (var i = 0; i < 12; i++) burst.appendChild(el('i', { style: '--i:' + i }));
      c.appendChild(burst);
      c.appendChild(el('p', { class: 'lu-kicker' }, 'Pick sent'));
      c.appendChild(el('p', { class: 'lu-big lu-label' }, p ? p.label : label()));
      c.appendChild(el('p', {}, 'Waiting for the DM to approve it. Your sheet updates when they do.'));
      body.appendChild(c);
      nav(body, null, close, 'Done');
    }

    stepLevel();
  }

  var labels = {
    cantrips: 'Cantrips', spellbook: 'Spellbook', savant: 'Evocation Savant', prepared: 'Prepared spells',
    masteries: 'Weapon Mastery', invocations: 'Invocations', arcanum: 'Mystic Arcanum',
    inspiration: 'Bardic Inspiration', martialArts: 'Martial Arts', focus: 'Focus points',
    channelDivinity: 'Channel Divinity', layOnHands: 'Lay On Hands'
  };

  function summary(body, choices) {
    var list = el('dl', { class: 'lu-summary' });
    Object.keys(choices).forEach(function (key) {
      var row = el('div');
      row.appendChild(el('dt', {}, labels[key] || 'Level'));
      row.appendChild(el('dd', {}, key === 'level' ? choices.level : choices[key].join(', ')));
      list.appendChild(row);
    });
    body.appendChild(list);
  }

  function openProgress() {
    var p = ui.data.progress, s = ui.opts.sheet, t = p.totals;
    var advancing = p.level > ui.data.level;
    var picks = { level: p.level }, keys = Object.keys(p.needs);
    var levels = new Map(ui.opts.D.SPELLS.map(function (sp) { return [sp.n, sp.l]; }));
    keys.forEach(function (key) { picks[key] = []; });

    function intro() {
      var body = dialogShell((advancing ? 'Advance to level ' : 'Finish level ') + p.level);
      var list = el('ul', { class: 'lu-gains' });
      function gain(text) { list.appendChild(el('li', {}, text)); }
      locked(body);
      if (advancing) {
        var hp = levelFacts(ui.opts, p.level).hp;
        if (hp) gain('+' + hp + ' hit points');
        if (ui.opts.D.ASI_LEVELS.includes(p.level)) gain((p.level === 19 ? 'Epic Boon' : 'Ability Score Improvement') + ' opens after approval.');
      }
      gain('Proficiency +' + t.pb);
      p.features.forEach(function (f) { gain(f[1] + '. ' + f[2]); });
      Object.keys(t.resources).forEach(function (key) { gain(labels[key] + ' · ' + t.resources[key]); });
      if (t.pactLevel) gain('Pact Magic · ' + t.pactSlots + ' level ' + t.pactLevel + ' slots');
      if (t.slots.length) gain('Slots by spell level · ' + t.slots.join(' / '));
      ['cantrips','prepared','spellbook'].forEach(function (k) { if (t[k]) gain(labels[k] + ' · ' + t[k]); });
      if (p.granted.length) gain('Always prepared · ' + p.granted.join(', '));
      body.appendChild(list);
      if (ui.data.progressPick) body.appendChild(el('p', { class: 'lu-warn' }, ui.data.progressPick.status === 'rejected'
        ? 'The DM sent this back. Choose again.' : 'Confirming replaces the request waiting for the DM.'));
      nav(body, null, function () { step(0); }, keys.length ? 'Choose' : 'Review');
    }

    function step(i) {
      if (i === keys.length) return review();
      var key = keys[i], count = p.needs[key];
      var body = dialogShell(labels[key]);
      body.appendChild(el('p', { class: 'lu-kicker' }, 'Level ' + p.level + ' · Choice ' + (i+1) + ' of ' + keys.length));
      var pool = p.options[key];
      if (key === 'savant') pool = pool.filter(function (n) { return !(picks.spellbook || []).includes(n); });
      if (key === 'prepared' && s.cls === 'Wizard') {
        var book = p.book.concat(picks.spellbook || [], picks.savant || []);
        pool = pool.filter(function (n) { return book.includes(n); });
        body.appendChild(el('p', {}, 'Prepare from your spellbook, including the spells you just added.'));
      }
      if (key === 'prepared' && s.cls === 'Bard' && p.level >= 10) body.appendChild(el('p', {}, 'Magical Secrets includes Cleric, Druid and Wizard spells.'));
      var fields = [];
      function update() {
        fields.forEach(function (field) {
          Array.from(field.options).forEach(function (o) {
            o.disabled = !!o.value && o.value !== field.value && picks[key].includes(o.value);
          });
        });
        next.disabled = fields.some(function (f) { return !f.value; });
      }
      for (var j = 0; j < count; j++) {
        var field = el('div', { class: 'lu-field' }), id = 'lu-choice-' + j;
        field.appendChild(el('label', { for: id }, labels[key] + ' · ' + (j+1) + ' of ' + count));
        var select = el('select', { id: id });
        select.appendChild(el('option', { value: '' }, 'Choose…'));
        var group = select, last = 0;
        pool.forEach(function (name) {
          var lv = levels.get(name);
          if (lv && lv !== last) {
            last = lv;
            group = el('optgroup', { label: 'Spell level ' + lv });
            select.appendChild(group);
          }
          group.appendChild(el('option', { value: name }, name));
        });
        select.value = picks[key][j] || '';
        fields.push(select);
        select.addEventListener('change', function () {
          picks[key] = fields.map(function (f) { return f.value; });
          if (key === 'spellbook' || key === 'savant') {
            if (key === 'spellbook' && picks.savant) picks.savant = [];
            if (picks.prepared) picks.prepared = [];
          }
          update();
        });
        field.appendChild(select);
        body.appendChild(field);
      }
      var next = nav(body, i ? function () { step(i-1); } : intro, function () { step(i+1); },
        i + 1 === keys.length ? 'Review' : 'Next').querySelector('.primary');
      update();
    }

    function review() {
      var body = dialogShell('Confirm level ' + p.level);
      summary(body, picks);
      body.appendChild(el('p', {}, 'Your sheet changes only after the DM approves.'));
      var msg = el('p', { class: 'lu-warn', role: 'status' });
      body.appendChild(msg);
      var bar = nav(body, keys.length ? function () { step(keys.length-1); } : intro, function () {
        var send = bar.querySelector('.primary');
        send.disabled = true;
        ui.opts.call('POST', 'c/' + ui.opts.slug + '/levelup/progress', picks).then(function (r) {
          if (r.status !== 200) {
            msg.textContent = (r.data && r.data.error) || 'Could not send. Reload and try again.';
            send.disabled = false;
            return;
          }
          var done = dialogShell('Waiting for the DM');
          summary(done, picks);
          nav(done, null, close, 'Done');
          refresh();
        }, function () { send.disabled = false; msg.textContent = 'No connection to the party server.'; });
      }, 'Confirm');
    }
    intro();
  }

  function pendingSlots() {
    var pending = ui.data.slots.filter(function (s) { return s.pick && s.pick.status === 'pending'; });
    var pick = ui.data.progressPick;
    if (pick && pick.status === 'pending') pending.push({ slot: 'progress', pick: pick, level: pick.choices.level, open: true });
    return pending;
  }

  /* ---------- DM approval ---------- */

  function openDm() {
    var body = dialogShell('Level-ups to approve');
    var pending = pendingSlots();
    if (!pending.length) { body.appendChild(el('p', {}, 'Nothing waiting for this hero.')); nav(body, null, close, 'Done'); return; }
    pending.forEach(function (s) {
      var card = el('div', { class: 'lu-dm' });
      if (s.slot === 'progress') {
        card.appendChild(el('p', { class: 'lu-kicker' }, s.level > s.pick.from ? 'Advance from level ' + s.pick.from : 'Finish current choices'));
        summary(card, s.pick.choices);
      } else {
        card.appendChild(el('p', { class: 'lu-kicker' }, 'Level ' + s.level + (s.pick.mode === 'feat' ? ' feat' : ' Ability Score Increase')));
        card.appendChild(el('p', { class: 'lu-label' }, s.pick.label));
      }
      if (s.pick.link && /^https?:\/\//i.test(s.pick.link)) {
        card.appendChild(el('a', { href: s.pick.link, target: '_blank', rel: 'noopener noreferrer' }, 'Open the link'));
      }
      if (!s.open) card.appendChild(el('p', { class: 'lu-muted' }, 'This level is already settled on the sheet (' + s.onSheet + '). Reject this pick to clear it.'));
      else if (s.onSheet) card.appendChild(el('p', { class: 'lu-muted' }, 'On the sheet now: ' + s.onSheet + '. Approving replaces it.'));
      var msg = el('p', { class: 'lu-warn', role: 'status' });
      msg.hidden = true;
      var row = el('div', { class: 'lu-nav' });
      /* A level already settled on the sheet can only clear a stale pick. */
      [['rejected', 'Reject', 'ghost'], ['approved', 'Approve', 'primary']].filter(function (d) { return s.open || d[0] === 'rejected'; }).forEach(function (d) {
        row.appendChild(button(d[1], d[2], function (e) {
          var btns = row.querySelectorAll('button');
          btns.forEach(function (b) { b.disabled = true; });
          ui.opts.call('POST', 'c/' + ui.opts.slug + '/levelup/' + s.slot + '/decide', { status: d[0], rev: s.pick.rev }).then(function (r) {
            if (r.status === 200) {
              row.textContent = '';
              row.appendChild(el('p', { class: 'lu-ok' }, d[0] === 'approved' ? 'Approved and written onto the sheet. Press Reload if it does not show yet.' : 'Rejected. The player can pick again.'));
              refresh();
              if (d[0] === 'approved') ui.opts.reload();
              return;
            }
            btns.forEach(function (b) { b.disabled = false; });
            msg.hidden = false;
            msg.textContent = (r.data && r.data.error) || 'Not changed.';
          }, function () {
            btns.forEach(function (b) { b.disabled = false; });
            msg.hidden = false;
            msg.textContent = 'No connection to the party server.';
          });
          void e;
        }));
      });
      card.appendChild(row);
      card.appendChild(msg);
      body.appendChild(card);
    });
  }

  /* ---------- badge ---------- */

  function render() {
    var d = ui.data, b = ui.badge;
    b.hidden = true;
    ui.note.hidden = true;
    b.classList.remove('glow');
    if (!d) return;
    var dm = ui.opts.role === 'dm', waiting = pendingSlots();
    var improvements = d.slots.filter(function (s) { return s.open; });
    var open = improvements[0];
    var p = d.progress, pending = d.progressPick && d.progressPick.status === 'pending';
    if (!open && !p && !waiting.length) return;
    b.hidden = false;
    var title = b.querySelector('.t');
    if (dm && waiting.length) {
      b.classList.add('glow');
      title.textContent = 'Approve level-up (' + waiting.length + ')';
      b.onclick = openDm;
      return;
    }
    var outstanding = improvements.some(function (s) { return !s.pick || s.pick.status !== 'pending'; });
    if (outstanding || (p && !pending)) b.classList.add('glow');
    title.textContent = waiting.length ? 'Level up: waiting for the DM' : 'Level up';
    b.onclick = function () {
      if (!p && improvements.length === 1) return openFlow(open);
      if (!open && p && !pending) return openProgress();
      var body = dialogShell('Level up');
      locked(body);
      improvements.forEach(function (slot) {
        var label = slot.level === 19 ? 'Epic Boon or feat' : 'Ability increase or feat';
        body.appendChild(button('Level ' + slot.level + ' · ' + label + (slot.pick && slot.pick.status === 'pending' ? ' (pending)' : ''), 'lu-card', function () { openFlow(slot); }));
      });
      if (pending) {
        body.appendChild(el('p', {}, 'Waiting for the DM'));
        summary(body, d.progressPick.choices);
      }
      if (p) body.appendChild(button(pending ? 'Change request' : p.level === d.level ? 'Finish level ' + p.level + ' choices' : 'Advance to level ' + p.level, 'lu-card', openProgress));
    };
  }

  function refresh() {
    var o = ui.opts;
    return o.call('GET', 'c/' + o.slug + '/levelup').then(function (r) {
      ui.notSetUp = r.status === 503;
      if (r.status === 200) { ui.data = r.data; render(); return; }
      ui.data = null;
      render();
      if (r.status === 503 && r.data && r.data.error) { ui.note.textContent = r.data.error; ui.note.hidden = false; }
    }, function () { ui.data = null; render(); });
  }

  /* opts: { slug, role, sheet (the saved Forge state), APP, D, bar, call(method, path, body), reload() } */
  function mount(opts) {
    ui.opts = opts;
    addStyle();
    if (!ui.badge || !ui.badge.isConnected) {
      ui.badge = el('button', { type: 'button', class: 'lu-badge', 'data-levelup-badge': '' });
      ui.badge.appendChild(el('span', { class: 'plus', 'aria-hidden': 'true' }, '+'));
      ui.badge.appendChild(el('span', { class: 't' }, 'Level up'));
      ui.badge.hidden = true;
      ui.note = el('p', { class: 'party-msg muted lu-note', 'data-levelup-note': '' });
      ui.note.hidden = true;
      var spacer = opts.bar.querySelector('.spacer');
      opts.bar.insertBefore(ui.badge, spacer ? spacer.nextSibling : null);
      opts.bar.appendChild(ui.note);
    }
    return refresh();
  }

  /* True only when the server said level-ups are not set up (503: migration
     0004 not applied). Any other failure (a rate limit, no connection) is not
     taken as "not set up", since the server still locks improvements then. */
  function notSetUp() { return ui.notSetUp === true; }

  window.RF_LEVELUP = { mount: mount, levelFacts: levelFacts, notSetUp: notSetUp };
})();
