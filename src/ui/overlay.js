// Renders whichever pop-up the main process asks for: address suggestions, downloads, a permission
// question, the screen-share picker, a small text prompt, a toast, or the link preview bubble.
(() => {
  const O = window.ov;
  const { icon, esc } = window.FA;
  const root = document.getElementById('root');
  const params = new URLSearchParams(location.search);
  if (params.get('status')) document.body.classList.add('status');
  if (params.get('toast')) document.body.classList.add('toast');
  let kind = null;
  let data = null;

  function theme(t) {
    if (!t) return;
    document.body.classList.toggle('dark', !!t.dark);
    if (t.accent) document.documentElement.style.setProperty('--accent', t.accent);
  }

  O.on((m) => {
    theme(m.theme || (m.data && m.data.theme));
    if (m.op === 'status') { root.innerHTML = m.text ? `<div class="status">${esc(m.text)}</div>` : ''; return; }
    if (m.op === 'toast') { renderToast(m.data); return; }
    if (m.op === 'hide') { kind = null; root.innerHTML = ''; return; }
    if (m.op === 'show') { kind = m.kind; data = m.data; render(true); }
    if (m.op === 'update' && m.kind === kind) { data = { ...data, ...m.data }; render(false); }
  });

  function render(fresh) {
    if (data && 'dark' in data) theme({ dark: data.dark });
    if (kind === 'omnibox') return renderOmnibox();
    if (kind === 'downloads') return renderDownloads();
    if (kind === 'permission') return fresh && renderPermission();
    if (kind === 'screens') return fresh && renderScreens();
    if (kind === 'prompt') return fresh && renderPrompt();
  }

  // ---------- address bar suggestions ----------
  function highlight(text, q) {
    const t = String(text || '');
    const words = String(q || '').trim().toLowerCase().split(/\s+/).filter((w) => w.length > 0).slice(0, 5);
    if (!words.length) return esc(t);
    const marks = new Array(t.length).fill(false);
    const low = t.toLowerCase();
    for (const w of words) { let i = low.indexOf(w); while (i >= 0) { for (let k = i; k < i + w.length; k++) marks[k] = true; i = low.indexOf(w, i + w.length); } }
    let out = '', open = false;
    for (let i = 0; i < t.length; i++) {
      if (marks[i] && !open) { out += '<b>'; open = true; }
      if (!marks[i] && open) { out += '</b>'; open = false; }
      out += esc(t[i]);
    }
    return out + (open ? '</b>' : '');
  }
  function renderOmnibox() {
    const items = data.items || [];
    root.innerHTML = `<div class="card"><div class="list">${items.map((it, i) => `
      <div class="row${i === data.sel ? ' sel' : ''}" data-i="${i}">
        <span class="ico">${it.favicon ? `<img src="${esc(it.favicon)}" alt="" data-icon="${esc(it.icon)}">` : icon(it.icon, 16)}</span>
        <span class="txt"><span class="t">${highlight(it.title, data.query)}</span>${it.sub ? `<span class="s">— ${esc(it.sub)}</span>` : ''}</span>
        ${it.action ? `<span class="act">${esc(it.action)}</span>` : ''}
      </div>`).join('')}</div></div>`;
    root.querySelectorAll('img[data-icon]').forEach((img) => { img.onerror = () => { img.outerHTML = icon(img.dataset.icon, 16); }; });
  }
  root.addEventListener('mousedown', (e) => {
    if (kind !== 'omnibox') return;
    const row = e.target.closest('.row');
    if (!row) return;
    e.preventDefault();
    const mac = navigator.userAgent.includes('Mac');
    O.send('pick', { index: Number(row.dataset.i), mods: { newTab: e.button === 1 || (mac ? e.metaKey : e.ctrlKey), shift: e.shiftKey } });
  });

  // ---------- downloads ----------
  const size = (n) => { if (!n) return '0 B'; const u = ['B', 'KB', 'MB', 'GB']; let i = 0; while (n >= 1024 && i < 3) { n /= 1024; i++; } return `${n.toFixed(n >= 10 || i === 0 ? 0 : 1)} ${u[i]}`; };
  function dlInfo(d) {
    if (d.state === 'progressing') {
      if (d.paused) return `Paused · ${size(d.received)}${d.total ? ` of ${size(d.total)}` : ''}`;
      const secs = (Date.now() - d.started) / 1000;
      const rate = secs > 1 ? d.received / secs : 0;
      const left = rate && d.total ? Math.max(0, (d.total - d.received) / rate) : 0;
      return `${size(d.received)}${d.total ? ` of ${size(d.total)}` : ''}${left ? ` · ${left > 90 ? Math.round(left / 60) + ' min' : Math.round(left) + ' s'} left` : ''}`;
    }
    if (d.state === 'completed') return d.exists === false ? 'Deleted' : `Done · ${size(d.received || d.total)}`;
    if (d.state === 'cancelled') return 'Cancelled';
    return 'Failed';
  }
  function dlIcon(d) {
    const n = (d.name || '').toLowerCase();
    if (/\.(png|jpe?g|gif|webp|heic|svg)$/.test(n)) return 'image';
    if (/\.(mp3|m4a|wav|flac|ogg)$/.test(n)) return 'music';
    if (/\.(mp4|mov|webm|mkv)$/.test(n)) return 'play';
    return 'file';
  }
  function renderDownloads() {
    const items = data.items || [];
    root.innerHTML = `<div class="card">
      <div class="dl-head"><span>Downloads</span><button data-all="1">See all</button></div>
      <div class="dl-list">${items.length ? items.map((d) => `
        <div class="dl" data-id="${esc(d.id)}" data-act="${d.state === 'completed' ? 'open' : ''}" title="${esc(d.path || d.name)}">
          <span class="ico">${icon(dlIcon(d), 17)}</span>
          <div class="meta">
            <div class="name${d.exists === false ? ' gone' : ''}">${esc(d.name)}</div>
            <div class="info">${esc(dlInfo(d))}</div>
            ${d.state === 'progressing' ? `<div class="bar"><i style="width:${d.total ? Math.round(d.received / d.total * 100) : 8}%"></i></div>` : ''}
          </div>
          <div class="btns">
            ${d.state === 'progressing' ? `<button data-act="${d.paused ? 'resume' : 'pause'}" title="${d.paused ? 'Resume' : 'Pause'}">${icon(d.paused ? 'play' : 'pause', 15)}</button><button data-act="cancel" title="Cancel">${icon('x', 15)}</button>` : ''}
            ${d.state === 'completed' && d.exists !== false ? `<button data-act="show" title="Show in folder">${icon('folder', 15)}</button>` : ''}
            ${d.state === 'interrupted' || d.state === 'cancelled' ? `<button data-act="retry" title="Try again">${icon('reload', 15)}</button>` : ''}
          </div>
        </div>`).join('') : '<div class="dl-empty">Files you download show up here.</div>'}</div>
      <div class="dl-foot"><button data-all="1">Open Downloads page</button></div>
    </div>`;
  }
  root.addEventListener('click', (e) => {
    if (kind !== 'downloads') return;
    if (e.target.closest('[data-all]')) { O.send('downloads-all'); return; }
    const row = e.target.closest('.dl');
    const btn = e.target.closest('button[data-act]');
    if (btn && row) { O.send('download', { id: row.dataset.id, what: btn.dataset.act }); return; }
    if (row && row.dataset.act) O.send('download', { id: row.dataset.id, what: row.dataset.act });
  });

  // ---------- permission prompt ----------
  function renderPermission() {
    root.innerHTML = `<div class="card rel"><div class="perm">
      <button class="x" data-d="dismiss" title="Not now">${icon('x', 14)}</button>
      <div class="who">${esc(data.host)} wants to</div>
      ${data.perms.map((p) => `<div class="what">${icon(p.icon, 17)}<span>${esc(p.label)}</span></div>`).join('')}
      <div class="btns"><button class="btn" data-d="block">Block</button><button class="btn primary" data-d="allow">Allow</button></div>
    </div></div>`;
    root.querySelectorAll('[data-d]').forEach((b) => { b.onclick = () => O.send('permission', { id: data.id, decision: b.dataset.d }); });
  }

  // ---------- screen sharing ----------
  let chosen = null;
  function renderScreens() {
    chosen = null;
    root.innerHTML = `<div class="card"><div class="screens">
      <h2>Choose what to share</h2>
      <p class="sub">${esc(data.origin ? new URL(data.origin).hostname : 'This site')} will see what you pick.</p>
      <div class="grid">${data.items.map((s) => `<button class="src" data-id="${esc(s.id)}">${s.thumb ? `<img src="${s.thumb}" alt="">` : '<div class="noimg"></div>'}<span>${esc(s.kind === 'screen' ? '🖥  ' + s.name : s.name)}</span></button>`).join('')}</div>
      <div class="foot">${data.audio ? '<label><input type="checkbox" id="aud"> Share sound too</label>' : '<span style="margin-right:auto"></span>'}
        <button class="btn" id="sc-cancel">Cancel</button><button class="btn primary" id="sc-share" disabled>Share</button></div>
    </div></div>`;
    root.querySelectorAll('.src').forEach((b) => {
      b.onclick = () => { root.querySelectorAll('.src').forEach((x) => x.classList.remove('sel')); b.classList.add('sel'); chosen = b.dataset.id; document.getElementById('sc-share').disabled = false; };
      b.ondblclick = () => share();
    });
    const share = () => { if (chosen) O.send('screen', { id: chosen, audio: !!document.getElementById('aud')?.checked }); };
    document.getElementById('sc-share').onclick = share;
    document.getElementById('sc-cancel').onclick = () => O.send('screen', { id: null });
  }

  // ---------- small text prompt ----------
  function renderPrompt() {
    root.innerHTML = `<div class="card"><form class="prompt">
      <h3>${esc(data.title || '')}</h3>
      <input id="pv" type="text" value="${esc(data.value || '')}" placeholder="${esc(data.placeholder || '')}" spellcheck="false">
      <div class="btns"><button type="button" class="btn" id="pc">Cancel</button><button type="submit" class="btn primary">${esc(data.ok || 'Save')}</button></div>
    </form></div>`;
    const input = document.getElementById('pv');
    setTimeout(() => { input.focus(); input.select(); }, 20);
    root.querySelector('form').onsubmit = (e) => { e.preventDefault(); O.send('prompt', { id: data.id, value: input.value }); };
    document.getElementById('pc').onclick = () => O.send('prompt', { id: data.id, value: null });
    input.onkeydown = (e) => { if (e.key === 'Escape') O.send('prompt', { id: data.id, value: null }); };
  }

  // ---------- toast ----------
  function renderToast(t) {
    if (!t) { root.innerHTML = ''; return; }
    root.innerHTML = `<div class="toast${t.kind === 'warn' ? ' warn' : ''}">${icon(t.kind === 'warn' ? 'warn' : 'check', 18)}<div class="msg">${esc(t.text)}</div>
      ${t.action ? `<button class="act" id="ta">${esc(t.action.label)}</button>` : ''}<button class="x" style="position:static" id="tx" title="Close">${icon('x', 14)}</button></div>`;
    const a = document.getElementById('ta');
    if (a) a.onclick = () => O.send('toast-action', { cmd: t.action.cmd, arg: t.action.arg });
    document.getElementById('tx').onclick = () => O.send('toast-close');
  }

  addEventListener('keydown', (e) => { if (e.key === 'Escape' && kind && kind !== 'prompt') O.send('close'); });
  addEventListener('blur', () => O.send('blur'));
})();
