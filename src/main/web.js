// Things every web page view needs, whether it's a tab, a sidebar panel or a pop-up window:
// opening links, "Leave site?" prompts, blocking web pages from opening our own pages, keyboard shortcuts.
const { dialog, BrowserWindow } = require('electron');
const path = require('path');
const { isInternal } = require('./urls');

const PAGES_PRELOAD = path.join(__dirname, '..', 'preload', 'pages.js');

const webPrefs = (ses) => ({
  session: ses,
  sandbox: true,
  contextIsolation: true,
  nodeIntegration: false,
  preload: PAGES_PRELOAD,
  spellcheck: true,
  safeDialogs: true,
  scrollBounce: process.platform === 'darwin',
});

// Popups that sites open with window.open(url, name, 'width=..') — sign-in windows for example.
function popupOptions(ses) {
  return {
    autoHideMenuBar: true,
    minWidth: 300, minHeight: 200,
    webPreferences: webPrefs(ses),
  };
}

function guard(wc, { getWindow, onShortcut }) {
  // A web page may not open our own pages (atlas://settings etc.) by itself.
  wc.on('will-navigate', (e) => {
    const from = wc.getURL();
    if (isInternal(e.url) && from && !isInternal(from)) e.preventDefault();
  });
  wc.on('will-frame-navigate', (e) => {
    if (!e.isMainFrame && isInternal(e.url)) e.preventDefault();
  });
  // "Leave site? Changes you made may not be saved." — without this, such pages can't be closed or left.
  wc.on('will-prevent-unload', (e) => {
    const win = getWindow();
    const opts = { type: 'question', buttons: ['Leave', 'Stay'], defaultId: 0, cancelId: 1, message: 'Leave this site?', detail: 'Changes you made may not be saved.' };
    if (process.env.ATLAS_TEST) { e.preventDefault(); return; }
    const choice = win && !win.isDestroyed() ? dialog.showMessageBoxSync(win, opts) : dialog.showMessageBoxSync(opts);
    if (choice === 0) e.preventDefault();
  });
  wc.on('before-input-event', (e, input) => { if (onShortcut && onShortcut(input)) e.preventDefault(); });
  // Bluetooth / device pickers: never pick a device without asking (Electron would pick the first one).
  wc.on('select-bluetooth-device', (e, _list, cb) => { e.preventDefault(); cb(''); });
  wc.setVisualZoomLevelLimits(1, 3).catch(() => {});
}

// For pop-up windows a site opened: same rules, plus their own links/popups.
function setupPopup(child, { atlasWin, ses }) {
  const wc = child.webContents;
  guard(wc, { getWindow: () => child, onShortcut: (input) => atlasWin?.handleShortcut(input, 'popup') });
  wc.setWindowOpenHandler((d) => atlasWin && !atlasWin.closed ? atlasWin.windowOpen(d, { fromPopup: true }) : { action: 'deny' });
  wc.on('context-menu', (_e, p) => atlasWin && !atlasWin.closed && require('./menus').pageMenu(atlasWin, wc, p, child));
  wc.on('page-title-updated', (_e, t) => child.setTitle(t || 'Fuzzy Atlas'));
}

module.exports = { webPrefs, popupOptions, guard, setupPopup, PAGES_PRELOAD, BrowserWindow };
