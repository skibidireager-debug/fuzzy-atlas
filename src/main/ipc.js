// Messages between the browser interface, its pop-ups, its own pages (settings, history...) and the main process.
const { ipcMain, dialog, shell, app, session, webContents } = require('electron');
const fs = require('fs');
const { S, settings, updateSettings, activeWindow } = require('./state');
const { run, has } = require('./commands');
const menus = require('./menus');
const history = require('./history');
const bookmarks = require('./bookmarks');
const sidebar = require('./sidebar');
const downloads = require('./downloads');
const wallpapers = require('./wallpapers');
const omnibox = require('./omnibox');
const permissions = require('./permissions');
const { ENGINES, isNewTab, hostOf, toUrl, isInternal } = require('./urls');
const { PAGES } = require('./protocol');

function windowForUI(wc) { for (const w of S.windows) if (w.ui === wc) return w; return null; }
function windowForOverlay(wc) { for (const w of S.windows) if (w.overlay.view?.webContents === wc || w.toaster.view?.webContents === wc || w.status.view?.webContents === wc) return w; return null; }
function windowForPage(wc) { for (const w of S.windows) for (const t of w.tabs) if (t.wc === wc) return { win: w, tab: t }; return null; }

// ---------------- the browser interface ----------------
function onUI(e, m) {
  const w = windowForUI(e.sender);
  if (!w || !m || typeof m !== 'object') return;
  const t = m.t;
  switch (t) {
    case 'ready': w.uiReady = true; w.pushState(); break;
    case 'rects': w.setRects(m); break;
    case 'cmd': if (typeof m.name === 'string' && has(m.name)) run(m.name, w, m.arg); break;
    case 'tab-activate': w.activate(m.id); break;
    case 'tab-close': w.closeTab(m.id); break;
    case 'tab-move': w.moveTab(m.id, m.index); break;
    case 'tab-menu': menus.tabMenu(w, m.id, m.at); break;
    case 'tab-mute': w.setMuted(m.id); break;
    case 'new-tab': w.newTab(); break;
    case 'navigate': if (typeof m.text === 'string') w.navigate(m.text, { disposition: m.disposition || 'current', typed: m.typed !== false }); break;
    case 'switch-tab': { // from the address bar: "Switch to tab"
      for (const x of S.windows) { const tab = x.tab(m.id); if (tab) { x.activate(tab.id); x.win.focus(); break; } }
      break;
    }
    case 'omnibox-show': w.showOmnibox(m); break;
    case 'omnibox-hide': w.overlay.hide('omnibox'); break;
    case 'find-text': w.findText(String(m.text || '')); break;
    case 'find-next': w.findNext(m.forward !== false); break;
    case 'find-close': w.stopFind(); break;
    case 'sidebar-open': w.panels.toggle(m.id); break;
    case 'sidebar-close': w.panels.close(); break;
    case 'sidebar-cmd': w.panels.command(m.id, m.cmd); break;
    case 'sidebar-menu': menus.sidebarSiteMenu(w, m.id, m.at); break;
    case 'sidebar-rename': sidebar.update(m.id, { title: String(m.title || '') }); break;
    case 'sidebar-move': sidebar.move(m.id, Number(m.index)); break;
    case 'panel-width': updateSettings({ panelWidth: Math.round(Number(m.width)) }); break;
    case 'split-ratio': w.setSplitRatio(Number(m.ratio)); break;
    case 'menu': {
      const at = m.at;
      if (m.kind === 'main') menus.mainMenu(w, at);
      else if (m.kind === 'profile') menus.profileMenu(w, at);
      else if (m.kind === 'site') menus.siteMenu(w, at);
      else if (m.kind === 'back') menus.historyMenu(w, -1, at);
      else if (m.kind === 'forward') menus.historyMenu(w, 1, at);
      else if (m.kind === 'bookmark-folder') menus.bookmarkFolderMenu(w, m.id, at);
      else if (m.kind === 'bookmark-item') menus.bookmarkItemMenu(w, m.id, at);
      else if (m.kind === 'bookmark-list' && Array.isArray(m.ids)) menus.bookmarkListMenu(w, m.ids, at);
      break;
    }
    case 'bookmark-open': { const f = bookmarks.locate(m.id); if (f?.item.url) w.navigate(f.item.url, { disposition: m.disposition || 'current', typed: false }); break; }
    case 'bookmark-rename': bookmarks.update(m.id, { title: String(m.title || '') }); break;
    case 'downloads-popup': w.showDownloads(); break;
    case 'focus-page': w.focusActive(); break;
    case 'notes-set': sidebar.setNotes(m.text); break;
  }
}

async function onUIInvoke(e, m) {
  const w = windowForUI(e.sender);
  if (!w || !m) return null;
  switch (m.t) {
    case 'omnibox': return omnibox.suggest(String(m.text || ''), w);
    case 'search-suggest': return omnibox.searchSuggestions(String(m.text || ''));
    case 'notes-get': return sidebar.notesText();
    case 'sidebar-add': {
      const r = String(m.url || '').startsWith('atlas://notes') ? { site: sidebar.addNotes() } : sidebar.add(m.url, m.title);
      if (r.site) { if (!settings().sidebarVisible) updateSettings({ sidebarVisible: true }); w.panels.open(r.site.id); }
      return r.error ? { error: r.error } : { ok: true, id: r.site.id };
    }
    default: return null;
  }
}

// ---------------- pop-ups on top of pages ----------------
function onOverlay(e, m) {
  const w = windowForOverlay(e.sender);
  if (!w || !m) return;
  switch (m.t) {
    case 'pick': w.send('omnibox-pick', { index: m.index, mods: m.mods }); break;
    case 'permission': if (w.permissionPrompt && w.permissionPrompt.id === m.id) w.permissionPrompt.finish(m.decision); break;
    case 'screen': if (w.screenPick) { const r = w.screenPick; w.screenPick = null; w.overlay.hide('screens'); r(m.id ? { id: m.id, audio: !!m.audio } : null); } break;
    case 'download': downloads.act(m.id, m.what); break;
    case 'downloads-all': w.overlay.hide(); run('downloads', w); break;
    case 'close': {
      const kind = w.overlay.kind;
      w.overlay.hide();
      if (kind === 'permission' && w.permissionPrompt) w.permissionPrompt.finish('dismiss');
      if (kind === 'screens' && w.screenPick) { const r = w.screenPick; w.screenPick = null; r(null); }
      if (kind === 'prompt') for (const id of [...w.prompts.keys()]) w.answerPrompt(id, null);
      break;
    }
    case 'blur': if (e.sender === w.overlay.view?.webContents && ['downloads'].includes(w.overlay.kind)) w.overlay.hide(); break;
    case 'prompt': w.answerPrompt(m.id, m.value); break;
    case 'toast-action': w.toaster.hide(); if (typeof m.cmd === 'string' && has(m.cmd)) run(m.cmd, w, m.arg); break;
    case 'toast-close': w.toaster.hide(); break;
  }
}

// ---------------- the browser's own pages (atlas://) ----------------
function pageSender(e) {
  const f = e.senderFrame;
  if (!f || f.parent) return null;
  let u;
  try { u = new URL(f.url); } catch { return null; }
  if (u.protocol !== 'atlas:' || !PAGES.includes(u.hostname)) return null;
  const owner = windowForPage(e.sender);
  return owner ? { ...owner, page: u.hostname } : null;
}

const PAGE_COMMANDS = new Set(['import-chrome', 'make-default', 'check-updates', 'install-update', 'connect-claude', 'ask-claude', 'google-signin', 'google-signout',
  'new-private-window', 'clear-data', 'next-wallpaper', 'add-sidebar-site', 'toggle-bookmarks-bar', 'bookmarks', 'history', 'downloads', 'settings', 'focus-address', 'stop-claude']);

function settingsInfo() {
  return {
    settings: settings(),
    engines: Object.entries(ENGINES).map(([id, e]) => ({ id, name: e.name })),
    version: app.getVersion(), electron: process.versions.electron, chrome: process.versions.chrome, platform: process.platform,
    isDefault: isDefaultBrowser(),
    downloadsDir: settings().downloadDir || app.getPath('downloads'),
    google: S.google,
    claude: require('./claude').status(),
    update: S.update,
  };
}

async function clearData({ since = 0, history: h = true, cookies = false, cache = true, downloads: d = false } = {}) {
  if (h) { history.clear(since); S.session.data.closed = []; S.session.save(); }
  if (d) downloads.clearFinished();
  const ses = session.defaultSession;
  if (cache) await ses.clearCache().catch(() => {});
  if (cookies) {
    await ses.clearStorageData({ storages: ['cookies', 'localstorage', 'indexdb', 'websql', 'serviceworkers', 'cachestorage', 'filesystem', 'shadercache'] }).catch(() => {});
    require('./google').refresh().catch(() => {});
  }
  return true;
}

async function importBookmarks(win) {
  const list = bookmarks.chromiumProfiles();
  if (!list.length) { win?.send('toast', { text: 'Couldn\'t find Chrome, Edge or Brave bookmarks on this computer.', kind: 'warn' }); return 0; }
  let pick = list[0];
  if (list.length > 1 && !S.testing) {
    const r = await dialog.showMessageBox(win?.win, { type: 'question', message: 'Import bookmarks from…', buttons: [...list.map((p) => `${p.browser}${p.profile !== 'Default' ? ` (${p.profile})` : ''}`).slice(0, 6), 'Cancel'], cancelId: Math.min(list.length, 6) });
    if (r.response >= Math.min(list.length, 6)) return 0;
    pick = list[r.response];
  }
  try {
    const n = bookmarks.importFrom(pick.file, pick.browser);
    win?.send('toast', { text: n ? `Imported ${n} bookmarks from ${pick.browser}.` : `No new bookmarks in ${pick.browser}.`, action: n && !settings().showBookmarksBar ? { label: 'Show bar', cmd: 'toggle-bookmarks-bar' } : null });
    return n;
  } catch (e) { win?.send('toast', { text: `Couldn't read ${pick.browser}'s bookmarks: ${e.message}`, kind: 'warn' }); return 0; }
}

function protocolArgs() { const exe = process.env.PORTABLE_EXECUTABLE_FILE; return exe ? [exe, []] : []; }
function isDefaultBrowser() { try { return ['http', 'https'].every((p) => app.isDefaultProtocolClient(p, ...protocolArgs())); } catch { return false; } }
function makeDefault(win) {
  ['http', 'https'].forEach((p) => app.setAsDefaultProtocolClient(p, ...protocolArgs()));
  if (process.platform === 'win32') shell.openExternal('ms-settings:defaultapps');
  setTimeout(() => { S.bus.emit('settings', ['default']); win?.send('toast', { text: isDefaultBrowser() ? 'Fuzzy Atlas is your default browser.' : process.platform === 'win32' ? 'Pick Fuzzy Atlas under "Web browser" in the window that opened.' : 'Choose “Use Fuzzy Atlas” in the box that appeared.' }); }, 1500);
}

const PAGE_API = {
  'settings.get': () => settingsInfo(),
  'settings.set': (patch) => { updateSettings(patch); return settings(); },
  'wallpapers.list': () => wallpapers.list(),
  'wallpapers.set': (sel) => { wallpapers.set(sel); return wallpapers.list(); },
  'wallpapers.pick': async (ctx) => {
    const r = await dialog.showOpenDialog(ctx.win.win, { title: 'Choose wallpapers', properties: ['openFile', 'multiSelections'], filters: [{ name: 'Pictures and videos', extensions: ['jpg', 'jpeg', 'png', 'webp', 'gif', 'avif', 'mp4', 'webm', 'mov', 'm4v'] }] });
    if (r.canceled) return wallpapers.list();
    wallpapers.addFiles(r.filePaths);
    return wallpapers.list();
  },
  'wallpapers.fromUrl': async (url) => { await wallpapers.addFromUrl(String(url)); return wallpapers.list(); },
  'wallpapers.remove': (id) => { wallpapers.remove(id); return wallpapers.list(); },
  'wallpapers.daily': async () => { try { await wallpapers.fetchDaily({ force: true }); } catch (e) { return { error: 'Couldn\'t get today\'s picture. Check your internet connection.' }; } wallpapers.set({ kind: 'daily' }); return wallpapers.list(); },
  'history.visits': (q) => history.visits(q || {}),
  'history.remove': (url) => { history.remove(url); return true; },
  'history.removeVisit': (url, time) => { history.removeVisit(url, Number(time)); return true; },
  'history.clear': (since) => { history.clear(Number(since) || 0); return true; },
  'bookmarks.tree': () => ({ bar: S.bookmarks.data.bar, other: S.bookmarks.data.other }),
  'bookmarks.add': (b) => bookmarks.add(b || {}),
  'bookmarks.addFolder': (title, parent) => bookmarks.addFolder(title, parent),
  'bookmarks.update': (id, patch) => bookmarks.update(id, patch || {}),
  'bookmarks.remove': (id) => bookmarks.remove(id),
  'bookmarks.move': (id, parent, index) => bookmarks.move(id, parent, index),
  'bookmarks.import': (ctx) => importBookmarks(ctx.win),
  'downloads.list': () => downloads.list(),
  'downloads.act': (id, what) => downloads.act(id, what),
  'downloads.clear': () => { downloads.clearFinished(); return true; },
  'downloads.openFolder': () => { shell.openPath(settings().downloadDir || app.getPath('downloads')); return true; },
  'downloads.chooseFolder': async (ctx) => {
    const r = await dialog.showOpenDialog(ctx.win.win, { title: 'Save downloads to', properties: ['openDirectory', 'createDirectory'] });
    if (!r.canceled && r.filePaths[0]) updateSettings({ downloadDir: r.filePaths[0] });
    return settingsInfo();
  },
  'sidebar.list': () => sidebar.list(),
  'sidebar.add': (url, title) => (String(url).trim().toLowerCase() === 'notes' ? { site: sidebar.addNotes() } : sidebar.add(url, title)),
  'sidebar.addNotes': () => sidebar.addNotes(),
  'sidebar.update': (id, patch) => sidebar.update(id, patch || {}),
  'sidebar.remove': (id) => { for (const w of S.windows) w.panels.unload(id); return sidebar.remove(id); },
  'sidebar.move': (id, index) => sidebar.move(id, index),
  'sidebar.reset': () => { for (const w of S.windows) for (const id of [...w.panels.views.keys()]) w.panels.unload(id); S.sidebar.data.sites = sidebar.DEFAULT_SITES.map((s, i) => ({ id: 's' + Date.now().toString(36) + i, ...s, icon: '', mobile: false })); S.sidebar.save(); S.bus.emit('sidebar'); return sidebar.list(); },
  'permissions.all': () => permissions.all(),
  'permissions.set': (origin, perm, decision) => { permissions.set(session.defaultSession, String(origin), String(perm), decision === 'ask' ? null : decision); return permissions.all(); },
  'permissions.clearSite': (origin) => { for (const p of Object.keys(permissions.all()[origin] || {})) permissions.set(session.defaultSession, origin, p, null); return permissions.all(); },
  'data.clear': (opts) => clearData(opts || {}),
  'newtab.info': (ctx) => (ctx.win.isPrivate
    ? { private: true, topSites: [], shortcuts: [], newtab: settings().newtab, name: '', google: null, wallpaper: wallpapers.current(), engine: require('./urls').engineOf(settings()).name, claudeConnected: false }
    : { topSites: history.topSites(8), shortcuts: settings().shortcuts, newtab: settings().newtab, name: settings().name || S.google.name?.split(' ')[0] || '', google: S.google, wallpaper: wallpapers.current(), engine: require('./urls').engineOf(settings()).name, claudeConnected: !!settings().claudeConnectedAt }),
  'newtab.setShortcuts': (list) => { updateSettings({ shortcuts: Array.isArray(list) ? list.filter((s) => s && /^https?:/.test(s.url)).map((s) => ({ url: s.url, title: String(s.title || '').slice(0, 40) })) : null }); return true; },
  'newtab.removeTopSite': (url) => { const host = hostOf(url); history.remove(Object.keys(S.history.data.entries).filter((u) => hostOf(u) === host)); return history.topSites(8); },
  suggest: async (text, ctx) => ({ ...(await omnibox.suggest(String(text || ''), ctx.win)), search: await omnibox.searchSuggestions(String(text || '')) }),
  navigate: (input, disposition, ctx) => { ctx.win.navigate(String(input || ''), { tabId: ctx.tab.id, disposition: disposition || 'current' }); return true; },
  'google.state': () => S.google,
  'claude.status': () => require('./claude').status(),
  'claude.setEnabled': (on) => { updateSettings({ claudeEnabled: !!on }); if (on) { require('./bridge').allowClaude(); require('./bridge').start(); } else require('./bridge').stop(); return require('./claude').status(); },
  'claude.reveal': () => require('./claude').revealBundle(),
  'claude.log': () => S.claudeLog.data.items.slice(-60).reverse(),
  'claude.clearLog': () => { S.claudeLog.data.items = []; S.claudeLog.save(); return true; },
  'claude.allow': () => { require('./bridge').allowClaude(); return true; },
  'app.openExternal': (url) => { if (/^https:\/\//.test(url)) shell.openExternal(url); return true; },
  'app.isDefault': () => isDefaultBrowser(),
  cmd: (name, arg, ctx) => { if (PAGE_COMMANDS.has(name)) run(name, ctx.win, arg); return true; },
  'app.shortcuts': () => require('./shortcuts').TABLE.map(([cmd, arg, mac, other]) => ({ cmd, arg, keys: [].concat(process.platform === 'darwin' ? mac : other) })),
};

async function onPage(e, m) {
  const ctx = pageSender(e);
  if (!ctx || !m || typeof m.m !== 'string') throw new Error('Not allowed');
  const fn = PAGE_API[m.m];
  if (!fn) throw new Error('Unknown: ' + m.m);
  const args = Array.isArray(m.a) ? m.a : [];
  const takesCtx = ['wallpapers.pick', 'bookmarks.import', 'downloads.chooseFolder', 'suggest', 'navigate', 'cmd', 'newtab.info'].includes(m.m);
  if (!takesCtx) return fn(...args);
  const base = Array.from({ length: Math.max(0, fn.length - 1) }, (_, i) => args[i]);
  return fn(...base, ctx);
}

// Tell open atlas:// pages that something changed.
function broadcastToPages(type) {
  for (const w of S.windows) for (const t of w.tabs) if (t.wc && isInternal(t.url)) t.wc.send('page-event', { type });
}

function register() {
  ipcMain.on('ui', onUI);
  ipcMain.handle('ui-invoke', onUIInvoke);
  ipcMain.on('ov', onOverlay);
  ipcMain.handle('page', onPage);
  const relay = (type) => () => {
    for (const w of S.windows) { w.changed(); if (type === 'downloads' && w.overlay.isOpen('downloads')) w.overlay.update({ items: downloads.list().slice(0, 6) }); }
    broadcastToPages(type);
  };
  for (const ev of ['history', 'bookmarks', 'downloads', 'google', 'wallpaper', 'claude-log', 'permissions']) S.bus.on(ev, relay(ev));
  S.bus.on('sidebar', () => { for (const w of S.windows) { w.panels.sync(); w.changed(); } broadcastToPages('sidebar'); });
  S.bus.on('settings', (keys) => {
    for (const w of S.windows) { w.changed(); if (keys.includes('look')) w.layout(); }
    broadcastToPages('settings');
    if (keys.some((k) => ['showBookmarksBar', 'sidebarVisible', 'claudeConnectedAt'].includes(k))) menus.refreshAppMenu();
    if (keys.includes('theme')) {
      require('electron').nativeTheme.themeSource = settings().theme;
      if (process.platform !== 'darwin') for (const w of S.windows) { try { w.win.setTitleBarOverlay(w.titleBarOverlay()); } catch {} }
    }
    if (keys.includes('adblock') && settings().adblock) require('./adblock').start([]);
    if (keys.includes('claudeEnabled')) { if (settings().claudeEnabled) require('./bridge').start(); else require('./bridge').stop(); }
  });
  S.bus.on('bookmarks', () => menus.refreshAppMenu());
  require('electron').nativeTheme.on('updated', () => {
    for (const w of S.windows) { w.changed(); if (process.platform !== 'darwin') { try { w.win.setTitleBarOverlay(w.titleBarOverlay()); } catch {} } }
    broadcastToPages('settings');
  });
}

module.exports = { register, importBookmarks, makeDefault, isDefaultBrowser, clearData, broadcastToPages };
