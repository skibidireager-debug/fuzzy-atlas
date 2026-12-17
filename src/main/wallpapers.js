// Wallpapers: built-in pictures, a new photo every day (Bing's picture of the day), your own pictures
// and videos, or plain colours. Shown on the new tab page, and behind the whole browser in the "glass" look.
const { app, nativeImage, net } = require('electron');
const fs = require('fs');
const path = require('path');
const { S, settings, updateSettings } = require('./state');
const { userWallpapers, ASSETS } = require('./protocol');

const BUILTIN = [
  { id: 'aurora', name: 'Aurora', tone: 'dark' },
  { id: 'dusk', name: 'Dusk Peaks', tone: 'dark' },
  { id: 'lagoon', name: 'Lagoon', tone: 'dark' },
  { id: 'dunes', name: 'Dunes', tone: 'light' },
  { id: 'nebula', name: 'Nebula', tone: 'dark' },
  { id: 'bloom', name: 'Bloom', tone: 'light' },
  { id: 'prism', name: 'Ribbons', tone: 'dark' },
  { id: 'tide', name: 'Tide', tone: 'dark' },
  { id: 'meadow', name: 'Meadow', tone: 'light' },
  { id: 'midnight', name: 'Midnight', tone: 'dark' },
  { id: 'sorbet', name: 'Sorbet', tone: 'light' },
  { id: 'ember', name: 'Ember', tone: 'dark' },
];
const COLORS = [
  { id: 'graphite', name: 'Graphite', css: '#1f2026', tone: 'dark' },
  { id: 'cloud', name: 'Cloud', css: '#eceef3', tone: 'light' },
  { id: 'ink', name: 'Ink', css: 'linear-gradient(135deg,#0f172a,#312e81)', tone: 'dark' },
  { id: 'peach', name: 'Peach', css: 'linear-gradient(135deg,#ffd6a5,#ffadad)', tone: 'light' },
  { id: 'mint', name: 'Mint', css: 'linear-gradient(135deg,#c1fba4,#7bdff2)', tone: 'light' },
  { id: 'violet', name: 'Violet', css: 'linear-gradient(135deg,#6d28d9,#db2777)', tone: 'dark' },
  { id: 'ocean', name: 'Ocean', css: 'linear-gradient(160deg,#0ea5e9,#1e3a8a)', tone: 'dark' },
  { id: 'sand', name: 'Sand', css: 'linear-gradient(160deg,#f5efe6,#e8dccb)', tone: 'light' },
];

const dir = () => { const d = userWallpapers(); fs.mkdirSync(d, { recursive: true }); return d; };
const customs = () => settings().customWallpapers || [];
const toneCache = new Map();

function toneOf(file) {
  try {
    const st = fs.statSync(file);
    const key = file + st.mtimeMs;
    if (toneCache.has(key)) return toneCache.get(key);
    const img = nativeImage.createFromPath(file);
    if (img.isEmpty()) return 'dark';
    const small = img.resize({ width: 24, quality: 'good' });
    const buf = small.toBitmap();
    let sum = 0, n = 0;
    for (let i = 0; i + 3 < buf.length; i += 4) { sum += 0.0722 * buf[i] + 0.7152 * buf[i + 1] + 0.2126 * buf[i + 2]; n++; }
    const tone = n && sum / n > 150 ? 'light' : 'dark';
    toneCache.set(key, tone);
    return tone;
  } catch { return 'dark'; }
}

function dailyInfo() {
  try { return JSON.parse(fs.readFileSync(path.join(dir(), 'daily.json'), 'utf8')); } catch { return null; }
}

function builtinForToday() {
  const day = Math.floor((Date.now() - new Date(new Date().getFullYear(), 0, 0)) / 864e5);
  return BUILTIN[day % BUILTIN.length];
}

// What to show right now.
function current() {
  const w = settings().wallpaper || {};
  const base = { blur: Number(w.blur) || 0, dim: Number(w.dim) || 0 };
  if (w.kind === 'color') {
    const c = COLORS.find((x) => x.id === w.id) || (/^#[0-9a-f]{6}$/i.test(w.id || '') ? { css: w.id, tone: 'dark' } : COLORS[0]);
    return { ...base, kind: 'color', id: w.id, type: 'color', css: c.css, tone: c.tone };
  }
  if (w.kind === 'custom') {
    const c = customs().find((x) => x.id === w.id);
    const file = c && path.join(dir(), c.file);
    if (c && fs.existsSync(file)) return { ...base, kind: 'custom', id: c.id, type: c.type, url: `atlas://wallpaper/user/${encodeURIComponent(c.file)}`, tone: c.type === 'video' ? 'dark' : toneOf(file) };
  }
  if (w.kind === 'daily') {
    const d = dailyInfo();
    const file = d && path.join(dir(), d.file);
    if (d && fs.existsSync(file)) return { ...base, kind: 'daily', type: 'image', url: `atlas://wallpaper/user/${encodeURIComponent(d.file)}`, tone: toneOf(file), credit: { title: d.title, copyright: d.copyright, link: d.link } };
  }
  const b = w.rotate === 'daily' ? builtinForToday() : (BUILTIN.find((x) => x.id === w.id) || BUILTIN[0]);
  return { ...base, kind: 'builtin', id: b.id, type: 'image', url: `atlas://wallpaper/builtin/${b.id}.jpg`, tone: b.tone };
}

function list() {
  return {
    builtin: BUILTIN.map((b) => ({ ...b, thumb: `atlas://wallpaper/builtin/thumbs/${b.id}.jpg` })),
    colors: COLORS,
    custom: customs().map((c) => ({ id: c.id, name: c.name, type: c.type, url: `atlas://wallpaper/user/${encodeURIComponent(c.file)}` })),
    daily: dailyInfo(),
    current: current(),
    settings: settings().wallpaper,
  };
}

function set(patch) {
  const changed = updateSettings({ wallpaper: patch });
  if (patch?.kind === 'daily') fetchDaily().catch(() => {});
  return changed;
}

function next() {
  const w = settings().wallpaper;
  const i = BUILTIN.findIndex((b) => b.id === w.id);
  set({ kind: 'builtin', id: BUILTIN[(i + 1) % BUILTIN.length].id, rotate: 'off' });
}

const IMAGE = /\.(jpe?g|png|webp|gif|avif|bmp)$/i, VIDEO = /\.(mp4|webm|mov|m4v)$/i;
function addFiles(paths) {
  const added = [];
  for (const src of paths || []) {
    if (!IMAGE.test(src) && !VIDEO.test(src)) continue;
    let size = 0;
    try { size = fs.statSync(src).size; } catch { continue; }
    if (size > 400 * 1024 * 1024) continue;
    const id = 'c' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
    const file = `custom-${id}${path.extname(src).toLowerCase()}`;
    fs.copyFileSync(src, path.join(dir(), file));
    added.push({ id, file, type: VIDEO.test(src) ? 'video' : 'image', name: path.basename(src, path.extname(src)).slice(0, 40) });
  }
  if (added.length) {
    updateSettings({ customWallpapers: [...customs(), ...added] }, { trusted: true });
    set({ kind: 'custom', id: added[added.length - 1].id });
  }
  return added;
}

async function addFromUrl(url) {
  if (!/^https?:\/\//i.test(url || '')) throw new Error('That isn\'t a web address.');
  const res = await net.fetch(url);
  if (!res.ok) throw new Error(`The site said ${res.status}.`);
  const type = res.headers.get('content-type') || '';
  const ext = /png/.test(type) ? '.png' : /webp/.test(type) ? '.webp' : /gif/.test(type) ? '.gif' : /mp4/.test(type) ? '.mp4' : /webm/.test(type) ? '.webm' : /jpe?g/.test(type) ? '.jpg' : null;
  if (!ext) throw new Error('That link isn\'t a picture or a video.');
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length > 400 * 1024 * 1024) throw new Error('That file is too big.');
  const tmp = path.join(app.getPath('temp'), 'atlas-wall-' + Date.now() + ext);
  fs.writeFileSync(tmp, buf);
  try { return addFiles([tmp]); } finally { fs.unlink(tmp, () => {}); }
}

function remove(id) {
  const c = customs().find((x) => x.id === id);
  if (!c) return false;
  try { fs.unlinkSync(path.join(dir(), c.file)); } catch {}
  updateSettings({ customWallpapers: customs().filter((x) => x.id !== id) }, { trusted: true });
  if (settings().wallpaper.kind === 'custom' && settings().wallpaper.id === id) set({ kind: 'builtin', id: 'aurora' });
  return true;
}

// Bing's picture of the day (a real photo, new every day).
async function fetchDaily({ force = false } = {}) {
  const mkt = /^[a-z]{2}-[A-Z]{2}$/.test(app.getLocale()) ? app.getLocale() : 'en-US';
  const res = await net.fetch(`https://www.bing.com/HPImageArchive.aspx?format=js&idx=0&n=1&mkt=${mkt}`);
  if (!res.ok) throw new Error('Bing said ' + res.status);
  const img = (await res.json())?.images?.[0];
  if (!img?.url) throw new Error('No picture today');
  const date = String(img.startdate || new Date().toISOString().slice(0, 10).replace(/-/g, ''));
  const have = dailyInfo();
  if (!force && have?.date === date && fs.existsSync(path.join(dir(), have.file))) return have;
  const candidates = [img.urlbase ? `https://www.bing.com${img.urlbase}_UHD.jpg` : null, `https://www.bing.com${img.url}`].filter(Boolean);
  let buf = null;
  for (const u of candidates) {
    try { const r = await net.fetch(u); if (r.ok) { buf = Buffer.from(await r.arrayBuffer()); if (buf.length > 20000) break; } } catch {}
  }
  if (!buf) throw new Error('Could not download today\'s picture');
  const file = `daily-${date}.jpg`;
  fs.writeFileSync(path.join(dir(), file), buf);
  const info = { date, file, title: img.title || '', copyright: img.copyright || '', link: img.copyrightlink || '' };
  fs.writeFileSync(path.join(dir(), 'daily.json'), JSON.stringify(info));
  for (const f of fs.readdirSync(dir())) if (/^daily-\d+\.jpg$/.test(f) && f !== file) { try { fs.unlinkSync(path.join(dir(), f)); } catch {} }
  S.bus.emit('wallpaper');
  return info;
}

function startDailyTimer() {
  const tick = () => { if (settings().wallpaper.kind === 'daily') fetchDaily().catch(() => {}); };
  setTimeout(tick, 4000);
  setInterval(tick, 3 * 60 * 60 * 1000);
}

module.exports = { BUILTIN, COLORS, current, list, set, next, addFiles, addFromUrl, remove, fetchDaily, startDailyTimer, toneOf };
