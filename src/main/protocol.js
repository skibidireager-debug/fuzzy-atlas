// atlas:// — serves the browser's own pages (new tab, settings, history...), its interface and wallpapers.
const { app } = require('electron');
const fs = require('fs');
const path = require('path');
const { Readable } = require('stream');

const ROOT = path.join(__dirname, '..');           // src/
const ASSETS = path.join(__dirname, '..', '..', 'assets');
const PAGES = ['newtab', 'settings', 'history', 'bookmarks', 'downloads'];

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.webp': 'image/webp', '.gif': 'image/gif', '.avif': 'image/avif', '.ico': 'image/x-icon', '.woff2': 'font/woff2',
  '.mp4': 'video/mp4', '.webm': 'video/webm', '.mov': 'video/quicktime', '.m4v': 'video/mp4', '.heic': 'image/heic',
};

const CSP = "default-src 'self' atlas:; img-src 'self' atlas: https: http: data: blob:; media-src 'self' atlas: blob:; " +
  "style-src 'self' atlas: 'unsafe-inline'; script-src 'self' atlas:; connect-src 'self' atlas:; font-src 'self' atlas: data:; frame-ancestors 'none'; object-src 'none'";

const userWallpapers = () => path.join(app.getPath('userData'), 'wallpapers');

function inside(root, rel) {
  const full = path.normalize(path.join(root, rel));
  const r = path.relative(root, full);
  return r && !r.startsWith('..') && !path.isAbsolute(r) ? full : null;
}

// Map an atlas:// URL to a file on disk (or null).
function resolve(url) {
  let u;
  try { u = new URL(url); } catch { return null; }
  const host = u.hostname;
  let rel = decodeURIComponent(u.pathname).replace(/^\/+/, '');
  if (host === 'ui') return inside(path.join(ROOT, 'ui'), rel || 'index.html');
  if (host === 'shared') return inside(path.join(ROOT, 'pages', 'shared'), rel);
  if (host === 'assets') return inside(ASSETS, rel);
  if (host === 'wallpaper') {
    const [kind, ...restParts] = rel.split('/');
    const rest = restParts.join('/');
    if (kind === 'builtin') return inside(path.join(ASSETS, 'wallpapers'), rest);
    if (kind === 'user') return inside(userWallpapers(), rest);
    return null;
  }
  if (PAGES.includes(host)) return inside(path.join(ROOT, 'pages', host), rel || 'index.html');
  return null;
}

function fileResponse(file, request) {
  let st;
  try { st = fs.statSync(file); } catch { return new Response('Not found', { status: 404 }); }
  if (!st.isFile()) return new Response('Not found', { status: 404 });
  const type = MIME[path.extname(file).toLowerCase()] || 'application/octet-stream';
  const headers = { 'Content-Type': type, 'Cache-Control': 'no-cache', 'Accept-Ranges': 'bytes' };
  if (type.startsWith('text/html')) headers['Content-Security-Policy'] = CSP;
  // Range requests let videos (wallpapers) seek and loop
  const range = request.headers.get('range');
  const m = range && range.match(/bytes=(\d*)-(\d*)/);
  if (m && (m[1] || m[2])) {
    let start = m[1] ? Number(m[1]) : Math.max(0, st.size - Number(m[2]));
    let end = m[1] && m[2] ? Math.min(Number(m[2]), st.size - 1) : st.size - 1;
    if (start >= st.size || start > end) return new Response('', { status: 416, headers: { 'Content-Range': `bytes */${st.size}` } });
    headers['Content-Range'] = `bytes ${start}-${end}/${st.size}`;
    headers['Content-Length'] = String(end - start + 1);
    return new Response(Readable.toWeb(fs.createReadStream(file, { start, end })), { status: 206, headers });
  }
  headers['Content-Length'] = String(st.size);
  return new Response(Readable.toWeb(fs.createReadStream(file)), { status: 200, headers });
}

function handler(request) {
  const file = resolve(request.url);
  if (!file) return new Response('Not found', { status: 404, headers: { 'Content-Type': 'text/plain' } });
  return fileResponse(file, request);
}

const registered = new WeakSet();
function registerProtocol(ses) {
  if (registered.has(ses)) return;
  registered.add(ses);
  ses.protocol.handle('atlas', handler);
}

module.exports = { registerProtocol, resolve, PAGES, userWallpapers, ASSETS };
