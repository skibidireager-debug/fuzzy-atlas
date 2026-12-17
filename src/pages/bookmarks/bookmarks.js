// Bookmark manager: folders on the left, bookmarks on the right. Drag rows to reorder or onto a folder to move.
(() => {
  const A = window.atlas;
  const { icon, esc, host } = window.FA;
  const $ = (id) => document.getElementById(id);
  $('add').innerHTML = icon('plus', 15) + 'Add bookmark';
  $('add-folder').innerHTML = icon('folder', 15) + 'New folder';
  $('import').innerHTML = icon('upload', 15) + 'Import from Chrome';
  $('search-ic').outerHTML = icon('search', 16);
  let tree = null, current = 'bar', query = '', editing = null, adding = false;

  const ROOTS = { bar: 'Bookmarks bar', other: 'Other bookmarks' };
  function findFolder(id, list = null, path = []) {
    if (id === 'bar' || id === 'other') return { item: { id, title: ROOTS[id], children: tree[id] }, path: [] };
    for (const root of list ? [list] : [tree.bar, tree.other]) {
      for (const b of root) if (b.type === 'folder') {
        if (b.id === id) return { item: b, path: [...path, b] };
        const f = findFolder(id, b.children || [], [...path, b]);
        if (f) return f;
      }
    }
    return null;
  }
  function allFolders() {
    const out = [];
    const walk = (list, depth, root) => list.forEach((b) => { if (b.type === 'folder') { out.push({ id: b.id, title: b.title, depth, root }); walk(b.children || [], depth + 1, root); } });
    out.push({ id: 'bar', title: ROOTS.bar, depth: 0, root: true }); walk(tree.bar, 1);
    out.push({ id: 'other', title: ROOTS.other, depth: 0, root: true }); walk(tree.other, 1);
    return out;
  }

  async function load() { tree = await A.call('bookmarks.tree'); if (!findFolder(current)) current = 'bar'; render(); }

  function render() {
    $('folders').innerHTML = allFolders().map((f) => `<button data-folder="${esc(f.id)}" class="${f.id === current && !query ? 'on' : ''}" style="padding-left:${10 + f.depth * 14}px">${icon(f.id === 'bar' ? 'star' : 'folder', 15)}<span>${esc(f.title)}</span></button>`).join('');
    let rows;
    if (query) {
      const words = query.toLowerCase().split(/\s+/);
      rows = [];
      const walk = (list) => list.forEach((b) => { if (b.type === 'folder') walk(b.children || []); else if (words.every((w) => (b.title + ' ' + b.url).toLowerCase().includes(w))) rows.push(b); });
      walk(tree.bar); walk(tree.other);
    } else rows = findFolder(current).item.children || [];
    const addRow = adding ? `<form class="edit" id="new-form"><input class="field" name="title" placeholder="Name"><input class="field" name="url" placeholder="Web address" required><button class="btn primary small">Add</button><button type="button" class="btn small" id="new-cancel">Cancel</button></form>` : '';
    if (!rows.length && !adding) {
      $('list').innerHTML = `<div class="card"><div class="empty">${icon('star', 40)}${query ? 'No bookmarks match.' : 'No bookmarks here yet. Press ☆ in the address bar to add the page you\'re on.'}</div></div>`;
      return;
    }
    $('list').innerHTML = `<div class="card group">${addRow}${rows.map((b) => editing === b.id ? `
      <form class="edit" data-edit="${esc(b.id)}"><input class="field" name="title" value="${esc(b.title)}">${b.type === 'url' ? `<input class="field" name="url" value="${esc(b.url)}">` : ''}<button class="btn primary small">Save</button><button type="button" class="btn small" data-cancel>Cancel</button></form>` : `
      <div class="list-row${b.type === 'folder' ? ' folder' : ''}" data-id="${esc(b.id)}" draggable="${query ? 'false' : 'true'}">
        ${b.type === 'folder' ? icon('folder', 18) : window.FA.favImg(b.url)}
        ${b.type === 'folder' ? `<span class="title" data-open-folder="${esc(b.id)}">${esc(b.title)}</span><span class="where">${(b.children || []).length} items</span>`
          : `<a class="title" href="${esc(b.url)}" title="${esc(b.url)}">${esc(b.title || b.url)}</a><span class="where">${esc(host(b.url))}</span>`}
        <div class="row-actions"><button class="icon-btn" data-edit-btn title="Edit">${icon('edit', 15)}</button><button class="icon-btn" data-del title="Delete">${icon('trash', 15)}</button></div>
      </div>`).join('')}</div>`;
    window.FA.fixFavs($('list'));
    const nf = $('new-form');
    if (nf) { nf.title.focus(); nf.onsubmit = async (e) => { e.preventDefault(); let u = nf.url.value.trim(); if (!/^[a-z]+:\/\//i.test(u)) u = 'https://' + u; await A.call('bookmarks.add', { url: u, title: nf.title.value.trim() || host(u), parent: current }); adding = false; load(); }; $('new-cancel').onclick = () => { adding = false; render(); }; }
    $('list').querySelectorAll('form[data-edit]').forEach((f) => {
      f.title.focus();
      f.onsubmit = async (e) => { e.preventDefault(); await A.call('bookmarks.update', f.dataset.edit, { title: f.title.value.trim(), ...(f.url ? { url: f.url.value.trim() } : {}) }); editing = null; load(); };
    });
  }

  document.addEventListener('click', async (e) => {
    const f = e.target.closest('[data-folder]');
    if (f) { current = f.dataset.folder; query = ''; $('q').value = ''; render(); return; }
    const of = e.target.closest('[data-open-folder]');
    if (of) { current = of.dataset.openFolder; render(); return; }
    const row = e.target.closest('.list-row');
    if (e.target.closest('[data-del]') && row) { await A.call('bookmarks.remove', row.dataset.id); window.FA.toast('Deleted.'); load(); return; }
    if (e.target.closest('[data-edit-btn]') && row) { editing = row.dataset.id; render(); return; }
    if (e.target.closest('[data-cancel]')) { editing = null; render(); }
  });
  $('add').onclick = () => { adding = true; query = ''; $('q').value = ''; render(); };
  $('add-folder').onclick = async () => { const f = await A.call('bookmarks.addFolder', 'New folder', current); editing = f.id; await load(); };
  $('import').onclick = () => A.call('bookmarks.import');
  $('q').addEventListener('input', () => { query = $('q').value.trim(); render(); });

  // drag to reorder, or drop on a folder to move
  let dragId = null;
  $('list').addEventListener('dragstart', (e) => { const r = e.target.closest('.list-row'); if (!r) return; dragId = r.dataset.id; r.classList.add('dragging'); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', dragId); });
  $('list').addEventListener('dragend', () => { dragId = null; document.querySelectorAll('.dragging,.drop-above,.drop').forEach((x) => x.classList.remove('dragging', 'drop-above', 'drop')); });
  $('list').addEventListener('dragover', (e) => { if (!dragId) return; e.preventDefault(); document.querySelectorAll('.drop-above').forEach((x) => x.classList.remove('drop-above')); const r = e.target.closest('.list-row'); if (r && r.dataset.id !== dragId) r.classList.add('drop-above'); });
  $('list').addEventListener('drop', async (e) => {
    e.preventDefault();
    const r = e.target.closest('.list-row');
    if (!dragId) return;
    const rows = [...$('list').querySelectorAll('.list-row')].map((x) => x.dataset.id).filter((id) => id !== dragId);
    const index = r ? rows.indexOf(r.dataset.id) : rows.length;
    await A.call('bookmarks.move', dragId, current, index < 0 ? rows.length : index);
    load();
  });
  $('folders').addEventListener('dragover', (e) => { const f = e.target.closest('[data-folder]'); if (!f || !dragId) return; e.preventDefault(); document.querySelectorAll('.folders .drop').forEach((x) => x.classList.remove('drop')); f.classList.add('drop'); });
  $('folders').addEventListener('drop', async (e) => { const f = e.target.closest('[data-folder]'); if (!f || !dragId) return; e.preventDefault(); const ok = await A.call('bookmarks.move', dragId, f.dataset.folder, -1); if (!ok) window.FA.toast('Can\'t move a folder into itself.'); load(); });

  A.on((e) => { if (e.type === 'bookmarks' && !editing && !adding) load(); });
  load();
})();
