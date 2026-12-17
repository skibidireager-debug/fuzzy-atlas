// Downloads: saved straight to your Downloads folder (like Chrome), with progress, pause, open and show in folder.
const { app, shell, BrowserWindow } = require('electron');
const fs = require('fs');
const path = require('path');
const { S, settings } = require('./state');
const { JsonFile } = require('./store');

let file = null;              // saved list (finished downloads survive restarts)
const live = new Map();       // id -> DownloadItem
let seq = Date.now();
let notifyTimer = null;

function list() { return file.data.items; }

function init() { file = new JsonFile('downloads.json', { items: [] }); for (const d of list()) if (d.state === 'progressing') d.state = 'interrupted'; }

function uniquePath(dir, name) {
  const ext = path.extname(name);
  const base = path.basename(name, ext) || 'download';
  let p = path.join(dir, base + ext);
  for (let i = 1; fs.existsSync(p) || [...live.values()].some((it) => it.getSavePath() === p); i++) p = path.join(dir, `${base} (${i})${ext}`);
  return p;
}

function safeName(name) {
  const n = String(name || 'download').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').replace(/^\.+/, '').trim();
  return n.slice(0, 200) || 'download';
}

function changed() {
  file.save();
  clearTimeout(notifyTimer);
  notifyTimer = setTimeout(() => {
    S.bus.emit('downloads');
    const progressing = list().filter((d) => d.state === 'progressing' && d.total > 0);
    const total = progressing.reduce((a, d) => a + d.total, 0), got = progressing.reduce((a, d) => a + d.received, 0);
    for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.setProgressBar(progressing.length ? got / total : -1);
  }, 150);
}

function attach(ses, { isPrivate = false } = {}) {
  ses.on('will-download', (_e, item, wc) => {
    const id = 'd' + (seq++).toString(36);
    const st = settings();
    const dir = (st.downloadDir && fs.existsSync(st.downloadDir)) ? st.downloadDir : app.getPath('downloads');
    if (!st.askWhereToSave || S.testing) item.setSavePath(uniquePath(dir, safeName(item.getFilename())));
    const d = { id, url: item.getURL(), name: item.getFilename(), path: item.getSavePath(), state: 'progressing', received: 0, total: item.getTotalBytes(), paused: false, started: Date.now(), mime: item.getMimeType(), private: isPrivate };
    list().unshift(d);
    if (list().length > 200) list().length = 200;
    live.set(id, item);
    changed();
    const owner = require('./permissions').ownerOf(wc);
    const win = owner?.win || [...S.windows].find((w) => !w.closed);
    win?.send('download-started', { id, name: d.name });
    item.on('updated', (_ev, state) => {
      d.received = item.getReceivedBytes();
      d.total = item.getTotalBytes();
      d.path = item.getSavePath() || d.path;
      d.name = path.basename(d.path || d.name);
      d.paused = item.isPaused();
      d.state = state === 'interrupted' ? 'interrupted' : 'progressing';
      d.resumable = item.canResume();
      changed();
    });
    item.once('done', (_ev, state) => {
      d.state = state; // completed | cancelled | interrupted
      d.received = item.getReceivedBytes();
      d.path = item.getSavePath() || d.path;
      d.name = path.basename(d.path || d.name);
      d.ended = Date.now();
      live.delete(id);
      if (state === 'completed' && process.platform === 'darwin' && app.dock) { try { app.dock.downloadFinished(d.path); } catch {} }
      if (state === 'completed') win?.send('download-done', { id, name: d.name });
      if (d.private) { const i = list().indexOf(d); if (i >= 0 && state !== 'progressing') setTimeout(() => { const j = list().indexOf(d); if (j >= 0) { list().splice(j, 1); changed(); } }, 10 * 60 * 1000); }
      changed();
    });
  });
}

function act(id, what) {
  const d = list().find((x) => x.id === id);
  if (!d) return false;
  const item = live.get(id);
  switch (what) {
    case 'open': if (d.state === 'completed' && fs.existsSync(d.path)) shell.openPath(d.path); else return false; break;
    case 'show': if (fs.existsSync(d.path)) shell.showItemInFolder(d.path); else shell.openPath(path.dirname(d.path)); break;
    case 'pause': item?.pause(); break;
    case 'resume': if (item?.canResume()) item.resume(); break;
    case 'cancel': item?.cancel(); break;
    case 'retry': { const i = list().indexOf(d); if (i >= 0) list().splice(i, 1); require('electron').session.defaultSession.downloadURL(d.url); break; }
    case 'remove': { item?.cancel(); const i = list().indexOf(d); if (i >= 0) list().splice(i, 1); break; }
    default: return false;
  }
  changed();
  return true;
}

function clearFinished() {
  file.data.items = list().filter((d) => d.state === 'progressing');
  changed();
}

function summary() {
  if (!file) return { active: 0, progress: -1, count: 0 };
  const progressing = list().filter((d) => d.state === 'progressing');
  const known = progressing.filter((d) => d.total > 0);
  const total = known.reduce((a, d) => a + d.total, 0), got = known.reduce((a, d) => a + d.received, 0);
  return { active: progressing.length, progress: known.length ? got / total : (progressing.length ? 0 : -1), count: list().filter((d) => !d.private).length };
}

function exists(d) { try { return fs.existsSync(d.path); } catch { return false; } }
function publicList({ includePrivate = false } = {}) {
  return list().filter((d) => includePrivate || !d.private).map((d) => ({ ...d, exists: d.state === 'completed' ? exists(d) : true }));
}

module.exports = { init, attach, act, clearFinished, summary, list: publicList };
