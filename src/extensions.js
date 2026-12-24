// Chrome extensions: install from the Chrome Web Store (or a folder), keep them on/off, load them at start.
// Electron runs the extension itself (content scripts, background worker, storage, most chrome.* basics);
// Fuzzy Atlas adds the toolbar button that opens an extension's pop-up.
const { app, session: electronSession } = require('electron');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const root = () => path.join(app.getPath('userData'), 'extensions');
const listFile = () => path.join(root(), 'extensions.json');
let list = []; // { id, name, version, enabled, pinned, dir, source: 'store' | 'folder', installedAt, description }
const loaded = new Map(); // id -> Electron extension

const exts = () => electronSession.defaultSession.extensions || electronSession.defaultSession; // newer and older Electron
function read() { try { list = JSON.parse(fs.readFileSync(listFile(), 'utf8')); } catch { list = []; } }
function write() { fs.mkdirSync(root(), { recursive: true }); fs.writeFileSync(listFile(), JSON.stringify(list, null, 2)); }

// A Chrome Web Store link or a bare id -> the 32-letter id
function storeId(input) {
  const m = String(input || '').match(/(?:^|[/=])([a-p]{32})(?:$|[/?#&])/) || String(input || '').trim().match(/^([a-p]{32})$/);
  return m ? m[1] : null;
}

// --- CRX3 files: "Cr24", version, header size, header (protobuf), then a normal zip ---
function readVarint(buf, pos) {
  let v = 0, shift = 0, b;
  do { b = buf[pos++]; v += (b & 0x7f) * 2 ** shift; shift += 7; } while (b & 0x80);
  return [v, pos];
}
function protoFields(buf) { // -> [{ field, bytes }] for length-delimited fields
  const out = [];
  let pos = 0;
  while (pos < buf.length) {
    let key; [key, pos] = readVarint(buf, pos);
    const field = Math.floor(key / 8), type = key & 7;
    if (type === 2) { let len; [len, pos] = readVarint(buf, pos); out.push({ field, bytes: buf.subarray(pos, pos + len) }); pos += len; }
    else if (type === 0) { [, pos] = readVarint(buf, pos); }
    else if (type === 5) pos += 4;
    else if (type === 1) pos += 8;
    else break;
  }
  return out;
}
const idFromKey = (der) => [...crypto.createHash('sha256').update(der).digest().subarray(0, 16)].map((b) => String.fromCharCode(97 + (b >> 4)) + String.fromCharCode(97 + (b & 15))).join('');
function parseCrx(buf) {
  if (buf.subarray(0, 4).toString() !== 'Cr24') throw new Error('That isn\'t a Chrome extension file.');
  const version = buf.readUInt32LE(4);
  if (version === 2) { // old format: public key and signature lengths, then zip
    const keyLen = buf.readUInt32LE(8), sigLen = buf.readUInt32LE(12);
    const key = buf.subarray(16, 16 + keyLen);
    return { zip: buf.subarray(16 + keyLen + sigLen), key };
  }
  if (version !== 3) throw new Error('Unknown extension file version.');
  const headerLen = buf.readUInt32LE(8);
  const header = buf.subarray(12, 12 + headerLen);
  const zip = buf.subarray(12 + headerLen);
  // the store's id is in the signed data; keep the public key that matches it, so the extension gets its real id
  const fields = protoFields(header);
  let wantId = null;
  const signed = fields.find((f) => f.field === 10000);
  if (signed) { const id = protoFields(signed.bytes).find((f) => f.field === 1); if (id) wantId = [...id.bytes].map((b) => String.fromCharCode(97 + (b >> 4)) + String.fromCharCode(97 + (b & 15))).join(''); }
  let key = null;
  for (const f of fields.filter((x) => x.field === 2)) {
    const pk = protoFields(f.bytes).find((x) => x.field === 1);
    if (pk && (!wantId || idFromKey(pk.bytes) === wantId)) { key = pk.bytes; break; }
  }
  return { zip, key, wantId };
}

function unpack(zipBuf, dir, key) {
  const AdmZip = require('adm-zip');
  const zip = new AdmZip(Buffer.from(zipBuf));
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  for (const e of zip.getEntries()) {
    const target = path.resolve(dir, e.entryName);
    if (!target.startsWith(path.resolve(dir) + path.sep)) continue; // never write outside the folder
    if (e.isDirectory) { fs.mkdirSync(target, { recursive: true }); continue; }
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, e.getData());
  }
  // Chrome's own bookkeeping folder; Electron refuses to load an extension that has it
  fs.rmSync(path.join(dir, '_metadata'), { recursive: true, force: true });
  const mf = path.join(dir, 'manifest.json');
  if (!fs.existsSync(mf)) throw new Error('The extension has no manifest.json.');
  if (key) {
    const m = JSON.parse(fs.readFileSync(mf, 'utf8').replace(/^\uFEFF/, ''));
    if (!m.key) { m.key = Buffer.from(key).toString('base64'); fs.writeFileSync(mf, JSON.stringify(m, null, 2)); }
  }
}

// manifest names can be "__MSG_appName__": look them up in _locales
function localized(dir, manifest, value) {
  const m = /^__MSG_(.+)__$/.exec(value || '');
  if (!m) return value || '';
  const want = m[1].toLowerCase();
  const langs = [app.getLocale?.().replace('-', '_'), app.getLocale?.().split('-')[0], manifest.default_locale, 'en', 'en_US'].filter(Boolean);
  for (const l of langs) {
    try {
      const msgs = JSON.parse(fs.readFileSync(path.join(dir, '_locales', l, 'messages.json'), 'utf8').replace(/^\uFEFF/, ''));
      for (const [k, v] of Object.entries(msgs)) if (k.toLowerCase() === want) return v.message;
    } catch {}
  }
  return value;
}
function manifestOf(dir) { return JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8').replace(/^\uFEFF/, '')); }
function iconOf(dir, m) {
  const icons = { ...(m.icons || {}), ...((m.action || m.browser_action || m.page_action || {}).default_icon && typeof (m.action || m.browser_action || m.page_action).default_icon === 'object' ? (m.action || m.browser_action || m.page_action).default_icon : {}) };
  const single = (m.action || m.browser_action || m.page_action || {}).default_icon;
  const sizes = Object.keys(icons).map(Number).sort((a, b) => Math.abs(a - 32) - Math.abs(b - 32));
  const rel = sizes.length ? icons[sizes[0]] : typeof single === 'string' ? single : null;
  if (!rel) return null;
  const p = path.join(dir, rel.replace(/^\//, ''));
  return fs.existsSync(p) ? p : null;
}
function popupOf(m) { return (m.action || m.browser_action || m.page_action || {}).default_popup || null; }

async function load(item) {
  if (loaded.has(item.id)) return loaded.get(item.id);
  const e = await exts().loadExtension(item.dir, { allowFileAccess: true });
  loaded.set(item.id, e);
  if (e.id !== item.id) { // folder installs: Electron gives the id
    loaded.delete(item.id); item.id = e.id; loaded.set(e.id, e); write();
  }
  return e;
}
function unload(id) {
  if (!loaded.has(id)) return;
  try { exts().removeExtension(id); } catch {}
  loaded.delete(id);
}

async function init() {
  read();
  const errors = [];
  for (const item of list) {
    if (!item.enabled) continue;
    try { await load(item); } catch (e) { item.error = e.message; errors.push(`${item.name}: ${e.message}`); }
  }
  return errors;
}

async function addFromDir(dir, source, extra = {}) {
  const m = manifestOf(dir);
  const name = localized(dir, m, m.name) || 'Extension';
  let item = { id: extra.id || null, name, version: m.version || '', description: localized(dir, m, m.description).slice(0, 200), enabled: true, pinned: !!popupOf(m), dir, source, installedAt: Date.now(), mv: m.manifest_version };
  const before = item.id && list.find((x) => x.id === item.id);
  if (before) { unload(before.id); item = { ...before, ...item, pinned: before.pinned, enabled: true }; list = list.filter((x) => x.id !== before.id); }
  list.push(item);
  try { await load(item); item.error = null; } catch (e) { item.error = e.message; write(); throw new Error(`${name} couldn't start: ${e.message}`); }
  write();
  return item;
}

// Download from the Chrome Web Store and install
async function installFromStore(input, onProgress = () => {}) {
  const id = storeId(input);
  if (!id) throw new Error('Paste a Chrome Web Store link (chromewebstore.google.com/detail/…) or an extension id.');
  onProgress('downloading');
  const chrome = process.versions.chrome || '140.0.0.0';
  const url = `https://clients2.google.com/service/update2/crx?response=redirect&prodversion=${chrome}&acceptformat=crx2,crx3&x=id%3D${id}%26uc`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(res.status === 204 || res.status === 404 ? 'The Chrome Web Store has no extension with that id (or it isn\'t available any more).' : `The Chrome Web Store said ${res.status}.`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length < 16) throw new Error('The Chrome Web Store sent nothing back. The extension may not be available for this browser.');
  onProgress('installing');
  const { zip, key } = parseCrx(buf);
  const dir = path.join(root(), id);
  unpack(zip, dir, key);
  return addFromDir(dir, 'store', { id });
}

async function installFromFolder(folder) {
  if (!fs.existsSync(path.join(folder, 'manifest.json'))) throw new Error('That folder has no manifest.json. Pick the folder that has the extension\'s files in it.');
  return addFromDir(folder, 'folder');
}

async function setEnabled(id, on) {
  const item = list.find((x) => x.id === id);
  if (!item) return;
  item.enabled = !!on;
  if (on) { try { await load(item); item.error = null; } catch (e) { item.error = e.message; } } else unload(id);
  write();
}
function setPinned(id, on) { const item = list.find((x) => x.id === id); if (item) { item.pinned = !!on; write(); } }
function remove(id) {
  const item = list.find((x) => x.id === id);
  if (!item) return;
  unload(id);
  if (item.source === 'store') fs.rmSync(item.dir, { recursive: true, force: true }); // never delete a folder you picked yourself
  list = list.filter((x) => x.id !== id);
  write();
}
async function updateAll(onEach = () => {}) {
  const done = [];
  for (const item of list.filter((x) => x.source === 'store')) {
    try {
      const old = item.version;
      const n = await installFromStore(item.id);
      if (!item.enabled) await setEnabled(n.id, false);
      done.push({ name: n.name, from: old, to: n.version });
      onEach(n);
    } catch (e) { done.push({ name: item.name, error: e.message }); }
  }
  return done;
}

// what the UI needs: icon as a file link, whether it has a pop-up
function publicList() {
  return list.map((x) => {
    let m = {}; try { m = manifestOf(x.dir); } catch {}
    const icon = iconOf(x.dir, m);
    return { id: x.id, name: x.name, version: x.version, description: x.description, enabled: x.enabled, pinned: x.pinned, source: x.source, error: x.error || null,
      icon: icon ? require('url').pathToFileURL(icon).href : null, popup: !!popupOf(m), options: !!(m.options_page || m.options_ui?.page), running: loaded.has(x.id) };
  });
}
function popupUrl(id) {
  const e = loaded.get(id);
  if (!e) return null;
  const p = popupOf(e.manifest || {});
  return p ? `chrome-extension://${e.id}/${p.replace(/^\//, '')}` : null;
}
function optionsUrl(id) {
  const e = loaded.get(id);
  const p = e && (e.manifest?.options_ui?.page || e.manifest?.options_page);
  return p ? `chrome-extension://${e.id}/${p.replace(/^\//, '')}` : null;
}

module.exports = { init, installFromStore, installFromFolder, setEnabled, setPinned, remove, updateAll, list: publicList, popupUrl, optionsUrl, storeId, _parseCrx: parseCrx, _unpack: unpack };
