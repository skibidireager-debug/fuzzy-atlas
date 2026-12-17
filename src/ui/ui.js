// The browser's own interface: tab strip, toolbar, address bar, bookmarks bar, find bar and sidebar.
(() => {
  const A = window.atlas;
  const { icon, esc, host, favicon } = window.FA;
  const $ = (id) => document.getElementById(id);
  const body = document.body;
  const PRIVATE = new URLSearchParams(location.search).get('private') === '1';
  let S = null;            // latest state from the main process
  let lastActiveId = null;
  const isNewTab = (u) => !u || /^atlas:\/\/newtab\/?$/.test(u);
  const isWeb = (u) => /^https?:\/\//.test(u || '');
  const active = () => S && S.tabs.find((t) => t.id === S.activeId);
  const at = (el, dx = 0, dy = 4) => { const r = el.getBoundingClientRect(); return { x: Math.round(r.left + dx), y: Math.round(r.bottom + dy) }; };

  function displayUrl(url) {
    if (!url || isNewTab(url)) return '';
    try {
      const u = new URL(url);
      if (u.protocol === 'https:') {
        let out = u.host.replace(/^www\./, '') + (u.pathname === '/' ? '' : u.pathname) + u.search + u.hash;
        try { out = decodeURI(out); } catch {}
        return out;
      }
    } catch {}
    return url;
  }

  // ---------- static icons ----------
  const setIcon = (id, name, size = 18) => { $(id).innerHTML = icon(name, size); };
  setIcon('newtab-btn', 'plus');
  setIcon('back', 'back'); setIcon('forward', 'forward'); setIcon('reload', 'reload'); setIcon('home', 'home');
  setIcon('star-btn', 'star', 17); setIcon('shield-btn', 'shield', 16);
  setIcon('claude-btn', 'sparkle'); setIcon('menu-btn', 'more'); setIcon('split-btn', 'split');
  $('downloads-btn').querySelector('.glyph').innerHTML = icon('download', 18);
  setIcon('find-prev', 'up', 16); setIcon('find-next', 'down', 16); setIcon('find-close', 'x', 16);
  setIcon('panel-back', 'back', 15); setIcon('panel-reload', 'reload', 15); setIcon('panel-tab', 'external', 15); setIcon('panel-close', 'x', 15);
  setIcon('rail-add', 'plus', 18); setIcon('rail-settings', 'gear', 18);
  if (PRIVATE) { $('private-badge').hidden = false; $('private-badge').innerHTML = icon('incognito', 15) + 'Private'; }

  // ---------- state ----------
  A.on('state', (s) => {
    const first = !S;
    S = s;
    render();
    if (first) requestAnimationFrame(() => requestAnimationFrame(() => body.classList.remove('booting')));
  });
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => S && applyLook());

  function render() {
    applyLook();
    renderTabs();
    renderToolbar();
    renderBookmarks();
    renderFind();
    renderSidebar();
    renderContent();
    scheduleRects();
    lastActiveId = S.activeId;
  }

  // ---------- look: theme, glass, wallpaper ----------
  let wallKey = '';
  function applyLook() {
    const L = S.look;
    const dark = PRIVATE || L.theme === 'dark' || (L.theme === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);
    const cls = body.classList;
    cls.toggle('dark', dark);
    cls.toggle('private', PRIVATE);
    cls.toggle('classic', L.look === 'classic');
    cls.toggle('fullscreen', !!S.fullscreen);
    cls.toggle('tone-dark', S.wallpaper.tone === 'dark');
    cls.toggle('tone-light', S.wallpaper.tone === 'light');
    cls.add('platform-' + S.platform);
    cls.toggle('newtab', isNewTab(active()?.url));
    document.documentElement.style.setProperty('--accent', L.accent || '#7c5cff');
    const w = S.wallpaper;
    const key = JSON.stringify([w.type, w.url, w.css]);
    const media = $('wall-media');
    if (key !== wallKey && !PRIVATE) {
      wallKey = key;
      if (w.type === 'video') {
        media.style.backgroundImage = ''; media.style.background = '';
        media.innerHTML = `<video src="${esc(w.url)}" autoplay muted loop playsinline></video>`;
      } else if (w.type === 'color') {
        media.innerHTML = ''; media.style.backgroundImage = ''; media.style.background = w.css;
      } else {
        const img = new Image();
        img.onload = () => { if (wallKey !== key) return; media.innerHTML = ''; media.style.background = ''; media.style.backgroundImage = `url("${w.url}")`; media.style.backgroundSize = 'cover'; media.style.backgroundPosition = 'center'; };
        img.src = w.url;
      }
    }
    media.classList.toggle('blur', w.blur > 0);
    media.style.filter = w.blur > 0 ? `blur(${w.blur}px)` : '';
    $('wall-dim').style.opacity = String(Math.min(0.85, Math.max(0, w.dim || 0)));
    const v = media.querySelector('video');
    if (v) { if (document.hidden) v.pause(); else v.play().catch(() => {}); }
  }
  document.addEventListener('visibilitychange', () => { const v = $('wall-media').querySelector('video'); if (v) { if (document.hidden) v.pause(); else v.play().catch(() => {}); } });

  // ---------- tabs ----------
  const tabEls = new Map();
  const seenTabs = new Set();
  function favHtml(t) {
    if (t.loading && !t.asleep) return '<span class="spinner"></span>';
    if (t.crashed || t.error) return icon('warn', 15);
    if (isNewTab(t.url)) return icon('sparkle', 15);
    if (/^atlas:/.test(t.url)) return icon(t.url.includes('settings') ? 'gear' : t.url.includes('history') ? 'history' : t.url.includes('bookmarks') ? 'star' : t.url.includes('downloads') ? 'download' : 'globe', 15);
    if (t.favicon) return `<img src="${esc(t.favicon)}" alt="">`;
    return icon('globe', 15);
  }
  function renderTabs() {
    const box = $('tabs');
    const ids = new Set(S.tabs.map((t) => t.id));
    for (const [id, el] of tabEls) if (!ids.has(id)) { el.remove(); tabEls.delete(id); }
    const avail = box.parentElement.clientWidth - 80 - (S.platform === 'darwin' ? 80 : 150);
    const pinned = S.tabs.filter((t) => t.pinned).length;
    const per = (avail - pinned * 43) / Math.max(1, S.tabs.length - pinned);
    S.tabs.forEach((t, i) => {
      let el = tabEls.get(t.id);
      if (!el) {
        el = document.createElement('div');
        el.className = 'tab';
        el.dataset.id = t.id;
        el.innerHTML = '<span class="fav"></span><span class="tab-title"></span><button class="tab-audio" hidden></button><button class="tab-close" title="Close tab"></button>';
        el.querySelector('.tab-close').innerHTML = icon('x', 14);
        if (!seenTabs.has(t.id) && seenTabs.size) el.classList.add('tab-enter');
        seenTabs.add(t.id);
        tabEls.set(t.id, el);
      }
      if (box.children[i] !== el) box.insertBefore(el, box.children[i] || null);
      const fav = favHtml(t);
      const favEl = el.querySelector('.fav');
      if (favEl.dataset.k !== fav) {
        favEl.innerHTML = fav; favEl.dataset.k = fav;
        const im = favEl.querySelector('img');
        if (im) im.onerror = () => { favEl.innerHTML = icon('globe', 15); };
      }
      const title = t.title || 'New Tab';
      el.querySelector('.tab-title').textContent = title;
      el.title = isNewTab(t.url) ? 'New Tab' : `${title}\n${t.url}`;
      const audio = el.querySelector('.tab-audio');
      audio.hidden = !(t.audible || t.muted);
      if (!audio.hidden) { const k = t.muted ? 'mute' : 'volume'; if (audio.dataset.k !== k) { audio.innerHTML = icon(k, 14); audio.dataset.k = k; } audio.title = t.muted ? 'Unmute tab' : 'Mute tab'; }
      const c = el.classList;
      c.toggle('active', t.id === S.activeId);
      c.toggle('pinned', !!t.pinned);
      c.toggle('asleep', !!t.asleep);
      c.toggle('crashed', !!t.crashed);
      c.toggle('claude', !!S.claude && S.claude.tabId === t.id);
      c.toggle('in-split', !!S.split && (S.split.left === t.id || S.split.right === t.id));
      c.toggle('narrow', !t.pinned && per < 76);
    });
  }

  // click, middle-click, right-click and drag-to-reorder
  let drag = null;
  $('tabs').addEventListener('pointerdown', (e) => {
    const el = e.target.closest('.tab');
    if (!el) return;
    const id = Number(el.dataset.id);
    if (e.button === 1) { e.preventDefault(); A.send('tab-close', { id }); return; }
    if (e.button !== 0 || e.target.closest('.tab-close, .tab-audio')) return;
    if (id !== S.activeId) A.send('tab-activate', { id });
    drag = { id, el, x0: e.clientX, moved: false, pointer: e.pointerId };
    el.setPointerCapture(e.pointerId);
  });
  $('tabs').addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.pointer) return;
    const dx = e.clientX - drag.x0;
    if (!drag.moved && Math.abs(dx) < 5) return;
    drag.moved = true;
    drag.el.classList.add('dragging');
    drag.el.style.transform = `translateX(${dx}px)`;
  });
  const endDrag = (e) => {
    if (!drag || (e && e.pointerId !== drag.pointer)) return;
    const d = drag;
    drag = null;
    d.el.classList.remove('dragging');
    d.el.style.transform = '';
    if (!d.moved) return;
    const els = [...$('tabs').querySelectorAll('.tab')].filter((x) => x !== d.el);
    const cx = e.clientX;
    let index = els.findIndex((x) => { const r = x.getBoundingClientRect(); return cx < r.left + r.width / 2; });
    if (index < 0) index = els.length;
    A.send('tab-move', { id: d.id, index });
  };
  $('tabs').addEventListener('pointerup', endDrag);
  $('tabs').addEventListener('pointercancel', endDrag);
  $('tabs').addEventListener('click', (e) => {
    const el = e.target.closest('.tab');
    if (!el) return;
    const id = Number(el.dataset.id);
    if (e.target.closest('.tab-close')) A.send('tab-close', { id });
    else if (e.target.closest('.tab-audio')) A.send('tab-mute', { id });
  });
  $('tabs').addEventListener('contextmenu', (e) => {
    const el = e.target.closest('.tab');
    if (!el) return;
    e.preventDefault();
    A.send('tab-menu', { id: Number(el.dataset.id), at: { x: e.clientX, y: e.clientY } });
  });
  $('newtab-btn').onclick = () => A.send('new-tab');
  new ResizeObserver(() => S && renderTabs()).observe($('tabstrip'));

  // ---------- toolbar ----------
  function siteIcon(t) {
    if (!t || isNewTab(t.url)) return ['search', '', 'Search or type a web address'];
    if (t.error || t.crashed) return ['warn', 'insecure', 'This page didn\'t load'];
    if (/^atlas:/.test(t.url)) return ['sparkle', '', 'A Fuzzy Atlas page'];
    if (/^https:/.test(t.url)) return ['lock', '', 'Connection is secure. Click for site settings.'];
    if (/^http:/.test(t.url)) return ['warn', 'insecure', 'Not secure. Click for site settings.'];
    if (/^file:/.test(t.url)) return ['file', '', 'A file on your computer'];
    return ['info', '', 'Site information'];
  }
  function renderToolbar() {
    const t = active();
    $('back').disabled = !t?.canGoBack;
    $('forward').disabled = !t?.canGoForward;
    const loading = t && t.loading && !t.asleep;
    const rk = loading ? 'x' : 'reload';
    if ($('reload').dataset.k !== rk) { setIcon('reload', rk); $('reload').dataset.k = rk; $('reload').title = loading ? 'Stop loading' : 'Reload'; }
    $('home').hidden = !S.look.showHomeButton;
    const addr = $('address');
    const tabChanged = S.activeId !== lastActiveId;
    if (document.activeElement !== addr || tabChanged) {
      if (document.activeElement !== addr || tabChanged) { addr.value = S.searchQuery || displayUrl(t?.url); omni.dirty = false; }
    }
    addr.placeholder = `Search ${S.engine} or type a web address`;
    const [ico, cls, tip] = siteIcon(t);
    const sb = $('site-btn');
    if (sb.dataset.k !== ico) { sb.innerHTML = icon(ico, 16); sb.dataset.k = ico; }
    sb.className = cls;
    sb.title = tip;
    const z = t && t.zoom && Math.abs(t.zoom - 1) > 0.001;
    $('zoom-chip').hidden = !z;
    if (z) $('zoom-chip').textContent = Math.round(t.zoom * 100) + '%';
    const web = t && isWeb(t.url);
    const sh = $('shield-btn');
    sh.hidden = !web || PRIVATE && false;
    if (web) {
      const off = !S.adblock.on || S.adblock.allowed;
      sh.classList.toggle('off', off);
      const k = off ? 'shieldoff' : 'shield';
      if (sh.dataset.k !== k) { sh.innerHTML = icon(k, 16) + '<span class="count" hidden></span>'; sh.dataset.k = k; }
      const cnt = sh.querySelector('.count');
      cnt.hidden = off || !t.blocked;
      cnt.textContent = t.blocked > 99 ? '99+' : t.blocked || '';
      sh.title = off ? 'Ad blocker is off here' : `${t.blocked || 0} ads and trackers blocked`;
    }
    const star = $('star-btn');
    star.hidden = !t || isNewTab(t.url) || /^chrome-error/.test(t.url);
    star.classList.toggle('on', !!S.bookmarked);
    const sk = S.bookmarked ? 'star-fill' : 'star';
    if (star.dataset.k !== sk) { star.innerHTML = icon(sk, 17); star.dataset.k = sk; }
    star.title = S.bookmarked ? 'Remove bookmark' : 'Bookmark this page';
    // Claude
    const cl = S.claude;
    $('claude-pill').hidden = !cl;
    if (cl) $('claude-text').textContent = 'Claude: ' + (cl.text || 'working');
    $('claude-btn').hidden = PRIVATE;
    $('claude-btn').title = S.claudeConnected ? 'Ask Claude about this page' : 'Ask Claude (connect it to Fuzzy Atlas first)';
    // update
    $('update-btn').hidden = !S.update || updating;
    if (S.update && !updating) { $('update-btn').textContent = 'Update'; $('update-btn').title = `Update to Fuzzy Atlas ${S.update.version}`; }
    $('split-btn').hidden = !S.split;
    $('split-btn').title = 'Close split view';
    // downloads
    const d = S.downloads;
    const db = $('downloads-btn');
    db.hidden = !(d && (d.count > 0 || d.active > 0));
    db.classList.toggle('active', !!d && d.active > 0);
    if (d) db.querySelector('circle').style.strokeDashoffset = String(94.25 * (1 - Math.max(0.04, d.progress >= 0 ? d.progress : 0)));
    db.title = d && d.active ? `${d.active} download${d.active > 1 ? 's' : ''} in progress` : 'Downloads';
    // Google account
    const pb = $('profile-btn');
    pb.hidden = PRIVATE;
    const g = S.google;
    const pk = g && g.signedIn ? (g.avatar || 'letter:' + (g.name || g.email || 'G')[0]) : 'out';
    if (pb.dataset.k !== pk) {
      pb.dataset.k = pk;
      if (!g || !g.signedIn) { pb.innerHTML = icon('user', 18); pb.classList.add('signed-out'); pb.title = 'Sign in to Google'; }
      else {
        pb.classList.remove('signed-out');
        pb.innerHTML = g.avatar ? `<img src="${esc(g.avatar)}" alt="" referrerpolicy="no-referrer">` : `<span style="width:24px;height:24px;border-radius:50%;display:grid;place-items:center;background:var(--accent);color:#fff;font-weight:700;font-size:12px">${esc(pk.slice(7).toUpperCase())}</span>`;
        pb.title = `Google account${g.name ? `: ${g.name}` : ''}${g.email ? `\n${g.email}` : ''}`;
      }
    }
  }
  $('back').onclick = () => A.send('cmd', { name: 'back' });
  $('forward').onclick = () => A.send('cmd', { name: 'forward' });
  $('back').oncontextmenu = (e) => { e.preventDefault(); A.send('menu', { kind: 'back', at: at($('back')) }); };
  $('forward').oncontextmenu = (e) => { e.preventDefault(); A.send('menu', { kind: 'forward', at: at($('forward')) }); };
  $('reload').onclick = (e) => { const t = active(); A.send('cmd', { name: t && t.loading && !t.asleep ? 'stop' : e.shiftKey ? 'force-reload' : 'reload' }); };
  $('home').onclick = () => A.send('cmd', { name: 'home' });
  $('site-btn').onclick = () => { const t = active(); if (t && !isNewTab(t.url)) A.send('menu', { kind: 'site', at: at($('site-btn'), -4) }); else $('address').focus(); };
  $('zoom-chip').onclick = () => A.send('cmd', { name: 'zoom-reset' });
  $('shield-btn').onclick = () => A.send('menu', { kind: 'site', at: at($('shield-btn'), -180) });
  $('star-btn').onclick = () => A.send('cmd', { name: 'bookmark-page' });
  $('claude-btn').onclick = () => A.send('cmd', { name: 'ask-claude' });
  $('claude-stop').onclick = () => A.send('cmd', { name: 'stop-claude' });
  let updating = false;
  $('update-btn').onclick = () => { A.send('cmd', { name: 'install-update' }); };
  A.on('update-progress', (p) => { updating = p < 1; const b = $('update-btn'); b.hidden = false; b.textContent = p >= 1 ? 'Restarting…' : `Updating ${Math.round(p * 100)}%`; });
  $('split-btn').onclick = () => A.send('cmd', { name: 'close-split' });
  $('downloads-btn').onclick = () => A.send('downloads-popup');
  $('profile-btn').onclick = () => A.send('menu', { kind: 'profile', at: at($('profile-btn'), -200) });
  $('menu-btn').onclick = () => A.send('menu', { kind: 'main', at: at($('menu-btn'), -230) });
  const bounce = () => { const b = $('downloads-btn'); b.classList.remove('bounce'); void b.offsetWidth; b.classList.add('bounce'); };
  A.on('download-started', bounce);
  A.on('download-done', bounce);

  // ---------- address bar ----------
  const addr = $('address');
  const omni = { typed: '', items: [], sel: 0, open: false, seq: 0, dirty: false, remoteTimer: null, deleting: false, hideTimer: null };
  addr.addEventListener('focus', () => {
    $('omnibox').classList.add('focused');
    clearTimeout(omni.hideTimer);
    const t = active();
    if (!omni.dirty) addr.value = t && !isNewTab(t.url) ? (S.searchQuery || t.url) : '';
    setTimeout(() => { if (document.activeElement === addr) addr.select(); }, 0);
  });
  addr.addEventListener('blur', () => {
    $('omnibox').classList.remove('focused');
    omni.hideTimer = setTimeout(closeDropdown, 160);
    if (!omni.dirty) addr.value = S ? (S.searchQuery || displayUrl(active()?.url)) : '';
  });
  addr.addEventListener('beforeinput', (e) => { omni.deleting = /^delete/.test(e.inputType); });
  addr.addEventListener('input', () => {
    omni.dirty = true;
    const text = addr.value;
    omni.typed = text;
    if (!text.trim()) { closeDropdown(); return; }
    query(text);
  });

  async function query(text) {
    const seq = ++omni.seq;
    const r = await A.invoke('omnibox', { text });
    if (seq !== omni.seq || !r) return;
    omni.items = r.items;
    omni.sel = 0;
    const first = r.items[0];
    if (first && first.inline && !omni.deleting && first.inline.toLowerCase().startsWith(text.toLowerCase()) && addr.selectionStart === text.length) {
      addr.value = text + first.inline.slice(text.length);
      addr.setSelectionRange(text.length, addr.value.length);
    }
    showDropdown();
    clearTimeout(omni.remoteTimer);
    omni.remoteTimer = setTimeout(async () => {
      if (seq !== omni.seq) return;
      const list = await A.invoke('search-suggest', { text });
      if (seq !== omni.seq || !list || !list.length) return;
      const have = new Set(omni.items.filter((i) => i.type === 'search').map((i) => i.query.toLowerCase()));
      const extra = list.filter((q) => !have.has(q.toLowerCase())).map((q) => ({ type: 'search', query: q, title: q, suggested: true }));
      const keep = omni.items.slice(0, 1);
      const rest = omni.items.slice(1);
      const room = Math.max(0, 8 - omni.items.length);
      omni.items = [...keep, ...extra.slice(0, Math.max(2, Math.min(4, room))), ...rest].slice(0, 9);
      showDropdown();
    }, 90);
  }

  function rowFor(it) {
    switch (it.type) {
      case 'search': return { icon: 'search', title: it.query, sub: `${S.engine} Search` };
      case 'url': return { icon: 'globe', favicon: favicon(it.url), title: displayUrl(it.url) || it.url, sub: it.inline ? '' : 'Go to this address' };
      case 'history': return { icon: 'history', favicon: favicon(it.url), title: it.title || displayUrl(it.url), sub: displayUrl(it.url) };
      case 'bookmark': return { icon: 'star', favicon: favicon(it.url), title: it.title, sub: displayUrl(it.url), badge: 'Bookmark' };
      case 'tab': return { icon: 'tab', favicon: it.favicon, title: it.title, sub: displayUrl(it.url), action: 'Switch to tab' };
      case 'command': return { icon: 'command', title: it.title, sub: 'Fuzzy Atlas', action: 'Run' };
      case 'answer': return { icon: 'calc', title: it.title, sub: 'Calculator · Enter copies the answer' };
      default: return { icon: 'globe', title: it.title || '' };
    }
  }
  function showDropdown() {
    if (!omni.items.length || document.activeElement !== addr) { closeDropdown(); return; }
    omni.open = true;
    const r = $('omnibox').getBoundingClientRect();
    A.send('omnibox-show', { rect: { x: r.left, y: r.top, width: r.width, height: r.height }, items: omni.items.map(rowFor), sel: omni.sel, query: omni.typed, dark: body.classList.contains('dark') });
  }
  function closeDropdown() {
    if (!omni.open) return;
    omni.open = false;
    A.send('omnibox-hide');
  }
  function previewText(it) {
    if (!it) return omni.typed;
    if (it.type === 'search') return it.query;
    if (it.type === 'answer') return omni.typed;
    if (it.type === 'command') return it.title;
    return it.inline || displayUrl(it.url) || it.url;
  }
  function execute(it, mods = {}) {
    if (!it) return;
    const disposition = mods.shift ? 'new-window' : (mods.newTab ? 'new-tab' : 'current');
    closeDropdown();
    omni.dirty = false;
    if (it.type === 'tab') A.send('switch-tab', { id: it.tabId });
    else if (it.type === 'command') A.send('cmd', { name: it.cmd, arg: it.arg });
    else if (it.type === 'answer') { navigator.clipboard.writeText(String(it.copy || '')).catch(() => {}); addr.value = String(it.copy || ''); addr.select(); return; }
    else if (it.type === 'search') A.send('navigate', { text: it.url || ('?' + it.query), disposition });
    else A.send('navigate', { text: it.url, disposition });
    addr.blur();
  }
  A.on('omnibox-pick', ({ index, mods }) => execute(omni.items[index], mods || {}));
  A.on('overlay-closed', (kind) => { if (kind === 'omnibox') omni.open = false; });

  addr.addEventListener('keydown', (e) => {
    const mac = S && S.platform === 'darwin';
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (!omni.open || !omni.items.length) return;
      e.preventDefault();
      const n = omni.items.length;
      omni.sel = (omni.sel + (e.key === 'ArrowDown' ? 1 : -1) + n) % n;
      addr.value = omni.sel === 0 ? (omni.items[0].inline || omni.typed) : previewText(omni.items[omni.sel]);
      if (omni.sel === 0 && omni.items[0].inline) addr.setSelectionRange(omni.typed.length, addr.value.length);
      showDropdown();
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const newTab = mac ? e.metaKey : e.altKey;
      let text = addr.value.trim();
      if (!mac && e.ctrlKey && /^[\w-]+$/.test(text)) { A.send('navigate', { text: `https://www.${text}.com/`, disposition: 'current' }); closeDropdown(); omni.dirty = false; addr.blur(); return; }
      if (omni.open && omni.items[omni.sel]) {
        const it = omni.items[omni.sel];
        // the top suggestion follows whatever is typed now (the dropdown may be a moment behind)
        if (omni.sel === 0 && it.type !== 'tab' && it.type !== 'command' && it.type !== 'answer' && text && previewText(it).toLowerCase() !== text.toLowerCase() && (it.inline || '').toLowerCase() !== text.toLowerCase()) { execute({ type: 'url', url: text }, { newTab, shift: e.shiftKey }); return; }
        execute(it, { newTab, shift: e.shiftKey });
      } else if (text) execute({ type: 'url', url: text }, { newTab, shift: e.shiftKey });
    } else if (e.key === 'Escape') {
      e.preventDefault();
      if (omni.open) { closeDropdown(); addr.value = omni.typed; return; }
      omni.dirty = false;
      addr.value = S.searchQuery || displayUrl(active()?.url);
      A.send('focus-page');
    } else if (e.key === 'Tab' && !e.shiftKey && omni.open && addr.selectionEnd > addr.selectionStart && addr.selectionEnd === addr.value.length) {
      e.preventDefault();
      addr.setSelectionRange(addr.value.length, addr.value.length);
      omni.typed = addr.value;
      query(addr.value);
    }
  });
  addr.addEventListener('contextmenu', () => { /* default text menu */ });
  A.on('focus-address', ({ select } = {}) => {
    addr.focus();
    if (select !== false) setTimeout(() => addr.select(), 0);
  });

  // ---------- bookmarks bar ----------
  let bmKey = '';
  function renderBookmarks() {
    const bar = $('bookmarks-bar');
    const list = S.bookmarksBar;
    bar.hidden = !list;
    if (!list) return;
    const key = JSON.stringify(list);
    if (key === bmKey) return;
    bmKey = key;
    if (!list.length) {
      bar.innerHTML = `<span class="bm-empty">Bookmark pages with the ☆ in the address bar, or </span><button class="bm" data-cmd="import-chrome">${icon('upload', 14)}<span>import from Chrome</span></button>`;
      return;
    }
    bar.innerHTML = list.map((b) => b.type === 'folder'
      ? `<button class="bm" data-id="${esc(b.id)}" data-folder="1" title="${esc(b.title)}">${icon('folder', 14)}<span>${esc(b.title)}</span></button>`
      : `<button class="bm" data-id="${esc(b.id)}" title="${esc(b.title)}\n${esc(b.url)}"><img src="${esc(favicon(b.url))}" alt=""><span>${esc(b.title || host(b.url))}</span></button>`).join('')
      + `<button class="bm more" hidden title="More bookmarks">${icon('right', 14)}</button>`;
    requestAnimationFrame(fitBookmarks);
  }
  function fitBookmarks() {
    const bar = $('bookmarks-bar');
    const items = [...bar.querySelectorAll('.bm[data-id]')];
    const more = bar.querySelector('.more');
    if (!more) return;
    items.forEach((x) => { x.hidden = false; });
    more.hidden = true;
    const limit = bar.getBoundingClientRect().right - 40;
    let hidden = [];
    for (const x of items) if (x.getBoundingClientRect().right > limit) { x.hidden = true; hidden.push(x.dataset.id); }
    more.hidden = !hidden.length;
    more.dataset.ids = hidden.join(',');
  }
  new ResizeObserver(() => S && S.bookmarksBar && fitBookmarks()).observe($('bookmarks-bar'));
  $('bookmarks-bar').addEventListener('click', (e) => {
    const b = e.target.closest('.bm');
    if (!b) return;
    if (b.dataset.cmd) return A.send('cmd', { name: b.dataset.cmd });
    if (b.classList.contains('more')) return A.send('menu', { kind: 'bookmark-list', ids: b.dataset.ids.split(','), at: at(b) });
    if (b.dataset.folder) return A.send('menu', { kind: 'bookmark-folder', id: b.dataset.id, at: at(b) });
    const mod = S.platform === 'darwin' ? e.metaKey : e.ctrlKey;
    A.send('bookmark-open', { id: b.dataset.id, disposition: mod ? 'background-tab' : e.shiftKey ? 'new-window' : 'current' });
  });
  $('bookmarks-bar').addEventListener('auxclick', (e) => { const b = e.target.closest('.bm[data-id]'); if (b && e.button === 1 && !b.dataset.folder) A.send('bookmark-open', { id: b.dataset.id, disposition: 'background-tab' }); });
  $('bookmarks-bar').addEventListener('contextmenu', (e) => { const b = e.target.closest('.bm[data-id]'); if (!b) return; e.preventDefault(); A.send('menu', { kind: 'bookmark-item', id: b.dataset.id, at: { x: e.clientX, y: e.clientY } }); });

  // ---------- find in page ----------
  function renderFind() {
    const f = S.find;
    const was = !$('findbar').hidden;
    $('findbar').hidden = !f.open;
    if (!f.open) return;
    const input = $('find-input');
    if (!was && document.activeElement !== input) input.value = f.text || '';
    $('find-count').textContent = input.value ? `${f.active}/${f.total}` : '';
    input.classList.toggle('nomatch', !!input.value && f.total === 0);
  }
  A.on('focus-find', () => { $('findbar').hidden = false; const i = $('find-input'); i.focus(); i.select(); scheduleRects(); });
  $('find-input').addEventListener('input', () => A.send('find-text', { text: $('find-input').value }));
  $('find-input').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); A.send('find-next', { forward: !e.shiftKey }); }
    if (e.key === 'Escape') { e.preventDefault(); A.send('find-close'); }
  });
  $('find-prev').onclick = () => A.send('find-next', { forward: false });
  $('find-next').onclick = () => A.send('find-next', { forward: true });
  $('find-close').onclick = () => A.send('find-close');

  // ---------- sidebar ----------
  let railKey = '';
  let addMode = false;
  const COLORS = ['#7c5cff', '#0ea5e9', '#10b981', '#f59e0b', '#ef4444', '#ec4899', '#6366f1', '#14b8a6'];
  const letterColor = (s) => COLORS[[...s].reduce((a, c) => a + c.charCodeAt(0), 0) % COLORS.length];
  let notesLoaded = false, notesReady = false, notesTimer = null;
  function saveNotes() { clearTimeout(notesTimer); notesTimer = null; if (notesReady) A.send('notes-set', { text: $('notes').value }); }
  function renderSidebar() {
    const sb = S.sidebar;
    const show = sb.visible && !PRIVATE;
    $('rail').hidden = !show;
    body.classList.toggle('no-rail', !show);
    body.classList.toggle('panel-right', sb.side === 'right');
    if (!dragW) document.documentElement.style.setProperty('--panel-w', Math.round(sb.width || 420) + 'px');
    const key = JSON.stringify([sb.sites, sb.openId, S.google && S.google.unread]);
    if (key !== railKey) {
      railKey = key;
      $('rail-sites').innerHTML = sb.sites.map((s) => {
        const h = host(s.url);
        if (s.url === 'atlas://notes/') return `<button class="site${s.id === sb.openId ? ' open' : ''}" data-id="${esc(s.id)}" title="${esc(s.title)}"><span class="notes-ic">${icon('edit', 15)}</span></button>`;
        const img = s.icon || favicon(s.url, 64);
        const unread = /(^|\.)mail\.google\.com$/.test(h) && S.google && S.google.unread ? S.google.unread : s.badge;
        return `<button class="site${s.id === sb.openId ? ' open' : ''}" data-id="${esc(s.id)}" title="${esc(s.title)}">
          <img src="${esc(img)}" alt="" data-letter="${esc((s.title || h || '?')[0].toUpperCase())}" data-color="${letterColor(s.title || h)}">
          ${unread ? `<span class="badge">${unread > 99 ? '99+' : unread}</span>` : ''}
          ${s.audible ? '<span class="eq"><i></i><i></i><i></i></span>' : ''}
        </button>`;
      }).join('');
      $('rail-sites').querySelectorAll('img').forEach((im) => {
        im.onerror = () => { const sp = document.createElement('span'); sp.className = 'letter'; sp.textContent = im.dataset.letter; sp.style.background = im.dataset.color; im.replaceWith(sp); };
      });
    }
    const open = !!sb.openId && show;
    const notes = open && sb.panel && sb.panel.notes;
    $('panel').hidden = !(open || addMode) || !show;
    $('panel-resizer').hidden = !open || !show;
    $('panel-body').hidden = addMode || notes;
    $('notes').hidden = addMode || !notes;
    $('panel-back').hidden = $('panel-reload').hidden = $('panel-tab').hidden = !!notes;
    if (notes && !notesLoaded) { notesLoaded = true; notesReady = false; A.invoke('notes-get').then((t) => { if (document.activeElement !== $('notes')) $('notes').value = t || ''; notesReady = true; }); }
    if (!notes && notesLoaded) { if (notesTimer) saveNotes(); notesLoaded = false; }
    $('panel-add').hidden = !addMode;
    $('panel-head').style.visibility = addMode ? 'hidden' : '';
    if (open && sb.panel && sb.panel.notes) { $('panel-title').textContent = 'Notes'; $('panel-icon').removeAttribute('src'); $('panel-icon').hidden = true; }
    else $('panel-icon').hidden = false;
    if (open && sb.panel && !sb.panel.notes) {
      const site = sb.sites.find((s) => s.id === sb.openId);
      $('panel-title').textContent = sb.panel.title || site?.title || '';
      const ic = site?.icon || favicon(sb.panel.url || site?.url || '', 32);
      if ($('panel-icon').getAttribute('src') !== ic) $('panel-icon').src = ic;
      $('panel-back').disabled = !sb.panel.canGoBack;
    }
  }
  $('rail-sites').addEventListener('click', (e) => {
    const b = e.target.closest('.site');
    if (!b || railDrag?.moved) return;
    if (addMode) setAddMode(false);
    A.send('sidebar-open', { id: b.dataset.id });
  });
  $('rail-sites').addEventListener('contextmenu', (e) => {
    const b = e.target.closest('.site');
    if (!b) return;
    e.preventDefault();
    A.send('sidebar-menu', { id: b.dataset.id, at: { x: e.clientX, y: e.clientY } });
  });
  // drag sidebar icons to reorder
  let railDrag = null;
  $('rail-sites').addEventListener('pointerdown', (e) => {
    const b = e.target.closest('.site');
    if (!b || e.button !== 0) return;
    railDrag = { el: b, id: b.dataset.id, y0: e.clientY, moved: false, pointer: e.pointerId };
    b.setPointerCapture(e.pointerId);
  });
  $('rail-sites').addEventListener('pointermove', (e) => {
    if (!railDrag || e.pointerId !== railDrag.pointer) return;
    if (!railDrag.moved && Math.abs(e.clientY - railDrag.y0) < 6) return;
    railDrag.moved = true;
    railDrag.el.classList.add('dragging');
    const items = [...$('rail-sites').querySelectorAll('.site')];
    items.forEach((x) => x.classList.remove('drop-before'));
    const target = items.find((x) => x !== railDrag.el && e.clientY < x.getBoundingClientRect().top + x.offsetHeight / 2);
    if (target) target.classList.add('drop-before');
  });
  $('rail-sites').addEventListener('pointerup', (e) => {
    if (!railDrag || e.pointerId !== railDrag.pointer) return;
    const d = railDrag;
    const items = [...$('rail-sites').querySelectorAll('.site')].filter((x) => x !== d.el);
    items.forEach((x) => x.classList.remove('drop-before'));
    d.el.classList.remove('dragging');
    if (d.moved) {
      let index = items.findIndex((x) => e.clientY < x.getBoundingClientRect().top + x.offsetHeight / 2);
      if (index < 0) index = items.length;
      A.send('sidebar-move', { id: d.id, index });
    }
    setTimeout(() => { railDrag = null; }, 0);
  });
  $('rail-settings').onclick = () => A.send('cmd', { name: 'settings', arg: 'sidebar' });
  $('panel-back').onclick = () => A.send('sidebar-cmd', { id: S.sidebar.openId, cmd: 'back' });
  $('panel-reload').onclick = () => A.send('sidebar-cmd', { id: S.sidebar.openId, cmd: 'reload' });
  $('panel-tab').onclick = () => A.send('sidebar-cmd', { id: S.sidebar.openId, cmd: 'open-in-tab' });
  $('panel-close').onclick = () => A.send('sidebar-close');

  // quick notes (saved as you type)
  $('notes').addEventListener('input', () => { clearTimeout(notesTimer); notesTimer = setTimeout(saveNotes, 400); });
  $('notes').addEventListener('blur', saveNotes);
  window.addEventListener('beforeunload', () => { if (notesTimer) saveNotes(); });

  // add a site
  const POPULAR = [
    ['WhatsApp', 'https://web.whatsapp.com/'], ['Messenger', 'https://www.messenger.com/'], ['Telegram', 'https://web.telegram.org/a/'],
    ['Discord', 'https://discord.com/app'], ['Gmail', 'https://mail.google.com/mail/'], ['Calendar', 'https://calendar.google.com/'],
    ['YouTube Music', 'https://music.youtube.com/'], ['YouTube', 'https://www.youtube.com/'], ['Spotify', 'https://open.spotify.com/'],
    ['Claude', 'https://claude.ai/new'], ['ChatGPT', 'https://chatgpt.com/'], ['Google Keep', 'https://keep.google.com/'],
    ['Translate', 'https://translate.google.com/'], ['Maps', 'https://www.google.com/maps'], ['Notion', 'https://www.notion.so/'],
    ['X', 'https://x.com/'], ['Instagram', 'https://www.instagram.com/'], ['Reddit', 'https://www.reddit.com/'],
    ['Slack', 'https://app.slack.com/client'], ['Outlook', 'https://outlook.live.com/mail/'], ['Twitch', 'https://www.twitch.tv/'],
    ['Notes', 'atlas://notes/'],
  ];
  function setAddMode(on, url = '') {
    addMode = on;
    if (on) {
      if (S.sidebar.openId) A.send('sidebar-close');
      $('add-url').value = url || '';
      $('add-name').value = '';
      $('add-error').textContent = '';
      const have = new Set(S.sidebar.sites.map((s) => host(s.url)));
      const hasNotes = S.sidebar.sites.some((s) => s.url === 'atlas://notes/');
      $('add-suggest').innerHTML = POPULAR.map(([n, u]) => { const added = u.startsWith('atlas:') ? hasNotes : have.has(host(u)); return `<button class="sugg${added ? ' added' : ''}" data-url="${esc(u)}" data-name="${esc(n)}" title="${added ? 'Already in your sidebar' : 'Add ' + esc(n)}">${u.startsWith('atlas:') ? icon('edit', 16) : `<img src="${esc(favicon(u, 32))}" alt="">`}${esc(n)}</button>`; }).join('');
      $('add-suggest').querySelectorAll('img').forEach((im) => { im.onerror = () => im.remove(); });
      const t = active();
      $('add-current').hidden = !(t && isWeb(t.url));
      setTimeout(() => $('add-url').focus(), 30);
    }
    renderSidebar();
    scheduleRects();
  }
  async function addSite(url, title) {
    const r = await A.invoke('sidebar-add', { url, title });
    if (r && r.error) { $('add-error').textContent = r.error; return; }
    setAddMode(false);
  }
  $('rail-add').onclick = () => setAddMode(!addMode);
  $('add-cancel').onclick = () => setAddMode(false);
  $('add-form').onsubmit = (e) => { e.preventDefault(); addSite($('add-url').value, $('add-name').value); };
  $('add-current').onclick = () => { const t = active(); if (t) addSite(t.url, (t.title || '').slice(0, 40)); };
  $('add-suggest').addEventListener('click', (e) => { const b = e.target.closest('.sugg'); if (b && !b.classList.contains('added')) addSite(b.dataset.url, b.dataset.name); });
  $('add-url').addEventListener('keydown', (e) => { if (e.key === 'Escape') setAddMode(false); });
  A.on('sidebar-add', ({ url } = {}) => setAddMode(true, url || ''));

  // resize the panel
  let dragW = null;
  $('panel-resizer').addEventListener('pointerdown', (e) => {
    const p = $('panel').getBoundingClientRect();
    dragW = { right: body.classList.contains('panel-right'), left: p.left, rightEdge: p.right, pointer: e.pointerId };
    $('panel-resizer').setPointerCapture(e.pointerId);
    $('panel-resizer').classList.add('dragging');
  });
  $('panel-resizer').addEventListener('pointermove', (e) => {
    if (!dragW || e.pointerId !== dragW.pointer) return;
    const w = dragW.right ? dragW.rightEdge - e.clientX : e.clientX - dragW.left;
    const max = Math.min(1100, innerWidth - 360);
    dragW.width = Math.round(Math.max(280, Math.min(max, w)));
    document.documentElement.style.setProperty('--panel-w', dragW.width + 'px');
  });
  const endW = (e) => {
    if (!dragW || e.pointerId !== dragW.pointer) return;
    const width = dragW.width;
    dragW = null;
    $('panel-resizer').classList.remove('dragging');
    if (width) A.send('panel-width', { width });
  };
  $('panel-resizer').addEventListener('pointerup', endW);
  $('panel-resizer').addEventListener('pointercancel', endW);

  // ---------- page area ----------
  function renderContent() {
    const t = active();
    const ph = $('placeholder');
    if (t && t.crashed) {
      ph.hidden = false;
      if (ph.dataset.k !== 'crash') {
        ph.dataset.k = 'crash';
        ph.innerHTML = `<div>${icon('warn', 44)}<h2>This page stopped working</h2><p>It may have run out of memory, or the site had a problem.</p><button class="primary" id="ph-reload">Reload</button></div>`;
        $('ph-reload').onclick = () => A.send('cmd', { name: 'reload' });
      }
    } else { ph.hidden = true; ph.dataset.k = ''; }
    const claudeHere = !!S.claude && (S.claude.tabId === S.activeId || (S.split && (S.split.left === S.claude.tabId || S.split.right === S.claude.tabId)));
    $('content').classList.toggle('claude', claudeHere);
    const sh = $('split-handle');
    sh.hidden = !S.split;
    if (S.split) {
      const w = $('content').clientWidth;
      sh.style.left = Math.round((w - 8) * S.split.ratio) + 'px';
    }
  }
  let splitDrag = null;
  $('split-handle').addEventListener('pointerdown', (e) => { splitDrag = { pointer: e.pointerId }; $('split-handle').setPointerCapture(e.pointerId); });
  $('split-handle').addEventListener('pointermove', (e) => {
    if (!splitDrag || e.pointerId !== splitDrag.pointer) return;
    const r = $('content').getBoundingClientRect();
    const ratio = (e.clientX - r.left) / r.width;
    $('split-handle').style.left = Math.round((r.width - 8) * Math.min(0.85, Math.max(0.15, ratio))) + 'px';
    if (!splitDrag.raf) splitDrag.raf = requestAnimationFrame(() => { if (splitDrag) { splitDrag.raf = 0; A.send('split-ratio', { ratio }); } });
  });
  $('split-handle').addEventListener('pointerup', () => { splitDrag = null; });

  // ---------- tell the main process where pages go ----------
  let rectsKey = '';
  let rectsQueued = false;
  function rectOf(el) { const r = el.getBoundingClientRect(); return { x: r.left, y: r.top, width: r.width, height: r.height }; }
  function sendRects() {
    rectsQueued = false;
    if (!S) return;
    const c = rectOf($('content'));
    const inset = parseFloat(getComputedStyle($('content')).getPropertyValue('--inset')) || 0;
    const content = { x: c.x + inset, y: c.y + inset, width: Math.max(0, c.width - inset * 2), height: Math.max(0, c.height - inset * 2) };
    const panelShown = !$('panel').hidden && !addMode && !$('panel-body').hidden;
    const msg = {
      content,
      panel: panelShown ? rectOf($('panel-body')) : null,
      omnibox: rectOf($('omnibox')),
      downloadsBtn: $('downloads-btn').hidden ? null : rectOf($('downloads-btn')),
    };
    const key = JSON.stringify(msg);
    if (key === rectsKey) return;
    rectsKey = key;
    A.send('rects', msg);
  }
  function scheduleRects() { if (!rectsQueued) { rectsQueued = true; requestAnimationFrame(sendRects); } }
  const ro = new ResizeObserver(scheduleRects);
  ['content', 'panel-body', 'omnibox', 'top', 'main'].forEach((id) => ro.observe($(id)));
  addEventListener('resize', scheduleRects);

  A.send('ready');
})();
