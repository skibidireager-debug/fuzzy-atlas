// Pop-ups that need to sit on top of web pages (address bar suggestions, downloads, permission prompts).
// Web pages are native views drawn above the browser's own HTML, so these live in their own
// see-through view that is stacked above everything else and sized to just the pop-up.
const { WebContentsView } = require('electron');
const path = require('path');

const PRELOAD = path.join(__dirname, '..', 'preload', 'overlay.js');

class Overlay {
  constructor(win) {
    this.win = win;
    this.view = null;
    this.ready = false;
    this.kind = null;
    this.pending = null;
    this.rect = null;
  }

  ensure() {
    if (this.view) return;
    this.view = new WebContentsView({ webPreferences: {
      session: this.win.uiSession, preload: PRELOAD, sandbox: true, contextIsolation: true, spellcheck: false, backgroundThrottling: false,
    } });
    this.view.setBackgroundColor('#00000000');
    this.view.setVisible(false);
    this.win.win.contentView.addChildView(this.view);
    const wc = this.view.webContents;
    wc.on('did-finish-load', () => { this.ready = true; if (this.pending) { wc.send('overlay', this.pending); this.pending = null; } });
    wc.on('before-input-event', (e, input) => { if (this.win.handleShortcut(input, 'overlay')) e.preventDefault(); });
    wc.on('will-navigate', (e) => e.preventDefault());
    wc.setWindowOpenHandler(() => ({ action: 'deny' }));
    wc.on('render-process-gone', () => { this.view = null; this.ready = false; this.kind = null; });
    wc.loadURL('atlas://ui/overlay.html');
  }

  send(msg) {
    const wc = this.view && this.view.webContents;
    if (!wc || wc.isDestroyed()) return;
    if (this.ready) wc.send('overlay', msg);
    else this.pending = msg;
  }

  raise() { if (this.view) this.win.win.contentView.addChildView(this.view); }

  // The view is exactly the size of the pop-up card, with natively rounded corners, so nothing depends on
  // see-through views (which can't show a web page underneath on Windows and Linux).
  show(kind, rect, data, { focus = false, radius = 14 } = {}) {
    this.ensure();
    this.kind = kind;
    this.rect = rect;
    const t = this.win.themeInfo();
    this.view.setBackgroundColor(t.dark ? '#24242c' : '#ffffff');
    this.view.setBorderRadius(radius);
    this.view.setBounds({ x: Math.round(rect.x), y: Math.round(rect.y), width: Math.max(1, Math.round(rect.width)), height: Math.max(1, Math.round(rect.height)) });
    this.raise();
    this.view.setVisible(true);
    this.send({ op: 'show', kind, data, focus, theme: this.win.themeInfo() });
    if (focus) this.view.webContents.focus();
  }

  update(data, rect) {
    if (!this.view || !this.kind) return;
    if (rect) { this.rect = rect; this.view.setBounds({ x: Math.round(rect.x), y: Math.round(rect.y), width: Math.max(1, Math.round(rect.width)), height: Math.max(1, Math.round(rect.height)) }); }
    this.send({ op: 'update', kind: this.kind, data, theme: this.win.themeInfo() });
  }

  hide(kind) {
    if (!this.view || !this.kind || (kind && kind !== this.kind)) return;
    const was = this.kind;
    this.kind = null;
    this.view.setVisible(false);
    this.send({ op: 'hide' });
    this.win.overlayClosed(was);
  }

  isOpen(kind) { return !!this.kind && (!kind || this.kind === kind); }

  destroy() {
    const wc = this.view && this.view.webContents;
    if (wc && !wc.isDestroyed()) wc.close();
    this.view = null;
  }
}

// The little link-preview bubble at the bottom of the page ("https://..." when you hover a link).
class StatusBubble {
  constructor(win) { this.win = win; this.view = null; this.ready = false; this.text = ''; this.timer = null; this.pendingText = null; }
  ensure() {
    if (this.view) return;
    this.view = new WebContentsView({ webPreferences: { session: this.win.uiSession, preload: PRELOAD, sandbox: true, contextIsolation: true, spellcheck: false } });
    this.view.setBackgroundColor('#00000000');
    this.view.setVisible(false);
    this.win.win.contentView.addChildView(this.view);
    const wc = this.view.webContents;
    wc.on('did-finish-load', () => { this.ready = true; if (this.pendingText != null) this.paint(this.pendingText); });
    wc.on('will-navigate', (e) => e.preventDefault());
    wc.loadURL('atlas://ui/overlay.html?status=1');
  }
  raise() { if (this.view) this.win.win.contentView.addChildView(this.view); }
  paint(text) {
    if (!this.ready) { this.pendingText = text; return; }
    this.pendingText = null;
    this.view.webContents.send('overlay', { op: 'status', text, theme: this.win.themeInfo() });
  }
  set(text, rect, cursor) {
    clearTimeout(this.timer);
    if (!text) { this.timer = setTimeout(() => { if (this.view) this.view.setVisible(false); this.text = ''; }, 120); return; }
    this.ensure();
    const width = Math.min(Math.max(120, text.length * 7 + 24), Math.max(160, rect.width * 0.6));
    const height = 26;
    let x = rect.x + 4;
    const y = rect.y + rect.height - height - 4;
    // keep out from under the mouse
    if (cursor && cursor.y > y - 20 && cursor.x < x + width + 20) x = rect.x + rect.width - width - 4;
    const t = this.win.themeInfo();
    this.view.setBackgroundColor(t.dark ? '#24242c' : '#ffffff');
    this.view.setBorderRadius(7);
    this.view.setBounds({ x: Math.round(x), y: Math.round(y), width: Math.round(width), height });
    this.text = text;
    this.cursor = cursor;
    this.paint(text);
    this.raise();
    this.view.setVisible(true);
  }
  // the page moved (panel opened, window resized): keep the bubble on the page
  relayout(rect) {
    if (!this.text || !this.view || !this.view.getVisible() || !rect || rect.width < 2) return;
    this.set(this.text, rect, this.cursor);
  }
  hideNow() { clearTimeout(this.timer); if (this.view) this.view.setVisible(false); this.text = ''; }
  destroy() { const wc = this.view && this.view.webContents; if (wc && !wc.isDestroyed()) wc.close(); this.view = null; }
}

// Short messages ("Bookmarked", "Download finished") shown at the bottom of the page.
class Toast {
  constructor(win) { this.win = win; this.view = null; this.ready = false; this.pending = null; this.timer = null; }
  ensure() {
    if (this.view) return;
    this.view = new WebContentsView({ webPreferences: { session: this.win.uiSession, preload: PRELOAD, sandbox: true, contextIsolation: true, spellcheck: false } });
    this.view.setBackgroundColor('#00000000');
    this.view.setVisible(false);
    this.win.win.contentView.addChildView(this.view);
    const wc = this.view.webContents;
    wc.on('did-finish-load', () => { this.ready = true; if (this.pending) { wc.send('overlay', this.pending); this.pending = null; } });
    wc.on('will-navigate', (e) => e.preventDefault());
    wc.on('render-process-gone', () => { this.view = null; this.ready = false; });
    wc.loadURL('atlas://ui/overlay.html?toast=1');
  }
  raise() { if (this.view && this.view.getVisible?.() !== false) this.win.win.contentView.addChildView(this.view); }
  show(t) {
    if (!t || !t.text || this.win.closed) return;
    this.ensure();
    const c = this.win.rects.content;
    const width = Math.max(260, Math.min(480, c.width - 32));
    const height = 56;
    const th = this.win.themeInfo();
    this.view.setBackgroundColor(th.dark ? '#2a2a33' : '#ffffff');
    this.view.setBorderRadius(14);
    this.view.setBounds({ x: Math.round(c.x + (c.width - width) / 2), y: Math.round(c.y + c.height - height - 18), width: Math.round(width), height });
    this.win.win.contentView.addChildView(this.view);
    this.view.setVisible(true);
    const msg = { op: 'toast', data: t, theme: this.win.themeInfo() };
    if (this.ready) this.view.webContents.send('overlay', msg); else this.pending = msg;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.hide(), t.duration || (t.action ? 8000 : 4500));
  }
  hide() { clearTimeout(this.timer); if (this.view) this.view.setVisible(false); }
  destroy() { clearTimeout(this.timer); const wc = this.view && this.view.webContents; if (wc && !wc.isDestroyed()) wc.close(); this.view = null; }
}

module.exports = { Overlay, StatusBubble, Toast };
