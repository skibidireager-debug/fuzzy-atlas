// Settings page.
(() => {
  const A = window.atlas;
  const { icon, esc, host, favicon } = window.FA;
  const $ = (id) => document.getElementById(id);
  const mac = A.platform === 'darwin';
  let I = null;             // settings info from the browser
  let extra = {};           // sidebar sites, permissions, wallpapers, Claude activity

  const NAV = [
    ['google', 'You and Google', 'google'], ['claude', 'Claude', 'sparkle'], ['appearance', 'Appearance', 'palette'],
    ['sidebar', 'Sidebar', 'sidebar'], ['search', 'Search engine', 'search'], ['startup', 'On start-up', 'home'],
    ['privacy', 'Privacy and security', 'shield'], ['downloads', 'Downloads', 'download'], ['system', 'System', 'gear'],
    ['shortcuts', 'Keyboard shortcuts', 'keyboard'], ['about', 'About Fuzzy Atlas', 'info'],
  ];
  const ACCENTS = ['#7c5cff', '#3b82f6', '#0ea5e9', '#10b981', '#f59e0b', '#f97316', '#ef4444', '#ec4899', '#8b5cf6', '#64748b'];
  const COLORS = ['#7c5cff', '#0ea5e9', '#10b981', '#f59e0b', '#ef4444', '#ec4899', '#6366f1', '#14b8a6'];
  const letterColor = (s) => COLORS[[...String(s)].reduce((a, c) => a + c.charCodeAt(0), 0) % COLORS.length];

  $('nav').innerHTML = `<div class="brand"><img src="atlas://assets/icon.png" alt="">Fuzzy Atlas</div>` +
    NAV.map(([id, label, ic]) => `<a class="nav" href="#${id}" data-id="${id}">${icon(ic, 17)}${esc(label)}</a>`).join('');

  const toggle = (key, on) => `<label class="switch"><input type="checkbox" data-set="${key}"${on ? ' checked' : ''}><span></span></label>`;
  const item = (title, sub, ctl) => `<div class="item"><div class="label"><b>${title}</b>${sub ? `<span>${sub}</span>` : ''}</div><div class="ctl">${ctl}</div></div>`;
  const section = (id, title, sub, ic, body) => `<section class="card" id="${id}"><div class="head"><span class="ic">${icon(ic, 18)}</span><div><h2>${esc(title)}</h2>${sub ? `<p>${sub}</p>` : ''}</div></div>${body}</section>`;
  const seg = (key, value, options) => `<div class="seg" data-seg="${key}">${options.map(([v, l]) => `<button data-v="${v}" class="${v === value ? 'on' : ''}">${esc(l)}</button>`).join('')}</div>`;
  const fmtTime = (t) => new Date(t).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

  async function load() {
    const [info, sites, perms, walls, log] = await Promise.all([
      A.call('settings.get'), A.call('sidebar.list'), A.call('permissions.all'), A.call('wallpapers.list'), A.call('claude.log'),
    ]);
    I = info;
    extra = { sites, perms, walls, log };
    document.documentElement.style.setProperty('--accent', I.settings.accent);
    render();
  }

  let pending = false;
  function render() {
    if (document.activeElement && document.activeElement.matches('#sections input[type=text], #sections input:not([type])')) { pending = true; return; }
    pending = false;
    const s = I.settings;
    const g = I.google || {};
    const c = I.claude || {};
    const html = [];

    html.push(section('google', 'You and Google', 'Sign in on Google\'s own page, like in Chrome. Gmail, YouTube, Drive and Calendar then stay signed in.', 'google',
      (g.signedIn
        ? item(`${g.avatar ? `<img src="${esc(g.avatar)}" referrerpolicy="no-referrer" style="width:28px;height:28px;border-radius:50%;vertical-align:middle;margin-right:10px">` : ''}${esc(g.name || 'Signed in to Google')}`, esc(g.email || ''), `<button class="btn" data-cmd="google-signout">Sign out</button>`)
        : item('Not signed in to Google', 'Signing in happens on accounts.google.com. Fuzzy Atlas never sees your password.', `<button class="btn primary" data-cmd="google-signin">${icon('google', 15)} Sign in</button>`))
      + item('Your name', 'Used for the greeting on the new tab page.', `<input class="field" type="text" data-text="name" value="${esc(s.name || '')}" placeholder="${esc((g.name || '').split(' ')[0] || 'Your name')}" style="width:200px">`)
      + item('Saved passwords', 'Fuzzy Atlas doesn\'t store passwords. Your passwords saved in Google live in Google Password Manager.', `<button class="btn" data-open="https://passwords.google.com/">Open</button>`)));

    const connected = !!c.connectedAt;
    html.push(section('claude', 'Claude', 'Ask Claude in the Claude app to do things in your browser: find stuff, compare prices, fill in forms, sum up pages.', 'sparkle',
      `<div class="claude-hero"><div class="txt"><b>${connected ? 'Claude is connected' : !c.appInstalled ? 'Get the Claude app first' : 'Connect Fuzzy Atlas to Claude'}</b>
        <span>${connected ? `Connected since ${fmtTime(c.connectedAt)}. In the Claude app, ask something like “Use my Fuzzy Atlas browser to find…”. You'll see a glow around the page while Claude works, and you can press Stop.`
          : !c.appInstalled ? 'Fuzzy Atlas talks to the Claude desktop app. Install it, sign in, then come back and press Connect.'
          : 'One click: the Claude app asks you to install the “Fuzzy Atlas” extension. After that Claude can open pages, read them, click and type for you.'}</span></div>
        ${!c.appInstalled ? `<button class="btn primary" data-open="https://claude.ai/download">Get Claude</button>` : `<button class="btn ${connected ? '' : 'primary'}" data-cmd="connect-claude">${connected ? 'Reinstall extension' : 'Connect'}</button>`}</div>`
      + (connected ? `<div class="examples">${['find me the cheapest flight to Lisbon next Friday', 'sum up the page I\'m on', 'find a good pasta recipe and open it', 'check my Gmail for anything from my school'].map((x) => `<button data-try="${esc(x)}">“${esc(x)}”</button>`).join('')}</div>` : '')
      + item('Let Claude use Fuzzy Atlas', 'Turn off to stop Claude from opening pages, reading them, clicking or typing. Private windows are always off-limits.', toggle('claudeEnabled', s.claudeEnabled !== false))
      + item('Install by hand', 'If Connect doesn\'t open the Claude app: in Claude, open Settings › Extensions › Advanced settings › Install Extension…, and pick this file.', `<button class="btn" data-claude="reveal">Show the file</button>`)
      + item('What Claude did', 'The latest things Claude did in your browser.', `<button class="btn small" data-claude="clear-log"${extra.log.length ? '' : ' disabled'}>Clear</button>`)
      + `<div class="log">${extra.log.length ? extra.log.map((l) => `<div class="entry"><time>${esc(fmtTime(l.time))}</time><b>${esc(l.tool.replace(/_/g, ' '))}</b><span title="${esc(l.url)}">${esc(l.summary)}</span></div>`).join('') : '<div class="entry"><span>Nothing yet.</span></div>'}</div>`));

    const w = extra.walls;
    const cur = w.current;
    html.push(section('appearance', 'Appearance', 'Themes, colors and wallpapers. The new tab page has more wallpaper options under Customize.', 'palette',
      item('Theme', '', seg('theme', s.theme, [['system', 'Auto'], ['light', 'Light'], ['dark', 'Dark']]))
      + item('Look', 'Glass shows your wallpaper behind the whole browser. Classic looks like Chrome.', seg('look', s.look, [['glass', 'Glass'], ['classic', 'Classic']]))
      + item('Accent color', '', `<div class="accents">${ACCENTS.map((a) => `<button data-accent="${a}" class="${a === s.accent ? 'on' : ''}" style="background:${a}" title="${a}"></button>`).join('')}</div>`)
      + item('Wallpaper', `Now: ${esc(cur.kind === 'daily' ? 'Photo of the day' : cur.kind === 'custom' ? 'your own' : cur.kind === 'color' ? 'a color' : (w.builtin.find((b) => b.id === cur.id) || {}).name || '')}`, `<button class="btn" data-cmd="next-wallpaper">${icon('reload', 14)} Next</button><button class="btn" data-wall="upload">${icon('upload', 14)} Upload</button>`)
      + `<div class="walls">${w.builtin.map((b) => `<button class="wall${cur.kind === 'builtin' && cur.id === b.id ? ' on' : ''}" data-builtin="${b.id}" title="${esc(b.name)}" style="background-image:url('${b.thumb}')"></button>`).join('')}</div>`
      + item('Show bookmarks bar', '', toggle('showBookmarksBar', s.showBookmarksBar))
      + item('Show home button', '', toggle('showHomeButton', s.showHomeButton))
      + item('On the new tab page', 'Clock and greeting, shortcuts, Google apps button.', ['clock', 'shortcuts', 'apps'].map((k) => `<label style="display:flex;gap:5px;align-items:center;font-size:12.5px"><input type="checkbox" data-nt="${k}"${s.newtab[k] !== false ? ' checked' : ''} style="accent-color:var(--accent)">${{ clock: 'Clock', shortcuts: 'Shortcuts', apps: 'Apps' }[k]}</label>`).join(''))));

    html.push(section('sidebar', 'Sidebar', 'Your own sites on the left. Click one and it opens next to the page you\'re on. Right-click for more options.', 'sidebar',
      item('Show the sidebar', '', toggle('sidebarVisible', s.sidebarVisible !== false))
      + item('Position', '', seg('sidebarSide', s.sidebarSide, [['left', 'Left'], ['right', 'Right']]))
      + `<div class="sites">${extra.sites.map((x, i) => `<div class="site" data-site="${esc(x.id)}">
          <img src="${esc(x.icon || favicon(x.url, 64))}" alt="" data-letter="${esc((x.title || '?')[0].toUpperCase())}" data-color="${letterColor(x.title)}">
          <div class="meta"><input type="text" value="${esc(x.title)}" data-rename="${esc(x.id)}" aria-label="Name"><div class="u">${esc(x.url)}</div></div>
          <label style="display:flex;gap:5px;align-items:center;font-size:12px;color:var(--fg-dim)" title="Ask the site for its phone layout (good for narrow panels)"><input type="checkbox" data-mobile="${esc(x.id)}"${x.mobile ? ' checked' : ''} style="accent-color:var(--accent)">Mobile</label>
          <button class="icon-btn" data-up="${esc(x.id)}" title="Move up"${i === 0 ? ' disabled' : ''}>${icon('up', 15)}</button>
          <button class="icon-btn" data-down="${esc(x.id)}" title="Move down"${i === extra.sites.length - 1 ? ' disabled' : ''}>${icon('down', 15)}</button>
          <button class="icon-btn" data-remove-site="${esc(x.id)}" title="Remove">${icon('trash', 15)}</button>
        </div>`).join('')}
        <form class="add" id="site-add"><input class="field" id="site-url" placeholder="Add a site: web address (like discord.com/app)" autocomplete="off"><input class="field" id="site-name" placeholder="Name" style="flex:0 0 140px" autocomplete="off"><button class="btn primary">Add</button></form>
        <p id="site-err" style="color:var(--danger);margin:-6px 22px 10px;font-size:12.5px"></p></div>`
      + item('Start over', 'Put back the starting sites (Gmail, Calendar, YouTube Music, WhatsApp, Claude, Notes). Your notes are kept.', `<button class="btn" data-sidebar-reset>Reset sidebar</button>`)));

    html.push(section('search', 'Search engine', 'What the address bar uses when you type words instead of a web address.', 'search',
      item('Search engine', '', `<select class="field" data-select="searchEngine">${I.engines.map((e) => `<option value="${e.id}"${s.searchEngine === e.id ? ' selected' : ''}>${esc(e.name)}</option>`).join('')}<option value="custom"${s.searchEngine === 'custom' ? ' selected' : ''}>Custom…</option></select>`)
      + (s.searchEngine === 'custom' ? item('Custom search address', 'Use %s where the words go, e.g. https://example.com/search?q=%s', `<input class="field" type="text" data-text="customSearch" value="${esc(s.customSearch || '')}" style="width:320px" placeholder="https://…?q=%s">`) : '')));

    html.push(section('startup', 'On start-up', '', 'home',
      item('When Fuzzy Atlas opens', '', seg('startup', s.startup, [['restore', 'Continue where I left off'], ['newtab', 'New tab page'], ['pages', 'Specific pages']]))
      + (s.startup === 'pages' ? item('Pages to open', 'One web address per line.', `<textarea class="field" data-pages style="width:340px;height:80px;padding:8px 12px">${esc((s.startupPages || []).join('\n'))}</textarea>`) : '')));

    const permSites = Object.entries(extra.perms || {}).filter(([o, p]) => /^https?:/.test(o) && Object.keys(p).some((k) => !k.startsWith('external:')));
    const PERM_LABELS = { camera: 'Camera', microphone: 'Microphone', geolocation: 'Location', notifications: 'Notifications', 'clipboard-read': 'Clipboard', midiSysex: 'MIDI', 'idle-detection': 'Idle', 'window-management': 'Windows', 'local-network-access': 'Local network' };
    html.push(section('privacy', 'Privacy and security', '', 'shield',
      item('Block ads and trackers', 'Pages load faster and fewer companies follow you around. You can turn it off for one site from the shield in the address bar.', toggle('adblock', s.adblock !== false))
      + ((s.adblockAllow || []).length ? `<div class="chips">${s.adblockAllow.map((h) => `<span class="chip">Ads allowed on ${esc(h)}<button data-unallow="${esc(h)}" title="Block ads here again">${icon('x', 12)}</button></span>`).join('')}</div>` : '')
      + item('Clear browsing data', 'History, cookies, cached files.', `<button class="btn" data-clear>Clear data…</button>`)
      + item('Site permissions', permSites.length ? 'Sites you allowed or blocked for camera, microphone, location or notifications.' : 'When a site asks to use your camera, microphone, location or to show notifications, your answer shows up here.', '')
      + permSites.map(([origin, p]) => `<div class="perm-site"><div class="top"><img class="fav" src="${esc(favicon(origin))}" alt="">${esc(host(origin) || origin)}<button class="btn small" data-perm-reset="${esc(origin)}">Reset</button></div>
          <div class="grid">${Object.keys(PERM_LABELS).filter((k) => p[k]).map((k) => `<label>${PERM_LABELS[k]} <select data-perm="${esc(origin)}" data-key="${k}"><option value="allow"${p[k] === 'allow' ? ' selected' : ''}>Allow</option><option value="block"${p[k] === 'block' ? ' selected' : ''}>Block</option><option value="ask">Ask</option></select></label>`).join('')}</div></div>`).join('')));

    html.push(section('downloads', 'Downloads', '', 'download',
      item('Save files to', esc(I.downloadsDir), `<button class="btn" data-dl-folder>Change…</button>`)
      + item('Ask where to save each file', '', toggle('askWhereToSave', !!s.askWhereToSave))));

    html.push(section('system', 'System', '', 'gear',
      item('Memory saver', `Tabs you haven't looked at for ${s.memorySaverMinutes} minutes go to sleep to save memory. They come back when you click them. Pages where you typed something, playing sound or pinned stay awake.`, toggle('memorySaver', s.memorySaver !== false))
      + (s.memorySaver !== false ? item('Put tabs to sleep after', '', `<select class="field" data-select-num="memorySaverMinutes">${[15, 30, 60, 120, 240].map((m) => `<option value="${m}"${s.memorySaverMinutes === m ? ' selected' : ''}>${m < 60 ? m + ' minutes' : m / 60 + ' hour' + (m > 60 ? 's' : '')}</option>`).join('')}</select>`) : '')
      + item('Default browser', I.isDefault ? 'Fuzzy Atlas is your default browser.' : 'Links you click in other apps open in another browser.', I.isDefault ? '<span class="pill-tag ok">Default</span>' : `<button class="btn primary" data-cmd="make-default">Make default</button>`)
      + item('Import bookmarks', 'From Chrome, Edge or Brave on this computer.', `<button class="btn" data-cmd="import-chrome">Import…</button>`)
      + item('Private window', 'Nothing is remembered after you close it.', `<button class="btn" data-cmd="new-private-window">${icon('incognito', 15)} Open</button>`)));

    html.push(section('shortcuts', 'Keyboard shortcuts', `The same ones as in Chrome. ${mac ? '⌘ is the Command key.' : ''}`, 'keyboard', `<div class="keys" id="keys"></div>`));

    html.push(section('about', 'About Fuzzy Atlas', '', 'info',
      item(`Fuzzy Atlas ${esc(I.version)}`, `Chromium ${esc(I.chrome)} · Electron ${esc(I.electron)}`, I.update ? `<button class="btn primary" data-cmd="install-update">Update to ${esc(I.update.version)}</button>` : `<button class="btn" data-cmd="check-updates">Check for updates</button>`)
      + item('Update automatically', 'Fuzzy Atlas looks for new versions and tells you when one is ready.', toggle('autoUpdate', s.autoUpdate !== false))
      + item('Source code and help', '', `<button class="btn" data-open="https://github.com/skibidireager-debug/fuzzy-atlas">GitHub</button>`)));

    $('sections').innerHTML = html.join('');
    $('sections').querySelectorAll('img[data-letter]').forEach((im) => { im.onerror = () => { im.outerHTML = `<span class="letter" style="background:${im.dataset.color}">${esc(im.dataset.letter)}</span>`; }; });
    renderKeys();
    spy();
  }

  async function renderKeys() {
    const list = await A.call('app.shortcuts');
    const NAMES = { 'new-tab': 'New tab', 'new-window': 'New window', 'new-private-window': 'New private window', 'close-tab': 'Close tab', 'close-window': 'Close window', 'reopen-closed-tab': 'Reopen closed tab', 'focus-address': 'Go to the address bar', reload: 'Reload', 'force-reload': 'Reload without cache', back: 'Back', forward: 'Forward', home: 'Home', 'next-tab': 'Next tab', 'prev-tab': 'Previous tab', 'zoom-in': 'Zoom in', 'zoom-out': 'Zoom out', 'zoom-reset': 'Actual size', find: 'Find on page', 'find-next': 'Find next', 'find-prev': 'Find previous', print: 'Print', 'bookmark-page': 'Bookmark this page', 'toggle-bookmarks-bar': 'Show/hide bookmarks bar', bookmarks: 'Bookmark manager', history: 'History', downloads: 'Downloads', settings: 'Settings', 'clear-data': 'Clear browsing data', devtools: 'Developer tools', 'view-source': 'View page source', fullscreen: 'Full screen', screenshot: 'Screenshot' };
    const seen = new Set();
    const rows = [];
    for (const r of list) {
      if (r.cmd === 'select-tab') { if (!seen.has('select')) { seen.add('select'); rows.push(['Go to tab 1–8 (9 = last tab)', [r.keys[0].replace(/\d$/, '1…9')]]); } continue; }
      if (seen.has(r.cmd) || !NAMES[r.cmd]) continue;
      seen.add(r.cmd);
      rows.push([NAMES[r.cmd], r.keys.slice(0, 2)]);
    }
    const fmt = (k) => k.split('+').map((p) => `<kbd>${esc(mac ? ({ Cmd: '⌘', Alt: '⌥', Shift: '⇧', Ctrl: '⌃' }[p] || p) : p)}</kbd>`).join('');
    $('keys').innerHTML = rows.map(([n, ks]) => `<div>${esc(n)}</div><div>${ks.map(fmt).join(' <span class="faint">or</span> ')}</div>`).join('');
  }

  // ---------- reacting to clicks and changes ----------
  const set = async (patch) => { await A.call('settings.set', patch); };
  document.addEventListener('click', async (e) => {
    const t = e.target.closest('button, [data-cmd]');
    if (!t) return;
    const d = t.dataset;
    if (d.cmd) { A.call('cmd', d.cmd); return; }
    if (d.open) { location.href = d.open; return; }
    if (d.try) { A.call('cmd', 'ask-claude', { task: d.try }); return; }
    if (d.claude === 'reveal') { A.call('claude.reveal'); return; }
    if (d.claude === 'clear-log') { await A.call('claude.clearLog'); load(); return; }
    if (t.closest('[data-seg]')) { const k = t.closest('[data-seg]').dataset.seg; await set({ [k]: d.v }); load(); return; }
    if (d.accent) { await set({ accent: d.accent }); load(); return; }
    if (d.builtin) { await A.call('wallpapers.set', { kind: 'builtin', id: d.builtin, rotate: 'off' }); load(); return; }
    if (d.wall === 'upload') { await A.call('wallpapers.pick'); load(); return; }
    if (d.up || d.down) { const id = d.up || d.down; const i = extra.sites.findIndex((x) => x.id === id); await A.call('sidebar.move', id, i + (d.up ? -1 : 1)); load(); return; }
    if (d.removeSite) { await A.call('sidebar.remove', d.removeSite); load(); return; }
    if ('sidebarReset' in d) { await A.call('sidebar.reset'); load(); return; }
    if (d.unallow) { await set({ adblockAllow: (I.settings.adblockAllow || []).filter((h) => h !== d.unallow) }); load(); return; }
    if (d.permReset) { await A.call('permissions.clearSite', d.permReset); load(); return; }
    if ('clear' in d) { openClear(); return; }
    if ('dlFolder' in d) { I = await A.call('downloads.chooseFolder'); render(); return; }
  });
  document.addEventListener('change', async (e) => {
    const t = e.target;
    const d = t.dataset;
    if (d.set) { await set({ [d.set]: t.checked }); load(); }
    else if (d.select) { await set({ [d.select]: t.value }); load(); }
    else if (d.selectNum) { await set({ [d.selectNum]: Number(t.value) }); load(); }
    else if (d.nt) { await set({ newtab: { [d.nt]: t.checked } }); load(); }
    else if (d.mobile) { await A.call('sidebar.update', d.mobile, { mobile: t.checked }); load(); }
    else if (d.perm) { await A.call('permissions.set', d.perm, d.key, t.value); load(); }
    else if ('pages' in d) { await set({ startupPages: t.value.split('\n').map((x) => x.trim()).filter(Boolean).map((x) => (/^https?:\/\//.test(x) ? x : 'https://' + x)) }); }
  });
  document.addEventListener('focusout', async (e) => {
    const t = e.target;
    if (t.dataset.text) await set({ [t.dataset.text]: t.value.trim() });
    if (t.dataset.rename && t.value.trim()) await A.call('sidebar.update', t.dataset.rename, { title: t.value.trim() });
    setTimeout(() => { if (pending) load(); }, 50);
  });
  document.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.matches('input[data-text], input[data-rename]')) e.target.blur(); });
  document.addEventListener('submit', async (e) => {
    if (e.target.id !== 'site-add') return;
    e.preventDefault();
    const r = await A.call('sidebar.add', $('site-url').value, $('site-name').value);
    if (r && r.error) { $('site-err').textContent = r.error; return; }
    load();
  });

  // ---------- clear browsing data ----------
  function openClear() {
    const m = $('modal');
    m.hidden = false;
    m.innerHTML = `<div class="box card"><h2>Clear browsing data</h2>
      <label class="cb" style="align-items:center">Time range <select class="field" id="cl-range" style="margin-left:auto"><option value="3600000">Last hour</option><option value="86400000">Last 24 hours</option><option value="604800000">Last 7 days</option><option value="2419200000">Last 4 weeks</option><option value="0" selected>All time</option></select></label>
      <label class="cb"><input type="checkbox" id="cl-history" checked><div>Browsing history<span>Pages you visited and recently closed tabs.</span></div></label>
      <label class="cb"><input type="checkbox" id="cl-cache" checked><div>Cached pictures and files<span>Some sites may load a bit slower next time.</span></div></label>
      <label class="cb"><input type="checkbox" id="cl-cookies"><div>Cookies and site data<span>Signs you out of most sites, including Google.</span></div></label>
      <label class="cb"><input type="checkbox" id="cl-downloads"><div>Download list<span>Only the list; your files stay.</span></div></label>
      <div class="actions"><button class="btn" id="cl-cancel">Cancel</button><button class="btn primary" id="cl-go">Clear data</button></div></div>`;
    $('cl-cancel').onclick = () => { m.hidden = true; };
    m.onclick = (e) => { if (e.target === m) m.hidden = true; };
    $('cl-go').onclick = async () => {
      const range = Number($('cl-range').value);
      $('cl-go').disabled = true; $('cl-go').textContent = 'Clearing…';
      await A.call('data.clear', { since: range ? Date.now() - range : 0, history: $('cl-history').checked, cache: $('cl-cache').checked, cookies: $('cl-cookies').checked, downloads: $('cl-downloads').checked });
      m.hidden = true;
      toast('Cleared.');
    };
  }
  function toast(text) { const t = document.createElement('div'); t.className = 'toast-inline'; t.textContent = text; document.body.appendChild(t); setTimeout(() => t.remove(), 2200); }

  // highlight the section you're looking at
  function spy() {
    const links = [...document.querySelectorAll('a.nav')];
    const update = () => {
      let cur = NAV[0][0];
      for (const [id] of NAV) { const el = document.getElementById(id); if (el && el.getBoundingClientRect().top < 140) cur = id; }
      links.forEach((a) => a.classList.toggle('on', a.dataset.id === cur));
    };
    window.onscroll = update;
    update();
  }
  function goTo(id) { const el = document.getElementById(id); if (el) el.scrollIntoView({ behavior: 'instant', block: 'start' }); }

  A.on((e) => {
    if (e.type === 'section') goTo(e.section);
    else if (e.type === 'open-clear-data') { goTo('privacy'); openClear(); }
    else if (['settings', 'google', 'sidebar', 'permissions', 'claude-log', 'wallpaper'].includes(e.type)) load();
  });
  load().then(() => { if (location.hash) goTo(location.hash.slice(1)); });
})();
