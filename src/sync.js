// "Save to my account": copies the person's API keys, AI settings, chats and memories to their
// Fuzzy Atlas account (Firebase Firestore) and brings them back on any computer they sign in on.
// Firestore rules let each signed-in person reach only users/<their own id>.
// Not encrypted, by the owner's choice: whoever runs the Firebase project can see it. The app says so.
const cfg = require('../package.json').onlineStats || {};

// settings that travel with the account
const FIELDS = ['provider', 'openaiModel', 'anthropicModel', 'geminiModel', 'ollamaModel', 'aiName', 'customInstructions',
  'aboutMe', 'replyLength', 'replyTone', 'replyEmojis', 'assistants', 'activeAssistant', 'chatStyle', 'chatAccent', 'aiAvatar',
  'aiSees', 'memoriesEnabled', 'agentMaxSteps', 'profileName', 'greeting'];
const KEYS = ['openaiKey', 'anthropicKey', 'geminiKey'];
const MAX_DOC = 900000; // Firestore documents must stay under 1 MB

let deps = null; // { account, settings, chats, memories, onStatus }
let status = { state: 'off', at: 0, error: '' };
let running = null;
const timers = {};

const base = (uid) => `https://firestore.googleapis.com/v1/projects/${cfg.projectId}/databases/(default)/documents/users/${uid}`;
const on = () => !!(deps && cfg.projectId && deps.account.enabled() && deps.account.state().signedIn && deps.settings.get().syncToAccount !== false);

function setStatus(s) { status = { ...status, ...s }; deps?.onStatus?.(status); }

async function fs(method, url, body) {
  const token = await deps.account.token();
  let r;
  try {
    r = await fetch(url, { method, headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  } catch { throw new Error('offline'); }
  if (r.status === 404 && method === 'GET') {
    const j = await r.json().catch(() => ({}));
    if (/database/i.test(j.error?.message || '')) throw new Error('Your account storage (Firestore) isn\'t set up yet.');
    return null;
  }
  if (r.status === 403) throw new Error('Your account storage refused access. Check the Firestore rules.');
  if (!r.ok) throw new Error(`Account storage said ${r.status}`);
  return method === 'DELETE' ? true : r.json();
}
const pack = (obj, at) => ({ fields: { json: { stringValue: JSON.stringify(obj) }, updatedAt: { integerValue: String(at) } } });
const unpack = (doc) => {
  if (!doc?.fields?.json) return null;
  try { return { data: JSON.parse(doc.fields.json.stringValue), at: Number(doc.fields.updatedAt?.integerValue || 0) }; } catch { return null; }
};
// keep a chat under Firestore's size limit by dropping its oldest messages from the copy
function fit(chat) {
  const c = { ...chat, messages: chat.messages.slice() };
  while (JSON.stringify(c).length > MAX_DOC && c.messages.length > 2) c.messages.shift();
  if (JSON.stringify(c).length > MAX_DOC) c.messages = c.messages.map((m) => ({ ...m, content: m.content.slice(0, 200000) }));
  return c;
}

// ---------- profile: settings + keys ----------
function profileNow() {
  const s = deps.settings.get();
  const out = {};
  for (const f of FIELDS) if (s[f] !== undefined) out[f] = s[f];
  for (const k of KEYS) out[k] = deps.settings.key(k.replace('Key', ''));
  return out;
}
async function pushProfile() {
  const at = deps.settings.get().syncProfileAt || Date.now();
  await fs('PATCH', base(deps.account.uid()), pack(profileNow(), at));
  deps.settings.update({ syncProfileAt: at, syncRemoteAt: at });
}
async function syncProfile() {
  const remote = unpack(await fs('GET', base(deps.account.uid())));
  const localAt = deps.settings.get().syncProfileAt || 0;
  if (remote && remote.at > localAt) {
    const patch = {};
    for (const f of FIELDS) if (remote.data[f] !== undefined) patch[f] = remote.data[f];
    for (const k of KEYS) if (remote.data[k]) patch[k] = remote.data[k];
    deps.settings.update({ ...patch, syncProfileAt: remote.at, syncRemoteAt: remote.at });
    return 'pulled';
  }
  if (!remote || localAt > remote.at) { await pushProfile(); return 'pushed'; }
  return 'same';
}

// ---------- chats ----------
async function pushChat(chat) {
  await fs('PATCH', `${base(deps.account.uid())}/chats/${chat.id}`, pack(fit(chat), chat.updatedAt));
  deps.chats.markSynced(chat.id, chat.updatedAt);
}
async function listRemoteChats() {
  const out = new Map();
  let page = '';
  for (let i = 0; i < 20; i++) {
    const j = await fs('GET', `${base(deps.account.uid())}/chats?pageSize=300${page ? '&pageToken=' + encodeURIComponent(page) : ''}`);
    for (const d of j?.documents || []) { const u = unpack(d); if (u) out.set(d.name.split('/').pop(), u); }
    page = j?.nextPageToken;
    if (!page) break;
  }
  return out;
}
async function syncChats() {
  const remote = await listRemoteChats();
  const gone = deps.chats.deleted().map((d) => d.id);
  for (const id of gone) if (remote.has(id)) { await fs('DELETE', `${base(deps.account.uid())}/chats/${id}`); remote.delete(id); }
  let pulled = 0, pushed = 0;
  for (const [id, r] of remote) {
    if (gone.includes(id)) continue;
    if (deps.chats.absorb({ ...r.data, id, updatedAt: r.at, syncedAt: r.at })) pulled++;
  }
  for (const l of deps.chats.all()) {
    const r = remote.get(l.id);
    if (!r) {
      if (l.syncedAt) { deps.chats.drop(l.id); continue; } // deleted on another computer
      await pushChat(l); pushed++;
    } else if (l.updatedAt > r.at) { await pushChat(l); pushed++; }
  }
  return { pulled, pushed };
}

// ---------- memories ----------
async function syncMemories() {
  const url = `${base(deps.account.uid())}/data/memories`;
  const remote = unpack(await fs('GET', url))?.data || { list: [], deleted: [], clearedAt: 0 };
  const local = deps.memories.exportAll();
  const merged = deps.memories.merge(local, remote);
  deps.memories.importAll(merged);
  const same = JSON.stringify(merged) === JSON.stringify({ list: remote.list || [], deleted: remote.deleted || [], clearedAt: remote.clearedAt || 0 });
  if (!same) {
    // trim to fit one document
    while (JSON.stringify(merged).length > MAX_DOC && merged.list.length > 10) merged.list.pop();
    await fs('PATCH', url, pack(merged, Date.now()));
  }
}

// ---------- running it ----------
async function syncNow(parts = ['profile', 'chats', 'memories']) {
  if (!on()) { setStatus({ state: 'off' }); return status; }
  if (running) return running;
  running = (async () => {
    setStatus({ state: 'syncing' });
    try {
      const changed = [];
      if (parts.includes('profile') && (await syncProfile()) === 'pulled') changed.push('settings');
      if (parts.includes('chats')) { const c = await syncChats(); if (c.pulled) changed.push('chats'); }
      if (parts.includes('memories')) await syncMemories();
      setStatus({ state: 'ok', at: Date.now(), error: '', changed });
    } catch (e) {
      setStatus({ state: 'error', error: e.message === 'offline' ? 'Offline, will try again later.' : e.message });
    } finally { running = null; }
    return status;
  })();
  return running;
}
// a local change happened: send just that part, a moment later
function changed(part, item) {
  if (!on()) return;
  const key = part + (item?.id ? ':' + item.id : ''); // one timer per chat, so two chats don't cancel each other
  clearTimeout(timers[key]);
  const wait = part === 'memories' ? 5 * 60000 : 2500;
  timers[key] = setTimeout(async () => {
    delete timers[key];
    try {
      if (part === 'profile') await pushProfile();
      else if (part === 'chat') { const c = deps.chats.get(item.id); if (c) await pushChat(c); }
      else if (part === 'chat-remove') await fs('DELETE', `${base(deps.account.uid())}/chats/${item.id}`);
      else if (part === 'memories') await syncMemories();
      setStatus({ state: 'ok', at: Date.now(), error: '', changed: [] });
    } catch (e) { setStatus({ state: 'error', error: e.message === 'offline' ? 'Offline, will try again later.' : e.message }); }
  }, wait);
}

function init(d) {
  deps = d;
  setInterval(() => { if (on()) syncNow(); }, 15 * 60000);
}

module.exports = { init, syncNow, changed, state: () => status, FIELDS, KEYS, _fit: fit };
