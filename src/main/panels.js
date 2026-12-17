// Sidebar panels: each sidebar site gets its own page view that opens next to your tab and keeps
// running in the background (music keeps playing, chats keep their unread counts).
const { WebContentsView } = require('electron');
const sidebar = require('./sidebar');
const { webPrefs, guard } = require('./web');

const chromeVersion = process.versions.chrome.split('.')[0];
const MOBILE_UA = `Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${chromeVersion}.0.0.0 Mobile Safari/537.36`;

function unreadFrom(title) {
  const t = String(title || '');
  const m = t.match(/^\((\d{1,5})\)/) || t.match(/\((\d{1,5})\)/) || t.match(/\b(\d{1,5}) (?:unread|new)\b/i);
  return m ? Number(m[1]) : 0;
}

class SidePanels {
  constructor(win) {
    this.win = win;
    this.views = new Map();   // site id -> { view, title, url, loading, audible, badge }
    this.openId = null;
  }

  get(id) { return this.views.get(id); }

  open(id) {
    const site = sidebar.get(id);
    if (!site) return;
    if (sidebar.isNotes(site)) { this.openId = id; this.win.layout(); this.win.changed(); return; }
    this.ensure(site);
    this.openId = id;
    this.win.layout();
    this.win.changed();
    const p = this.views.get(id);
    setTimeout(() => { const wc = p.view.webContents; if (this.openId === id && wc && !wc.isDestroyed()) wc.focus(); }, 60);
  }

  close() {
    if (!this.openId) return;
    this.openId = null;
    this.win.layout();
    this.win.changed();
    this.win.focusActive();
  }

  toggle(id) { if (this.openId === id) this.close(); else this.open(id); }

  ensure(site) {
    if (this.views.has(site.id)) return this.views.get(site.id);
    const view = new WebContentsView({ webPreferences: webPrefs(this.win.session) });
    view.setBackgroundColor('#ffffffff');
    view.setVisible(false);
    const p = { view, title: site.title, url: site.url, loading: true, audible: false, badge: 0 };
    this.views.set(site.id, p);
    this.win.addPageView(view);
    const wc = view.webContents;
    const id = site.id;
    if (site.mobile) wc.setUserAgent(MOBILE_UA);
    guard(wc, { getWindow: () => this.win.win, onShortcut: (input) => this.win.handleShortcut(input, 'panel') });
    // links that open a new window go to a normal tab; sign-in pop-ups stay pop-ups
    wc.setWindowOpenHandler((d) => this.win.windowOpen(d, { fromPanel: true }));
    wc.on('did-create-window', (child) => require('./web').setupPopup(child, { atlasWin: this.win }));
    wc.on('context-menu', (_e, params) => require('./menus').pageMenu(this.win, wc, params));
    wc.on('page-title-updated', (_e, title) => {
      p.title = title;
      const n = unreadFrom(title);
      if (n !== p.badge) { p.badge = n; this.win.changed(); }
      if (this.openId === id) this.win.changed();
    });
    wc.on('page-favicon-updated', (_e, icons) => {
      const icon = icons.find((i) => /^https?:/.test(i));
      const s = sidebar.get(id);
      if (icon && s && s.icon !== icon) sidebar.update(id, { icon });
    });
    wc.on('did-start-loading', () => { p.loading = true; if (this.openId === id) this.win.changed(); });
    wc.on('did-stop-loading', () => { p.loading = false; p.url = wc.getURL(); this.win.changed(); });
    wc.on('did-navigate', (_e, url) => { p.url = url; this.win.changed(); });
    wc.on('did-navigate-in-page', (_e, url, main) => { if (main) { p.url = url; this.win.changed(); } });
    wc.on('audio-state-changed', (e) => { p.audible = !!e.audible; this.win.changed(); });
    wc.on('render-process-gone', (_e, d) => { if (d.reason !== 'clean-exit') this.unload(id); });
    wc.on('did-fail-load', (_e, code, desc, url, isMain) => { if (isMain && code !== -3) require('./errors').show({ error: { url } }, wc, { code, desc, url }); });
    wc.loadURL(site.url).catch(() => {});
    return p;
  }

  unload(id) {
    const p = this.views.get(id);
    if (!p) return;
    this.views.delete(id);
    this.win.removePageView(p.view);
    const wc = p.view.webContents;
    if (wc && !wc.isDestroyed()) wc.close();
    if (this.openId === id) this.openId = null;
    this.win.layout();
    this.win.changed();
  }

  command(id, cmd) {
    const site = sidebar.get(id);
    const p = this.views.get(id);
    const wc0 = p?.view.webContents;
    const wc = wc0 && !wc0.isDestroyed() ? wc0 : null;
    switch (cmd) {
      case 'back': if (wc?.navigationHistory.canGoBack()) wc.navigationHistory.goBack(); break;
      case 'forward': if (wc?.navigationHistory.canGoForward()) wc.navigationHistory.goForward(); break;
      case 'reload': wc?.reload(); break;
      case 'home': if (wc && site) wc.loadURL(site.url).catch(() => {}); break;
      case 'open-in-tab': if (wc) { this.win.newTab(wc.getURL()); this.close(); } break;
      case 'unload': this.unload(id); break;
      case 'mobile': if (site) {
        const mobile = !site.mobile;
        sidebar.update(id, { mobile });
        if (wc) { wc.setUserAgent(mobile ? MOBILE_UA : require('electron').app.userAgentFallback); wc.reload(); }
      } break;
      case 'devtools': wc?.openDevTools({ mode: 'detach' }); break;
    }
    this.win.changed();
  }

  layout(show, radius) {
    const r = this.win.rects.panel;
    for (const [id, p] of this.views) {
      const visible = show && id === this.openId && r && r.width > 40 && r.height > 40;
      if (visible) {
        p.view.setBounds({ x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height) });
        p.view.setBorderRadius(radius ? 8 : 0);
      }
      p.view.setVisible(!!visible);
    }
  }

  // Sites were removed or changed in Settings: drop views for sites that are gone.
  sync() {
    for (const id of [...this.views.keys()]) if (!sidebar.get(id)) this.unload(id);
    if (this.openId && !sidebar.get(this.openId)) this.openId = null;
  }

  info() {
    const openSite = this.openId ? sidebar.get(this.openId) : null;
    if (openSite && sidebar.isNotes(openSite)) return { openId: this.openId, live: Object.fromEntries([...this.views].map(([id, p]) => [id, { badge: p.badge, audible: p.audible }])), panel: { notes: true, title: 'Notes' } };
    const open = this.openId ? this.views.get(this.openId) : null;
    let canGoBack = false;
    try { const wc = open?.view.webContents; canGoBack = !!(wc && !wc.isDestroyed() && wc.navigationHistory.canGoBack()); } catch {}
    return {
      openId: this.openId,
      live: Object.fromEntries([...this.views].map(([id, p]) => [id, { badge: p.badge, audible: p.audible }])),
      panel: open ? { title: open.title, url: open.url, loading: open.loading, canGoBack } : null,
    };
  }

  destroy() {
    for (const p of this.views.values()) { const wc = p.view.webContents; if (wc && !wc.isDestroyed()) wc.close(); }
    this.views.clear();
  }
}

module.exports = { SidePanels, MOBILE_UA, unreadFrom };
