// Remembers open windows and tabs (with their back/forward history) so they come back after a restart,
// and keeps a list of recently closed tabs for "Reopen closed tab".
const { S, settings } = require('./state');
const { isNewTab } = require('./urls');

let timer = null;
let lastClosedWindow = null;   // the last window someone closed (restored if it was the last one)

function windowData(w) {
  return {
    bounds: w.win.isDestroyed() ? null : w.win.getNormalBounds(),
    maximized: !w.win.isDestroyed() && w.win.isMaximized(),
    active: Math.max(0, w.tabs.findIndex((t) => t.id === w.activeId)),
    tabs: w.tabs.map((t) => ({ url: t.url, title: t.title, favicon: t.favicon && t.favicon.length < 2000 ? t.favicon : '', pinned: t.pinned, nav: t.navState() })),
  };
}

function snapshot() {
  const wins = [...S.windows].filter((w) => !w.isPrivate && !w.closed && w.tabs.length);
  if (wins.length) return wins.map(windowData);
  return lastClosedWindow ? [lastClosedWindow] : [];
}

function saveNow() {
  clearTimeout(timer);
  timer = null;
  S.session.data.windows = snapshot();
  S.session.flush();
}

function saveSoon() {
  if (timer) return;
  timer = setTimeout(() => { timer = null; S.session.data.windows = snapshot(); S.session.save(); }, 1200);
}

// A window is closing (not because the app is quitting).
function windowClosing(w) {
  if (w.isPrivate) return;
  const others = [...S.windows].filter((x) => x !== w && !x.isPrivate && !x.closed);
  const data = windowData(w);
  // keep the last window's tabs so they come back next time (unless only a new tab was open)
  lastClosedWindow = !others.length && data.tabs.some((t) => !isNewTab(t.url)) ? data : null;
  setImmediate(saveSoon);
}

function rememberClosed(tab, index) {
  const nav = tab.closingNav || tab.navState();
  const list = S.session.data.closed || (S.session.data.closed = []);
  list.push({ url: tab.url, title: tab.title, favicon: tab.favicon && tab.favicon.length < 2000 ? tab.favicon : '', nav, index, at: Date.now() });
  if (list.length > 25) list.splice(0, list.length - 25);
  S.session.save();
}

function reopenClosed(win) {
  const list = S.session.data.closed || [];
  const t = list.pop();
  if (!t) return false;
  S.session.save();
  win.newTab(t.url, { nav: t.nav, title: t.title, favicon: t.favicon, index: Math.min(t.index ?? win.tabs.length, win.tabs.length) });
  return true;
}

function recentlyClosed() { return (S.session.data.closed || []).slice().reverse(); }

// What to open when Fuzzy Atlas starts.
function startupWindows() {
  const st = settings();
  const saved = (S.session.data.windows || []).filter((w) => w.tabs?.length);
  if (st.startup === 'restore' && saved.length) return saved;
  // Pinned tabs always come back, like Chrome.
  const pinned = saved.flatMap((w) => w.tabs.filter((t) => t.pinned));
  const bounds = saved[0]?.bounds || null;
  let tabs = [];
  if (st.startup === 'pages' && st.startupPages.length) tabs = st.startupPages.map((url) => ({ url }));
  else tabs = [{ url: 'atlas://newtab/' }];
  return [{ bounds, maximized: saved[0]?.maximized, tabs: [...pinned, ...tabs], active: pinned.length }];
}

module.exports = { saveNow, saveSoon, windowClosing, rememberClosed, reopenClosed, recentlyClosed, startupWindows };
