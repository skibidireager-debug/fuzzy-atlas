// A browser window: the interface (tabs, toolbar, sidebar) plus the web pages shown inside it.
const { BrowserWindow, session, screen, nativeTheme, dialog, app } = require('electron');
const path = require('path');
const { S, settings, updateSettings } = require('./state');
const { Tab } = require('./tab');
const { SidePanels } = require('./panels');
const { Overlay, StatusBubble, Toast } = require('./overlay');
const { registerProtocol } = require('./protocol');
const sidebar = require('./sidebar');
const bookmarks = require('./bookmarks');
const { NEWTAB, toUrl, isNewTab, isInternal, hostOf, isWeb, searchQueryOf, engineOf } = require('./urls');
const { popupOptions } = require('./web');

const UI_PRELOAD = path.join(__dirname, '..', 'preload', 'ui.js');
const ICON = path.join(__dirname, '..', '..', 'assets', 'icon.png');
const ZOOMS = [0.25, 0.33, 0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4, 5];
const isMac = process.platform === 'darwin';

let uiSession = null;
function getUISession() {
  if (uiSession) return uiSession;
  uiSession = session.fromPartition('atlas-ui');
  registerProtocol(uiSession);
  uiSession.setPermissionRequestHandler((_wc, _p, cb) => cb(false));
  return uiSession;
}

function defaultBounds() {
  const prev = S.lastFocused && !S.lastFocused.closed ? S.lastFocused.win.getBounds() : null;
  const area = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea;
  const width = Math.min(1360, area.width - 40), height = Math.min(880, area.height - 40);
  if (prev) return { x: Math.min(prev.x + 28, area.x + area.width - width), y: Math.min(prev.y + 28, area.y + area.height - height), width, height };
  return { x: Math.round(area.x + (area.width - width) / 2), y: Math.round(area.y + (area.height - height) / 2), width, height };
}

function onScreen(b) {
  if (!b || !b.width || !b.height) return false;
  return screen.getAllDisplays().some((d) => {
    const a = d.workArea;
    return b.x < a.x + a.width - 80 && b.x + b.width > a.x + 80 && b.y < a.y + a.height - 40 && b.y >= a.y - 20;
  });
}

let privateSeq = 0;

class AtlasWindow {
  constructor({ isPrivate = false, restore = null, bounds = null, url = null, noTab = false } = {}) {
    this.isPrivate = isPrivate;
    this.session = isPrivate ? require('./sessions').privateSession(++privateSeq) : session.defaultSession;
    this.uiSession = getUISession();
    this.tabs = [];
    this.activeId = null;
    this.split = null;                 // { left, right, ratio }
    this.pageFullscreenTab = null;
    this.rects = { content: { x: 60, y: 90, width: 800, height: 600 }, panel: null };
    this.find = { open: false, text: '', active: 0, total: 0 };
    this.claude = null;                // { tabId, text, at } while Claude is using the browser
    this.closed = false;
    this.uiReady = false;
    this.pushPending = false;

    const b = bounds && onScreen(bounds) ? bounds : defaultBounds();
    this.win = new BrowserWindow({
      ...b,
      minWidth: 520, minHeight: 360,
      show: false,
      title: isPrivate ? 'Fuzzy Atlas (Private)' : 'Fuzzy Atlas',
      icon: isMac ? undefined : ICON,
      backgroundColor: nativeTheme.shouldUseDarkColors || isPrivate ? '#16161b' : '#eeeef3',
      titleBarStyle: isMac ? 'hiddenInset' : 'hidden',
      ...(isMac ? { trafficLightPosition: { x: 14, y: 14 } } : { titleBarOverlay: this.titleBarOverlay() }),
      webPreferences: { preload: UI_PRELOAD, session: this.uiSession, sandbox: true, contextIsolation: true, spellcheck: false, backgroundThrottling: false },
    });
    this.ui = this.win.webContents;
    this.panels = new SidePanels(this);
    this.overlay = new Overlay(this);
    this.status = new StatusBubble(this);
    this.toaster = new Toast(this);
    this.prompts = new Map();
    S.windows.add(this);
    S.lastFocused = this;

    this.ui.setVisualZoomLevelLimits(1, 1).catch(() => {});
    this.ui.on('will-navigate', (e) => e.preventDefault());
    this.ui.setWindowOpenHandler(() => ({ action: 'deny' }));
    this.ui.on('before-input-event', (e, input) => { if (this.handleShortcut(input, 'ui')) e.preventDefault(); });
    this.ui.on('render-process-gone', (_e, d) => { if (d.reason !== 'clean-exit' && !this.closed) this.ui.reload(); });
    this.ui.loadURL('atlas://ui/index.html' + (isPrivate ? '?private=1' : ''));

    const w = this.win;
    w.once('ready-to-show', () => { if (restore?.maximized) w.maximize(); w.show(); });
    setTimeout(() => { if (!this.closed && !w.isVisible()) w.show(); }, 3000);
    w.on('focus', () => { S.lastFocused = this; });
    w.on('resize', () => this.predictLayout());
    w.on('enter-full-screen', () => { this.changed(); this.layout(); });
    w.on('leave-full-screen', () => {
      if (this.pageFullscreenTab?.wc) this.pageFullscreenTab.wc.executeJavaScript('document.fullscreenElement && document.exitFullscreen()', true).catch(() => {});
      this.changed(); this.layout();
    });
    w.on('move', () => this.saveSoon());
    w.on('close', () => { if (!S.quitting) require('./sessionstore').windowClosing(this); });
    w.on('closed', () => this.destroy());

    if (restore?.tabs?.length) this.restoreTabs(restore);
    else if (!noTab) this.newTab(url || NEWTAB);
  }

  titleBarOverlay() {
    const dark = nativeTheme.shouldUseDarkColors || this.isPrivate;
    return { color: '#00000000', symbolColor: dark ? '#e6e6ee' : '#2a2a33', height: 40 };
  }

  // ---------------- views ----------------
  addPageView(view) {
    this.win.contentView.addChildView(view);
    this.status.raise();
    if (this.toaster.view && this.toaster.view.getVisible()) this.toaster.raise();
    this.overlay.raise();
  }
  removePageView(view) {
    try { this.win.contentView.removeChildView(view); } catch {}
  }

  // ---------------- tabs ----------------
  tab(id) { return this.tabs.find((t) => t.id === id) || null; }
  active() { return this.tab(this.activeId); }
  get pinnedCount() { return this.tabs.filter((t) => t.pinned).length; }

  newTab(url = NEWTAB, o = {}) {
    const tab = new Tab(this, { url, title: o.title, favicon: o.favicon, pinned: o.pinned, nav: o.nav, openerId: o.openerId });
    let index = o.index;
    if (index == null) {
      if (o.openerId && this.tab(o.openerId)) {
        // links open right after the tab they came from (and after its other children), like Chrome
        index = this.tabs.findIndex((t) => t.id === o.openerId) + 1;
        while (index < this.tabs.length && this.tabs[index].openerId === o.openerId) index++;
      } else index = this.tabs.length;
    }
    if (!tab.pinned) index = Math.max(index, this.pinnedCount);
    this.tabs.splice(Math.min(index, this.tabs.length), 0, tab);
    if (o.adopt) tab.ensure({ adopt: o.adopt });
    else if (!o.lazy) tab.ensure();
    if (o.active !== false) this.activate(tab.id, { focus: o.focus !== false });
    else { this.changed(); this.saveSoon(); }
    return tab;
  }

  restoreTabs(r) {
    r.tabs.forEach((t, i) => {
      const isActive = i === (r.active ?? r.tabs.length - 1);
      this.newTab(t.url, { title: t.title, favicon: t.favicon, pinned: t.pinned, nav: t.nav, lazy: !isActive, active: false });
    });
    const idx = Math.min(Math.max(0, r.active ?? 0), this.tabs.length - 1);
    this.activate(this.tabs[idx].id);
  }

  activate(id, { focus = true } = {}) {
    const tab = this.tab(id);
    if (!tab) return;
    const prev = this.active();
    if (prev) prev.lastActive = Date.now();
    this.activeId = id;
    tab.lastActive = Date.now();
    if (tab.discarded) tab.ensure();
    if (this.find.open && prev !== tab) this.stopFind();
    this.status.hideNow();
    this.layout();
    this.changed();
    this.saveSoon();
    if (focus) this.focusTab(tab);
  }

  focusTab(tab) {
    if (!tab) return;
    if (isNewTab(tab.url)) { this.focusAddress(); return; }
    setTimeout(() => { if (!this.closed && tab.wc && this.activeId === tab.id) tab.wc.focus(); }, 0);
  }
  focusActive() { this.focusTab(this.active()); }
  focusAddress(select = true) {
    if (this.closed) return;
    this.ui.focus();
    this.send('focus-address', { select });
  }

  closeTab(id) {
    const tab = this.tab(id);
    if (!tab) return;
    tab.closingNav = tab.navState();
    const r = tab.close();
    if (r === true) this.tabGone(tab);
    // r === null: the page may ask "Leave site?" first; 'destroyed' calls tabGone if it really closes
  }

  tabGone(tab) {
    const i = this.tabs.indexOf(tab);
    if (i < 0) return;
    if (!this.isPrivate && !isNewTab(tab.url)) require('./sessionstore').rememberClosed(tab, i);
    this.tabs.splice(i, 1);
    if (this.split && (this.split.left === tab.id || this.split.right === tab.id)) this.split = null;
    if (this.pageFullscreenTab === tab) this.setPageFullscreen(tab, false);
    if (this.claude?.tabId === tab.id) this.claude = null;
    if (!this.tabs.length) {
      if (!this.closed && !S.quitting) this.win.close();
      return;
    }
    if (this.activeId === tab.id) {
      const opener = tab.openerId && this.tab(tab.openerId);
      const next = opener || this.tabs[Math.min(i, this.tabs.length - 1)];
      this.activeId = null;
      this.activate(next.id);
    } else {
      this.layout();
      this.changed();
    }
    this.saveSoon();
  }

  moveTab(id, toIndex) {
    const tab = this.tab(id);
    if (!tab) return;
    const from = this.tabs.indexOf(tab);
    this.tabs.splice(from, 1);
    const pc = this.pinnedCount;
    let to = Math.max(0, Math.min(toIndex, this.tabs.length));
    to = tab.pinned ? Math.min(to, pc) : Math.max(to, pc);
    this.tabs.splice(to, 0, tab);
    this.changed();
    this.saveSoon();
  }

  setPinned(id, pinned) {
    const tab = this.tab(id);
    if (!tab || tab.pinned === pinned) return;
    const from = this.tabs.indexOf(tab);
    this.tabs.splice(from, 1);
    tab.pinned = pinned;
    const pc = this.pinnedCount;
    this.tabs.splice(pinned ? pc : pc, 0, tab);
    this.changed();
    this.saveSoon();
  }

  setMuted(id, muted) {
    const tab = this.tab(id);
    if (!tab) return;
    tab.muted = muted ?? !tab.muted;
    tab.wc?.setAudioMuted(tab.muted);
    this.changed();
  }

  duplicate(id) {
    const tab = this.tab(id);
    if (!tab) return;
    this.newTab(tab.url, { index: this.tabs.indexOf(tab) + 1, nav: tab.navState(), title: tab.title, favicon: tab.favicon });
  }

  // Move a tab into another window (or a new one). The page keeps running, videos keep playing.
  moveToWindow(id, target = null) {
    const tab = this.tab(id);
    if (!tab || this.isPrivate || (target && target.isPrivate)) return;
    if (this.tabs.length === 1 && !target) return;
    const dest = target || new AtlasWindow({ noTab: true });
    const i = this.tabs.indexOf(tab);
    this.tabs.splice(i, 1);
    if (this.split && (this.split.left === id || this.split.right === id)) this.split = null;
    if (this.claude?.tabId === id) this.claude = null;
    if (tab.view) this.removePageView(tab.view);
    tab.win = dest;
    tab.pinned = false;
    tab.openerId = null;
    dest.tabs.push(tab);
    if (tab.view) dest.addPageView(tab.view);
    dest.activate(tab.id);
    if (!this.tabs.length) { this.win.close(); return; }
    if (this.activeId === id) { this.activeId = null; this.activate(this.tabs[Math.min(i, this.tabs.length - 1)].id); }
    else { this.layout(); this.changed(); }
    this.saveSoon();
  }

  // ---------------- navigation ----------------
  navigate(input, { tabId = null, disposition = 'current', typed = true } = {}) {
    const url = toUrl(input, settings());
    if (!url) return null;
    if (disposition === 'new-tab' || disposition === 'background-tab') return this.newTab(url, { active: disposition === 'new-tab' });
    if (disposition === 'new-window') { const w = new AtlasWindow({ isPrivate: this.isPrivate, url }); return w.active(); }
    const tab = (tabId && this.tab(tabId)) || this.active() || this.newTab(NEWTAB);
    tab.load(url, { typed });
    if (!isNewTab(url)) this.focusTab(tab);
    return tab;
  }

  focusedTab() {
    // in split view the side you clicked last is the "active" one
    return this.active();
  }

  back() { const wc = this.focusedTab()?.wc; if (wc?.navigationHistory.canGoBack()) wc.navigationHistory.goBack(); }
  forward() { const wc = this.focusedTab()?.wc; if (wc?.navigationHistory.canGoForward()) wc.navigationHistory.goForward(); }
  reload(hard = false) {
    const t = this.focusedTab();
    if (!t) return;
    if (t.crashed || !t.wc) { t.crashed = false; if (t.wc) t.wc.reload(); else t.ensure(); this.layout(); this.changed(); return; }
    if (t.error) { t.load(t.error.url); return; }
    if (hard) t.wc.reloadIgnoringCache(); else t.wc.reload();
  }
  stop() { this.focusedTab()?.wc?.stop(); }

  // What happens when a page opens a link in a new tab or window.
  windowOpen(d, { opener = null, fromPanel = false, fromPopup = false } = {}) {
    const { url, disposition, features } = d;
    if (isInternal(url) && !(opener && isInternal(opener.url))) return { action: 'deny' };
    if (/^(javascript|file):/i.test(url)) return { action: 'deny' };
    const isPopup = disposition === 'new-window' && /\b(width|height|popup|left|top)\b/i.test(features || '');
    if (isPopup) return { action: 'allow', overrideBrowserWindowOptions: popupOptions(this.session) };
    if (disposition === 'new-window' && !fromPopup) {
      return { action: 'allow', outlivesOpener: true, createWindow: (opts) => {
        const w = new AtlasWindow({ isPrivate: this.isPrivate, noTab: true });
        const t = w.newTab(url, { adopt: opts.webContents || null });
        return t.view.webContents;
      } };
    }
    const background = disposition === 'background-tab';
    const target = fromPopup ? (S.lastFocused && !S.lastFocused.closed ? S.lastFocused : this) : this;
    return { action: 'allow', outlivesOpener: true, createWindow: (opts) => {
      const t = target.newTab(url, { adopt: opts.webContents || null, active: !background, openerId: fromPanel || fromPopup ? null : opener?.id });
      return t.view.webContents;
    } };
  }

  // ---------------- split view ----------------
  splitShown() {
    const s = this.split;
    if (!s) return false;
    const l = this.tab(s.left), r = this.tab(s.right);
    if (!l || !r) { this.split = null; return false; }
    return this.activeId === s.left || this.activeId === s.right;
  }
  openSplit(otherId = null) {
    const a = this.active();
    if (!a) return;
    let other = otherId ? this.tab(otherId) : null;
    if (!other || other === a) other = this.newTab(NEWTAB, { index: this.tabs.indexOf(a) + 1, active: false });
    if (other.discarded) other.ensure();
    this.split = { left: a.id, right: other.id, ratio: 0.5 };
    this.activate(other.id);
  }
  closeSplit() { this.split = null; this.layout(); this.changed(); }
  setSplitRatio(r) { if (this.split) { this.split.ratio = Math.min(0.85, Math.max(0.15, r)); this.layout(); } }
  pageFocused(tab) {
    if (this.splitShown() && (tab.id === this.split.left || tab.id === this.split.right) && this.activeId !== tab.id) {
      this.activeId = tab.id;
      this.changed();
    }
  }

  // ---------------- layout ----------------
  setRects(r) {
    const fix = (x) => x && { x: Math.round(x.x), y: Math.round(x.y), width: Math.max(0, Math.round(x.width)), height: Math.max(0, Math.round(x.height)) };
    this.rects = { ...r, content: fix(r.content) || this.rects.content, panel: fix(r.panel) };
    const [W, H] = this.win.getContentSize();
    this.lastSize = { W, H };
    this.layout();
  }

  // While the window is being resized, move pages right away instead of waiting for the interface.
  predictLayout() {
    if (!this.lastSize || this.closed) return;
    const [W, H] = this.win.getContentSize();
    const dw = W - this.lastSize.W, dh = H - this.lastSize.H;
    if (!dw && !dh) return;
    const c = this.rects.content, p = this.rects.panel;
    const right = settings().sidebarSide === 'right';
    this.rects.content = { ...c, width: Math.max(1, c.width + dw), height: Math.max(1, c.height + dh) };
    if (p) this.rects.panel = { ...p, height: Math.max(1, p.height + dh), x: right ? p.x + dw : p.x };
    this.lastSize = { W, H };
    this.layout();
  }

  layout() {
    if (this.closed) return;
    const radius = settings().look === 'glass' && !this.win.isFullScreen() ? 10 : (settings().look === 'glass' ? 8 : 0);
    const want = new Map();
    const pf = this.pageFullscreenTab;
    if (pf && pf.view) {
      const [W, H] = this.win.getContentSize();
      want.set(pf, { x: 0, y: 0, width: W, height: H });
    } else {
      const c = this.rects.content;
      if (this.splitShown()) {
        const gap = 8;
        const lw = Math.round((c.width - gap) * this.split.ratio);
        want.set(this.tab(this.split.left), { x: c.x, y: c.y, width: lw, height: c.height });
        want.set(this.tab(this.split.right), { x: c.x + lw + gap, y: c.y, width: c.width - lw - gap, height: c.height });
      } else if (this.active()) want.set(this.active(), c);
    }
    for (const t of this.tabs) {
      if (!t.view) continue;
      const b = want.get(t);
      const show = !!b && !t.crashed && b.width > 1 && b.height > 1;
      if (show) { t.view.setBounds(b); t.view.setBorderRadius(pf ? 0 : radius); }
      t.view.setVisible(show);
    }
    this.panels.layout(!pf, radius);
    if (pf) { this.overlay.hide(); this.status.hideNow(); }
    else this.status.relayout(this.rects.content);
  }

  setPageFullscreen(tab, on) {
    if (on) {
      this.pageFullscreenTab = tab;
      this.wasFullscreen = this.win.isFullScreen();
      if (!this.wasFullscreen) this.win.setFullScreen(true);
    } else {
      if (this.pageFullscreenTab !== tab) return;
      this.pageFullscreenTab = null;
      if (!this.wasFullscreen && this.win.isFullScreen()) this.win.setFullScreen(false);
    }
    this.layout();
    this.changed();
  }

  // ---------------- find in page ----------------
  startFind() {
    this.find.open = true;
    this.changed();
    this.ui.focus();
    this.send('focus-find');
  }
  findText(text) {
    const wc = this.active()?.wc;
    this.find.text = text;
    if (!wc) return;
    if (!text) { wc.stopFindInPage('clearSelection'); this.find.active = 0; this.find.total = 0; this.changed(); return; }
    wc.findInPage(text, { findNext: true });
  }
  findNext(forward = true) {
    const wc = this.active()?.wc;
    if (!this.find.open) { this.startFind(); return; }
    if (wc && this.find.text) wc.findInPage(this.find.text, { forward, findNext: false });
  }
  stopFind() {
    this.find = { open: false, text: this.find.text, active: 0, total: 0 };
    for (const t of this.tabs) t.wc?.stopFindInPage('keepSelection');
    this.changed();
    this.focusActive();
  }
  onFound(tab, r) {
    if (tab !== this.active()) return;
    this.find.active = r.activeMatchOrdinal || 0;
    this.find.total = r.matches || 0;
    this.changed();
  }

  // ---------------- zoom ----------------
  zoom(tab, dir) {
    tab = tab || this.active();
    const wc = tab?.wc;
    if (!wc) return;
    const cur = wc.getZoomFactor();
    let next = 1;
    if (dir > 0) next = ZOOMS.find((z) => z > cur + 0.001) || ZOOMS[ZOOMS.length - 1];
    else if (dir < 0) next = [...ZOOMS].reverse().find((z) => z < cur - 0.001) || ZOOMS[0];
    const host = hostOf(tab.url);
    wc.setZoomFactor(next);
    if (host && !this.isPrivate && isWeb(tab.url)) {
      if (next === 1) delete S.zoom.data[host]; else S.zoom.data[host] = next;
      S.zoom.save();
    }
    for (const w of S.windows) for (const t of w.tabs) if (hostOf(t.url) === host) { t.zoom = next; if (t.wc && t !== tab) t.wc.setZoomFactor(next); w.changed(); }
  }

  // ---------------- status bubble ----------------
  setStatus(tab, url) {
    if (tab !== this.active() || this.pageFullscreenTab) return;
    let text = url || '';
    if (text) { try { text = decodeURI(text); } catch {} }
    let cursor = null;
    try {
      const p = screen.getCursorScreenPoint();
      const cb = this.win.getContentBounds();
      cursor = { x: p.x - cb.x, y: p.y - cb.y };
    } catch {}
    this.status.set(text, this.rects.content, cursor);
  }

  pageUnresponsive(tab) {
    if (S.testing || this.closed) return;
    const choice = dialog.showMessageBoxSync(this.win, { type: 'warning', buttons: ['Wait', 'Exit page'], defaultId: 0, cancelId: 0, message: 'This page isn\'t responding', detail: `${tab.title || hostOf(tab.url)} is busy. You can wait for it or exit the page.` });
    if (choice === 1 && tab.wc) { tab.wc.forcefullyCrashRenderer(); }
  }

  // ---------------- interface ----------------
  send(channel, data) {
    if (this.closed || this.ui.isDestroyed()) return;
    if (channel === 'toast') { this.toaster.show(typeof data === 'string' ? { text: data } : data); return; }
    this.ui.send(channel, data);
  }
  toast(t) { this.send('toast', t); }

  themeInfo() {
    return { dark: this.isPrivate || nativeTheme.shouldUseDarkColors, accent: settings().accent || '#7c5cff' };
  }

  // A small "type a name" box on top of the page. Resolves with the text, or null if cancelled.
  prompt({ title, value = '', placeholder = '', ok = 'Save' }) {
    return new Promise((resolve) => {
      const id = Math.random().toString(36).slice(2);
      for (const [, r] of this.prompts) r(null);
      this.prompts.clear();
      this.prompts.set(id, resolve);
      const c = this.rects.content;
      const width = Math.min(420, c.width - 40), height = 162;
      this.overlay.show('prompt', this.fitRect({ x: c.x + (c.width - width) / 2, y: c.y + 60, width, height }), { id, title, value, placeholder, ok }, { focus: true });
    });
  }
  answerPrompt(id, value) {
    const r = this.prompts.get(id);
    this.prompts.delete(id);
    this.overlay.hide('prompt');
    this.focusActive();
    if (r) r(value == null ? null : String(value));
  }

  changed() {
    if (this.pushPending || this.closed) return;
    this.pushPending = true;
    setImmediate(() => { this.pushPending = false; this.pushState(); });
  }

  saveSoon() { if (!this.isPrivate) require('./sessionstore').saveSoon(); }

  pushState() {
    if (this.closed || !this.uiReady) return;
    this.send('state', this.state());
  }

  state() {
    const st = settings();
    const a = this.active();
    const bm = a && !isNewTab(a.url) ? bookmarks.findByUrl(a.url) : null;
    const pinfo = this.panels.info();
    const dl = require('./downloads').summary();
    return {
      private: this.isPrivate,
      platform: process.platform,
      fullscreen: this.win.isFullScreen(),
      pageFullscreen: !!this.pageFullscreenTab,
      tabs: this.tabs.map((t) => t.info()),
      activeId: this.activeId,
      split: this.splitShown() ? { ...this.split } : null,
      find: this.find,
      bookmarked: !!bm,
      searchQuery: a ? searchQueryOf(a.url, st) : null,
      engine: engineOf(st).name,
      sidebar: {
        visible: st.sidebarVisible && !this.isPrivate, side: st.sidebarSide, width: st.panelWidth,
        sites: this.isPrivate ? [] : sidebar.list().map((s) => ({ id: s.id, title: s.title, url: s.url, icon: s.icon, mobile: !!s.mobile, ...(pinfo.live[s.id] || {}), loaded: !!pinfo.live[s.id] })),
        openId: this.isPrivate ? null : pinfo.openId, panel: pinfo.panel,
      },
      bookmarksBar: st.showBookmarksBar ? S.bookmarks.data.bar.slice(0, 80).map((b) => ({ id: b.id, type: b.type, title: b.title, url: b.url })) : null,
      google: this.isPrivate ? null : S.google,
      downloads: dl,
      claude: this.claude && Date.now() - this.claude.at < 8000 ? { tabId: this.claude.tabId, text: this.claude.text } : null,
      claudeConnected: !!st.claudeConnectedAt,
      update: S.update,
      look: { theme: st.theme, accent: st.accent, look: st.look, showHomeButton: st.showHomeButton },
      wallpaper: require('./wallpapers').current(),
      adblock: { on: st.adblock !== false, allowed: !!(a && (st.adblockAllow || []).includes(hostOf(a.url))) },
    };
  }

  overlayClosed(kind) { this.send('overlay-closed', kind); }

  // ---------------- pop-ups drawn above the page ----------------
  // Every pop-up rectangle includes a transparent margin (SHADOW) so the card's shadow fits.
  fitRect(r) {
    const [W, H] = this.win.getContentSize();
    const width = Math.min(r.width, W - 8), height = Math.min(r.height, H - 8);
    return { x: Math.max(4, Math.min(r.x, W - width - 4)), y: Math.max(4, Math.min(r.y, H - height - 4)), width, height };
  }

  showOmnibox(m) {
    const a = m.rect || this.rects.omnibox;
    if (!a || !Array.isArray(m.items) || !m.items.length) { this.overlay.hide('omnibox'); return; }
    const rect = this.fitRect({ x: a.x, y: a.y + a.height + 5, width: a.width, height: Math.min(m.items.length, 9) * 44 + 12 + (m.footer ? 30 : 0) });
    const data = { items: m.items.slice(0, 9), sel: m.sel || 0, query: m.query || '', footer: m.footer || null, dark: !!m.dark };
    if (this.overlay.isOpen('omnibox')) this.overlay.update(data, rect);
    else this.overlay.show('omnibox', rect, data, { focus: false });
  }

  showDownloads() {
    const dl = require('./downloads').list().slice(0, 6);
    const b = this.rects.downloadsBtn || { x: this.win.getContentSize()[0] - 120, y: 40, width: 30, height: 30 };
    const width = 380;
    const height = (dl.length ? dl.length * 58 + 8 : 60) + 46 + 44;
    this.overlay.show('downloads', this.fitRect({ x: b.x + b.width - width, y: b.y + b.height + 6, width, height }), { items: dl }, { focus: true });
  }

  showPermissionPrompt(data) {
    const a = data.inPanel && this.rects.panel ? { x: this.rects.panel.x + 8, y: this.rects.panel.y - 34, width: 300, height: 30 } : (this.rects.omnibox || { x: 120, y: 44, width: 400, height: 34 });
    const width = 340;
    const height = 112 + data.perms.length * 30;
    this.overlay.show('permission', this.fitRect({ x: a.x, y: a.y + a.height + 6, width, height }), data, { focus: false });
  }

  showScreenPicker(data) {
    const c = this.rects.content;
    const width = Math.min(732, c.width - 40), height = Math.min(532, c.height - 40);
    this.overlay.show('screens', this.fitRect({ x: c.x + (c.width - width) / 2, y: c.y + 30, width, height }), data, { focus: true });
  }

  // Claude is doing something in this window: light up that tab and say what's happening.
  setClaude(tabId, text) {
    this.claude = tabId ? { tabId, text, at: Date.now() } : null;
    this.changed();
    clearTimeout(this.claudeTimer);
    if (tabId) this.claudeTimer = setTimeout(() => this.changed(), 8200);
  }

  handleShortcut(input, where) { return require('./shortcuts').handle(this, input, where); }

  destroy() {
    if (this.closed) return;
    this.closed = true;
    S.windows.delete(this);
    if (S.lastFocused === this) S.lastFocused = [...S.windows].pop() || null;
    for (const t of this.tabs) { try { t.close({ force: true }); } catch {} }
    this.panels.destroy();
    this.overlay.destroy();
    this.status.destroy();
    this.toaster.destroy();
    for (const [, r] of this.prompts) r(null);
    if (this.isPrivate) require('./sessions').dropPrivate(this.session);
  }
}

module.exports = { AtlasWindow, getUISession };
