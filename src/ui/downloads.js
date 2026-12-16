// The download pop-up: newest downloads with progress, Open, Show in folder, Pause, Cancel.
const M = window.fuzzy;
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const size = (n) => (!n ? '0 B' : n < 1024 ? n + ' B' : n < 1048576 ? Math.round(n / 1024) + ' KB' : n < 1073741824 ? (n / 1048576).toFixed(1) + ' MB' : (n / 1073741824).toFixed(2) + ' GB');
const speed = {}; // id -> { at, received, rate }

function status(d) {
  if (d.state === 'progressing') {
    if (d.paused) return `Paused · ${size(d.received)}${d.total ? ' of ' + size(d.total) : ''}`;
    const s = speed[d.id];
    const left = s?.rate > 0 && d.total ? Math.max(0, (d.total - d.received) / s.rate) : null;
    const eta = left == null ? '' : left < 60 ? ` · ${Math.ceil(left)} s left` : ` · ${Math.ceil(left / 60)} min left`;
    return (d.total ? `${size(d.received)} of ${size(d.total)}` : size(d.received)) + eta;
  }
  return { completed: `Done · ${size(d.total || d.received)}`, cancelled: 'Cancelled', interrupted: 'Failed', removed: 'File moved or deleted' }[d.state] || d.state;
}

function render(list) {
  const now = Date.now();
  for (const d of list) {
    if (d.state !== 'progressing') continue;
    const s = speed[d.id];
    if (s && now - s.at > 400) { const r = (d.received - s.received) / ((now - s.at) / 1000); speed[d.id] = { at: now, received: d.received, rate: s.rate ? s.rate * 0.6 + r * 0.4 : r }; }
    else if (!s) speed[d.id] = { at: now, received: d.received, rate: 0 };
  }
  const items = list.slice(0, 6);
  $('dlp-list').innerHTML = items.length ? items.map((d) => {
    const prog = d.state === 'progressing';
    const pct = d.total ? Math.round((d.received / d.total) * 100) : 0;
    const ext = (d.name.includes('.') ? d.name.split('.').pop() : 'FILE').slice(0, 4).toUpperCase();
    return `<div class="dlp-item ${d.state}" data-id="${d.id}" title="${esc(d.name)}">
      <span class="dlp-ic">${esc(ext)}</span>
      <div class="dlp-main">
        <span class="dlp-name">${esc(d.name)}</span>
        ${prog ? `<div class="dlp-bar${d.total ? '' : ' unknown'}"><i style="width:${pct}%"></i></div>` : ''}
        <span class="dlp-st${d.state === 'completed' ? ' done' : ''}">${esc(status(d))}</span>
      </div>
      <div class="dlp-acts">
        ${prog ? `<button data-act="${d.paused ? 'resume' : 'pause'}" title="${d.paused ? 'Resume' : 'Pause'}">${d.paused ? '▶' : '❚❚'}</button><button data-act="cancel" title="Cancel">✕</button>`
          : d.state === 'completed' ? '<button class="open" data-act="open">Open</button><button data-act="show" title="Show in folder">📂</button>' : '<button data-act="remove" title="Remove from list">✕</button>'}
      </div>
    </div>`;
  }).join('') : '<p class="dlp-empty">Nothing downloaded yet.</p>';
  requestAnimationFrame(() => M.downloadsPopupSize(Math.ceil($('card').getBoundingClientRect().height) + 12));
}

$('dlp-list').onclick = async (e) => {
  const item = e.target.closest('.dlp-item'); if (!item) return;
  const b = e.target.closest('[data-act]');
  const act = b ? b.dataset.act : item.classList.contains('completed') ? 'open' : null;
  if (!act) return;
  render(await M.downloads.act(Number(item.dataset.id), act));
  if (act === 'open') M.downloadsPopupClose();
};
$('dlp-all').onclick = () => M.downloadsShowAll();
$('dlp-folder').onclick = () => { M.downloads.act(0, 'folder'); M.downloadsPopupClose(); };
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') M.downloadsPopupClose(); });
let kept = false;
document.addEventListener('mouseover', () => { if (!kept) { kept = true; M.downloadsPopupKeep(); } });
M.onEvent('downloads', render);

// look like the browser: theme, accent colour, font
M.getSettings().then((s) => {
  const r = document.documentElement;
  r.dataset.theme = s.theme || 'system';
  r.style.setProperty('--brand1', (s.autoAccent !== false && s.wallAccents?.[s.background]) || s.accent || '#3b82f6');
  window.useFont(r, s.fontFamily || 'caveat', s.fontSize);
  r.style.setProperty('--radius', (s.radius ?? 14) + 'px');
}).catch(() => {});
M.downloads.list().then(render);
