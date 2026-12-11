// Opt-in user count for the owner's dashboard (Firebase Firestore, free plan).
// Only when the person ticks "Count me": a random ID, app version, Mac/Windows and last-opened time.
// No names, emails or IP addresses are stored. Unticking deletes the entry.
const { app } = require('electron');
const crypto = require('crypto');

const cfg = require('../package.json').onlineStats || {};
const enabled = () => !!(cfg.projectId && cfg.apiKey);
const base = () => `https://firestore.googleapis.com/v1/projects/${cfg.projectId}/databases/(default)/documents`;
const platform = () => ({ darwin: 'mac', win32: 'windows', linux: 'linux' }[process.platform] || process.platform) + (process.arch === 'arm64' ? '-arm' : '');

function newId() { return crypto.randomBytes(16).toString('hex'); }

async function ping(settings) {
  if (!enabled()) return { skipped: 'not set up' };
  const s = settings.get();
  if (!s.shareUsage) return { skipped: 'off' };
  let id = s.installId;
  if (!id) { id = newId(); settings.update({ installId: id, installRegistered: false }); }
  const now = new Date().toISOString();
  const fields = { lastSeen: { timestampValue: now }, version: { stringValue: app.getVersion() }, platform: { stringValue: platform() } };
  const url = `${base()}/installs/${id}?key=${cfg.apiKey}`;
  if (s.installRegistered) {
    const mask = ['lastSeen', 'version', 'platform'].map((f) => 'updateMask.fieldPaths=' + f).join('&');
    const r = await fetch(`${url}&${mask}&currentDocument.exists=true`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ fields }) });
    if (r.ok) return { ok: true };
    if (r.status !== 404 && r.status !== 400) throw new Error(`User count: server said ${r.status}`);
    // the entry was removed; create it again below
  }
  const r = await fetch(`${url}&currentDocument.exists=false`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ fields: { ...fields, createdAt: { timestampValue: now } } }) });
  if (!r.ok) throw new Error(`User count: server said ${r.status}`);
  settings.update({ installRegistered: true });
  return { ok: true, created: true };
}

// Called when the person unticks "Count me": delete their entry and forget the ID.
async function optOut(settings) {
  const id = settings.get().installId;
  settings.update({ shareUsage: false, installId: '', installRegistered: false });
  if (!enabled() || !id) return;
  await fetch(`${base()}/installs/${id}?key=${cfg.apiKey}`, { method: 'DELETE' }).catch(() => {});
}

// ---------- owner dashboard ----------
let token = null; // { idToken, email, expires }
async function signIn(email, password) {
  if (!enabled()) throw new Error('The online dashboard is not connected yet.');
  const r = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${cfg.apiKey}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password, returnSecureToken: true }),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    const code = j.error?.message || String(r.status);
    throw new Error(/INVALID|PASSWORD|EMAIL_NOT_FOUND/.test(code) ? 'Wrong email or password.' : /TOO_MANY/.test(code) ? 'Too many tries. Wait a bit.' : /OPERATION_NOT_ALLOWED/.test(code) ? 'Turn on Email/Password in Firebase Authentication.' : 'Sign-in failed: ' + code);
  }
  token = { idToken: j.idToken, email: j.email, expires: Date.now() + (Number(j.expiresIn) - 60) * 1000 };
  return { email: j.email };
}
function signOut() { token = null; }
const signedIn = () => !!token && Date.now() < token.expires;

async function dashboard() {
  if (!signedIn()) throw new Error('Signed out');
  const users = [];
  let pageToken = '';
  for (let i = 0; i < 50; i++) {
    const r = await fetch(`${base()}/installs?pageSize=300${pageToken ? '&pageToken=' + encodeURIComponent(pageToken) : ''}`, { headers: { Authorization: 'Bearer ' + token.idToken } });
    if (r.status === 403) throw new Error('Firebase refused. Check that your email is in the Firestore rules.');
    if (!r.ok) throw new Error(`Firebase said ${r.status}`);
    const j = await r.json();
    for (const d of j.documents || []) {
      const f = d.fields || {};
      users.push({
        id: d.name.split('/').pop().slice(0, 8),
        createdAt: f.createdAt?.timestampValue || d.createTime,
        lastSeen: f.lastSeen?.timestampValue || d.updateTime,
        version: f.version?.stringValue || '',
        platform: f.platform?.stringValue || '',
      });
    }
    if (!j.nextPageToken) break;
    pageToken = j.nextPageToken;
  }
  users.sort((a, b) => (a.lastSeen < b.lastSeen ? 1 : -1));
  return { users, email: token.email };
}

module.exports = { enabled, ping, optOut, signIn, signOut, signedIn, dashboard };
