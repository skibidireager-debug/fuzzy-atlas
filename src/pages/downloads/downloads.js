// Downloads page.
(() => {
  const A = window.atlas;
  const { icon, esc, host } = window.FA;
  const $ = (id) => document.getElementById(id);
  $('folder').innerHTML = icon('folder', 15) + 'Downloads folder';
  $('clear').innerHTML = icon('trash', 15) + 'Clear list';
  $('search-ic').outerHTML = icon('search', 16);
  let list = [], query = '';
  const size = (n) => { if (!n) return '0 B'; const u = ['B', 'KB', 'MB', 'GB']; let i = 0; while (n >= 1024 && i < 3) { n /= 1024; i++; } return `${n.toFixed(n >= 10 || i === 0 ? 0 : 1)} ${u[i]}`; };
  const kind = (n) => /\.(png|jpe?g|gif|webp|heic|svg)$/i.test(n) ? 'image' : /\.(mp3|m4a|wav|flac|ogg)$/i.test(n) ? 'music' : /\.(mp4|mov|webm|mkv)$/i.test(n) ? 'play' : 'file';
  function info(d) {
    const when = new Date(d.started).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
    if (d.state === 'progressing') return `${d.paused ? 'Paused · ' : ''}${size(d.received)}${d.total ? ` of ${size(d.total)}` : ''} · from ${host(d.url)}`;
    if (d.state === 'completed') return `${d.exists === false ? 'Deleted · ' : ''}${size(d.received || d.total)} · ${host(d.url)} · ${when}`;
    return `${d.state === 'cancelled' ? 'Cancelled' : 'Failed'} · ${host(d.url)} · ${when}`;
  }
  async function load() { list = await A.call('downloads.list'); render(); }
  function render() {
    const rows = list.filter((d) => !query || (d.name + ' ' + d.url).toLowerCase().includes(query.toLowerCase()));
    if (!rows.length) { $('list').innerHTML = `<div class="card"><div class="empty">${icon('download', 40)}${query ? 'Nothing matches.' : 'Files you download show up here.'}</div></div>`; return; }
    $('list').innerHTML = `<div class="card">${rows.map((d) => `
      <div class="dl" data-id="${esc(d.id)}">
        <span class="ic">${icon(kind(d.name), 20)}</span>
        <div class="meta">
          <div class="name${d.exists === false ? ' gone' : ''}">${d.state === 'completed' && d.exists !== false ? `<a href="#" data-act="open">${esc(d.name)}</a>` : esc(d.name)}</div>
          <div class="info">${esc(info(d))}</div>
          ${d.state === 'progressing' ? `<div class="bar"><i style="width:${d.total ? Math.round(d.received / d.total * 100) : 5}%"></i></div>` : ''}
        </div>
        <div class="acts">
          ${d.state === 'progressing' ? `<button class="btn small" data-act="${d.paused ? 'resume' : 'pause'}">${d.paused ? 'Resume' : 'Pause'}</button><button class="btn small" data-act="cancel">Cancel</button>` : ''}
          ${d.state === 'completed' && d.exists !== false ? `<button class="btn small" data-act="show">Show in folder</button>` : ''}
          ${d.state === 'interrupted' || d.state === 'cancelled' ? `<button class="btn small" data-act="retry">Try again</button>` : ''}
          <button class="icon-btn" data-act="remove" title="Remove from list">${icon('x', 15)}</button>
        </div>
      </div>`).join('')}</div>`;
  }
  $('list').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-act]');
    if (!b) return;
    e.preventDefault();
    await A.call('downloads.act', b.closest('.dl').dataset.id, b.dataset.act);
    load();
  });
  $('folder').onclick = () => A.call('downloads.openFolder');
  $('clear').onclick = async () => { await A.call('downloads.clear'); load(); };
  $('q').addEventListener('input', () => { query = $('q').value.trim(); render(); });
  A.on((e) => { if (e.type === 'downloads') load(); });
  load();
})();
