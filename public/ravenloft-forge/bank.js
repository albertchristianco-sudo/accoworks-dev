(() => {
  'use strict';
  const source = new URL('items.json', document.currentScript.src);
  window.mountBank = (send, refresh) => {
    const root = document.querySelector('.bank');
    const { actor, call } = window.RF_PARTY_ACCESS;
    const dm = actor === 'dm';
    root.hidden = false;
    function node(parent, tag, text = '') {
      const n = document.createElement(tag);
      n.textContent = text;
      parent.appendChild(n);
      return n;
    }
    function button(parent, text, action) {
      const b = node(parent, 'button', text);
      b.type = 'button';
      b.onclick = action;
      return b;
    }
    function field(parent, label, values) {
      const wrap = node(parent, 'label', label);
      const input = node(wrap, values ? 'select' : 'input');
      if (values) values.forEach(v => node(input, 'option', v));
      return input;
    }
    node(root, 'h3', 'Item bank');
    const filters = node(root, 'div');
    filters.className = 'bank-fields';
    const target = !send && field(filters, 'Grant to', []);
    if (target) {
      for (const c of window.RF_PARTY_ROSTER) node(target, 'option', c.name).value = c.slug;
      target.onchange = loadPack;
    }
    const search = field(filters, 'Search');
    search.type = 'search';
    search.placeholder = 'Find an item';
    const category = field(filters, 'Category', ['All', 'Weapon', 'Armor', 'Gear', 'Tool', 'Magic']);
    const qty = field(filters, 'Quantity');
    Object.assign(qty, { type: 'number', min: 1, required: true, max: 9999, value: 1 });
    const credit = node(root, 'small', 'Adapted from SRD 5.2.1 by Wizards of the Coast LLC · ');
    node(credit, 'a', 'CC BY 4.0').href = 'https://creativecommons.org/licenses/by/4.0/';
    node(credit, 'a', ' · Source and credits').href = new URL('SRD.md', source);
    const editor = node(root, 'details');
    editor.hidden = !dm;
    node(editor, 'summary', 'Create magic item');
    const form = node(editor, 'form');
    form.className = 'bank-fields';
    const inputs = {
      name: field(form, 'Name'),
      rarity: field(form, 'Rarity', ['Common','Uncommon','Rare','Very Rare','Legendary','Artifact']),
      attunement: field(form, 'Requires attunement'),
      who: field(form, 'By whom (optional)'),
      description: field(form, 'Description'),
      properties: field(form, 'Properties (optional)'),
    };
    inputs.attunement.type = 'checkbox';
    inputs.attunement.onchange = () => { inputs.who.disabled = !inputs.attunement.checked; };
    inputs.name.required = inputs.description.required = true;
    for (const [k, max] of Object.entries({ name:60, who:80, description:400, properties:160 })) inputs[k].maxLength = max;
    node(form, 'button', 'Save magic item');
    button(form, 'Cancel', () => edit());
    const message = node(root, 'p');
    message.setAttribute('role', 'status');
    const results = node(root, 'div');
    results.className = 'bank-list';
    const pack = node(root, 'details');
    pack.hidden = !!send;
    node(pack, 'summary', 'Remove from inventory');
    const contents = node(pack, 'div');
    let items = [], custom = [], editing, busy = false;
    function edit(x) {
      editing = x;
      form.reset();
      if (x) for (const key in inputs) inputs[key][key === 'attunement' ? 'checked' : 'value'] = x[key];
      inputs.attunement.onchange();
      editor.firstChild.textContent = x ? 'Edit magic item' : 'Create magic item';
      editor.open = !!x;
      if (x) inputs.name.focus();
    }
    edit();
    async function loadPack() {
      const slug = target.value;
      contents.textContent = 'Loading…';
      try {
        const r = await call('GET', 'c/' + slug);
        if (slug !== target.value) return;
        if (r.status !== 200) throw Error();
        const loot = r.data.sheet.inventory?.items || [];
        contents.textContent = loot.length ? '' : 'No added items.';
        for (const x of loot) {
          const line = node(contents, 'div', x.qty + ' × ' + x.name + ' ');
          button(line, 'Remove', () => {
            if (confirm('Remove all ' + x.name + '?')) change({op:'item_remove', id:x.id, expectedQty:x.qty});
          });
        }
      } catch { contents.textContent = 'Could not load inventory.'; }
    }
    async function definitions() {
      const r = await call('GET', 'magic');
      if (r.status !== 200) throw Error((r.data && r.data.error) || 'Could not load magic items.');
      custom = r.data.items;
      render();
    }
    async function change(body, definition = false) {
      if (busy) return;
      busy = true;
      message.textContent = 'Saving…';
      try {
        if (send && !definition) {
          if (!await send(body)) throw Error('Check the inventory message below.');
        } else {
          const r = await call('POST', definition ? 'magic' : 'c/' + target.value + '/inventory', body);
          if (r.status !== 200) throw Error((r.data && r.data.error) || 'Could not save.');
          if (definition) {
            if (!body.remove || editing?.id === body.id) edit();
            await definitions();
          }
          if (target) { loadPack(); refresh(); }
        }
        message.textContent = definition ? 'Magic item library updated.' : 'Inventory updated.';
      } catch (e) { message.textContent = e.message || 'Could not save.'; }
      finally { busy = false; }
    }
    form.onsubmit = event => {
      event.preventDefault();
      const body = { id: editing?.id, revision: editing?.revision };
      for (const key in inputs) body[key] = inputs[key].value;
      body.attunement = inputs.attunement.checked;
      if (!body.attunement) body.who = '';
      change(body, true);
    };
    function render() {
      results.replaceChildren();
      for (const x of [...custom, ...items]) {
        const kind = x.category || 'magic';
        if (category.selectedIndex && category.value.toLowerCase() !== kind) continue;
        if (!x.name.toLowerCase().includes(search.value.trim().toLowerCase())) continue;
        const row = node(results, 'div');
        const info = node(row, 'div');
        node(info, 'strong', x.name);
        node(info, 'small', (x.category ? [kind, x.stats, x.cost, x.weight] :
          ['DM', x.rarity, x.attunement && ('Attunement ' + x.who), x.description, x.properties]).filter(Boolean).join(' · '));
        if (!x.category) {
          button(row, 'Edit', () => edit(x));
          button(row, 'Delete', () => {
            if (confirm('Delete this definition? Granted copies stay in packs.')) change({id:x.id, revision:x.revision, remove:true}, true);
          });
        }
        if (dm || kind !== 'magic') button(row, dm ? 'Grant' : 'Add', () => {
          if (qty.reportValidity()) change({op:'bank_add', id:x.id, qty:qty.valueAsNumber});
        });
        else node(row, 'small', 'DM only');
      }
      if (!results.childElementCount) results.textContent = 'No matching items.';
    }
    search.oninput = category.onchange = render;
    fetch(source).then(r => r.json()).then(data => { items = data; render(); })
      .catch(() => { message.textContent = 'Item bank unavailable.'; });
    if (dm) definitions().catch(e => { message.textContent = e.message; });
    if (target) loadPack();
  };
})();
