// Owner-only admin panel: PIN lock, local error log, opt-in local usage stats.
// Everything stays in this computer's app data folder. Nothing is sent anywhere.
const { app } = require('electron');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const file = (name) => path.join(app.getPath('userData'), name);
const readJson = (name, fb) => { try { return JSON.parse(fs.readFileSync(file(name), 'utf8')); } catch { return fb; } };
const writeJson = (name, d) => { fs.mkdirSync(app.getPath('userData'), { recursive: true }); fs.writeFileSync(file(name), JSON.stringify(d, null, 2)); };

// ---------- owner check ----------
// Only the person with the owner code can open the admin panel. package.json holds a
// scrambled (scrypt) copy of the code, never the code itself.
const ownerKey = require('../package.json').ownerKey || {};
const norm = (c) => String(c || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
let ownerCache = null;
const owner = {
  matches(code) {
    if (!ownerKey.salt || !ownerKey.hash || !norm(code)) return false;
    const h = crypto.scryptSync(norm(code), ownerKey.salt, 32);
    return crypto.timingSafeEqual(h, Buffer.from(ownerKey.hash, 'hex'));
  },
  is() { if (ownerCache === null) ownerCache = owner.matches(readJson('owner.json', {}).code); return ownerCache; },
  fails: 0, waitUntil: 0,
  claim(code) {
    if (Date.now() < owner.waitUntil) throw new Error('Too many tries. Wait a minute.');
    if (!owner.matches(code)) {
      if (++owner.fails >= 5) { owner.fails = 0; owner.waitUntil = Date.now() + 60000; }
      return false;
    }
    owner.fails = 0;
    writeJson('owner.json', { code: norm(code) });
    ownerCache = true;
    return true;
  },
};

// ---------- PIN lock ----------
let unlocked = false;
const hash = (pin, salt) => crypto.scryptSync(String(pin), salt, 32).toString('hex');
// PINs made before the panel became owner-account-only are cleared once, so the owner can make a fresh one.
const PIN_VERSION = 2;
const lock = {
  hasPin: () => { const a = readJson('admin.json', {}); return !!a.hash && a.v === PIN_VERSION; },
  isUnlocked: () => unlocked,
  setPin(pin, oldPin) {
    if (!/^\d{4,8}$/.test(String(pin))) throw new Error('The PIN must be 4 to 8 numbers.');
    if (lock.hasPin() && !unlocked && !lock.check(oldPin)) throw new Error('Wrong PIN.');
    const salt = crypto.randomBytes(16).toString('hex');
    writeJson('admin.json', { salt, hash: hash(pin, salt), v: PIN_VERSION });
    unlocked = true;
    return true;
  },
  check(pin) {
    const a = readJson('admin.json', {});
    if (!a.hash || a.v !== PIN_VERSION) return false;
    const ok = crypto.timingSafeEqual(Buffer.from(hash(pin, a.salt), 'hex'), Buffer.from(a.hash, 'hex'));
    return ok;
  },
  unlock(pin) {
    if (Date.now() < lock.waitUntil) throw new Error('Too many tries. Wait a minute.');
    if (lock.check(pin)) { unlocked = true; lock.fails = 0; return true; }
    if (++lock.fails >= 5) { lock.waitUntil = Date.now() + 60000; lock.fails = 0; }
    return false;
  },
  lock() { unlocked = false; },
  // Forgot the PIN: remove it, and wipe the admin data so nothing is revealed.
  forget() { try { fs.unlinkSync(file('admin.json')); } catch {} errors.clear(); stats.reset(); unlocked = false; },
  fails: 0,
  waitUntil: 0,
};

// ---------- error log ----------
const MAX_ERRORS = 300;
const errors = {
  list() {
    try {
      return fs.readFileSync(file('errors.log'), 'utf8').trim().split('\n').filter(Boolean)
        .map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean).reverse();
    } catch { return []; }
  },
  add(source, message, detail) {
    try {
      const entry = { time: Date.now(), source, message: String(message || '').slice(0, 500), detail: detail ? String(detail).slice(0, 2000) : undefined, version: app.getVersion() };
      fs.mkdirSync(app.getPath('userData'), { recursive: true });
      fs.appendFileSync(file('errors.log'), JSON.stringify(entry) + '\n');
      const all = fs.readFileSync(file('errors.log'), 'utf8').trim().split('\n');
      if (all.length > MAX_ERRORS * 1.2) fs.writeFileSync(file('errors.log'), all.slice(-MAX_ERRORS).join('\n') + '\n');
    } catch {}
  },
  clear() { try { fs.writeFileSync(file('errors.log'), ''); } catch {} },
};

// ---------- usage stats (only counted when switched on) ----------
const EMPTY = () => ({ since: Date.now(), lastUsed: null, counts: {}, sites: {}, days: {} });
let cache = null, saveTimer = null;
const stats = {
  enabled: () => false, // replaced by main with a settings lookup
  get() { return cache || (cache = readJson('stats.json', EMPTY())); },
  count(name, n = 1) {
    if (!stats.enabled()) return;
    const s = stats.get();
    s.counts[name] = (s.counts[name] || 0) + n;
    s.lastUsed = Date.now();
    const day = new Date().toISOString().slice(0, 10);
    s.days[day] = (s.days[day] || 0) + n;
    const keep = Object.keys(s.days).sort().slice(-30);
    s.days = Object.fromEntries(keep.map((d) => [d, s.days[d]]));
    stats.save();
  },
  site(url) {
    if (!stats.enabled()) return;
    let host; try { host = new URL(url).hostname.replace(/^www\./, ''); } catch { return; }
    if (!host) return;
    const s = stats.get();
    s.sites[host] = (s.sites[host] || 0) + 1;
    const top = Object.entries(s.sites).sort((a, b) => b[1] - a[1]).slice(0, 50);
    s.sites = Object.fromEntries(top);
    stats.count('pagesVisited');
  },
  save() { clearTimeout(saveTimer); saveTimer = setTimeout(() => writeJson('stats.json', stats.get()), 1000); },
  flush() { clearTimeout(saveTimer); if (cache) writeJson('stats.json', cache); },
  reset() { cache = EMPTY(); writeJson('stats.json', cache); },
  summary() {
    const s = stats.get();
    return { ...s, topSites: Object.entries(s.sites).sort((a, b) => b[1] - a[1]).slice(0, 8) };
  },
};

module.exports = { owner, lock, errors, stats };
