// One browser tab: a web page view plus what the tab strip needs to show about it.
const { WebContentsView } = require('electron');
const { S } = require('./state');
const history = require('./history');
const { NEWTAB, isInternal, isNewTab, isWeb, hostOf } = require('./urls');
const { webPrefs, guard } = require('./web');

let nextId = 1;
const MAX_NAV_ENTRIES = 30;

class Tab {
  constructor(win, o = {}) {
    this.win = win;
    this.id = nextId++;
    this.view = null;
    this.url = o.url || NEWTAB;
    this.title = o.title || '';
    this.favicon = o.favicon || '';
    this.pinned = !!o.pinned;
    this.nav = o.nav || null;          // saved back/forward list, used when a sleeping tab wakes up
    this.discarded = true;             // no page loaded yet
    this.loading = false;
    this.audible = false;
    this.muted = false;
    this.crashed = false;
    this.error = null;                 // { code, desc, url } when the page failed to load
    this.zoom = 1;
    this.blocked = 0;                  // ads and trackers blocked on this page
    this.lastActive = Date.now();
    this.typed = false;
    this.openerId = o.openerId || null;
  }

  get wc() {
    const wc = this.view ? this.view.webContents : null; // null once the page is gone
    return wc && !wc.isDestroyed() ? wc : null;
  }

  // Create the page view (lazily, so restored tabs cost nothing until you open them).
  ensure({ adopt = null, load = true } = {}) {
    if (this.view) return this.view;
    this.view = adopt ? new WebContentsView({ webContents: adopt }) : new WebContentsView({ webPreferences: webPrefs(this.win.session) });
    this.view.setVisible(false);
    this.setBackground(this.url);
    this.win.addPageView(this.view);
    this.attach(this.view.webContents);
    this.discarded = false;
    if (adopt || !load) return this.view;
    if (this.nav?.entries?.length) {
      const { entries, index } = this.nav;
      this.nav = null;
      this.view.webContents.navigationHistory.restore({ entries, index }).catch(() => this.load(this.url));
    } else {
      this.load(this.url);
    }
    return this.view;
  }

  setBackground(url) {
    // Our own pages are see-through so the wallpaper shows; websites get the usual white page.
    if (this.view) this.view.setBackgroundColor(isInternal(url) ? '#00000000' : '#ffffffff');
  }

  load(url, { typed = false } = {}) {
    this.url = url;
    this.error = null;
    this.crashed = false;
    this.typed = typed;
    if (!this.view) return this.ensure();
    this.setBackground(url);
    this.wc.loadURL(url).catch(() => {}); // failures show our error page (did-fail-load)
    this.win.changed();
  }

  attach(wc) {
    this._wc = wc;
    const update = () => this.win.changed(this);
    guard(wc, { getWindow: () => this.win.win, onShortcut: (input) => this.win.handleShortcut(input, 'page') });
    wc.setWindowOpenHandler((d) => this.win.windowOpen(d, { opener: this }));
    wc.on('did-create-window', (child) => require('./web').setupPopup(child, { atlasWin: this.win }));
    wc.on('will-navigate', (e) => {
      // "Go anyway" on a certificate error page (only for this tab's own error, so other pages can't trigger it)
      if (!e.url.startsWith('atlas://proceed/')) return;
      e.preventDefault();
      const target = new URL(e.url).searchParams.get('url');
      if (this.error && this.error.code <= -200 && this.error.code > -300 && this.error.url === target) require('./errors').proceed(this, target);
    });
    wc.on('context-menu', (_e, p) => require('./menus').pageMenu(this.win, wc, p));
    wc.on('did-start-loading', () => { this.loading = true; update(); });
    wc.on('did-stop-loading', () => { this.loading = false; this.title = wc.getTitle() || this.title; this.setBackground(this.url); update(); this.win.saveSoon(); });
    wc.on('dom-ready', () => this.setBackground(this.url));
    wc.on('did-start-navigation', (d) => {
      if (!d.isMainFrame || d.isSameDocument) return;
      this.blocked = 0;
      if (this.error && d.url !== 'chrome-error://chromewebdata/') this.error = null;
    });
    wc.on('did-navigate', (_e, url) => {
      if (url.startsWith('chrome-error:')) return;
      const sameSite = hostOf(url) === hostOf(this.url);
      this.url = url;
      this.crashed = false;
      if (!sameSite) this.favicon = '';
      this.setBackground(url);
      if (!this.win.isPrivate && isWeb(url)) history.add(url, wc.getTitle() === url ? '' : wc.getTitle(), { typed: this.typed });
      this.typed = false;
      this.applyZoom();
      update();
    });
    wc.on('did-navigate-in-page', (_e, url, isMain) => {
      if (!isMain) return;
      this.url = url;
      if (!this.win.isPrivate && isWeb(url)) history.add(url, wc.getTitle());
      update();
    });
    wc.on('page-title-updated', (_e, title) => {
      this.title = title;
      if (!this.win.isPrivate) history.setTitle(this.url, title);
      update();
    });
    wc.on('page-favicon-updated', (_e, icons) => { const icon = icons.find((i) => /^(https?|data):/.test(i)); if (icon) { this.favicon = icon; update(); } });
    wc.on('did-fail-load', (_e, code, desc, url, isMain) => {
      if (!isMain || code === -3) return; // -3: the load was stopped or replaced, not an error
      this.error = { code, desc, url };
      this.url = url;
      this.loading = false;
      update();
      require('./errors').show(this, wc, { code, desc, url });
    });
    wc.on('render-process-gone', (_e, d) => {
      if (d.reason === 'clean-exit') return;
      this.crashed = true;
      this.loading = false;
      update();
      this.win.layout();
    });
    wc.on('unresponsive', () => this.win.pageUnresponsive(this));
    wc.on('audio-state-changed', (e) => { this.audible = !!e.audible; update(); });
    wc.on('enter-html-full-screen', () => this.win.setPageFullscreen(this, true));
    wc.on('leave-html-full-screen', () => this.win.setPageFullscreen(this, false));
    wc.on('found-in-page', (_e, r) => this.win.onFound(this, r));
    wc.on('zoom-changed', (_e, dir) => this.win.zoom(this, dir === 'in' ? 1 : -1));
    wc.on('update-target-url', (_e, url) => this.win.setStatus(this, url));
    wc.on('focus', () => this.win.pageFocused(this));
    wc.on('destroyed', () => {
      if (!this.view || this._wc !== wc) return; // we closed it on purpose (sleep or forced close)
      const view = this.view;
      this.view = null;
      this.win.removePageView(view);
      this.win.tabGone(this);
    });
  }

  // Remember the per-site zoom like Chrome does.
  applyZoom() {
    const wc = this.wc;
    if (!wc) return;
    const host = hostOf(this.url);
    const z = (host && S.zoom.data[host]) || 1;
    this.zoom = z;
    wc.setZoomFactor(z);
  }

  navState() {
    const wc = this.wc;
    if (!wc) return this.nav;
    try {
      const nh = wc.navigationHistory;
      let entries = nh.getAllEntries().filter((e) => e.url && !e.url.startsWith('chrome-error:'));
      let index = Math.min(nh.getActiveIndex(), entries.length - 1);
      if (entries.length > MAX_NAV_ENTRIES) { const cut = entries.length - MAX_NAV_ENTRIES; entries = entries.slice(cut); index = Math.max(0, index - cut); }
      // page state holds scroll position and form values; skip huge ones
      entries = entries.map((e) => ({ url: e.url, title: e.title || '', ...(e.pageState && e.pageState.length < 20000 ? { pageState: e.pageState } : {}) }));
      return entries.length ? { entries, index } : null;
    } catch { return null; }
  }

  // Memory saver: close the page but keep the tab (it reloads when you come back).
  discard() {
    const wc = this.wc;
    if (!wc) return false;
    this.nav = this.navState();
    this.url = wc.getURL() || this.url;
    const view = this.view;
    this.view = null;
    this.discarded = true;
    this.loading = false;
    this.audible = false;
    this.win.removePageView(view);
    wc.close();
    return true;
  }

  // Close for good. Returns false if the page asked "Leave site?" and the person chose to stay.
  close({ force = false } = {}) {
    const wc = this.wc;
    if (!wc) { if (this.view) { const v = this.view; this.view = null; this.win.removePageView(v); } return true; }
    if (!force && !this.crashed) {
      wc.close({ waitForBeforeUnload: true }); // 'destroyed' (or nothing, if they stay) follows
      return null;
    }
    const view = this.view;
    this.view = null;
    this.win.removePageView(view);
    wc.close();
    return true;
  }

  info() {
    const wc = this.wc;
    let canGoBack = false, canGoForward = false;
    if (wc) { try { canGoBack = wc.navigationHistory.canGoBack(); canGoForward = wc.navigationHistory.canGoForward(); } catch {} }
    else if (this.nav) { canGoBack = this.nav.index > 0; canGoForward = this.nav.index < this.nav.entries.length - 1; }
    return {
      id: this.id, url: this.url, title: this.title || (isNewTab(this.url) ? 'New Tab' : this.url), favicon: this.favicon,
      pinned: this.pinned, loading: this.loading, audible: this.audible, muted: this.muted, crashed: this.crashed,
      asleep: this.discarded && !isNewTab(this.url), error: this.error ? { code: this.error.code } : null,
      zoom: this.zoom, blocked: this.blocked, canGoBack, canGoForward,
    };
  }
}

module.exports = { Tab };
