// Bookmarks: a "Bookmarks bar" list and an "Other bookmarks" list, each can hold folders.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { S } = require('./state');

const data = () => S.bookmarks.data;
const changed = () => { S.bookmarks.save(); S.bus.emit('bookmarks'); };
const newId = () => { const d = data(); return String(d.nextId++); };

function* walk(list, parent) {
  for (let i = 0; i < list.length; i++) {
    yield { item: list[i], list, index: i, parent };
    if (list[i].type === 'folder') yield* walk(list[i].children || [], list[i]);
  }
}
const roots = () => [['bar', data().bar], ['other', data().other]];
function locate(id) {
  for (const [root, list] of roots()) for (const x of walk(list, null)) if (x.item.id === id) return { ...x, root };
  return null;
}
function listFor(parent) {
  if (!parent || parent === 'bar') return data().bar;
  if (parent === 'other') return data().other;
  const f = locate(parent);
  return f && f.item.type === 'folder' ? (f.item.children ||= []) : data().other;
}

function findByUrl(url) {
  if (!url) return null;
  for (const [, list] of roots()) for (const x of walk(list, null)) if (x.item.type === 'url' && x.item.url === url) return x.item;
  return null;
}

function add({ url, title, parent = 'bar', index = -1 }) {
  if (!/^(https?|atlas|file):/i.test(url || '')) return null;
  const item = { id: newId(), type: 'url', title: String(title || url).slice(0, 300), url, added: Date.now() };
  const list = listFor(parent);
  if (index < 0 || index > list.length) list.push(item); else list.splice(index, 0, item);
  changed();
  return item;
}

function addFolder(title, parent = 'bar') {
  const item = { id: newId(), type: 'folder', title: String(title || 'New folder').slice(0, 100), children: [], added: Date.now() };
  listFor(parent).push(item);
  changed();
  return item;
}

// Star button: bookmark the page, or remove it if it's already bookmarked.
function toggle(url, title) {
  const found = findByUrl(url);
  if (found) { remove(found.id); return false; }
  add({ url, title, parent: 'bar' });
  return true;
}

function update(id, patch) {
  const f = locate(id);
  if (!f) return false;
  if (typeof patch.title === 'string') f.item.title = patch.title.slice(0, 300);
  if (f.item.type === 'url' && typeof patch.url === 'string' && /^(https?|atlas|file):/i.test(patch.url)) f.item.url = patch.url;
  changed();
  return true;
}

function remove(id) {
  const f = locate(id);
  if (!f) return false;
  f.list.splice(f.index, 1);
  changed();
  return true;
}

function move(id, parent, index = -1) {
  const f = locate(id);
  if (!f) return false;
  // never move a folder into itself
  if (f.item.type === 'folder' && parent && parent !== 'bar' && parent !== 'other') {
    for (const x of walk(f.item.children || [], f.item)) if (x.item.id === parent) return false;
    if (parent === id) return false;
  }
  f.list.splice(f.index, 1);
  const list = listFor(parent);
  if (index < 0 || index > list.length) list.push(f.item); else list.splice(index, 0, f.item);
  changed();
  return true;
}

function flat() {
  const out = [];
  for (const [root, list] of roots()) for (const x of walk(list, null)) if (x.item.type === 'url') out.push({ ...x.item, root, folder: x.parent?.title || '' });
  return out;
}

function search(query, limit = 20) {
  const words = String(query || '').toLowerCase().split(/\s+/).filter(Boolean);
  return flat().filter((b) => words.every((w) => (b.title + ' ' + b.url).toLowerCase().includes(w))).slice(0, limit);
}

// ---- import from Chrome, Edge or Brave (their Bookmarks file is plain JSON) ----
function chromiumProfiles() {
  const home = os.homedir();
  const local = process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local');
  const bases = process.platform === 'darwin' ? [
    ['Chrome', path.join(home, 'Library/Application Support/Google/Chrome')],
    ['Edge', path.join(home, 'Library/Application Support/Microsoft Edge')],
    ['Brave', path.join(home, 'Library/Application Support/BraveSoftware/Brave-Browser')],
  ] : process.platform === 'win32' ? [
    ['Chrome', path.join(local, 'Google/Chrome/User Data')],
    ['Edge', path.join(local, 'Microsoft/Edge/User Data')],
    ['Brave', path.join(local, 'BraveSoftware/Brave-Browser/User Data')],
  ] : [
    ['Chrome', path.join(home, '.config/google-chrome')],
    ['Chromium', path.join(home, '.config/chromium')],
    ['Brave', path.join(home, '.config/BraveSoftware/Brave-Browser')],
  ];
  const out = [];
  for (const [name, base] of bases) {
    let dirs = [];
    try { dirs = fs.readdirSync(base).filter((d) => d === 'Default' || /^Profile \d+$/.test(d)); } catch { continue; }
    for (const d of dirs) {
      const file = path.join(base, d, 'Bookmarks');
      if (fs.existsSync(file)) out.push({ browser: name, profile: d, file });
    }
  }
  return out;
}

function importFrom(file, browser = 'Chrome') {
  const json = JSON.parse(fs.readFileSync(file, 'utf8'));
  const have = new Set(flat().map((b) => b.url));
  let count = 0;
  const conv = (node) => {
    if (node.type === 'url') {
      if (!/^https?:/i.test(node.url || '') || have.has(node.url)) return null;
      have.add(node.url); count++;
      return { id: newId(), type: 'url', title: String(node.name || node.url).slice(0, 300), url: node.url, added: Date.now() };
    }
    if (node.type === 'folder') {
      const children = (node.children || []).map(conv).filter(Boolean);
      return children.length ? { id: newId(), type: 'folder', title: String(node.name || 'Folder').slice(0, 100), children, added: Date.now() } : null;
    }
    return null;
  };
  const r = json.roots || {};
  const bar = (r.bookmark_bar?.children || []).map(conv).filter(Boolean);
  const rest = [...(r.other?.children || []), ...(r.synced?.children || [])].map(conv).filter(Boolean);
  const d = data();
  if (!d.bar.length) d.bar.push(...bar);
  else if (bar.length) rest.unshift({ id: newId(), type: 'folder', title: `${browser} bookmarks bar`, children: bar, added: Date.now() });
  if (rest.length) d.other.push({ id: newId(), type: 'folder', title: `Imported from ${browser}`, children: rest, added: Date.now() });
  changed();
  return count;
}

module.exports = { findByUrl, add, addFolder, toggle, update, remove, move, flat, search, chromiumProfiles, importFrom, locate };
