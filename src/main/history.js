// Browsing history: one entry per page (title, visit count, last visit) plus a log of visits for the History page.
const { S } = require('./state');
const { isWeb, hostOf } = require('./urls');

const MAX_ENTRIES = 15000;
const MAX_VISITS = 6000;
const data = () => S.history.data;
const changed = () => { S.history.save(); S.bus.emit('history'); };

function add(url, title, { typed = false } = {}) {
  if (!isWeb(url) || url.length > 2048) return;
  const h = data();
  const now = Date.now();
  const e = h.entries[url] || (h.entries[url] = { t: '', v: 0, l: 0, y: 0 });
  if (title) e.t = String(title).slice(0, 300);
  e.v += 1; e.l = now; if (typed) e.y += 1;
  const last = h.visits[h.visits.length - 1];
  if (last && last[0] === url && now - last[2] < 30000) { last[1] = e.t; last[2] = now; }
  else h.visits.push([url, e.t, now]);
  if (h.visits.length > MAX_VISITS) h.visits.splice(0, h.visits.length - MAX_VISITS);
  const keys = Object.keys(h.entries);
  if (keys.length > MAX_ENTRIES) {
    keys.sort((a, b) => h.entries[a].l - h.entries[b].l).slice(0, keys.length - MAX_ENTRIES + 500).forEach((k) => delete h.entries[k]);
  }
  changed();
}

function setTitle(url, title) {
  const h = data();
  const e = h.entries[url];
  if (!e || !title || e.t === title) return;
  e.t = String(title).slice(0, 300);
  for (let i = h.visits.length - 1; i >= Math.max(0, h.visits.length - 20); i--) if (h.visits[i][0] === url) { h.visits[i][1] = e.t; break; }
  changed();
}

function frecency(e, now = Date.now()) {
  const days = (now - e.l) / 864e5;
  const recency = days < 4 ? 100 : days < 14 ? 70 : days < 31 ? 50 : days < 90 ? 30 : 10;
  return (e.v + e.y * 3) * recency;
}

const strip = (url) => url.replace(/^https?:\/\/(www\.)?/i, '');

// Address-bar suggestions. Returns [{ url, title, score, prefix }] best first.
function suggest(text, limit = 6) {
  const q = text.trim().toLowerCase();
  if (!q) return [];
  const words = q.split(/\s+/).filter(Boolean);
  const now = Date.now();
  const out = [];
  for (const [url, e] of Object.entries(data().entries)) {
    const s = strip(url).toLowerCase();
    const t = (e.t || '').toLowerCase();
    if (!words.every((w) => s.includes(w) || t.includes(w))) continue;
    const prefix = s.startsWith(q);
    const hostPrefix = prefix && !s.slice(q.length).includes('/') ? 2 : prefix ? 1 : 0;
    // short URLs (home pages) first for prefix matches, like Chrome
    const score = frecency(e, now) * (1 + hostPrefix * 4) / (prefix ? Math.max(1, s.length / 20) : 1);
    out.push({ url, title: e.t || hostOf(url), score, prefix });
  }
  out.sort((a, b) => b.score - a.score);
  return out.slice(0, limit);
}

// Text the address bar can complete inline: "you" -> "youtube.com"
function inlineFor(text) {
  const q = text.trim().toLowerCase();
  if (!q || /\s/.test(q) || q.length < 2) return null;
  let best = null;
  const now = Date.now();
  for (const [url, e] of Object.entries(data().entries)) {
    if (e.v < 2 && !e.y) continue;
    const s = strip(url);
    let cand = null;
    const host = s.split(/[/?#]/)[0];
    if (host.toLowerCase().startsWith(q)) cand = host;
    else if (s.toLowerCase().startsWith(q)) cand = s.replace(/\/$/, '');
    if (!cand) continue;
    const sc = frecency(e, now) + (cand === host ? 1000 : 0);
    if (!best || sc > best.sc) best = { text: cand, url: cand === host ? url.match(/^https?:\/\/[^/?#]+/i)[0] + '/' : url, sc };
  }
  return best && best.text.toLowerCase() !== q ? { text: best.text, url: best.url } : null;
}

// History page and Claude: newest visits first, optionally filtered.
function visits({ query = '', before = Infinity, limit = 200 } = {}) {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const out = [];
  const v = data().visits;
  for (let i = v.length - 1; i >= 0 && out.length < limit; i--) {
    const [url, title, time] = v[i];
    if (time >= before) continue;
    if (words.length) {
      const hay = (url + ' ' + title).toLowerCase();
      if (!words.every((w) => hay.includes(w))) continue;
    }
    out.push({ url, title: title || hostOf(url), time });
  }
  return out;
}

function remove(urls) {
  const h = data();
  const set = new Set([].concat(urls));
  for (const u of set) delete h.entries[u];
  h.visits = h.visits.filter((v) => !set.has(v[0]));
  changed();
}

function removeVisit(url, time) {
  const h = data();
  h.visits = h.visits.filter((v) => !(v[0] === url && v[2] === time));
  if (!h.visits.some((v) => v[0] === url)) delete h.entries[url];
  changed();
}

function clear(since = 0) {
  const h = data();
  if (!since) { h.entries = {}; h.visits = []; }
  else {
    for (const [u, e] of Object.entries(h.entries)) if (e.l >= since) delete h.entries[u];
    h.visits = h.visits.filter((v) => v[2] < since);
  }
  changed();
}

// Most visited sites for the new tab page: one tile per website.
function topSites(n = 8) {
  const now = Date.now();
  const byHost = new Map();
  for (const [url, e] of Object.entries(data().entries)) {
    const host = hostOf(url);
    if (!host || /^(accounts\.google\.com|login\.|auth\.)/.test(host)) continue;
    const cur = byHost.get(host) || { host, score: 0, url: null, title: '', root: false };
    cur.score += frecency(e, now);
    let path = '/';
    try { path = new URL(url).pathname; } catch {}
    const isRoot = path === '/' || path === '';
    if (!cur.url || (isRoot && !cur.root)) { cur.url = url.match(/^https?:\/\/[^/?#]+/i)[0] + '/'; cur.title = isRoot ? e.t : cur.title; cur.root = isRoot; }
    byHost.set(host, cur);
  }
  return [...byHost.values()].sort((a, b) => b.score - a.score).slice(0, n)
    .map((x) => ({ url: x.url, title: cleanSiteTitle(x.title, x.host) }));
}

function cleanSiteTitle(title, host) {
  const t = String(title || '').split(/ [-–|·•] /)[0].trim();
  if (t && t.length <= 24) return t;
  if (/^[\d.:[\]]+$/.test(host) || host === 'localhost') return host;
  const name = host.split('.').slice(-2, -1)[0] || host;
  return name.charAt(0).toUpperCase() + name.slice(1);
}

module.exports = { add, setTitle, suggest, inlineFor, visits, remove, removeVisit, clear, topSites, frecency };
