// Simple JSON storage in the app's user data folder.
// API keys are encrypted with the operating system's keychain (safeStorage) when available.
const { app, safeStorage } = require('electron');
const fs = require('fs');
const path = require('path');

const file = (name) => path.join(app.getPath('userData'), name);

function readJson(name, fallback) {
  try { return JSON.parse(fs.readFileSync(file(name), 'utf8')); } catch { return fallback; }
}
function writeJson(name, data) {
  fs.mkdirSync(app.getPath('userData'), { recursive: true });
  fs.writeFileSync(file(name), JSON.stringify(data, null, 2));
}

const DEFAULT_SETTINGS = {
  provider: 'gemini',              // 'gemini' (free), 'ollama' (free, offline), 'openai' (ChatGPT), 'anthropic' (Claude)
  geminiModel: 'gemini-3.5-flash-lite', // free tier, about 500 requests a day
  ollamaModel: 'llama3.2',
  ollamaUrl: 'http://localhost:11434',
  openaiModel: 'gpt-6.2-sol',      // OpenAI's recommended everyday model (Dec 2026); swapped automatically if retired
  anthropicModel: 'claude-opus-5-5',
  // Look and feel
  theme: 'system',                 // 'system' | 'light' | 'dark'
  accent: '#3b82f6',
  sidebarSide: 'right',            // 'right' | 'left'
  sidebarWidth: 400,
  fontSize: 14,
  compactTabs: false,
  fontFamily: 'caveat',            // an id from ui/fonts.js, or 'custom:<font name>'
  toolbarStyle: 'tint',            // 'plain' | 'tint' | 'gradient' | 'glass'
  radius: 14,
  tabStyle: 'soft',                // 'soft' | 'pill' | 'underline'
  animations: true,
  showClock: true,
  bgAnimated: true,
  showLogo: true,
  hideBarsInFullscreen: false,
  aiName: 'Fuzzy Atlas',
  clock24h: false,
  showHomeButton: true,
  showRail: true,                  // pinned-sites sidebar on the left
  panels: ['chatgpt', 'claude', 'whatsapp', 'discord', 'ytmusic', 'notes', 'downloads'], // side panels shown in the sidebar
  quickNotes: '',                  // the Quick notes panel
  adblock: true,                   // block ads and trackers
  adblockAllow: [],                // websites where ads are allowed
  sleepTabsAfter: 30,              // minutes before an unused tab goes to sleep (0 = never)
  offerTranslate: true,            // offer to translate pages in other languages
  translateTo: '',                 // language to translate into ('' = the computer's language)
  neverTranslate: [],              // languages never to offer translating
  railExpanded: false,             // show names next to the icons
  pinnedSites: [
    { title: 'YouTube', url: 'https://www.youtube.com' },
    { title: 'Gmail', url: 'https://mail.google.com' },
    { title: 'Google Maps', url: 'https://maps.google.com' },
    { title: 'Wikipedia', url: 'https://www.wikipedia.org' },
  ],
  startup: 'newtab',               // 'newtab' | 'restore'
  customCss: '',
  // wallpaper
  wallpapers: [],                  // your own pictures/videos (file:// or https://)
  autoAccent: true,                // match the accent colour to the wallpaper
  wallAccents: {},                 // wallpaper link -> its colour (matched from the picture, or the one you picked for it)
  wallRotate: 'never',             // 'never' | 'newtab' | 'daily'
  wallBlur: 0,
  wallDim: 0,
  zoom: {},                        // site -> zoom level you picked there
  wallFit: 'smart',                // smart | fill | fit | dreamy: how a photo is shown
  wallPolish: true,                // soft colour tint, vignette and grain so any photo looks good
  wallEverywhere: false,           // show the wallpaper behind the whole browser
  // more look
  toolbarColor: '',
  tileShape: 'circle',             // 'circle' | 'rounded' | 'square'
  tileSize: 44,
  showGreeting: true,
  showSearchBox: true,
  recentCount: 6,
  chatStyle: 'bubbles',            // 'bubbles' | 'minimal' | 'cards'
  aiAvatar: '🌐',
  sparkles: false,
  addressDomainOnly: false,
  // profile
  onboarded: false,
  profileName: '',
  profileEmoji: '🦊',     // videos always fill the screen; this is for the window itself
  greeting: 'What can I help with?',
  background: 'aurora',            // 'none' | preset name | image URL
  quickLinks: [
    { title: 'YouTube', url: 'https://www.youtube.com' },
    { title: 'Wikipedia', url: 'https://www.wikipedia.org' },
    { title: 'Gmail', url: 'https://mail.google.com' },
    { title: 'News', url: 'https://news.google.com' },
  ],
  showRecent: true,
  customInstructions: '',          // extra instructions for the AI (tone, language, etc.)
  searchEngine: 'https://www.google.com/search?q=%s',
  homePage: 'atlas://newtab',
  memoriesEnabled: true,           // remember what Ask AI sees (stored on this computer only)
  aiSees: 'all',                   // 'all' = everything in the browser, 'page' = only the page in front
  aboutMe: '',                     // "What should the AI know about you?"
  replyLength: 'normal',           // short | normal | detailed
  replyTone: 'friendly',           // friendly | professional | casual | funny
  replyEmojis: false,
  assistants: [],                  // your own assistants: { id, name, emoji, color, instructions, model }
  activeAssistant: '',             // '' = the main one (AI name above)
  chatAccent: '',                  // colour of your chat bubbles ('' = the theme colour)
  syncToAccount: true,             // save API keys, AI settings, chats and memories to your account
  syncProfileAt: 0,
  agentMaxSteps: 25,
  // admin panel switches
  featAI: true,            // AI button and sidebar
  featAgent: true,         // agent mode
  featSuggest: true,       // online search suggestions in the address bar
  autoUpdate: true,        // look for updates by itself
  featInspect: true,       // "Inspect" in the right-click menu (developer tools)
  statsEnabled: false,     // count usage on this computer (opt-in)
  shareUsage: false,       // opt-in: be counted on the owner's online user dashboard
  installId: '',           // random ID, only created when shareUsage is ticked
  installRegistered: false,
};

// Keys are locked with the computer's keychain when that works reliably. On some Macs, an app that
// isn't signed by Apple loses access to its keychain item after an update or reinstall, so a key
// locked yesterday can't be unlocked today. We test that once per launch: if the keychain can't
// open a test value saved in an earlier launch, keys are kept in the app's settings file instead.
let keychainOK = null;
function keychainWorks() {
  if (keychainOK !== null) return keychainOK;
  try {
    if (!safeStorage.isEncryptionAvailable()) return (keychainOK = false);
    const s = readJson('settings.json', {});
    if (s.keychainCheck === 'broken') return (keychainOK = false);
    if (s.keychainCheck) {
      let back = '';
      try { back = safeStorage.decryptString(Buffer.from(s.keychainCheck, 'base64')); } catch {}
      keychainOK = back === 'fuzzy-ok';
      if (!keychainOK) { s.keychainCheck = 'broken'; writeJson('settings.json', s); }
    } else {
      const c = safeStorage.encryptString('fuzzy-ok');
      keychainOK = safeStorage.decryptString(c) === 'fuzzy-ok';
      // a key saved by an earlier launch that can't be opened now means the keychain isn't reliable here
      for (const k of ['openaiKey', 'anthropicKey', 'geminiKey']) {
        if (keychainOK && String(s[k] || '').startsWith('enc:')) {
          try { safeStorage.decryptString(Buffer.from(s[k].slice(4), 'base64')); } catch { keychainOK = false; }
        }
      }
      s.keychainCheck = keychainOK ? c.toString('base64') : 'broken';
      writeJson('settings.json', s);
    }
  } catch { keychainOK = false; }
  return keychainOK;
}
function encrypt(text) {
  if (!text) return '';
  if (keychainWorks()) {
    try {
      const enc = 'enc:' + safeStorage.encryptString(text).toString('base64');
      if (decrypt(enc) === text) return enc;
    } catch {}
  }
  return 'raw:' + text;
}
function decrypt(stored) {
  if (!stored) return '';
  if (stored.startsWith('enc:')) {
    try { return safeStorage.decryptString(Buffer.from(stored.slice(4), 'base64')); } catch { return ''; }
  }
  return stored.startsWith('raw:') ? stored.slice(4) : stored;
}

const settings = {
  get() {
    const s = { ...DEFAULT_SETTINGS, ...readJson('settings.json', {}) };
    return s;
  },
  // Public version for the UI: never sends the keys themselves, only whether they are set.
  getPublic() {
    const s = this.get();
    // "has a key" only if it can really be unlocked; "lost" if one is saved but can't be
    const has = (k) => !!decrypt(s[k] || ''), lost = (k) => !!s[k] && !has(k);
    const out = { ...s, hasOpenaiKey: has('openaiKey'), hasAnthropicKey: has('anthropicKey'), hasGeminiKey: has('geminiKey'),
      lostOpenaiKey: lost('openaiKey'), lostAnthropicKey: lost('anthropicKey'), lostGeminiKey: lost('geminiKey') };
    delete out.keychainCheck;
    delete out.openaiKey; delete out.anthropicKey; delete out.geminiKey;
    return out;
  },
  update(patch) {
    const s = this.get();
    for (const [k, v] of Object.entries(patch)) {
      if (k === 'openaiKey' || k === 'anthropicKey' || k === 'geminiKey') {
        if (v === null) s[k] = '';
        else if (typeof v === 'string' && v.trim()) s[k] = encrypt(v.trim());
      } else s[k] = v;
    }
    writeJson('settings.json', s);
    return this.getPublic();
  },
  key(provider) {
    const s = this.get();
    return decrypt(s[provider + 'Key'] || '');
  },
  // a key is saved but this computer can't unlock it any more
  keyLost(provider) {
    const stored = this.get()[provider + 'Key'];
    return !!stored && !decrypt(stored);
  },
};

// Deleting or clearing memories is remembered too (memories-meta.json), so another computer
// syncing an older copy can't bring them back.
const memMeta = () => readJson('memories-meta.json', { deleted: [], clearedAt: 0 });
const memories = {
  list() { return readJson('memories.json', []); },
  add(entry) {
    // one note per page (the newest); conversation notes are all kept
    const list = entry.type === 'chat' ? this.list() : this.list().filter((m) => m.type === 'chat' || m.url !== entry.url);
    list.unshift({ ...entry, id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6), time: Date.now() });
    writeJson('memories.json', list.slice(0, 500));
    this.onChange?.();
  },
  remove(id) {
    writeJson('memories.json', this.list().filter((m) => m.id !== id));
    const m = memMeta(); m.deleted = [...new Set([...m.deleted, id])].slice(-2000); writeJson('memories-meta.json', m);
    this.onChange?.();
  },
  clear() {
    writeJson('memories.json', []);
    writeJson('memories-meta.json', { deleted: [], clearedAt: Date.now() });
    this.onChange?.();
  },
  // for "Save to my account"
  exportAll() { const m = memMeta(); return { list: this.list(), deleted: m.deleted, clearedAt: m.clearedAt }; },
  importAll(all) { writeJson('memories.json', all.list); writeJson('memories-meta.json', { deleted: all.deleted, clearedAt: all.clearedAt }); },
  merge(a, b) {
    const deleted = [...new Set([...(a.deleted || []), ...(b.deleted || [])])].slice(-2000);
    const clearedAt = Math.max(a.clearedAt || 0, b.clearedAt || 0);
    const byId = new Map();
    for (const m of [...(a.list || []), ...(b.list || [])]) if (!byId.has(m.id)) byId.set(m.id, m);
    const list = [...byId.values()].filter((m) => !deleted.includes(m.id) && m.time > clearedAt)
      .sort((x, y) => y.time - x.time).slice(0, 300).map((m) => ({ ...m, snippet: String(m.snippet || '').slice(0, 600) }));
    return { list, deleted, clearedAt };
  },
  relevant(query, n = 5) {
    const all = this.list();
    const words = (query.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) || []);
    // the last few things are always useful ("what was I looking at?")
    const recent = all.slice(0, 3);
    if (!words.length) return recent;
    const hits = all
      .map((m) => {
        const hay = (m.title + ' ' + m.snippet + ' ' + m.url).toLowerCase();
        return { m, score: words.reduce((a, w) => a + (hay.includes(w) ? 1 : 0), 0) };
      })
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, n)
      .map((x) => x.m);
    return [...hits, ...recent.filter((r) => !hits.includes(r))];
  },
};

// Bookmarks: the star in the address bar
const bookmarks = {
  list() { return readJson('bookmarks.json', []); },
  has(url) { return this.list().some((b) => b.url === url); },
  add(url, title, favicon) {
    if (!/^(https?|file|chrome-extension):/.test(url) || this.has(url)) return this.list();
    const list = [{ url, title: title || url, favicon: favicon || null, time: Date.now() }, ...this.list()];
    writeJson('bookmarks.json', list); return list;
  },
  remove(url) { const list = this.list().filter((b) => b.url !== url); writeJson('bookmarks.json', list); return list; },
  rename(url, title) { const list = this.list().map((b) => (b.url === url ? { ...b, title } : b)); writeJson('bookmarks.json', list); return list; },
  search(q, n = 4) {
    q = String(q || '').toLowerCase().trim();
    if (!q) return [];
    return this.list().filter((b) => b.url.toLowerCase().includes(q) || (b.title || '').toLowerCase().includes(q)).slice(0, n);
  },
};

const history = {
  list() { return readJson('history.json', []); },
  remove(url) { writeJson('history.json', this.list().filter((h) => h.url !== url)); },
  clearSince(ms) { const cut = Date.now() - ms; writeJson('history.json', this.list().filter((h) => h.time < cut)); },
  add(url, title) {
    if (!/^https?:/.test(url)) return;
    const all = this.list();
    const old = all.find((h) => h.url === url);
    const list = all.filter((h) => h.url !== url);
    list.unshift({ url, title: title || old?.title, time: Date.now(), visits: (old?.visits || 0) + 1 });
    writeJson('history.json', list.slice(0, 3000));
  },
  // Address bar suggestions: pages whose link starts with what you typed come first,
  // then pages whose title or link contains it; often-visited and recent pages rank higher.
  suggest(q, n = 6) {
    q = q.toLowerCase().trim();
    if (!q) return [];
    const strip = (u) => u.toLowerCase().replace(/^https?:\/\/(www\.)?/, '');
    const now = Date.now();
    const scored = [];
    for (const h of this.list()) {
      const bare = strip(h.url);
      const title = (h.title || '').toLowerCase();
      let score = 0;
      if (bare.startsWith(q)) score = 100;
      else if (bare.split(/[./?#&=]/).some((part) => part.startsWith(q))) score = 60;
      else if (title.split(/\s+/).some((w) => w.startsWith(q))) score = 40;
      else if (bare.includes(q) || title.includes(q)) score = 20;
      if (!score) continue;
      score += Math.min(30, (h.visits || 1) * 3);
      score += Math.max(0, 20 - (now - h.time) / 86400000);   // fresher is better
      score -= bare.length / 40;                               // shorter links win ties
      scored.push({ ...h, bare, score });
    }
    scored.sort((a, b) => b.score - a.score);
    return scored.slice(0, n);
  },
  search(q, n = 6) {
    q = q.toLowerCase();
    return this.list().filter((h) => h.url.toLowerCase().includes(q) || (h.title || '').toLowerCase().includes(q)).slice(0, n);
  },
  clear() { writeJson('history.json', []); },
};

// Open tabs, so "Continue where I left off" can reopen them.
const session = {
  get() { return readJson('session.json', { tabs: [] }); },
  save(tabs) { writeJson('session.json', { tabs }); },
};

module.exports = { settings, memories, history, bookmarks, session, file };
