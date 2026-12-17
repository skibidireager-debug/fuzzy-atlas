// Ad and tracker blocker (Ghostery's open-source engine with EasyList/EasyPrivacy-style lists).
// We install the hooks ourselves so it works in private windows too and can be turned off per site.
const { ipcMain, webContents } = require('electron');
const fs = require('fs');
const path = require('path');
const { S, settings } = require('./state');
const { hostOf } = require('./urls');

let blocker = null;
let loading = null;
let ipcReady = false;
const hooked = new WeakSet();
const NEVER = /(^|\.)(accounts\.google\.com|claude\.ai|anthropic\.com|chatgpt\.com|openai\.com)$/;

const enabled = () => settings().adblock !== false;
function pageHost(wcId) {
  try { const wc = webContents.fromId(wcId); return wc ? hostOf(wc.getURL()) : ''; } catch { return ''; }
}
function allowedHost(host) {
  if (!host) return false;
  return NEVER.test(host) || (settings().adblockAllow || []).includes(host);
}
const skip = (details) => !blocker || !enabled() || (details.webContentsId && allowedHost(pageHost(details.webContentsId)));

async function load() {
  const { ElectronBlocker } = require('@ghostery/adblocker-electron');
  const cache = path.join(require('electron').app.getPath('userData'), 'adblock-engine.bin');
  try { if (Date.now() - fs.statSync(cache).mtimeMs > 7 * 864e5) fs.unlinkSync(cache); } catch {}
  const b = await ElectronBlocker.fromPrebuiltAdsAndTracking(fetch, { path: cache, read: fs.promises.readFile, write: fs.promises.writeFile });
  b.on('request-blocked', (r) => { if (r.tabId) counted(r.tabId); });
  return b;
}

const pendingCounts = new Map();
let countTimer = null;
function counted(wcId) {
  pendingCounts.set(wcId, (pendingCounts.get(wcId) || 0) + 1);
  if (countTimer) return;
  countTimer = setTimeout(() => {
    countTimer = null;
    for (const [id, n] of pendingCounts) {
      for (const w of S.windows) for (const t of w.tabs) if (t.wc && t.wc.id === id) { t.blocked += n; w.changed(); }
    }
    pendingCounts.clear();
  }, 300);
}

function hook(ses) {
  if (hooked.has(ses)) return;
  hooked.add(ses);
  ses.webRequest.onBeforeRequest({ urls: ['<all_urls>'] }, (details, cb) => {
    if (skip(details)) return cb({});
    try { blocker.onBeforeRequest(details, cb); } catch { cb({}); }
  });
  ses.webRequest.onHeadersReceived({ urls: ['<all_urls>'] }, (details, cb) => {
    if (skip(details)) return cb({});
    try { blocker.onHeadersReceived(details, cb); } catch { cb({}); }
  });
  try { ses.registerPreloadScript({ type: 'frame', filePath: require.resolve('@ghostery/adblocker-electron-preload') }); } catch (e) { console.error('adblock preload', e.message); }
  if (!ipcReady) {
    ipcReady = true;
    ipcMain.handle('@ghostery/adblocker/inject-cosmetic-filters', (event, url, msg) => {
      if (!blocker || !enabled() || allowedHost(hostOf(url)) || allowedHost(hostOf(event.sender.getURL()))) return undefined;
      return blocker.onInjectCosmeticFilters(event, url, msg);
    });
    ipcMain.handle('@ghostery/adblocker/is-mutation-observer-enabled', (event) => (blocker ? blocker.onIsMutationObserverEnabled(event) : false));
  }
}

// Load the filter lists (from the cache when possible). Safe to call more than once.
async function start(sessions) {
  for (const s of sessions) hook(s);
  if (!enabled() || blocker) return !!blocker;
  try {
    blocker = await (loading ||= load());
    return true;
  } catch (e) {
    loading = null;
    console.error('Ad blocker could not start:', e.message);
    return false;
  }
}

function allowSite(host, allow) {
  const list = new Set(settings().adblockAllow || []);
  if (allow) list.add(host); else list.delete(host);
  require('./state').updateSettings({ adblockAllow: [...list] });
}

module.exports = { start, hook, allowSite, allowedHost };
