// Fuzzy Atlas accounts: create an account, sign in, sign out, reset a forgotten password.
// Uses Firebase Authentication (the same Firebase project as the online dashboard).
// Passwords go straight to Google's servers and are never saved on this computer.
// Only a sign-in token is kept, encrypted with the computer's keychain.
const { app, safeStorage } = require('electron');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const pkg = require('../package.json');
const cfg = pkg.onlineStats || {};
const owner = pkg.owner || {}; // { salt, emailHash }: a scrambled copy of the owner's email, never the email itself

const enabled = () => !!(cfg.projectId && cfg.apiKey);
const file = () => path.join(app.getPath('userData'), 'account.json');
const enc = (t) => (safeStorage.isEncryptionAvailable() ? 'enc:' + safeStorage.encryptString(t).toString('base64') : 'raw:' + t);
const dec = (t) => {
  if (!t) return '';
  if (t.startsWith('enc:')) { try { return safeStorage.decryptString(Buffer.from(t.slice(4), 'base64')); } catch { return ''; } }
  return t.startsWith('raw:') ? t.slice(4) : '';
};

let s = null; // { localId, email, name, verified, refresh, idToken, expires }
let verifyError = ''; // why the last verification email couldn't be sent
function load() {
  if (s) return s;
  try { const j = JSON.parse(fs.readFileSync(file(), 'utf8')); s = { ...j, refresh: dec(j.refresh) }; } catch { s = {}; }
  return s;
}
function save(next) {
  s = next;
  fs.mkdirSync(app.getPath('userData'), { recursive: true });
  const { idToken, expires, ...keep } = next; // the short-lived token stays in memory only
  fs.writeFileSync(file(), JSON.stringify({ ...keep, refresh: enc(next.refresh || '') }, null, 2));
}
function clear() { s = {}; try { fs.unlinkSync(file()); } catch {} }

const MESSAGES = {
  EMAIL_EXISTS: 'There is already an account with this email. Try signing in.',
  EMAIL_NOT_FOUND: 'No account with this email.',
  INVALID_PASSWORD: 'Wrong email or password.',
  INVALID_LOGIN_CREDENTIALS: 'Wrong email or password.',
  INVALID_EMAIL: 'That email address doesn\'t look right.',
  MISSING_PASSWORD: 'Type a password.',
  MISSING_EMAIL: 'Type your email.',
  USER_DISABLED: 'This account has been turned off.',
  TOO_MANY_ATTEMPTS_TRY_LATER: 'Too many tries. Wait a few minutes and try again.',
  OPERATION_NOT_ALLOWED: 'Accounts aren\'t switched on yet (turn on Email/Password in Firebase Authentication).',
  TOKEN_EXPIRED: 'Please sign in again.',
  USER_NOT_FOUND: 'This account no longer exists.',
  CREDENTIAL_TOO_OLD_LOGIN_AGAIN: 'For safety, sign out and sign in again first.',
};
async function api(url, body) {
  if (!enabled()) throw new Error('Accounts aren\'t set up yet.');
  let r;
  try { r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); }
  catch { throw new Error('Could not connect. Check your internet connection.'); }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    const code = String(j.error?.message || r.status);
    if (code.startsWith('WEAK_PASSWORD')) throw new Error('Pick a stronger password (at least 6 characters).');
    throw new Error(MESSAGES[code.split(' ')[0]] || 'Something went wrong: ' + code);
  }
  return j;
}
const auth = (method) => `https://identitytoolkit.googleapis.com/v1/accounts:${method}?key=${cfg.apiKey}`;

async function lookup(idToken) {
  const j = await api(auth('lookup'), { idToken });
  return j.users?.[0] || {};
}
function store(j, extra = {}) {
  save({
    ...load(), ...extra,
    localId: j.localId || j.user_id || load().localId,
    email: j.email || load().email,
    refresh: j.refreshToken || j.refresh_token || load().refresh,
    idToken: j.idToken || j.id_token,
    expires: Date.now() + (Number(j.expiresIn || j.expires_in || 3600) - 60) * 1000,
  });
}

// A fresh ID token, refreshed with the saved refresh token when needed.
async function token() {
  const cur = load();
  if (!cur.refresh) throw new Error('Signed out');
  if (cur.idToken && Date.now() < cur.expires) return cur.idToken;
  let r;
  try {
    r = await fetch(`https://securetoken.googleapis.com/v1/token?key=${cfg.apiKey}`, {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: `grant_type=refresh_token&refresh_token=${encodeURIComponent(cur.refresh)}`,
    });
  } catch { throw new Error('offline'); }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) { clear(); throw new Error('Signed out'); } // account deleted, disabled or password changed
  store(j);
  return load().idToken;
}

async function signUp(name, email, password) {
  name = String(name || '').trim().slice(0, 40);
  if (!name) throw new Error('Type your name.');
  const j = await api(auth('signUp'), { email, password, returnSecureToken: true });
  store(j, { name, verified: false });
  await api(auth('update'), { idToken: j.idToken, displayName: name, returnSecureToken: false }).catch(() => {});
  verifyError = '';
  await api(auth('sendOobCode'), { requestType: 'VERIFY_EMAIL', idToken: j.idToken }).catch((e) => { verifyError = e.message; });
  return state();
}
async function signIn(email, password) {
  const j = await api(auth('signInWithPassword'), { email, password, returnSecureToken: true });
  const u = await lookup(j.idToken).catch(() => ({}));
  store(j, { name: j.displayName || u.displayName || '', verified: !!u.emailVerified });
  return state();
}
async function resetPassword(email) {
  await api(auth('sendOobCode'), { requestType: 'PASSWORD_RESET', email });
  return true;
}
async function resendVerification() {
  verifyError = '';
  try { await api(auth('sendOobCode'), { requestType: 'VERIFY_EMAIL', idToken: await token() }); }
  catch (e) { verifyError = e.message; throw e; }
  return true;
}
// Re-check with Firebase: still exists, and has the email been verified?
async function refresh() {
  if (!enabled() || !load().refresh) return state();
  try {
    const u = await lookup(await token());
    save({ ...load(), verified: !!u.emailVerified, name: u.displayName || load().name, email: u.email || load().email });
  } catch (e) {
    if (e.message !== 'offline' && /Signed out|no longer exists|sign in again/i.test(e.message)) clear();
  }
  return state();
}
function signOut() { clear(); ownerProof = { uid: '', at: 0 }; return state(); }
async function deleteAccount() {
  await api(auth('delete'), { idToken: await token() });
  clear();
  return state();
}

function emailHash(email) {
  return owner.salt ? crypto.scryptSync(String(email || '').trim().toLowerCase(), owner.salt, 32).toString('hex') : '';
}
// Only the owner's verified account opens the admin panel. Verified matters: otherwise someone
// could make an account with the owner's email before the owner does.
// Owner check, confirmed by Firebase: we swap the saved sign-in for a fresh one, and Google's
// servers say whose account it is. A copied, edited or made-up sign-in file fails here, so only
// someone who really signed in to the owner's account gets in. Checked again every time the
// admin panel opens; the proof lasts 12 hours and is kept in memory only.
let ownerProof = { uid: '', at: 0 };
let ownerOffline = false; // the last check couldn't reach Firebase
async function verifyOwner() {
  if (!owner.uid) return isOwner();
  const cur = load();
  ownerProof = { uid: '', at: 0 };
  ownerOffline = false;
  if (!enabled() || !cur.refresh) return false;
  let r;
  try {
    r = await fetch(`https://securetoken.googleapis.com/v1/token?key=${cfg.apiKey}`, {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: `grant_type=refresh_token&refresh_token=${encodeURIComponent(cur.refresh)}`,
    });
  } catch { ownerOffline = true; return false; } // offline: the admin panel needs the internet to check
  const j = await r.json().catch(() => ({}));
  if (!r.ok) { if (r.status === 400 || r.status === 401) clear(); return false; }
  store(j);
  ownerProof = { uid: String(j.user_id || ''), at: Date.now() };
  return isOwner();
}
function isOwner() {
  const cur = load();
  // The owner is one exact Firebase account (its user ID). An ID isn't a password: it's safe in public code.
  if (owner.uid) return !!cur.refresh && cur.localId === owner.uid && ownerProof.uid === owner.uid && Date.now() - ownerProof.at < 12 * 3600e3;
  if (!owner.emailHash || !cur.refresh || !cur.verified || !cur.email) return false;
  const a = Buffer.from(emailHash(cur.email), 'hex'), b = Buffer.from(owner.emailHash, 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
const ownerConfigured = () => !!(owner.uid || owner.emailHash);

function state() {
  const cur = load();
  return { enabled: enabled(), signedIn: !!cur.refresh, email: cur.email || '', name: cur.name || '', verified: !!cur.verified, owner: isOwner(), verifyError, ownerOffline };
}

const uid = () => load().localId || '';

module.exports = { verifyOwner, token, uid, enabled, state, refresh, signUp, signIn, signOut, resetPassword, resendVerification, deleteAccount, isOwner, ownerConfigured };
