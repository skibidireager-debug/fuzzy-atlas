// Shared state: the saved data files, the open windows, and an event bus so every window
// (and every internal page) hears when something changes.
const { EventEmitter } = require('events');
const store = require('./store');

const S = {
  bus: new EventEmitter(),
  windows: new Set(),         // AtlasWindow instances
  lastFocused: null,          // the AtlasWindow used last
  google: { signedIn: false, name: '', email: '', avatar: '', unread: null },
  update: null,               // { version, notes } when a newer version is out
  quitting: false,
  testing: !!process.env.ATLAS_TEST,
};
S.bus.setMaxListeners(100);

function init() {
  S.settings = store.settingsFile();
  S.bookmarks = store.bookmarksFile();
  S.history = store.historyFile();
  S.session = store.sessionFile();
  S.sidebar = store.sidebarFile();
  S.permissions = store.permissionsFile();
  S.zoom = store.zoomFile();
  S.claudeLog = store.claudeLogFile();
}

const settings = () => S.settings.data;

function updateSettings(patch, { trusted = false } = {}) {
  const cur = S.settings.data;
  const changed = [];
  const isObj = (x) => x && typeof x === 'object' && !Array.isArray(x);
  for (const [k, v] of Object.entries(patch || {})) {
    const rule = store.SETTING_RULES[k];
    if (!trusted && !rule) continue;
    const next = isObj(v) && isObj(cur[k]) ? { ...cur[k], ...v } : v; // objects merge (e.g. just the wallpaper blur)
    if (rule && !rule(next)) continue;
    if (JSON.stringify(cur[k]) === JSON.stringify(next)) continue;
    cur[k] = next;
    changed.push(k);
  }
  if (changed.length) { S.settings.save(); S.bus.emit('settings', changed); }
  return changed;
}

// The window to use for something that isn't tied to one (menu commands, Claude, links from other apps).
function activeWindow({ allowPrivate = true } = {}) {
  const live = [...S.windows].filter((w) => !w.closed && (allowPrivate || !w.isPrivate));
  if (S.lastFocused && live.includes(S.lastFocused)) return S.lastFocused;
  return live[live.length - 1] || null;
}

module.exports = { S, init, settings, updateSettings, activeWindow };
