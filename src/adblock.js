// Ad and tracker blocker, using Ghostery's open-source engine (EasyList, EasyPrivacy and more).
// The filter lists download once, then load from a cache and refresh weekly.
const { session, webContents } = require('electron');
const fs = require('fs');
const path = require('path');
const { ElectronBlocker } = require('@ghostery/adblocker-electron');

let blocker = null;
let loading = null;
const counts = new Map(); // webContents id -> ads blocked on its current page
let allowed = () => false; // (site) => true if the person turned the blocker off for this site
let onCount = () => {};

const site = (url) => { try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return ''; } };
const siteOf = (wcId) => { try { const wc = webContents.fromId(wcId); return wc ? site(wc.getURL()) : ''; } catch { return ''; } };

async function load(dir) {
  const cache = path.join(dir, 'adblock-engine.bin');
  try { if (Date.now() - fs.statSync(cache).mtimeMs > 7 * 864e5) fs.unlinkSync(cache); } catch {}
  const b = await ElectronBlocker.fromPrebuiltAdsAndTracking(fetch, {
    path: cache, read: fs.promises.readFile, write: fs.promises.writeFile,
  });
  // Skip sites the person allowed. The engine's hooks are plain properties, so wrap them.
  const req = b.onBeforeRequest;
  b.onBeforeRequest = (details, cb) => (details.webContentsId && allowed(siteOf(details.webContentsId)) ? cb({}) : req(details, cb));
  const cos = b.onInjectCosmeticFilters;
  b.onInjectCosmeticFilters = async (event, url, msg) => (allowed(site(url)) ? undefined : cos(event, url, msg));
  b.on('request-blocked', (r) => {
    if (!r.tabId) return;
    const n = (counts.get(r.tabId) || 0) + 1;
    counts.set(r.tabId, n);
    onCount(r.tabId, n);
  });
  return b;
}

// other sessions to block ads in too (private tabs)
const extra = [];
let enabledNow = false;
function addSession(s) {
  if (extra.includes(s)) return;
  extra.push(s);
  try { if (enabledNow && blocker && !blocker.isBlockingEnabled(s)) blocker.enableBlockingInSession(s); } catch {}
}

// Turn blocking on or off. Returns true when it's on.
async function setEnabled(on, { dir, isAllowed, onBlocked, onError }) {
  allowed = isAllowed || allowed;
  onCount = onBlocked || onCount;
  enabledNow = !!on;
  const all = [session.defaultSession, ...extra];
  if (!on) {
    for (const s of all) { try { if (blocker?.isBlockingEnabled(s)) blocker.disableBlockingInSession(s); } catch {} }
    return false;
  }
  try {
    if (!blocker) blocker = await (loading ||= load(dir));
    for (const s of all) { try { if (!blocker.isBlockingEnabled(s)) blocker.enableBlockingInSession(s); } catch (e) { if (s === session.defaultSession) throw e; } }
    return true;
  } catch (e) {
    loading = null;
    onError?.(e);
    return false;
  }
}

module.exports = {
  setEnabled,
  addSession,
  count: (wcId) => counts.get(wcId) || 0,
  reset: (wcId) => counts.delete(wcId),
  site,
};
