// Address bar suggestions: open tabs, bookmarks, history, search suggestions, quick answers
// (calculator) and browser commands ("dark mode", "clear history", "new private window"...).
const { session } = require('electron');
const { S, settings } = require('./state');
const history = require('./history');
const bookmarks = require('./bookmarks');
const { asAddress, searchUrl, engineOf, hostOf, isNewTab } = require('./urls');

const COMMANDS = [
  { cmd: 'settings', title: 'Settings', words: 'settings preferences options' },
  { cmd: 'history', title: 'History', words: 'history visited' },
  { cmd: 'downloads', title: 'Downloads', words: 'downloads files' },
  { cmd: 'bookmarks', title: 'Bookmarks', words: 'bookmarks favorites manager' },
  { cmd: 'clear-data', title: 'Clear browsing data', words: 'clear delete history cookies cache browsing data' },
  { cmd: 'new-private-window', title: 'New private window', words: 'private incognito window' },
  { cmd: 'new-window', title: 'New window', words: 'new window' },
  { cmd: 'theme-dark', title: 'Dark mode', words: 'dark mode theme night' },
  { cmd: 'theme-light', title: 'Light mode', words: 'light mode theme day' },
  { cmd: 'next-wallpaper', title: 'Next wallpaper', words: 'wallpaper background change next shuffle' },
  { cmd: 'settings', arg: 'appearance', title: 'Change wallpaper and look', words: 'wallpaper background theme colors appearance look customize' },
  { cmd: 'add-sidebar-site', title: 'Add a site to the sidebar', words: 'sidebar panel add site' },
  { cmd: 'toggle-sidebar', title: 'Show or hide the sidebar', words: 'sidebar hide show toggle' },
  { cmd: 'toggle-bookmarks-bar', title: 'Show or hide the bookmarks bar', words: 'bookmarks bar toggle show hide' },
  { cmd: 'screenshot', title: 'Take a screenshot', words: 'screenshot capture snap picture' },
  { cmd: 'pip', title: 'Pop out video (picture in picture)', words: 'picture in picture pip video pop out mini player' },
  { cmd: 'split-view', title: 'Split view', words: 'split view side by side two tabs' },
  { cmd: 'translate', title: 'Translate this page', words: 'translate language' },
  { cmd: 'import-chrome', title: 'Import bookmarks from Chrome', words: 'import chrome bookmarks edge brave' },
  { cmd: 'ask-claude', title: 'Ask Claude about this page', words: 'claude ai ask help assistant' },
  { cmd: 'connect-claude', title: 'Connect Fuzzy Atlas to Claude', words: 'claude connect control extension' },
  { cmd: 'make-default', title: 'Make Fuzzy Atlas your default browser', words: 'default browser' },
  { cmd: 'check-updates', title: 'Check for updates', words: 'update upgrade version' },
  { cmd: 'reopen-closed-tab', title: 'Reopen closed tab', words: 'reopen closed tab undo restore' },
  { cmd: 'google-signin', title: 'Sign in to Google', words: 'google sign in login account gmail' },
  { cmd: 'print', title: 'Print', words: 'print pdf' },
];

// ---- calculator: "12*(3+4)" -> 84 (no eval; a tiny parser) ----
function calc(text) {
  const s = text.replace(/\s+/g, '').replace(/×/g, '*').replace(/÷/g, '/').replace(/,/g, '');
  if (!/^[\d.+\-*/^%()]+$/.test(s) || !/\d/.test(s) || !/\d[)%]*[+\-*/^]/.test(s)) return null;
  let i = 0;
  const peek = () => s[i];
  const num = () => { const m = s.slice(i).match(/^\d*\.?\d+(e[+-]?\d+)?/i); if (!m) throw 0; i += m[0].length; return parseFloat(m[0]); };
  const atom = () => {
    if (peek() === '(') { i++; const v = expr(); if (peek() !== ')') throw 0; i++; return v; }
    if (peek() === '-') { i++; return -atom(); }
    if (peek() === '+') { i++; return atom(); }
    let v = num();
    if (peek() === '%') { i++; v /= 100; }
    return v;
  };
  const pow = () => { const b = atom(); if (peek() === '^') { i++; return Math.pow(b, pow()); } return b; };
  const term = () => { let v = pow(); while (peek() === '*' || peek() === '/') { const op = s[i++]; const r = pow(); v = op === '*' ? v * r : v / r; } return v; };
  function expr() { let v = term(); while (peek() === '+' || peek() === '-') { const op = s[i++]; const r = term(); v = op === '+' ? v + r : v - r; } return v; }
  try {
    const v = expr();
    if (i !== s.length || !Number.isFinite(v)) return null;
    return Number(v.toPrecision(12)).toString();
  } catch { return null; }
}

// ---- search suggestions from the search engine ----
let suggestSession = null;
let inflight = null;
async function remoteSuggest(q) {
  const st = settings();
  const id = st.searchEngine;
  let url;
  if (id === 'bing') url = `https://api.bing.com/osjson.aspx?query=${encodeURIComponent(q)}`;
  else if (id === 'duckduckgo' || id === 'ecosia' || id === 'custom') url = `https://duckduckgo.com/ac/?q=${encodeURIComponent(q)}&type=list`;
  else if (id === 'brave') url = `https://search.brave.com/api/suggest?q=${encodeURIComponent(q)}`;
  else url = `https://suggestqueries.google.com/complete/search?client=firefox&q=${encodeURIComponent(q)}`;
  if (!suggestSession) suggestSession = session.fromPartition('atlas-suggest'); // no cookies: suggestions don't know who you are
  inflight?.abort();
  const ctrl = new AbortController();
  inflight = ctrl;
  const timer = setTimeout(() => ctrl.abort(), 1500);
  try {
    const res = await suggestSession.fetch(url, { signal: ctrl.signal });
    const j = await res.json();
    return (Array.isArray(j) && Array.isArray(j[1]) ? j[1] : []).filter((x) => typeof x === 'string').slice(0, 6);
  } catch { return []; } finally { clearTimeout(timer); }
}

// Fast, local part of the suggestions (shown right away); search suggestions are added after.
function local(text, win) {
  const q = text.trim();
  const ql = q.toLowerCase();
  const st = settings();
  const out = [];
  const address = asAddress(q);
  const inline = history.inlineFor(q);
  // 1. what pressing Enter will do
  if (inline) out.push({ type: 'url', url: inline.url, title: inline.text, inline: inline.text, default: true });
  else if (address) out.push({ type: 'url', url: address, title: q, default: true });
  else out.push({ type: 'search', query: q, url: searchUrl(q, st), title: q, default: true });
  // 2. quick answer
  const answer = calc(q);
  if (answer != null) out.push({ type: 'answer', title: `= ${answer}`, copy: answer });
  // 3. open tabs
  const words = ql.split(/\s+/).filter(Boolean);
  const hit = (s) => words.every((w) => s.toLowerCase().includes(w));
  const seen = new Set(out.map((o) => o.url));
  if (win && words.length) {
    for (const w of S.windows) {
      if (w.isPrivate !== win.isPrivate) continue;
      for (const t of w.tabs) {
        if (isNewTab(t.url) || (w === win && t.id === win.activeId) || !hit(t.title + ' ' + t.url)) continue;
        out.push({ type: 'tab', tabId: t.id, winId: w.win.id, url: t.url, title: t.title || t.url, favicon: t.favicon });
        seen.add(t.url);
        if (out.filter((o) => o.type === 'tab').length >= 2) break;
      }
    }
  }
  // 4. bookmarks and history
  if (words.length) {
    for (const b of bookmarks.search(q, 3)) if (!seen.has(b.url)) { out.push({ type: 'bookmark', url: b.url, title: b.title }); seen.add(b.url); }
    for (const h of history.suggest(q, 6)) {
      if (seen.has(h.url) || out.length >= 7) continue;
      out.push({ type: 'history', url: h.url, title: h.title });
      seen.add(h.url);
    }
  }
  // 5. browser commands
  if (ql.length >= 3) {
    const cmds = COMMANDS.filter((c) => words.every((w) => c.words.includes(w) || c.title.toLowerCase().includes(w))).slice(0, 2);
    for (const c of cmds) out.push({ type: 'command', cmd: c.cmd, arg: c.arg || null, title: c.title });
  }
  return out;
}

async function suggest(text, win) {
  const base = local(text, win);
  return { items: base, engine: engineOf(settings()).name };
}

async function searchSuggestions(text) {
  const q = text.trim();
  if (!q || q.length > 120 || /^[a-z]+:\/\//i.test(q)) return [];
  return remoteSuggest(q);
}

module.exports = { suggest, searchSuggestions, calc, local, COMMANDS };
