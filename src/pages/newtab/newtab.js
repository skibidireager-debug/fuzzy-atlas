// The new tab page: clock, Google search, shortcuts, Google apps, wallpaper picker.
(() => {
  const A = window.atlas;
  const { icon, esc, host, favicon } = window.FA;
  const $ = (id) => document.getElementById(id);
  let info = null, cfg = null, walls = null;

  const APPS = [
    ['Gmail', 'https://mail.google.com/'], ['Drive', 'https://drive.google.com/'], ['YouTube', 'https://www.youtube.com/'],
    ['Calendar', 'https://calendar.google.com/'], ['Maps', 'https://www.google.com/maps'], ['Photos', 'https://photos.google.com/'],
    ['Docs', 'https://docs.google.com/document/'], ['Sheets', 'https://docs.google.com/spreadsheets/'], ['Meet', 'https://meet.google.com/'],
    ['Translate', 'https://translate.google.com/'], ['News', 'https://news.google.com/'], ['Keep', 'https://keep.google.com/'],
  ];
  const STARTER = [
    { title: 'YouTube', url: 'https://www.youtube.com/' }, { title: 'Gmail', url: 'https://mail.google.com/' },
    { title: 'Google Maps', url: 'https://www.google.com/maps' }, { title: 'Wikipedia', url: 'https://www.wikipedia.org/' },
    { title: 'Reddit', url: 'https://www.reddit.com/' }, { title: 'Netflix', url: 'https://www.netflix.com/' },
  ];
  const COLORS = ['#7c5cff', '#0ea5e9', '#10b981', '#f59e0b', '#ef4444', '#ec4899', '#6366f1', '#14b8a6'];
  const ACCENTS = ['#7c5cff', '#3b82f6', '#0ea5e9', '#10b981', '#f59e0b', '#f97316', '#ef4444', '#ec4899', '#8b5cf6', '#64748b'];
  const letterColor = (s) => COLORS[[...String(s)].reduce((a, c) => a + c.charCodeAt(0), 0) % COLORS.length];

  $('apps-btn').innerHTML = icon('grid', 18);
  $('customize').innerHTML = icon('palette', 16) + 'Customize';
  $('drawer-close').innerHTML = icon('x', 16);
  $('search-icon').innerHTML = icon('google', 20);
  $('claude-chip').innerHTML = icon('sparkle', 15) + 'Ask Claude';
  $('wall-upload').innerHTML = icon('upload', 14) + 'Upload';
  $('wall-url').innerHTML = icon('link', 14) + 'From a link';
  $('wall-daily').innerHTML = icon('sun', 14) + 'Photo of the day';

  async function load() {
    [info, cfg] = await Promise.all([A.call('newtab.info'), A.call('settings.get')]);
    document.documentElement.style.setProperty('--accent', cfg.settings.accent);
    render();
    if (!$('drawer').hidden) renderDrawer();
  }

  function render() {
    const nt = info.newtab || {};
    const w = info.wallpaper;
    const priv = !!info.private;
    document.body.classList.toggle('private', priv);
    // a private window has its own dark background, so text is always light there
    document.body.classList.toggle('light-wall', !priv && w.tone === 'light' && (w.dim || 0) < 0.3);
    if (priv) {
      $('clock').hidden = nt.clock === false;
      tick();
      $('q').placeholder = `Search ${info.engine} or type a web address`;
      $('search-icon').innerHTML = info.engine === 'Google' ? icon('google', 20) : icon('search', 20);
      $('claude-chip').hidden = true;
      $('tiles').hidden = true;
      $('credit').textContent = '';
      $('welcome').hidden = false;
      $('welcome').innerHTML = `<h2>${icon('incognito', 20)} You're in a private window</h2>
        <p>Pages you visit here aren't saved in your history. Cookies and sign-ins are deleted when you close this window.</p>
        <p class="small">Files you download and bookmarks you add are kept. Claude can't see or use this window. Websites, your school or work and your internet provider can still see what you visit.</p>`;
      return;
    }
    // corner: Google apps and account
    $('apps-btn').hidden = nt.apps === false;
    const g = info.google || {};
    $('account').innerHTML = g.signedIn
      ? (g.avatar ? `<img src="${esc(g.avatar)}" alt="" referrerpolicy="no-referrer">` : icon('user', 18))
      : icon('google', 16) + 'Sign in';
    $('account').title = g.signedIn ? `${g.name || ''}\n${g.email || ''}`.trim() : 'Sign in to Google';
    $('account').classList.toggle('wide', !g.signedIn);
    // clock
    $('clock').hidden = nt.clock === false;
    tick();
    // search
    $('q').placeholder = `Search ${info.engine} or type a web address`;
    $('search-icon').innerHTML = info.engine === 'Google' ? icon('google', 20) : icon('search', 20);
    $('claude-chip').hidden = false;
    // shortcuts
    renderTiles();
    // first start
    renderWelcome();
    // wallpaper credit
    if (w.kind === 'daily' && w.credit) $('credit').innerHTML = `${esc(w.credit.title || '')}${w.credit.copyright ? `<br><span style="opacity:.8">${esc(w.credit.copyright)}</span>` : ''}`;
    else $('credit').textContent = '';
  }

  function tick() {
    if ($('clock').hidden) return;
    const now = new Date();
    $('time').textContent = now.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }).replace(/\s?[AP]M$/i, '');
    const h = now.getHours();
    const part = h < 5 ? 'Good night' : h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening';
    $('greeting').textContent = info.name ? `${part}, ${info.name}` : part;
  }
  setInterval(tick, 5000);

  // ---------- shortcuts ----------
  let editing = false;
  function shortcutList() {
    if (Array.isArray(info.shortcuts)) return { list: info.shortcuts, custom: true };
    const top = info.topSites || [];
    return { list: top.length >= 3 ? top : [...top, ...STARTER.filter((s) => !top.some((t) => host(t.url) === host(s.url)))].slice(0, 8), custom: false };
  }
  function renderTiles() {
    const nt = info.newtab || {};
    $('tiles').hidden = nt.shortcuts === false;
    if ($('tiles').hidden) return;
    const { list } = shortcutList();
    $('tiles').innerHTML = list.slice(0, 10).map((s, i) => `
      <a class="tile" href="${esc(s.url)}" data-i="${i}" title="${esc(s.title)}\n${esc(s.url)}">
        <span class="ic"><img src="${esc(favicon(s.url, 64))}" alt="" data-letter="${esc((s.title || host(s.url) || '?')[0].toUpperCase())}" data-color="${letterColor(s.title || s.url)}"></span>
        <span class="name">${esc(s.title || host(s.url))}</span>
        <button class="x" data-del="${i}" title="Remove">${icon('x', 12)}</button>
      </a>`).join('') + (list.length < 10 ? `<button class="tile add" id="add-tile"><span class="ic">${icon('plus', 22)}</span><span class="name">Add shortcut</span></button>` : '');
    $('tiles').querySelectorAll('img').forEach((im) => {
      im.onerror = () => { im.outerHTML = `<span class="letter" style="background:${im.dataset.color}">${esc(im.dataset.letter)}</span>`; };
    });
    const add = $('add-tile');
    if (add) add.onclick = addShortcut;
  }
  $('tiles').addEventListener('click', async (e) => {
    const del = e.target.closest('[data-del]');
    if (!del) return;
    e.preventDefault();
    e.stopPropagation();
    const i = Number(del.dataset.del);
    const { list } = shortcutList();
    await A.call('newtab.setShortcuts', list.filter((_, j) => j !== i)); // from now on these are your own shortcuts
    load();
  });
  function addShortcut() {
    if (editing) return;
    editing = true;
    const form = document.createElement('form');
    form.className = 'tile';
    form.style.cssText = 'width:auto;flex-direction:row;gap:6px;background:var(--box);padding:8px;border-radius:16px';
    form.innerHTML = `<input class="input" name="u" placeholder="Web address" style="width:180px;color:var(--box-fg);border-color:transparent;background:rgba(128,128,140,.15)" required>
      <input class="input" name="n" placeholder="Name" style="width:110px;color:var(--box-fg);border-color:transparent;background:rgba(128,128,140,.15)">
      <button class="pill primary">Add</button>`;
    $('add-tile').replaceWith(form);
    form.u.focus();
    form.onsubmit = async (e) => {
      e.preventDefault();
      let u = form.u.value.trim();
      if (!/^https?:\/\//i.test(u)) u = 'https://' + u;
      try { new URL(u); } catch { form.u.focus(); return; }
      const { list } = shortcutList();
      await A.call('newtab.setShortcuts', [...list, { url: u, title: form.n.value.trim() || host(u).split('.')[0].replace(/^./, (c) => c.toUpperCase()) }]);
      editing = false;
      load();
    };
    form.addEventListener('keydown', (e) => { if (e.key === 'Escape') { editing = false; renderTiles(); } });
  }

  // ---------- search box with suggestions ----------
  const q = $('q');
  let items = [], sel = -1, seq = 0;
  q.addEventListener('input', async () => {
    const text = q.value;
    const my = ++seq;
    if (!text.trim()) { closeSugg(); return; }
    const r = await A.call('suggest', text);
    if (my !== seq) return;
    const local = (r.items || []).slice(1).filter((x) => x.type !== 'answer');
    const searches = (r.search || []).filter((s) => s.toLowerCase() !== text.trim().toLowerCase()).slice(0, 5).map((s) => ({ type: 'search', query: s }));
    items = [r.items[0], ...searches, ...local].filter(Boolean).slice(0, 8);
    const answer = (r.items || []).find((x) => x.type === 'answer');
    if (answer) items.splice(1, 0, answer);
    sel = -1;
    renderSugg();
  });
  function label(it) {
    if (it.type === 'search') return [icon('search', 16), esc(it.query), '', ''];
    if (it.type === 'answer') return [icon('calc', 16), esc(it.title), '', ''];
    if (it.type === 'command') return [icon('command', 16), esc(it.title), 'Fuzzy Atlas', ''];
    if (it.type === 'tab') return [`<img src="${esc(it.favicon || favicon(it.url))}" alt="">`, esc(it.title), esc(host(it.url)), 'Switch to tab'];
    return [`<img src="${esc(favicon(it.url))}" alt="">`, esc(it.title || it.url), esc(it.url.replace(/^https?:\/\/(www\.)?/, '')), ''];
  }
  function renderSugg() {
    if (!items.length) return closeSugg();
    $('sugg').hidden = false;
    $('search').classList.add('open');
    $('sugg').innerHTML = items.map((it, i) => { const [ic, t, u, a] = label(it); return `<div class="s${i === sel ? ' sel' : ''}" data-i="${i}"><span class="ic">${ic}</span><span class="t">${t}</span><span class="u">${u}</span>${a ? `<span class="a">${a}</span>` : ''}</div>`; }).join('');
    $('sugg').querySelectorAll('img').forEach((im) => { im.onerror = () => { im.outerHTML = icon('globe', 16); }; });
  }
  function closeSugg() { items = []; sel = -1; $('sugg').hidden = true; $('search').classList.remove('open'); }
  function go(it, newTab = false) {
    const disp = newTab ? 'background-tab' : 'current';
    if (!it) { if (q.value.trim()) A.call('navigate', q.value, disp); return; }
    if (it.type === 'tab') A.call('cmd', 'focus-address'); // switching tabs happens from the address bar
    if (it.type === 'command') { A.call('cmd', it.cmd, it.arg); closeSugg(); return; }
    if (it.type === 'answer') { navigator.clipboard.writeText(String(it.copy)); q.value = String(it.copy); closeSugg(); return; }
    A.call('navigate', it.type === 'search' ? (it.url || '?' + it.query) : it.url, disp);
  }
  q.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (!items.length) return;
      e.preventDefault();
      if (e.key === 'ArrowDown') sel = sel + 1 >= items.length ? -1 : sel + 1;
      else sel = sel - 1 < -1 ? items.length - 1 : sel - 1;
      q.value = sel >= 0 ? (items[sel].query || items[sel].url || q.value) : q.value;
      renderSugg();
    } else if (e.key === 'Enter') {
      e.preventDefault();
      go(sel >= 0 ? items[sel] : null, e.metaKey || e.ctrlKey);
    } else if (e.key === 'Escape') { closeSugg(); }
  });
  $('sugg').addEventListener('mousedown', (e) => { const s = e.target.closest('.s'); if (s) { e.preventDefault(); go(items[Number(s.dataset.i)], e.metaKey || e.ctrlKey || e.button === 1); } });
  q.addEventListener('blur', () => setTimeout(closeSugg, 150));
  $('search').addEventListener('submit', (e) => { e.preventDefault(); go(null); });
  $('claude-chip').onclick = () => A.call('cmd', 'ask-claude', q.value.trim() ? { task: q.value.trim() } : null);

  // ---------- Google apps and account ----------
  $('apps-btn').onclick = (e) => {
    e.stopPropagation();
    const box = $('apps');
    if (!box.hidden) { box.hidden = true; return; }
    box.innerHTML = APPS.map(([n, u]) => `<a href="${esc(u)}"><img src="${esc(favicon(u, 64))}" alt="">${esc(n)}</a>`).join('');
    box.querySelectorAll('img').forEach((im) => { im.onerror = () => { im.outerHTML = icon('globe', 28); }; });
    box.hidden = false;
  };
  document.addEventListener('click', (e) => { if (!e.target.closest('#apps')) $('apps').hidden = true; });
  $('account').onclick = () => { if (info.google?.signedIn) location.href = 'https://myaccount.google.com/'; else A.call('cmd', 'google-signin'); };

  // ---------- welcome (first start) ----------
  function renderWelcome() {
    const s = cfg.settings;
    $('welcome').hidden = !!s.onboarded;
    if (s.onboarded) return;
    const steps = [
      { id: 'google', icon: 'google', title: 'Sign in to Google', text: 'Gmail, YouTube and Drive stay signed in', done: !!info.google?.signedIn, cmd: 'google-signin' },
      { id: 'claude', icon: 'sparkle', title: 'Connect Claude', text: 'Let Claude use your browser when you ask', done: !!cfg.claude?.connectedAt, cmd: 'connect-claude' },
      { id: 'import', icon: 'upload', title: 'Bring your bookmarks', text: 'Import them from Chrome, Edge or Brave', done: false, cmd: 'import-chrome' },
      { id: 'default', icon: 'globe', title: 'Make it your browser', text: 'Open links from other apps here', done: !!cfg.isDefault, cmd: 'make-default' },
    ];
    $('welcome').innerHTML = `<h2>Welcome to Fuzzy Atlas</h2><p>A few things to set up. You can do them later in Settings too.</p>
      <div class="steps">${steps.map((x) => `<button class="step${x.done ? ' done' : ''}" data-cmd="${x.cmd}"><span class="ic">${icon(x.done ? 'check' : x.icon, 18)}</span><div><b>${esc(x.title)}</b><span>${esc(x.text)}</span></div></button>`).join('')}</div>
      <div class="welcome-foot"><button id="welcome-done">Done</button></div>`;
    $('welcome').querySelectorAll('[data-cmd]').forEach((b) => { b.onclick = () => { A.call('cmd', b.dataset.cmd); b.classList.add('done'); b.querySelector('.ic').innerHTML = icon('check', 18); }; });
    $('welcome-done').onclick = async () => { await A.call('settings.set', { onboarded: true }); load(); };
  }

  // ---------- customize drawer ----------
  $('customize').onclick = async () => { $('drawer').hidden = false; await renderDrawer(); };
  $('drawer-close').onclick = () => { $('drawer').hidden = true; };
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') $('drawer').hidden = true; });
  async function renderDrawer() {
    walls = await A.call('wallpapers.list');
    const cur = walls.current;
    $('walls').innerHTML = walls.builtin.map((b) => `<button class="wall${cur.kind === 'builtin' && cur.id === b.id && walls.settings.rotate !== 'daily' ? ' on' : ''}" data-kind="builtin" data-id="${b.id}" title="${esc(b.name)}" style="background-image:url('${b.thumb}')"><span class="tag">${esc(b.name)}</span></button>`).join('')
      + `<button class="wall${cur.kind === 'daily' ? ' on' : ''}" data-kind="daily" title="A new photo every day (from Bing)" style="${walls.daily ? `background-image:url('atlas://wallpaper/user/${encodeURIComponent(walls.daily.file)}')` : 'background:linear-gradient(135deg,#f59e0b,#ec4899)'}"><span class="tag">Photo of the day</span></button>`;
    $('custom-walls').innerHTML = walls.custom.length ? walls.custom.map((c) => `<button class="wall${cur.kind === 'custom' && cur.id === c.id ? ' on' : ''}" data-kind="custom" data-id="${c.id}" title="${esc(c.name)}" ${c.type === 'image' ? `style="background-image:url('${c.url}')"` : ''}>${c.type === 'video' ? `<video src="${c.url}" muted loop autoplay playsinline></video>` : ''}<span class="del" data-remove="${c.id}" title="Remove">${icon('x', 12)}</span></button>`).join('')
      : '<div class="empty-walls">Upload your own pictures or videos, or use a link.</div>';
    $('color-walls').innerHTML = walls.colors.map((c) => `<button class="wall${cur.kind === 'color' && cur.id === c.id ? ' on' : ''}" data-kind="color" data-id="${c.id}" title="${esc(c.name)}" style="background:${c.css}"></button>`).join('');
    const ws = walls.settings || {};
    $('blur').value = ws.blur || 0; $('blur-val').textContent = (ws.blur || 0) + 'px';
    $('dim').value = Math.round((ws.dim || 0) * 100); $('dim-val').textContent = Math.round((ws.dim || 0) * 100) + '%';
    $('rotate').checked = ws.rotate === 'daily';
    const s = cfg.settings;
    $('theme-seg').querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.v === s.theme));
    $('look-seg').querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.v === s.look));
    $('accents').innerHTML = ACCENTS.map((c) => `<button data-c="${c}" class="${c === s.accent ? 'on' : ''}" style="background:${c}" title="${c}"></button>`).join('');
    document.querySelectorAll('[data-nt]').forEach((x) => { x.checked = s.newtab[x.dataset.nt] !== false; });
  }
  async function setWall(sel) {
    $('wall-msg').textContent = '';
    walls = await A.call('wallpapers.set', sel);
    await load();
  }
  document.querySelectorAll('.walls').forEach((box) => box.addEventListener('click', async (e) => {
    const rm = e.target.closest('[data-remove]');
    if (rm) { e.stopPropagation(); await A.call('wallpapers.remove', rm.dataset.remove); await load(); return; }
    const b = e.target.closest('.wall');
    if (!b) return;
    if (b.dataset.kind === 'daily') { $('wall-daily').click(); return; }
    await setWall({ kind: b.dataset.kind, id: b.dataset.id, rotate: 'off' });
  }));
  $('wall-upload').onclick = async () => { await A.call('wallpapers.pick'); await load(); };
  $('wall-url').onclick = () => { $('url-form').hidden = !$('url-form').hidden; if (!$('url-form').hidden) $('url-input').focus(); };
  $('url-form').onsubmit = async (e) => {
    e.preventDefault();
    $('wall-msg').textContent = 'Downloading…';
    try { await A.call('wallpapers.fromUrl', $('url-input').value.trim()); $('wall-msg').textContent = ''; $('url-input').value = ''; $('url-form').hidden = true; await load(); }
    catch (err) { $('wall-msg').textContent = String(err.message || err).replace(/^Error invoking remote method 'page': (Error: )?/, ''); }
  };
  $('wall-daily').onclick = async () => {
    $('wall-msg').textContent = 'Getting today\'s photo…';
    const r = await A.call('wallpapers.daily');
    $('wall-msg').textContent = r && r.error ? r.error : '';
    await load();
  };
  let slideTimer = null;
  const slide = () => {
    $('blur-val').textContent = $('blur').value + 'px';
    $('dim-val').textContent = $('dim').value + '%';
    clearTimeout(slideTimer);
    slideTimer = setTimeout(() => A.call('wallpapers.set', { blur: Number($('blur').value), dim: Number($('dim').value) / 100 }), 60);
  };
  $('blur').oninput = slide;
  $('dim').oninput = slide;
  $('rotate').onchange = () => setWall($('rotate').checked ? { kind: 'builtin', rotate: 'daily' } : { rotate: 'off' });
  $('theme-seg').onclick = async (e) => { const b = e.target.closest('button'); if (b) { await A.call('settings.set', { theme: b.dataset.v }); load(); } };
  $('look-seg').onclick = async (e) => { const b = e.target.closest('button'); if (b) { await A.call('settings.set', { look: b.dataset.v }); load(); } };
  $('accents').onclick = async (e) => { const b = e.target.closest('button'); if (b) { await A.call('settings.set', { accent: b.dataset.c }); load(); } };
  document.querySelectorAll('[data-nt]').forEach((x) => { x.onchange = async () => { await A.call('settings.set', { newtab: { [x.dataset.nt]: x.checked } }); load(); }; });

  A.on((e) => { if (['settings', 'wallpaper', 'google', 'history'].includes(e.type)) load(); });
  load();
})();
