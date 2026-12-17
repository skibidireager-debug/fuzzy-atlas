// Your Google account inside the browser: signing in on accounts.google.com keeps Gmail, YouTube, Drive...
// signed in (same as Chrome). We show your name and picture in the toolbar and your unread Gmail count.
const { session, dialog } = require('electron');
const { S } = require('./state');

const SIGNIN_COOKIES = ['SID', '__Secure-1PSID', '__Secure-3PSID'];
let refreshTimer = null;
let unreadTimer = null;

function emit() { S.bus.emit('google'); }

async function signedInByCookies() {
  try {
    const cookies = await session.defaultSession.cookies.get({ domain: '.google.com' });
    return cookies.some((c) => SIGNIN_COOKIES.includes(c.name));
  } catch { return false; }
}

// Chrome's own account list endpoint: name, email and picture of the signed-in accounts.
function parseAccounts(text) {
  const clean = String(text).replace(/^\)\]\}'\s*/, '');
  let data;
  try { data = JSON.parse(clean); } catch { return []; }
  const rows = Array.isArray(data) && Array.isArray(data[1]) ? data[1] : [];
  const out = [];
  for (const r of rows) {
    if (!Array.isArray(r)) continue;
    const email = r.find((x) => typeof x === 'string' && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(x)) || '';
    const avatar = r.find((x) => typeof x === 'string' && /^https:\/\/[^/]*googleusercontent\.com\//.test(x)) || '';
    const name = typeof r[2] === 'string' && r[2] !== email ? r[2] : '';
    if (email) out.push({ email, name, avatar });
  }
  return out;
}

async function profile() {
  try {
    const res = await session.defaultSession.fetch('https://accounts.google.com/ListAccounts?gpsia=1&source=ChromiumBrowser&json=standard', { credentials: 'include' });
    if (!res.ok) return null;
    return parseAccounts(await res.text())[0] || null;
  } catch { return null; }
}

async function refresh() {
  const signedIn = await signedInByCookies();
  const g = S.google;
  if (!signedIn) {
    if (g.signedIn) { Object.assign(g, { signedIn: false, name: '', email: '', avatar: '', unread: null }); emit(); }
    return;
  }
  const p = await profile();
  const next = { signedIn: true, name: p?.name || g.name || '', email: p?.email || g.email || '', avatar: p?.avatar || g.avatar || '' };
  if (p?.avatar) next.avatar = p.avatar.replace(/=s\d+(-c)?$/, '=s96-c');
  if (JSON.stringify(next) !== JSON.stringify({ signedIn: g.signedIn, name: g.name, email: g.email, avatar: g.avatar })) { Object.assign(g, next); emit(); }
  checkUnread();
}

// Gmail's unread count (shown on the Gmail sidebar icon and the profile menu).
async function checkUnread() {
  if (!S.google.signedIn) return;
  try {
    const res = await session.defaultSession.fetch('https://mail.google.com/mail/u/0/feed/atom', { credentials: 'include' });
    if (!res.ok) return;
    const m = (await res.text()).match(/<fullcount>(\d+)<\/fullcount>/);
    const n = m ? Number(m[1]) : null;
    if (n !== S.google.unread) { S.google.unread = n; emit(); }
  } catch {}
}

function refreshSoon(ms = 1500) { clearTimeout(refreshTimer); refreshTimer = setTimeout(() => refresh().catch(() => {}), ms); }

function init() {
  session.defaultSession.cookies.on('changed', (_e, cookie) => {
    if (/(^|\.)google\.com$/.test(cookie.domain.replace(/^\./, '')) && SIGNIN_COOKIES.includes(cookie.name)) refreshSoon();
  });
  refreshSoon(2500);
  clearInterval(unreadTimer);
  unreadTimer = setInterval(() => { checkUnread(); }, 5 * 60 * 1000);
}

function signIn(win) {
  const url = 'https://accounts.google.com/ServiceLogin?continue=https%3A%2F%2Fwww.google.com%2F';
  if (!win) return;
  const a = win.active();
  if (a && /^atlas:\/\/newtab/.test(a.url)) a.load(url); else win.newTab(url);
}

async function signOut(win) {
  const r = win && !S.testing ? await dialog.showMessageBox(win.win, { type: 'question', buttons: ['Sign out', 'Cancel'], defaultId: 0, cancelId: 1, message: 'Sign out of Google in Fuzzy Atlas?', detail: 'Gmail, YouTube, Drive and other Google sites will be signed out in this browser.' }) : { response: 0 };
  if (r.response !== 0) return;
  try { await session.defaultSession.fetch('https://accounts.google.com/Logout', { credentials: 'include' }); } catch {}
  const ses = session.defaultSession;
  for (const domain of ['google.com', 'youtube.com', 'accounts.google.com', 'mail.google.com', 'accounts.youtube.com']) {
    let list = [];
    try { list = await ses.cookies.get({ domain }); } catch {}
    for (const c of list) {
      const url = `http${c.secure ? 's' : ''}://${c.domain.replace(/^\./, '')}${c.path}`;
      await ses.cookies.remove(url, c.name).catch(() => {});
    }
  }
  Object.assign(S.google, { signedIn: false, name: '', email: '', avatar: '', unread: null });
  emit();
  for (const w of S.windows) for (const t of w.tabs) if (/(^|\.)(google|youtube)\.com$/.test(new URL(t.url.startsWith('http') ? t.url : 'https://x.invalid').hostname)) t.wc?.reload();
}

module.exports = { init, refresh, signIn, signOut, parseAccounts, checkUnread };
