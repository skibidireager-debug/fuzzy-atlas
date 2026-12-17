// Menus: the Mac menu bar, the right-click menus and the drop-down menus in the toolbar.
const { app, Menu, clipboard, shell } = require('electron');
const { S, settings, updateSettings } = require('./state');
const { run } = require('./commands');
const { acceleratorFor } = require('./shortcuts');
const { isNewTab, isWeb, hostOf, originOf, searchUrl, engineOf, NEWTAB } = require('./urls');
const bookmarks = require('./bookmarks');
const isMac = process.platform === 'darwin';

const item = (label, cmd, arg, extra = {}) => ({ label, accelerator: acceleratorFor(cmd, arg ?? null), registerAccelerator: isMac, click: (_m, bw) => run(cmd, windowFor(bw), arg), ...extra });
function windowFor(bw) {
  if (bw) for (const w of S.windows) if (w.win === bw) return w;
  return require('./state').activeWindow();
}

function appMenu() {
  const recent = require('./sessionstore').recentlyClosed().slice(0, 10);
  const template = [
    ...(isMac ? [{ label: 'Fuzzy Atlas', submenu: [
      { role: 'about' },
      { type: 'separator' },
      item('Settings…', 'settings'),
      { label: 'Make Fuzzy Atlas Your Default Browser', click: () => run('make-default') },
      { label: 'Check for Updates…', click: () => run('check-updates') },
      { type: 'separator' },
      { role: 'services' },
      { type: 'separator' },
      { role: 'hide' }, { role: 'hideOthers' }, { role: 'unhide' },
      { type: 'separator' },
      { role: 'quit' },
    ] }] : []),
    { label: 'File', submenu: [
      item('New Tab', 'new-tab'), item('New Window', 'new-window'), item('New Private Window', 'new-private-window'),
      item('Reopen Closed Tab', 'reopen-closed-tab'),
      item('Open Location…', 'focus-address'),
      { type: 'separator' },
      item('Close Tab', 'close-tab'), item('Close Window', 'close-window'),
      { type: 'separator' },
      item('Take Screenshot', 'screenshot'), item('Print…', 'print'),
      ...(!isMac ? [{ type: 'separator' }, item('Settings', 'settings'), { type: 'separator' }, { label: 'Exit', click: () => app.quit() }] : []),
    ] },
    { label: 'Edit', submenu: [
      { role: 'undo' }, { role: 'redo' }, { type: 'separator' },
      { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'pasteAndMatchStyle' }, { role: 'delete' }, { role: 'selectAll' },
      { type: 'separator' },
      item('Find…', 'find'), item('Find Next', 'find-next'), item('Find Previous', 'find-prev'),
      ...(isMac ? [{ type: 'separator' }, { label: 'Speech', submenu: [{ role: 'startSpeaking' }, { role: 'stopSpeaking' }] }] : []),
    ] },
    { label: 'View', submenu: [
      { label: 'Always Show Bookmarks Bar', type: 'checkbox', checked: !!settings().showBookmarksBar, accelerator: acceleratorFor('toggle-bookmarks-bar'), registerAccelerator: isMac, click: () => run('toggle-bookmarks-bar') },
      { label: 'Show Sidebar', type: 'checkbox', checked: settings().sidebarVisible !== false, click: () => run('toggle-sidebar') },
      { type: 'separator' },
      item('Reload This Page', 'reload'), item('Force Reload This Page', 'force-reload'),
      { type: 'separator' },
      item('Actual Size', 'zoom-reset'), item('Zoom In', 'zoom-in'), item('Zoom Out', 'zoom-out'),
      { type: 'separator' },
      item('Split View', 'split-view'),
      item('Enter Full Screen', 'fullscreen'),
      { type: 'separator' },
      { label: 'Developer', submenu: [item('Developer Tools', 'devtools'), item('View Source', 'view-source')] },
    ] },
    { label: 'History', submenu: [
      item('Back', 'back'), item('Forward', 'forward'), item('Home', 'home'),
      { type: 'separator' },
      item('Show All History', 'history'),
      item('Clear Browsing Data…', 'clear-data'),
      { type: 'separator' },
      { label: 'Recently Closed', enabled: false },
      ...(recent.length ? recent.map((t) => ({ label: (t.title || t.url).slice(0, 60), click: () => { const w = require('./state').activeWindow() || new (require('./window').AtlasWindow)(); w.newTab(t.url, { nav: t.nav, title: t.title }); const list = S.session.data.closed; const i = list.indexOf(t); if (i >= 0) { list.splice(i, 1); S.session.save(); } } })) : [{ label: 'Nothing yet', enabled: false }]),
    ] },
    { label: 'Bookmarks', submenu: [
      item('Bookmark This Tab…', 'bookmark-page'), item('Bookmark All Tabs…', 'bookmark-all'),
      item('Bookmark Manager', 'bookmarks'),
      { label: 'Import Bookmarks from Chrome…', click: () => run('import-chrome') },
      { type: 'separator' },
      ...bookmarkItems(S.bookmarks.data.bar, 0),
    ] },
    { label: 'Tab', submenu: [
      item('Select Next Tab', 'next-tab'), item('Select Previous Tab', 'prev-tab'),
      { type: 'separator' },
      item('Duplicate Tab', 'duplicate-tab'), item('Pin Tab', 'pin-tab'), item('Mute Tab', 'mute-tab'),
      item('Move Tab to New Window', 'move-tab-new-window'),
      { type: 'separator' },
      item('Picture in Picture', 'pip'), item('Translate Page', 'translate'),
    ] },
    { label: 'Claude', submenu: [
      item('Ask Claude About This Page', 'ask-claude'),
      item(settings().claudeConnectedAt ? 'Claude Is Connected ✓' : 'Connect Fuzzy Atlas to Claude…', 'connect-claude'),
      item('Stop Claude', 'stop-claude'),
    ] },
    { role: 'windowMenu', submenu: [
      { role: 'minimize' }, { role: 'zoom' },
      { type: 'separator' },
      item('Downloads', 'downloads'),
      ...(isMac ? [{ type: 'separator' }, { role: 'front' }] : []),
    ] },
    { role: 'help', submenu: [
      { label: 'Fuzzy Atlas Help', click: () => run('help') },
      { label: 'Keyboard Shortcuts', click: () => run('settings', null, 'shortcuts') },
    ] },
  ];
  return Menu.buildFromTemplate(template);
}

function bookmarkItems(list, depth) {
  if (!list?.length) return [{ label: 'No bookmarks yet', enabled: false }];
  return list.slice(0, 60).map((b) => b.type === 'folder'
    ? { label: b.title, submenu: depth > 4 ? [] : bookmarkItems(b.children || [], depth + 1) }
    : { label: (b.title || b.url).slice(0, 60), click: (_m, bw, ev) => openBookmark(windowFor(bw), b.url, ev) });
}
function openBookmark(w, url, ev) {
  if (!w) { new (require('./window').AtlasWindow)({ url }); return; }
  const mod = !!(ev && (ev.metaKey || ev.ctrlKey));
  w.navigate(url, { disposition: mod ? 'background-tab' : 'current', typed: false });
}

let rebuildTimer = null;
function refreshAppMenu() {
  clearTimeout(rebuildTimer);
  rebuildTimer = setTimeout(() => Menu.setApplicationMenu(appMenu()), 50);
}

// ---------------- right-click on a web page ----------------
function pageMenu(win, wc, p, popupWindow = null) {
  const items = [];
  const st = settings();
  const sel = (p.selectionText || '').trim();
  const W = () => (win && !win.closed ? win : require('./state').activeWindow());
  if (p.misspelledWord) {
    for (const s of (p.dictionarySuggestions || []).slice(0, 5)) items.push({ label: s, click: () => wc.replaceMisspelling(s) });
    if (!p.dictionarySuggestions?.length) items.push({ label: 'No suggestions', enabled: false });
    items.push({ label: 'Add to Dictionary', click: () => wc.session.addWordToSpellCheckerDictionary(p.misspelledWord) }, { type: 'separator' });
  }
  if (p.linkURL && !/^javascript:/i.test(p.linkURL)) {
    const link = p.linkURL;
    items.push(
      { label: 'Open Link in New Tab', click: () => W()?.newTab(link, { active: false, openerId: W()?.tabs.find((t) => t.wc === wc)?.id }) },
      { label: 'Open Link in New Window', click: () => new (require('./window').AtlasWindow)({ url: link, isPrivate: !!W()?.isPrivate }) },
      { label: 'Open Link in Private Window', click: () => new (require('./window').AtlasWindow)({ url: link, isPrivate: true }) },
      { label: 'Open Link in Sidebar', visible: isWeb(link) && !W()?.isPrivate, click: () => addToSidebar(W(), link, p.linkText) },
      { type: 'separator' },
      { label: 'Copy Link Address', click: () => clipboard.writeText(link) },
      { label: 'Save Link As…', click: () => wc.downloadURL(link) },
      { type: 'separator' },
    );
  }
  if (p.mediaType === 'image' && p.srcURL) {
    items.push(
      { label: 'Open Image in New Tab', click: () => W()?.newTab(p.srcURL, { active: false }) },
      { label: 'Save Image As…', click: () => wc.downloadURL(p.srcURL) },
      { label: 'Copy Image', click: () => wc.copyImageAt(p.x, p.y) },
      { label: 'Copy Image Address', click: () => clipboard.writeText(p.srcURL) },
      { type: 'separator' },
    );
  }
  if (p.mediaType === 'video') items.push({ label: 'Picture in Picture', click: () => run('pip', W()) }, { type: 'separator' });
  if (p.isEditable) {
    const f = p.editFlags || {};
    items.push({ role: 'undo', enabled: f.canUndo }, { role: 'redo', enabled: f.canRedo }, { type: 'separator' },
      { role: 'cut', enabled: f.canCut }, { role: 'copy', enabled: f.canCopy }, { role: 'paste', enabled: f.canPaste },
      { role: 'pasteAndMatchStyle', enabled: f.canPaste }, { role: 'selectAll' }, { type: 'separator' });
  } else if (sel) {
    items.push({ role: 'copy' });
  }
  if (sel) {
    const short = sel.length > 28 ? sel.slice(0, 28) + '…' : sel;
    items.push({ label: `Search ${engineOf(st).name} for “${short}”`, click: () => W()?.newTab(searchUrl(sel, st), { openerId: W()?.tabs.find((t) => t.wc === wc)?.id }) });
    if (!W()?.isPrivate) items.push({ label: `Ask Claude about “${short}”`, click: () => require('./claude').ask(W(), { selection: sel, url: wc.getURL(), title: wc.getTitle() }) });
    items.push({ type: 'separator' });
  }
  if (!p.linkURL && !p.isEditable && !sel && p.mediaType === 'none') {
    const nh = wc.navigationHistory;
    items.push(
      { label: 'Back', enabled: nh.canGoBack(), click: () => nh.goBack() },
      { label: 'Forward', enabled: nh.canGoForward(), click: () => nh.goForward() },
      { label: 'Reload', click: () => wc.reload() },
      { type: 'separator' },
    );
    if (!popupWindow && isWeb(wc.getURL())) {
      items.push(
        { label: 'Add This Site to the Sidebar', visible: !W()?.isPrivate, click: () => addToSidebar(W(), wc.getURL(), wc.getTitle()) },
        { label: 'Translate Page', click: () => run('translate', W()) },
        { label: 'Take Screenshot', click: () => run('screenshot', W()) },
        { label: 'Print…', click: () => wc.print({}, () => {}) },
        { type: 'separator' },
        { label: 'View Page Source', click: () => W()?.newTab('view-source:' + wc.getURL()) },
      );
    }
  }
  items.push({ label: 'Inspect', click: () => wc.inspectElement(p.x, p.y) });
  const clean = items.filter((x, i, a) => !(x.type === 'separator' && (i === 0 || a[i - 1].type === 'separator')));
  if (clean[clean.length - 1]?.type === 'separator') clean.pop();
  Menu.buildFromTemplate(clean).popup({ window: popupWindow || W()?.win });
}

function addToSidebar(win, url, title) {
  const r = require('./sidebar').add(url, (title || '').slice(0, 40));
  if (r.error) { win?.send('toast', { text: r.error, kind: 'warn' }); return; }
  if (!settings().sidebarVisible) updateSettings({ sidebarVisible: true });
  win?.panels.open(r.site.id);
  win?.send('toast', { text: `${r.site.title} is in your sidebar now.` });
}

// ---------------- menus from the toolbar and tab strip ----------------
function popup(win, template, at) {
  Menu.buildFromTemplate(template).popup({ window: win.win, ...(at ? { x: Math.round(at.x), y: Math.round(at.y) } : {}) });
}

function tabMenu(win, id, at) {
  const t = win.tab(id);
  if (!t) return;
  const others = win.tabs.filter((x) => x !== t && !x.pinned).length;
  const right = win.tabs.slice(win.tabs.indexOf(t) + 1).length;
  const inSplit = win.splitShown() && (win.split.left === id || win.split.right === id);
  popup(win, [
    { label: 'New Tab to the Right', click: () => win.newTab(NEWTAB, { index: win.tabs.indexOf(t) + 1 }) },
    { type: 'separator' },
    { label: 'Reload', click: () => { if (t.wc) t.wc.reload(); else win.activate(t.id); } },
    { label: 'Duplicate', click: () => win.duplicate(id) },
    { label: t.pinned ? 'Unpin' : 'Pin', click: () => win.setPinned(id, !t.pinned) },
    { label: t.muted ? 'Unmute Site' : 'Mute Site', click: () => win.setMuted(id) },
    { type: 'separator' },
    inSplit ? { label: 'Close Split View', click: () => win.closeSplit() }
      : { label: 'Show Side by Side with Current Tab', enabled: id !== win.activeId, click: () => { const a = win.active(); win.split = { left: a.id, right: t.id, ratio: 0.5 }; if (t.discarded) t.ensure(); win.activate(t.id); } },
    { label: 'Move to New Window', enabled: win.tabs.length > 1 && !win.isPrivate, click: () => win.moveToWindow(id) },
    ...(isWeb(t.url) && !win.isPrivate ? [{ label: 'Add Site to Sidebar', click: () => addToSidebar(win, t.url, t.title) }] : []),
    { label: bookmarks.findByUrl(t.url) ? 'Remove Bookmark' : 'Bookmark Tab', enabled: !isNewTab(t.url), click: () => { bookmarks.toggle(t.url, t.title); win.changed(); } },
    { type: 'separator' },
    { label: 'Close Tab', click: () => win.closeTab(id) },
    { label: 'Close Other Tabs', enabled: others > 0, click: () => run('close-other-tabs', win, id) },
    { label: 'Close Tabs to the Right', enabled: right > 0, click: () => run('close-tabs-right', win, id) },
    { type: 'separator' },
    item('Reopen Closed Tab', 'reopen-closed-tab'),
  ], at);
}

function historyMenu(win, dir, at) {
  const wc = win.active()?.wc;
  if (!wc) return;
  const nh = wc.navigationHistory;
  const entries = nh.getAllEntries();
  const cur = nh.getActiveIndex();
  const idxs = dir < 0 ? [...Array(cur).keys()].reverse() : [...Array(entries.length - cur - 1).keys()].map((i) => cur + 1 + i);
  const list = idxs.slice(0, 14).map((i) => ({ label: (entries[i].title || entries[i].url).slice(0, 70), click: () => nh.goToIndex(i) }));
  if (!list.length) return;
  popup(win, [...list, { type: 'separator' }, { label: 'Show Full History', click: () => run('history', win) }], at);
}

function siteMenu(win, at) {
  const t = win.active();
  if (!t) return;
  const url = t.url;
  const origin = originOf(url);
  const host = hostOf(url);
  const perms = require('./permissions');
  const secure = url.startsWith('https:');
  const items = [];
  if (isWeb(url)) {
    items.push({ label: secure ? '🔒  Connection is secure' : '⚠️  Connection is not secure', enabled: false });
    items.push({ label: secure ? 'Your information is private when sent to this site.' : 'Don\'t enter passwords or card details on this site.', enabled: false });
    items.push({ type: 'separator' });
    for (const p of perms.listFor(origin, win.session).filter((x) => ['camera', 'microphone', 'geolocation', 'notifications', 'clipboard-read'].includes(x.key))) {
      items.push({ label: `${p.label}`, submenu: ['ask', 'allow', 'block'].map((d) => ({
        label: d === 'ask' ? 'Ask (default)' : d === 'allow' ? 'Allow' : 'Block', type: 'radio', checked: p.decision === d,
        click: () => { perms.set(win.session, origin, p.key, d === 'ask' ? null : d); },
      })) });
    }
    const adOn = settings().adblock !== false;
    const allowed = (settings().adblockAllow || []).includes(host);
    items.push({ label: 'Block Ads on This Site', type: 'checkbox', enabled: adOn, checked: adOn && !allowed, click: () => run('adblock-toggle-site', win) });
    items.push({ type: 'separator' });
    items.push({ label: 'Clear Cookies and Site Data…', click: async () => {
      await win.session.clearStorageData({ origin });
      win.send('toast', { text: `Cleared data for ${host}.` });
      t.wc?.reload();
    } });
  }
  items.push({ label: 'Site Settings', click: () => run('settings', win, 'privacy') });
  popup(win, items, at);
}

function mainMenu(win, at) {
  const zoom = Math.round((win.active()?.wc?.getZoomFactor() || 1) * 100);
  const recent = require('./sessionstore').recentlyClosed().slice(0, 8);
  popup(win, [
    ...(S.update ? [{ label: `⬆  Update to Fuzzy Atlas ${S.update.version}`, click: () => run('install-update', win) }, { type: 'separator' }] : []),
    item('New Tab', 'new-tab'), item('New Window', 'new-window'), item('New Private Window', 'new-private-window'),
    { type: 'separator' },
    { label: 'History', submenu: [item('Show All History', 'history'), { type: 'separator' }, { label: 'Recently Closed', enabled: false },
      ...(recent.length ? recent.map((r) => ({ label: (r.title || r.url).slice(0, 60), click: () => { win.newTab(r.url, { nav: r.nav, title: r.title }); const list = S.session.data.closed; const i = list.indexOf(r); if (i >= 0) { list.splice(i, 1); S.session.save(); } } })) : [{ label: 'Nothing yet', enabled: false }])] },
    item('Downloads', 'downloads'),
    { label: 'Bookmarks', submenu: [item('Bookmark This Tab', 'bookmark-page'), item('Bookmark All Tabs', 'bookmark-all'),
      { label: 'Show Bookmarks Bar', type: 'checkbox', checked: !!settings().showBookmarksBar, click: () => run('toggle-bookmarks-bar') },
      item('Bookmark Manager', 'bookmarks'), { label: 'Import from Chrome…', click: () => run('import-chrome', win) }] },
    { type: 'separator' },
    { label: `Zoom  ${zoom}%`, submenu: [item('Zoom In', 'zoom-in'), item('Zoom Out', 'zoom-out'), item('Actual Size', 'zoom-reset')] },
    item('Print…', 'print'), item('Find…', 'find'),
    { label: 'More Tools', submenu: [
      item('Take Screenshot', 'screenshot'), { label: 'Full-Page Screenshot', click: () => run('screenshot-full', win) },
      item('Picture in Picture', 'pip'), item('Translate Page', 'translate'), item('Split View', 'split-view'),
      { type: 'separator' }, item('Clear Browsing Data…', 'clear-data'), { type: 'separator' },
      item('Developer Tools', 'devtools'), item('View Source', 'view-source'),
    ] },
    { type: 'separator' },
    ...(win.isPrivate ? [] : [item('Ask Claude About This Page', 'ask-claude'), ...(settings().claudeConnectedAt ? [] : [item('Connect to Claude…', 'connect-claude')]), { type: 'separator' }]),
    item('Settings', 'settings'),
    { label: 'Help', click: () => run('help', win) },
    ...(!isMac ? [{ type: 'separator' }, { label: 'Exit', click: () => app.quit() }] : []),
  ], at);
}

function profileMenu(win, at) {
  const g = S.google;
  const open = (url) => win.navigate(url, { disposition: isNewTab(win.active()?.url) ? 'current' : 'new-tab', typed: false });
  if (!g.signedIn) {
    popup(win, [
      { label: 'Sign in to Google', click: () => run('google-signin', win) },
      { label: 'Your Gmail, YouTube and Drive stay signed in, like in Chrome.', enabled: false },
    ], at);
    return;
  }
  popup(win, [
    { label: g.name || 'Google account', enabled: false },
    ...(g.email ? [{ label: g.email, enabled: false }] : []),
    { type: 'separator' },
    { label: `Gmail${g.unread ? `  (${g.unread} unread)` : ''}`, click: () => open('https://mail.google.com/') },
    { label: 'Google Drive', click: () => open('https://drive.google.com/') },
    { label: 'YouTube', click: () => open('https://www.youtube.com/') },
    { label: 'Calendar', click: () => open('https://calendar.google.com/') },
    { label: 'Photos', click: () => open('https://photos.google.com/') },
    { label: 'Maps', click: () => open('https://maps.google.com/') },
    { type: 'separator' },
    { label: 'Manage Your Google Account', click: () => open('https://myaccount.google.com/') },
    { label: 'Saved Passwords (Google Password Manager)', click: () => open('https://passwords.google.com/') },
    { label: 'Sign Out of Google…', click: () => run('google-signout', win) },
  ], at);
}

function bookmarkFolderMenu(win, id, at) {
  const f = bookmarks.locate(id);
  if (!f || f.item.type !== 'folder') return;
  const build = (list, depth) => list.length ? list.slice(0, 80).map((b) => b.type === 'folder'
    ? { label: b.title, submenu: depth > 5 ? [] : build(b.children || [], depth + 1) }
    : { label: (b.title || b.url).slice(0, 60), click: () => win.navigate(b.url, { typed: false }) }) : [{ label: '(empty)', enabled: false }];
  popup(win, [...build(f.item.children || [], 0), { type: 'separator' }, { label: 'Open All in New Tabs', click: () => {
    const urls = []; const walk = (l) => l.forEach((b) => (b.type === 'folder' ? walk(b.children || []) : urls.push(b.url)));
    walk(f.item.children || []); urls.slice(0, 30).forEach((u, i) => win.newTab(u, { active: i === 0 }));
  } }], at);
}

function bookmarkListMenu(win, ids, at) {
  const items = ids.map((id) => bookmarks.locate(String(id))?.item).filter(Boolean);
  if (!items.length) return;
  popup(win, items.slice(0, 80).map((b) => b.type === 'folder'
    ? { label: b.title, submenu: bookmarkItems(b.children || [], 1) }
    : { label: (b.title || b.url).slice(0, 60), click: () => win.navigate(b.url, { typed: false }) }), at);
}

function bookmarkItemMenu(win, id, at) {
  const f = bookmarks.locate(id);
  if (!f) return;
  const b = f.item;
  popup(win, [
    ...(b.type === 'url' ? [
      { label: 'Open in New Tab', click: () => win.newTab(b.url, { active: false }) },
      { label: 'Open in New Window', click: () => new (require('./window').AtlasWindow)({ url: b.url }) },
      { label: 'Open in Private Window', click: () => new (require('./window').AtlasWindow)({ url: b.url, isPrivate: true }) },
      { type: 'separator' },
      { label: 'Copy Link', click: () => clipboard.writeText(b.url) },
    ] : []),
    { label: 'Rename…', click: async () => { const v = await win.prompt({ title: 'Rename bookmark', value: b.title }); if (v && v.trim()) bookmarks.update(b.id, { title: v.trim() }); } },
    ...(b.type === 'url' ? [{ label: 'Edit Address…', click: async () => { const v = await win.prompt({ title: 'Bookmark address', value: b.url }); if (v && v.trim()) bookmarks.update(b.id, { url: v.trim() }); } }] : []),
    { label: 'Delete', click: () => { bookmarks.remove(b.id); } },
    { type: 'separator' },
    item('Bookmark Manager', 'bookmarks'),
  ], at);
}

function sidebarSiteMenu(win, id, at) {
  const sidebar = require('./sidebar');
  const s = sidebar.get(id);
  if (!s) return;
  const loaded = win.panels.views.has(id);
  const idx = sidebar.list().indexOf(s);
  const notes = sidebar.isNotes(s);
  popup(win, notes ? [
    { label: win.panels.openId === id ? 'Close Notes' : 'Open Notes', click: () => win.panels.toggle(id) },
    { type: 'separator' },
    { label: 'Move Up', enabled: idx > 0, click: () => sidebar.move(id, idx - 1) },
    { label: 'Move Down', enabled: idx < sidebar.list().length - 1, click: () => sidebar.move(id, idx + 1) },
    { type: 'separator' },
    { label: 'Remove from Sidebar (keeps your notes)', click: () => { if (win.panels.openId === id) win.panels.close(); sidebar.remove(id); } },
  ] : [
    { label: win.panels.openId === id ? 'Close Panel' : 'Open Panel', click: () => win.panels.toggle(id) },
    { label: 'Open in a Tab', click: () => { const p = win.panels.get(id); const pwc = p && p.view.webContents; win.newTab(pwc && !pwc.isDestroyed() ? pwc.getURL() : s.url); win.panels.close(); } },
    { label: 'Reload', enabled: loaded, click: () => win.panels.command(id, 'reload') },
    { label: 'Mobile View', type: 'checkbox', checked: !!s.mobile, click: () => win.panels.command(id, 'mobile') },
    { type: 'separator' },
    { label: 'Rename…', click: async () => { const v = await win.prompt({ title: 'Rename', value: s.title }); if (v && v.trim()) sidebar.update(id, { title: v.trim() }); } },
    { label: 'Change Address…', click: async () => { const v = await win.prompt({ title: 'Web address', value: s.url }); if (v && v.trim() && sidebar.update(id, { url: v.trim() })) { win.panels.unload(id); } } },
    { label: 'Move Up', enabled: idx > 0, click: () => sidebar.move(id, idx - 1) },
    { label: 'Move Down', enabled: idx < sidebar.list().length - 1, click: () => sidebar.move(id, idx + 1) },
    { label: 'Unload (Free Memory)', enabled: loaded, click: () => win.panels.unload(id) },
    { type: 'separator' },
    { label: 'Remove from Sidebar', click: () => { win.panels.unload(id); sidebar.remove(id); } },
  ], at);
}

module.exports = { appMenu, refreshAppMenu, pageMenu, tabMenu, historyMenu, siteMenu, mainMenu, profileMenu, bookmarkFolderMenu, bookmarkListMenu, bookmarkItemMenu, sidebarSiteMenu, addToSidebar };
