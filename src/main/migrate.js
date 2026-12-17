// First start after updating from Fuzzy Atlas 0.x: bring over what still makes sense
// (history, open tabs, pinned sites and panels -> sidebar, wallpapers, search engine, theme).
// The old files are left untouched.
const { app } = require('electron');
const fs = require('fs');
const path = require('path');
const { S, updateSettings } = require('./state');
const { ENGINES } = require('./urls');

const OLD_PANELS = {
  whatsapp: ['https://web.whatsapp.com/', 'WhatsApp'], discord: ['https://discord.com/app', 'Discord'], telegram: ['https://web.telegram.org/a/', 'Telegram'],
  messenger: ['https://www.messenger.com/', 'Messenger'], ytmusic: ['https://music.youtube.com/', 'YouTube Music'], soundcloud: ['https://soundcloud.com/', 'SoundCloud'],
  chatgpt: ['https://chatgpt.com/', 'ChatGPT'], claude: ['https://claude.ai/new', 'Claude'],
};

function readOld(name) {
  try { return JSON.parse(fs.readFileSync(path.join(app.getPath('userData'), name), 'utf8')); } catch { return null; }
}

function run() {
  if (S.settings.data.migratedFromV0) return false;
  const old = readOld('settings.json');
  updateSettings({ migratedFromV0: true }, { trusted: true });
  if (!old || typeof old !== 'object') return false;
  const patch = {};
  try {
    if (typeof old.searchEngine === 'string') {
      const id = Object.keys(ENGINES).find((k) => old.searchEngine.includes(new URL(ENGINES[k].search.replace('%s', 'x')).hostname));
      if (id) patch.searchEngine = id;
    }
  } catch {}
  if (['light', 'dark', 'system'].includes(old.theme)) patch.theme = old.theme;
  if (old.startup === 'restore' || old.startup === 'newtab') patch.startup = old.startup;
  if (typeof old.adblock === 'boolean') patch.adblock = old.adblock;
  if (Array.isArray(old.adblockAllow)) patch.adblockAllow = old.adblockAllow.filter((h) => typeof h === 'string').slice(0, 500);
  if (typeof old.profileName === 'string' && old.profileName.trim()) patch.name = old.profileName.trim().slice(0, 60);
  updateSettings(patch, { trusted: true });

  // pinned sites and messenger/music panels become sidebar sites
  const sites = [];
  const seen = new Set();
  const addSite = (url, title) => {
    try { const h = new URL(url).hostname; if (seen.has(h)) return; seen.add(h); } catch { return; }
    sites.push({ id: 's' + Date.now().toString(36) + sites.length, url, title: String(title || '').slice(0, 40), icon: '', mobile: false });
  };
  for (const p of Array.isArray(old.panels) ? old.panels : []) if (OLD_PANELS[p]) addSite(...OLD_PANELS[p]);
  for (const p of Array.isArray(old.pinnedSites) ? old.pinnedSites : []) if (p && /^https?:/.test(p.url)) addSite(p.url, p.title);
  const oldNotes = typeof old.quickNotes === 'string' ? old.quickNotes : '';
  if (oldNotes.trim() || (Array.isArray(old.panels) && old.panels.includes('notes'))) {
    sites.push({ id: 's' + Date.now().toString(36) + 'n', url: 'atlas://notes/', title: 'Notes', icon: '', mobile: false });
    S.sidebar.data.notes = oldNotes;
  }
  if (sites.length) { S.sidebar.data.sites = sites; S.sidebar.data.seeded = true; S.sidebar.save(); }

  // history
  const oldHistory = readOld('history.json');
  if (Array.isArray(oldHistory) && oldHistory.length) {
    const h = S.history.data;
    for (const e of oldHistory.slice(0, 3000).reverse()) {
      if (!e || !/^https?:/.test(e.url)) continue;
      const time = Number(e.time) || Date.now();
      h.entries[e.url] = { t: String(e.title || '').slice(0, 300), v: Math.max(1, Number(e.visits) || 1), l: time, y: 0 };
      h.visits.push([e.url, String(e.title || ''), time]);
    }
    h.visits.sort((a, b) => a[2] - b[2]);
    S.history.save();
  }

  // open tabs
  const oldSession = readOld('session.json');
  if (Array.isArray(oldSession?.tabs) && oldSession.tabs.length && !(S.session.data.windows || []).length) {
    S.session.data.windows = [{ tabs: oldSession.tabs.filter((u) => typeof u === 'string' && /^https?:/.test(u)).slice(0, 60).map((url) => ({ url })), active: 0 }];
    S.session.save();
  }

  // wallpapers you added (files in the data folder) and how they looked
  const customs = [];
  for (const w of Array.isArray(old.wallpapers) ? old.wallpapers : []) {
    try {
      if (!/^file:/.test(w)) continue;
      const src = decodeURIComponent(new URL(w).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
      if (!fs.existsSync(src)) continue;
      const dir = path.join(app.getPath('userData'), 'wallpapers');
      fs.mkdirSync(dir, { recursive: true });
      const id = 'c' + Date.now().toString(36) + customs.length;
      const file = `custom-${id}${path.extname(src).toLowerCase()}`;
      fs.copyFileSync(src, path.join(dir, file));
      customs.push({ id, file, type: /\.(mp4|webm|mov|m4v)$/i.test(src) ? 'video' : 'image', name: 'My wallpaper' });
    } catch {}
  }
  if (customs.length) {
    updateSettings({ customWallpapers: customs }, { trusted: true });
    updateSettings({ wallpaper: { kind: 'custom', id: customs[0].id, blur: Math.min(40, Number(old.wallBlur) || 0), dim: Math.min(0.8, (Number(old.wallDim) || 0) / 100) } }, { trusted: true });
  }
  return true;
}

module.exports = { run };
