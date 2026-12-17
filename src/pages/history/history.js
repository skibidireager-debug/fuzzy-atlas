// History page: everything you visited, newest first, grouped by day.
(() => {
  const A = window.atlas;
  const { icon, esc, host } = window.FA;
  const $ = (id) => document.getElementById(id);
  $('clear').innerHTML = icon('trash', 15) + 'Clear browsing data';
  $('search-ic').outerHTML = icon('search', 16);
  let items = [], query = '', done = false, loading = false;

  const dayName = (t) => {
    const d = new Date(t), today = new Date();
    const y = new Date(); y.setDate(today.getDate() - 1);
    if (d.toDateString() === today.toDateString()) return 'Today';
    if (d.toDateString() === y.toDateString()) return 'Yesterday';
    return d.toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric', year: d.getFullYear() === today.getFullYear() ? undefined : 'numeric' });
  };

  async function load(reset) {
    if (loading) return;
    loading = true;
    if (reset) { items = []; done = false; }
    const before = items.length ? items[items.length - 1].time : Infinity;
    const more = await A.call('history.visits', { query, before: before === Infinity ? undefined : before, limit: 150 });
    if (more.length < 150) done = true;
    items = items.concat(more);
    loading = false;
    render();
  }

  function render() {
    if (!items.length) {
      $('list').innerHTML = `<div class="empty">${icon('history', 40)}${query ? `No pages match “${esc(query)}”.` : 'Pages you visit show up here.'}</div>`;
      $('more').hidden = true;
      return;
    }
    const groups = [];
    for (const v of items) {
      const name = dayName(v.time);
      if (!groups.length || groups[groups.length - 1].name !== name) groups.push({ name, rows: [] });
      groups[groups.length - 1].rows.push(v);
    }
    $('list').innerHTML = groups.map((g) => `<div class="day">${esc(g.name)}</div><div class="card group">${g.rows.map((v) => `
      <div class="list-row" data-url="${esc(v.url)}" data-time="${v.time}">
        <time>${new Date(v.time).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</time>
        ${window.FA.favImg(v.url)}
        <a class="title" href="${esc(v.url)}" title="${esc(v.url)}">${esc(v.title || v.url)}</a>
        <span class="where">${esc(host(v.url))}</span>
        <div class="row-actions"><button class="icon-btn" data-remove title="Remove from history">${icon('x', 15)}</button></div>
      </div>`).join('')}</div>`).join('');
    window.FA.fixFavs($('list'));
    $('more').hidden = done;
  }

  let t = null;
  $('q').addEventListener('input', () => { clearTimeout(t); t = setTimeout(() => { query = $('q').value.trim(); load(true); }, 150); });
  $('list').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-remove]');
    if (!b) return;
    const row = b.closest('.list-row');
    await A.call('history.removeVisit', row.dataset.url, Number(row.dataset.time));
    items = items.filter((v) => !(v.url === row.dataset.url && String(v.time) === row.dataset.time));
    render();
  });
  $('clear').onclick = () => A.call('cmd', 'clear-data');
  window.addEventListener('scroll', () => { if (!done && innerHeight + scrollY > document.body.scrollHeight - 400) load(false); });
  A.on((e) => { if (e.type === 'history' && !query && scrollY < 200) load(true); });
  load(true);
})();
