// Downloads: saves files straight to the Downloads folder (no save dialog) and keeps a list
// for the Downloads panel, with progress, pause, resume, cancel, open and show in folder.
const { app, shell } = require('electron');
const fs = require('fs');
const path = require('path');

const live = new Map(); // id -> Electron DownloadItem (only while downloading)
let list = [];          // newest first: { id, name, url, path, total, received, state, start, end, paused }
let nextId = 1;
let notify = () => {};
const file = () => path.join(app.getPath('userData'), 'downloads.json');

function load() {
  try { list = JSON.parse(fs.readFileSync(file(), 'utf8')); } catch { list = []; }
  // anything that was still downloading when the app closed didn't finish
  for (const d of list) if (d.state === 'progressing') d.state = 'interrupted';
  nextId = list.reduce((m, d) => Math.max(m, d.id), 0) + 1;
}
let saveTimer = null;
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => { try { fs.writeFileSync(file(), JSON.stringify(list.slice(0, 100))); } catch {} }, 500);
}
const changed = () => { notify(list); save(); };

// "photo.jpg" -> "photo (1).jpg" when the name is taken
function freePath(dir, name) {
  const safe = (name || 'download').replace(/[\\/:*?"<>|]/g, '_');
  const ext = path.extname(safe), base = safe.slice(0, safe.length - ext.length);
  let p = path.join(dir, safe);
  for (let i = 1; fs.existsSync(p) || list.some((d) => d.path === p && d.state === 'progressing'); i++) p = path.join(dir, `${base} (${i})${ext}`);
  return p;
}

function attach(session, onChange) {
  load();
  notify = onChange;
  session.on('will-download', (_e, item) => {
    const p = freePath(app.getPath('downloads'), item.getFilename());
    item.setSavePath(p);
    const d = { id: nextId++, name: path.basename(p), url: item.getURL(), path: p, total: item.getTotalBytes(), received: 0, state: 'progressing', start: Date.now(), paused: false };
    list.unshift(d);
    live.set(d.id, item);
    changed();
    let last = 0;
    item.on('updated', (_ev, state) => {
      d.received = item.getReceivedBytes();
      d.total = item.getTotalBytes();
      d.paused = item.isPaused();
      d.state = state === 'interrupted' ? 'interrupted' : 'progressing';
      if (Date.now() - last > 250) { last = Date.now(); notify(list); }
    });
    item.once('done', (_ev, state) => {
      d.state = state; // completed | cancelled | interrupted
      d.received = item.getReceivedBytes();
      d.end = Date.now();
      live.delete(d.id);
      changed();
    });
  });
}

function act(id, what) {
  if (what === 'folder') { shell.openPath(app.getPath('downloads')); return list; }
  const d = list.find((x) => x.id === id);
  if (!d) return list;
  const item = live.get(id);
  if (what === 'pause') item?.pause();
  else if (what === 'resume') { if (item?.canResume()) item.resume(); }
  else if (what === 'cancel') item?.cancel();
  else if (what === 'open') { if (fs.existsSync(d.path)) shell.openPath(d.path); else d.state = 'removed'; }
  else if (what === 'show') { if (fs.existsSync(d.path)) shell.showItemInFolder(d.path); else d.state = 'removed'; }
  else if (what === 'remove') list = list.filter((x) => x.id !== id || live.has(id));
  changed();
  return list;
}
function clearFinished() { list = list.filter((d) => live.has(d.id)); changed(); return list; }

module.exports = { attach, list: () => list, act, clearFinished, active: () => live.size };
