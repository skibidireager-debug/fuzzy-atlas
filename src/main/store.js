// Everything Fuzzy Atlas saves lives in small JSON files in <userData>/data.
// Writes are atomic (write a temp file, then rename) so a crash can't leave a half-written file.
const { app } = require('electron');
const fs = require('fs');
const path = require('path');

const dataDir = () => path.join(app.getPath('userData'), 'data');
const clone = (v) => JSON.parse(JSON.stringify(v));
const all = new Set();

class JsonFile {
  constructor(name, defaults, { delay = 400 } = {}) {
    this.file = path.join(dataDir(), name);
    this.defaults = defaults;
    this.delay = delay;
    this.timer = null;
    this.listeners = new Set();
    this.data = this.read();
    all.add(this);
  }
  read() {
    for (const f of [this.file, this.file + '.bak']) {
      try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch {}
    }
    return clone(this.defaults);
  }
  exists() { return fs.existsSync(this.file); }
  save() {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.flush(), this.delay);
    for (const fn of this.listeners) { try { fn(this.data); } catch (e) { console.error(e); } }
  }
  flush() {
    clearTimeout(this.timer);
    this.timer = null;
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      const tmp = this.file + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(this.data));
      try { fs.copyFileSync(this.file, this.file + '.bak'); } catch {}
      fs.renameSync(tmp, this.file);
    } catch (e) { console.error('Could not save', this.file, e.message); }
  }
  onChange(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
}

function flushAll() { for (const f of all) if (f.timer) f.flush(); }

// ---------------- settings ----------------
const SETTINGS_DEFAULTS = {
  version: 1,
  theme: 'system',                 // system | light | dark
  accent: '#7c5cff',
  look: 'glass',                   // glass (wallpaper behind everything) | classic
  wallpaper: { kind: 'builtin', id: 'aurora', blur: 0, dim: 0.1, rotate: 'off' }, // kind: builtin|daily|custom|color
  showBookmarksBar: false,
  showHomeButton: false,
  searchEngine: 'google',
  customSearch: '',
  startup: 'restore',              // restore | newtab | pages
  startupPages: [],
  sidebarVisible: true,
  sidebarSide: 'left',
  panelWidth: 420,
  newtab: { shortcuts: true, clock: true, greeting: true, apps: true, dailyCredit: true },
  shortcuts: null,                 // your own new-tab shortcuts; null = most visited
  name: '',
  adblock: true,
  adblockAllow: [],
  memorySaver: true,
  memorySaverMinutes: 60,
  downloadDir: '',
  askWhereToSave: false,
  claudeEnabled: true,
  claudeConnectedAt: 0,
  autoUpdate: true,
  onboarded: false,
  migratedFromV0: false,
  customWallpapers: [],
};

function mergeDefaults(data, defaults) {
  const out = { ...clone(defaults), ...data };
  for (const k of Object.keys(defaults)) {
    if (defaults[k] && typeof defaults[k] === 'object' && !Array.isArray(defaults[k])) out[k] = { ...defaults[k], ...(data[k] || {}) };
  }
  return out;
}

const settingsFile = () => {
  const f = new JsonFile('settings.json', SETTINGS_DEFAULTS);
  f.data = mergeDefaults(f.data || {}, SETTINGS_DEFAULTS);
  return f;
};

// Only these settings can be changed from the browser's pages, with these checks.
const SETTING_RULES = {
  theme: (v) => ['system', 'light', 'dark'].includes(v),
  accent: (v) => /^#[0-9a-f]{6}$/i.test(v),
  look: (v) => ['glass', 'classic'].includes(v),
  wallpaper: (v) => v && typeof v === 'object' && ['builtin', 'daily', 'custom', 'color'].includes(v.kind),
  showBookmarksBar: (v) => typeof v === 'boolean',
  showHomeButton: (v) => typeof v === 'boolean',
  searchEngine: (v) => typeof v === 'string' && v.length < 20,
  customSearch: (v) => typeof v === 'string' && (v === '' || /^https?:\/\/.+%s/.test(v)),
  startup: (v) => ['restore', 'newtab', 'pages'].includes(v),
  startupPages: (v) => Array.isArray(v) && v.length <= 20 && v.every((u) => typeof u === 'string'),
  sidebarVisible: (v) => typeof v === 'boolean',
  sidebarSide: (v) => ['left', 'right'].includes(v),
  panelWidth: (v) => Number.isFinite(v) && v >= 260 && v <= 1200,
  newtab: (v) => v && typeof v === 'object',
  shortcuts: (v) => v === null || (Array.isArray(v) && v.length <= 24),
  name: (v) => typeof v === 'string' && v.length <= 60,
  adblock: (v) => typeof v === 'boolean',
  adblockAllow: (v) => Array.isArray(v),
  memorySaver: (v) => typeof v === 'boolean',
  memorySaverMinutes: (v) => Number.isFinite(v) && v >= 5 && v <= 24 * 60,
  downloadDir: (v) => typeof v === 'string',
  askWhereToSave: (v) => typeof v === 'boolean',
  claudeEnabled: (v) => typeof v === 'boolean',
  autoUpdate: (v) => typeof v === 'boolean',
  onboarded: (v) => typeof v === 'boolean',
};

// ---------------- bookmarks ----------------
// { nextId, bar: [item], other: [item] }   item = { id, type: 'url'|'folder', title, url?, children?, added }
const bookmarksFile = () => new JsonFile('bookmarks.json', { nextId: 1, bar: [], other: [] });

// ---------------- history ----------------
// entries: { url: { t: title, v: visits, l: last visit ms, y: typed count } }   visits: [[url, title, time]] newest last
const historyFile = () => new JsonFile('history.json', { entries: {}, visits: [] }, { delay: 2000 });

// ---------------- other small files ----------------
const sessionFile = () => new JsonFile('session.json', { windows: [], closed: [] }, { delay: 1000 });
const sidebarFile = () => new JsonFile('sidebar.json', { sites: [] });
const permissionsFile = () => new JsonFile('permissions.json', {});
const zoomFile = () => new JsonFile('zoom.json', {});
const claudeLogFile = () => new JsonFile('claude-activity.json', { items: [] }, { delay: 1500 });

module.exports = {
  JsonFile, flushAll, dataDir, clone, mergeDefaults,
  SETTINGS_DEFAULTS, SETTING_RULES,
  settingsFile, bookmarksFile, historyFile, sessionFile, sidebarFile, permissionsFile, zoomFile, claudeLogFile,
};
