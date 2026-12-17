// Sidebar sites: your own shortcuts on the left rail that open next to the page you're on.
const { S } = require('./state');
const { asAddress, hostOf } = require('./urls');

const NOTES_URL = 'atlas://notes/';
const isNotes = (s) => !!s && s.url === NOTES_URL;
const DEFAULT_SITES = [
  { url: 'https://mail.google.com/mail/', title: 'Gmail' },
  { url: 'https://calendar.google.com/', title: 'Calendar' },
  { url: 'https://music.youtube.com/', title: 'YouTube Music' },
  { url: 'https://web.whatsapp.com/', title: 'WhatsApp' },
  { url: 'https://claude.ai/new', title: 'Claude' },
  { url: NOTES_URL, title: 'Notes' },
];

const data = () => S.sidebar.data;
const changed = () => { S.sidebar.save(); S.bus.emit('sidebar'); };
let seq = Date.now();
const newId = () => 's' + (seq++).toString(36);

function ensureDefaults() {
  if (data().seeded) return;
  data().seeded = true;
  if (!data().sites.length) data().sites = DEFAULT_SITES.map((s) => ({ id: newId(), ...s, icon: '', mobile: false }));
  changed();
}

function normalize(input) {
  const s = String(input || '').trim();
  if (!s) return null;
  const url = asAddress(s);
  return url && /^https?:/i.test(url) ? url : null;
}

function list() { return data().sites; }
function get(id) { return data().sites.find((s) => s.id === id) || null; }

function add(input, title) {
  const url = normalize(input);
  if (!url) return { error: 'That doesn\'t look like a web address. Try something like web.whatsapp.com' };
  if (data().sites.length >= 40) return { error: 'The sidebar is full (40 sites). Remove one first.' };
  const site = { id: newId(), url, title: String(title || '').trim().slice(0, 40) || niceName(url), icon: '', mobile: false };
  data().sites.push(site);
  changed();
  return { site };
}

// The built-in Notes panel (no website; your notes stay on this computer).
function addNotes() {
  const have = data().sites.find(isNotes);
  if (have) return have;
  const site = { id: newId(), url: NOTES_URL, title: 'Notes', icon: '', mobile: false };
  data().sites.push(site);
  changed();
  return site;
}
function notesText() { return String(data().notes || ''); }
function setNotes(text) { data().notes = String(text || '').slice(0, 500000); S.sidebar.save(); }

function niceName(url) {
  const host = hostOf(url);
  const base = host.split('.').length > 2 && !/^(mail|calendar|music|web|app|drive|docs)\./.test(host) ? host.split('.').slice(-2)[0] : host.split('.')[0];
  const known = { mail: 'Gmail', calendar: 'Calendar', music: 'YouTube Music', web: host.split('.')[1] || 'Web', drive: 'Drive', docs: 'Docs' };
  const n = known[base] || base;
  return n.charAt(0).toUpperCase() + n.slice(1);
}

function update(id, patch) {
  const s = get(id);
  if (!s) return false;
  if (typeof patch.title === 'string' && patch.title.trim()) s.title = patch.title.trim().slice(0, 40);
  if (typeof patch.url === 'string' && !isNotes(s)) { const u = normalize(patch.url); if (u) s.url = u; }
  if (typeof patch.mobile === 'boolean') s.mobile = patch.mobile;
  if (typeof patch.icon === 'string' && patch.icon.length < 200000) s.icon = patch.icon;
  changed();
  return true;
}

function remove(id) {
  const i = data().sites.findIndex((s) => s.id === id);
  if (i < 0) return false;
  data().sites.splice(i, 1);
  changed();
  return true;
}

function move(id, index) {
  const list = data().sites;
  const i = list.findIndex((s) => s.id === id);
  if (i < 0) return false;
  const [s] = list.splice(i, 1);
  list.splice(Math.max(0, Math.min(index, list.length)), 0, s);
  changed();
  return true;
}

module.exports = { DEFAULT_SITES, NOTES_URL, isNotes, addNotes, notesText, setNotes, ensureDefaults, list, get, add, update, remove, move, normalize };
