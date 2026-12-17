// Every action in the browser has a name, so menus, keyboard shortcuts, buttons and the address bar
// all do exactly the same thing.
const { app, clipboard, nativeImage, shell, dialog, nativeTheme } = require('electron');
const path = require('path');
const fs = require('fs');
const { S, settings, updateSettings, activeWindow } = require('./state');
const { NEWTAB, isNewTab, isWeb, hostOf, displayUrl } = require('./urls');

function W() { return require('./window').AtlasWindow; }
function openInternal(win, page) {
  const url = `atlas://${page}/`;
  if (!win) { win = new (W())({ url }); return; }
  const existing = win.tabs.find((t) => t.url.startsWith(url));
  if (existing) win.activate(existing.id);
  else if (win.active() && isNewTab(win.active().url)) win.active().load(url);
  else win.newTab(url);
}

async function screenshot(win, full = false) {
  const tab = win?.active();
  const wc = tab?.wc;
  if (!wc) return;
  let img;
  try {
    if (full) {
      const dbg = wc.debugger;
      const mine = !dbg.isAttached();
      if (mine) dbg.attach('1.3');
      try {
        const m = await dbg.sendCommand('Page.getLayoutMetrics');
        const size = m.cssContentSize || m.contentSize;
        const width = Math.ceil(size.width), height = Math.min(Math.ceil(size.height), 16000);
        const r = await dbg.sendCommand('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, clip: { x: 0, y: 0, width, height, scale: 1 } });
        img = nativeImage.createFromBuffer(Buffer.from(r.data, 'base64'));
      } finally { if (mine) try { dbg.detach(); } catch {} }
    } else img = await wc.capturePage();
  } catch (e) { win.send('toast', { text: 'Couldn\'t take a screenshot of this page.', kind: 'warn' }); return; }
  clipboard.writeImage(img);
  const stamp = new Date().toISOString().slice(0, 19).replace('T', ' at ').replace(/:/g, '.');
  const dir = app.getPath('downloads');
  const file = path.join(dir, `Screenshot ${hostOf(tab.url) || 'page'} ${stamp}.png`);
  try { fs.writeFileSync(file, img.toPNG()); } catch {}
  win.send('toast', { text: 'Screenshot copied and saved to Downloads.', action: { label: 'Show', cmd: 'show-file', arg: file } });
}

async function popOutVideo(win) {
  const wc = win?.active()?.wc;
  if (!wc) return;
  const js = `(async () => {
    if (document.pictureInPictureElement) { await document.exitPictureInPicture(); return 'closed'; }
    const vids = [...document.querySelectorAll('video')].filter((v) => v.readyState > 0 && v.offsetWidth > 0);
    if (!vids.length) return 'none';
    const v = vids.find((x) => !x.paused) || vids.sort((a, b) => b.offsetWidth * b.offsetHeight - a.offsetWidth * a.offsetHeight)[0];
    v.disablePictureInPicture = false; v.removeAttribute('disablepictureinpicture');
    await v.requestPictureInPicture(); return 'ok';
  })().catch((e) => 'error')`;
  let last = 'none';
  for (const f of [wc.mainFrame, ...wc.mainFrame.framesInSubtree.filter((x) => x !== wc.mainFrame)]) {
    try { last = await f.executeJavaScript(js, true); } catch { continue; }
    if (last === 'ok' || last === 'closed') return;
  }
  win.send('toast', { text: last === 'none' ? 'There\'s no video on this page to pop out.' : 'This video can\'t be popped out.', kind: 'warn' });
}

function translate(win) {
  const tab = win?.active();
  if (!tab || !isWeb(tab.url)) return;
  const lang = (app.getLocale() || 'en').split('-')[0];
  if (/\.translate\.goog\//.test(tab.url)) { win.back(); return; }
  tab.load(`https://translate.google.com/translate?sl=auto&tl=${lang}&hl=${lang}&u=${encodeURIComponent(tab.url)}`);
}

async function clearData(win) {
  openInternal(win, 'settings');
  setTimeout(() => win?.active()?.wc?.send('page-event', { type: 'open-clear-data' }), 600);
}

const C = {
  'new-tab': (w) => { if (!w) return new (W())(); w.newTab(NEWTAB); },
  'new-window': () => new (W())(),
  'new-private-window': () => new (W())({ isPrivate: true }),
  'close-tab': (w) => { const t = w?.active(); if (t) w.closeTab(t.id); },
  'close-window': (w) => w?.win.close(),
  'reopen-closed-tab': (w) => { if (!w) w = new (W())(); if (!require('./sessionstore').reopenClosed(w)) w.send('toast', { text: 'No recently closed tabs.' }); },
  'focus-address': (w) => w?.focusAddress(true),
  reload: (w) => w?.reload(false),
  'force-reload': (w) => w?.reload(true),
  stop: (w) => w?.stop(),
  back: (w) => w?.back(),
  forward: (w) => w?.forward(),
  home: (w) => w?.navigate('atlas://newtab/', { typed: false }),
  'next-tab': (w) => { if (!w?.tabs.length) return; const i = w.tabs.indexOf(w.active()); w.activate(w.tabs[(i + 1) % w.tabs.length].id); },
  'prev-tab': (w) => { if (!w?.tabs.length) return; const i = w.tabs.indexOf(w.active()); w.activate(w.tabs[(i - 1 + w.tabs.length) % w.tabs.length].id); },
  'select-tab': (w, n) => { if (!w?.tabs.length) return; const t = n === 9 ? w.tabs[w.tabs.length - 1] : w.tabs[n - 1]; if (t) w.activate(t.id); },
  'zoom-in': (w) => w?.zoom(null, 1),
  'zoom-out': (w) => w?.zoom(null, -1),
  'zoom-reset': (w) => w?.zoom(null, 0),
  find: (w) => w?.startFind(),
  'find-next': (w) => w?.findNext(true),
  'find-prev': (w) => w?.findNext(false),
  print: (w) => { const wc = w?.active()?.wc; if (wc) wc.print({}, () => {}); },
  'bookmark-page': (w) => {
    const t = w?.active();
    if (!t || isNewTab(t.url)) return;
    const added = require('./bookmarks').toggle(t.url, t.title);
    w.send('toast', { text: added ? 'Bookmarked. It\'s on your bookmarks bar.' : 'Bookmark removed.', action: added && !settings().showBookmarksBar ? { label: 'Show bar', cmd: 'toggle-bookmarks-bar' } : null });
    w.changed();
  },
  'bookmark-all': (w) => {
    if (!w) return;
    const bm = require('./bookmarks');
    const f = bm.addFolder(`Tabs from ${new Date().toLocaleDateString()}`, 'other');
    for (const t of w.tabs) if (isWeb(t.url)) bm.add({ url: t.url, title: t.title, parent: f.id });
    w.send('toast', { text: 'All tabs saved in a bookmarks folder.' });
  },
  bookmarks: (w) => openInternal(w, 'bookmarks'),
  history: (w) => openInternal(w, 'history'),
  downloads: (w) => openInternal(w, 'downloads'),
  settings: (w, section) => { openInternal(w, 'settings'); if (section) setTimeout(() => w?.active()?.wc?.send('page-event', { type: 'section', section }), 500); },
  'clear-data': (w) => clearData(w),
  'toggle-bookmarks-bar': () => updateSettings({ showBookmarksBar: !settings().showBookmarksBar }),
  'toggle-sidebar': () => updateSettings({ sidebarVisible: !settings().sidebarVisible }),
  'add-sidebar-site': (w) => { if (!settings().sidebarVisible) updateSettings({ sidebarVisible: true }); w?.send('sidebar-add', { url: w.active() && isWeb(w.active().url) ? w.active().url : '' }); },
  devtools: (w) => { const wc = w?.active()?.wc; if (wc) wc.toggleDevTools(); },
  'view-source': (w) => { const t = w?.active(); if (t && isWeb(t.url)) w.newTab('view-source:' + t.url, { openerId: t.id }); },
  fullscreen: (w) => w?.win.setFullScreen(!w.win.isFullScreen()),
  screenshot: (w) => screenshot(w, false),
  'screenshot-full': (w) => screenshot(w, true),
  pip: (w) => popOutVideo(w),
  translate: (w) => translate(w),
  'split-view': (w, otherId) => { if (!w) return; if (w.splitShown() && otherId == null) w.closeSplit(); else w.openSplit(otherId || null); },
  'close-split': (w) => w?.closeSplit(),
  'mute-tab': (w, id) => w?.setMuted(id || w.activeId),
  'pin-tab': (w, id) => { const t = w?.tab(id || w.activeId); if (t) w.setPinned(t.id, !t.pinned); },
  'duplicate-tab': (w, id) => w?.duplicate(id || w.activeId),
  'move-tab-new-window': (w, id) => w?.moveToWindow(id || w.activeId),
  'close-other-tabs': (w, id) => { const keep = id || w?.activeId; for (const t of [...(w?.tabs || [])]) if (t.id !== keep && !t.pinned) w.closeTab(t.id); },
  'close-tabs-right': (w, id) => { const i = w.tabs.findIndex((t) => t.id === (id || w.activeId)); for (const t of w.tabs.slice(i + 1)) w.closeTab(t.id); },
  'copy-url': (w) => { const t = w?.active(); if (t && !isNewTab(t.url)) { clipboard.writeText(t.url); w.send('toast', { text: 'Link copied.' }); } },
  'theme-light': () => updateSettings({ theme: 'light' }),
  'theme-dark': () => updateSettings({ theme: 'dark' }),
  'theme-system': () => updateSettings({ theme: 'system' }),
  'next-wallpaper': () => require('./wallpapers').next(),
  'import-chrome': (w) => require('./ipc').importBookmarks(w),
  'make-default': (w) => require('./ipc').makeDefault(w),
  'check-updates': (w) => require('./updater').checkNow(w, true),
  'install-update': (w) => require('./updater').install(w),
  'ask-claude': (w, arg) => require('./claude').ask(w, arg && typeof arg === 'object' ? arg : {}),
  'connect-claude': (w) => require('./claude').connect(w),
  'stop-claude': (w) => require('./bridge').stopClaude(w),
  'google-signin': (w) => require('./google').signIn(w),
  'google-signout': (w) => require('./google').signOut(w),
  'show-file': (_w, file) => { if (typeof file === 'string' && fs.existsSync(file)) shell.showItemInFolder(file); },
  'open-url': (w, url) => { if (typeof url === 'string') (w || new (W())()).navigate(url, { disposition: 'new-tab', typed: false }); },
  'adblock-toggle-site': (w) => {
    const t = w?.active(); const host = t && hostOf(t.url);
    if (!host) return;
    const allowed = (settings().adblockAllow || []).includes(host);
    require('./adblock').allowSite(host, !allowed);
    t.wc?.reload();
  },
  'help': (w) => (w || new (W())()).newTab('https://github.com/skibidireager-debug/fuzzy-atlas#readme'),
  quit: () => app.quit(),
};

function run(name, win = activeWindow(), arg) {
  const fn = C[name];
  if (!fn) return false;
  try { const r = fn(win, arg); if (r && r.catch) r.catch((e) => console.error(name, e)); } catch (e) { console.error('command', name, e); }
  return true;
}

module.exports = { run, has: (n) => !!C[n], names: Object.keys(C), openInternal };
