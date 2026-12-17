// Address-bar helpers: turn what someone typed into a URL or a web search, and show URLs nicely.
const tldts = require('tldts');

const NEWTAB = 'atlas://newtab/';

const ENGINES = {
  google: { name: 'Google', search: 'https://www.google.com/search?q=%s', home: 'https://www.google.com' },
  bing: { name: 'Bing', search: 'https://www.bing.com/search?q=%s', home: 'https://www.bing.com' },
  duckduckgo: { name: 'DuckDuckGo', search: 'https://duckduckgo.com/?q=%s', home: 'https://duckduckgo.com' },
  brave: { name: 'Brave Search', search: 'https://search.brave.com/search?q=%s', home: 'https://search.brave.com' },
  ecosia: { name: 'Ecosia', search: 'https://www.ecosia.org/search?q=%s', home: 'https://www.ecosia.org' },
  yahoo: { name: 'Yahoo', search: 'https://search.yahoo.com/search?p=%s', home: 'https://www.yahoo.com' },
};

// Internal pages people can type, Chrome style ("chrome://settings" works too).
const INTERNAL = ['newtab', 'settings', 'history', 'bookmarks', 'downloads'];

function engineOf(settings) {
  const id = settings?.searchEngine || 'google';
  if (id === 'custom' && /%s/.test(settings?.customSearch || '')) return { name: 'Custom', search: settings.customSearch, home: '' };
  return ENGINES[id] || ENGINES.google;
}

function searchUrl(query, settings) {
  return engineOf(settings).search.replace('%s', encodeURIComponent(query));
}

// Is this text a search on the current engine? Returns the query, or null.
function searchQueryOf(url, settings) {
  try {
    const u = new URL(url);
    const tmpl = new URL(engineOf(settings).search.replace('%s', 'QUERY'));
    if (u.hostname !== tmpl.hostname || u.pathname !== tmpl.pathname) return null;
    for (const [k, v] of tmpl.searchParams) if (v === 'QUERY') return u.searchParams.get(k);
  } catch {}
  return null;
}

function isIpHost(host) {
  return /^\d{1,3}(\.\d{1,3}){3}$/.test(host) || /^\[[0-9a-f:.]+\]$/i.test(host);
}

// Decide whether typed text is an address. Returns a full URL, or null if it should be a search.
function asAddress(text) {
  const s = text.trim();
  if (/^https?:\/\/\S+\s/i.test(s)) return s.replace(/ /g, '%20'); // a pasted link with spaces in it
  if (!s || /\s/.test(s)) return null;
  const lower = s.toLowerCase();
  // chrome://settings and about: pages -> our own pages
  const internal = lower.match(/^(?:atlas|chrome|edge|brave|about):\/?\/?([a-z-]+)\/?$/);
  if (internal && INTERNAL.includes(internal[1])) return `atlas://${internal[1]}/`;
  if (lower === 'about:blank') return 'about:blank';
  if (/^(https?|file|ftp|view-source|data|blob|atlas):/i.test(s)) return s;
  if (/^https?:\/\/\S/i.test(text.trim())) return text.trim().replace(/ /g, '%20'); // a pasted link with spaces
  if (/^(mailto|tel|sms|facetime|zoommtg|msteams|spotify|slack|discord|steam|magnet|webcal|itms-apps|maps):/i.test(s)) return s;
  // host[:port][/path]
  const m = s.match(/^([^/?#:]+|\[[^\]]+\])(:\d{1,5})?([/?#].*)?$/);
  if (!m) return null;
  const host = m[1].toLowerCase();
  if (host === 'localhost' || host.endsWith('.localhost') || isIpHost(host)) return 'http://' + s;
  if (!host.includes('.') || host.startsWith('.') || host.endsWith('.')) return null;
  if (!/^[a-z0-9.-]+$/i.test(host) && !/[^\x00-\x7F]/.test(host)) return null;
  const info = tldts.parse(host);
  if (info.isIcann || host.endsWith('.local') || host.endsWith('.test') || host.endsWith('.internal') || host.endsWith('.lan')) return 'https://' + s;
  return null;
}

function toUrl(text, settings) {
  const s = String(text || '').trim();
  if (!s) return null;
  if (s.startsWith('?')) return searchUrl(s.slice(1).trim(), settings); // "?" forces a search
  return asAddress(s) || searchUrl(s, settings);
}

function hostOf(url) {
  try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return ''; }
}
function originOf(url) {
  try { const u = new URL(url); return u.origin === 'null' ? '' : u.origin; } catch { return ''; }
}
const isWeb = (url) => /^https?:\/\//i.test(url || '');
const isInternal = (url) => /^atlas:\/\//i.test(url || '');
const isNewTab = (url) => !url || /^atlas:\/\/newtab\/?$/i.test(url);

// What the address bar shows when you're not typing: "example.com/page" (Chrome hides https:// and www.)
function displayUrl(url) {
  if (!url || isNewTab(url)) return '';
  try {
    const u = new URL(url);
    if (u.protocol === 'https:') {
      let out = u.host.replace(/^www\./, '') + (u.pathname === '/' ? '' : u.pathname) + u.search + u.hash;
      try { out = decodeURI(out); } catch {}
      return out;
    }
  } catch {}
  return url;
}

module.exports = { NEWTAB, ENGINES, INTERNAL, engineOf, searchUrl, searchQueryOf, asAddress, toUrl, hostOf, originOf, isWeb, isInternal, isNewTab, displayUrl };
