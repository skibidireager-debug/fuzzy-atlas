// Site permissions (camera, microphone, location, notifications...). Like Chrome: ask once per site,
// remember the answer, and let people change it from the lock icon or Settings.
const { app, dialog, systemPreferences, BrowserWindow } = require('electron');
const { S } = require('./state');
const { originOf, hostOf } = require('./urls');

const ALWAYS = new Set(['fullscreen', 'pointerLock', 'clipboard-sanitized-write', 'keyboardLock', 'speaker-selection', 'storage-access',
  'top-level-storage-access', 'screen-wake-lock', 'persistent-storage', 'background-sync', 'periodic-background-sync', 'mediaKeySystem',
  'midi', 'sensors', 'fileSystem', 'display-capture', 'background-fetch']);
const ASK = {
  camera: { label: 'Use your camera', icon: 'camera' },
  microphone: { label: 'Use your microphone', icon: 'mic' },
  geolocation: { label: 'Know your location', icon: 'location' },
  notifications: { label: 'Show notifications', icon: 'bell' },
  'clipboard-read': { label: 'See text and images you copy', icon: 'clipboard' },
  midiSysex: { label: 'Control your MIDI devices', icon: 'music' },
  'idle-detection': { label: 'Know when you\'re using this device', icon: 'eye' },
  'window-management': { label: 'Manage windows on all your displays', icon: 'window' },
  'local-network-access': { label: 'Look for devices on your local network', icon: 'wifi' },
};
const ALIAS = { 'geolocation-approximate': 'geolocation', 'local-network': 'local-network-access', 'loopback-network': 'local-network-access' };

const privateDecisions = new Map(); // session -> { origin: { perm: decision } } (forgotten when the window closes)

function store(ses) {
  if (ses === require('electron').session.defaultSession) return S.permissions.data;
  if (!privateDecisions.has(ses)) privateDecisions.set(ses, {});
  return privateDecisions.get(ses);
}
function get(ses, origin, perm) { return store(ses)[origin]?.[perm] || null; }
function set(ses, origin, perm, decision) {
  const data = store(ses);
  if (!decision) { if (data[origin]) { delete data[origin][perm]; if (!Object.keys(data[origin]).length) delete data[origin]; } }
  else (data[origin] ||= {})[perm] = decision;
  if (data === S.permissions.data) { S.permissions.save(); S.bus.emit('permissions'); }
}

function requested(permission, details) {
  if (permission === 'media') {
    const types = details.mediaTypes || [];
    const out = [];
    if (types.includes('video')) out.push('camera');
    if (types.includes('audio')) out.push('microphone');
    return out.length ? out : ['camera', 'microphone'];
  }
  return [ALIAS[permission] || permission];
}

function ownerOf(wc) {
  for (const w of S.windows) {
    for (const t of w.tabs) if (t.wc === wc) return { win: w, tab: t };
    for (const [id, p] of w.panels.views) if (p.view.webContents === wc) return { win: w, panelId: id };
  }
  const host = BrowserWindow.fromWebContents(wc);
  return host ? { popup: host } : null;
}

// Ask with the in-browser prompt under the address bar (or a normal dialog for pop-up windows).
const queues = new WeakMap();
function prompt(wc, origin, perms) {
  const owner = ownerOf(wc);
  if (!owner) return Promise.resolve('dismiss');
  if (owner.popup || S.testing === 'dialogs') {
    const text = perms.map((p) => ASK[p].label.toLowerCase()).join(' and ');
    const r = dialog.showMessageBoxSync(owner.popup || owner.win.win, { type: 'question', buttons: ['Allow', 'Block'], defaultId: 0, cancelId: 1, message: `${hostOf(origin) || origin} wants to ${text}` });
    return Promise.resolve(r === 0 ? 'allow' : 'block');
  }
  const win = owner.win;
  const prev = queues.get(win) || Promise.resolve();
  const next = prev.then(() => new Promise((resolve) => {
    if (wc.isDestroyed()) return resolve('dismiss');
    const id = Math.random().toString(36).slice(2);
    let done = false;
    const finish = (d) => { if (done) return; done = true; wc.off('did-start-navigation', onNav); wc.off('destroyed', onGone); win.permissionPrompt = null; win.overlay.hide('permission'); resolve(d); };
    const onNav = (d) => { if (d.isMainFrame && !d.isSameDocument) finish('dismiss'); };
    const onGone = () => finish('dismiss');
    wc.on('did-start-navigation', onNav);
    wc.once('destroyed', onGone);
    win.permissionPrompt = { id, finish, tabId: owner.tab?.id || null };
    if (owner.tab && owner.tab.id !== win.activeId) win.activate(owner.tab.id, { focus: false });
    if (owner.panelId && win.panels.openId !== owner.panelId) win.panels.open(owner.panelId);
    win.showPermissionPrompt({ id, origin, host: hostOf(origin) || origin, perms: perms.map((p) => ({ key: p, ...ASK[p] })), inPanel: !!owner.panelId });
  }));
  queues.set(win, next.catch(() => {}));
  return next;
}

async function macAccess(perms) {
  if (process.platform !== 'darwin') return true;
  for (const p of perms) {
    if (p !== 'camera' && p !== 'microphone') continue;
    const status = systemPreferences.getMediaAccessStatus(p);
    if (status === 'granted') continue;
    if (status === 'not-determined') { if (!(await systemPreferences.askForMediaAccess(p))) return false; continue; }
    return false;
  }
  return true;
}

function setup(ses) {
  ses.setPermissionRequestHandler(async (wc, permission, callback, details) => {
    try {
      if (permission === 'openExternal') return callback(await openExternal(wc, details.externalURL || '', ses));
      if (ALWAYS.has(permission)) return callback(true);
      const perms = requested(permission, details);
      if (!perms.every((p) => ASK[p])) return callback(false);
      const origin = originOf(details.requestingUrl || wc.getURL());
      if (!origin) return callback(false);
      const saved = perms.map((p) => get(ses, origin, p));
      if (saved.some((d) => d === 'block')) return callback(false);
      if (saved.every((d) => d === 'allow')) return callback(await macAccess(perms));
      const decision = await prompt(wc, origin, perms.filter((p, i) => saved[i] !== 'allow'));
      if (decision === 'allow' || decision === 'block') for (const p of perms) set(ses, origin, p, decision);
      if (decision !== 'allow') return callback(false);
      const ok = await macAccess(perms);
      if (!ok) {
        const w = ownerOf(wc)?.win;
        w?.send('toast', { text: `Your Mac is blocking ${perms.includes('camera') ? 'the camera' : 'the microphone'} for Fuzzy Atlas. Turn it on in System Settings › Privacy & Security.`, kind: 'warn' });
      }
      callback(ok);
    } catch (e) {
      console.error('permission', e);
      callback(false);
    }
  });
  ses.setPermissionCheckHandler((wc, permission, requestingOrigin, details) => {
    if (ALWAYS.has(permission)) return true;
    const origin = originOf(requestingOrigin || details?.requestingUrl || '') || requestingOrigin;
    if (permission === 'media') {
      const p = details?.mediaType === 'video' ? 'camera' : details?.mediaType === 'audio' ? 'microphone' : null;
      return p ? get(ses, origin, p) === 'allow' : false;
    }
    const p = ALIAS[permission] || permission;
    return ASK[p] ? get(ses, origin, p) === 'allow' : false;
  });
  ses.setDevicePermissionHandler(() => false);
  ses.on('select-hid-device', (e, _d, cb) => { e.preventDefault(); cb(); });
  ses.on('select-serial-port', (e, _l, _wc, cb) => { e.preventDefault(); cb(''); });
  ses.on('select-usb-device', (e, _d, cb) => { e.preventDefault(); cb(); });
}

// A link wants to open another app (mailto:, zoommtg:, spotify: ...). Ask first, like Chrome.
async function openExternal(wc, url, ses) {
  let scheme = '';
  try { scheme = new URL(url).protocol.replace(':', ''); } catch { return false; }
  if (/^(javascript|data|file|blob|about|chrome|atlas|devtools)$/i.test(scheme)) return false;
  const appName = app.getApplicationNameForProtocol(url);
  if (!appName) return false;
  const origin = originOf(wc.getURL()) || 'this page';
  if (get(ses, origin, 'external:' + scheme) === 'allow') return true;
  if (S.testing) return false;
  const owner = ownerOf(wc);
  const parent = owner?.popup || owner?.win?.win;
  const r = await dialog.showMessageBox(parent, {
    type: 'question', buttons: [`Open ${appName}`, 'Cancel'], defaultId: 0, cancelId: 1,
    message: `Open ${appName}?`, detail: `${hostOf(origin) || origin} wants to open this app.`,
    checkboxLabel: `Always allow ${hostOf(origin) || 'this site'} to open ${scheme}: links`, checkboxChecked: false,
  });
  if (r.response !== 0) return false;
  if (r.checkboxChecked && origin.startsWith('http')) set(ses, origin, 'external:' + scheme, 'allow');
  return true;
}

function listFor(origin, ses) {
  const saved = store(ses)[origin] || {};
  return Object.keys(ASK).map((k) => ({ key: k, label: ASK[k].label, decision: saved[k] || 'ask' }));
}

function all() { return S.permissions.data; }

module.exports = { setup, get, set, listFor, all, ASK, ownerOf };
