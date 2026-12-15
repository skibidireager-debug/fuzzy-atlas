// Saved Ask AI chats, like ChatGPT's chat list. Stored on this computer in chats.json and,
// when the person is signed in with "Save to my account" on, copied to their account (see sync.js).
const { app } = require('electron');
const fs = require('fs');
const path = require('path');

const MAX_CHATS = 300;
const MAX_MESSAGES = 200;
const file = () => path.join(app.getPath('userData'), 'chats.json');

let cache = null; // { chats: [...], deleted: [{ id, at }] }
function load() {
  if (cache) return cache;
  try { cache = JSON.parse(fs.readFileSync(file(), 'utf8')); } catch { cache = {}; }
  cache.chats = Array.isArray(cache.chats) ? cache.chats : [];
  cache.deleted = Array.isArray(cache.deleted) ? cache.deleted : [];
  return cache;
}
function save() {
  const c = load();
  c.chats.sort((a, b) => b.updatedAt - a.updatedAt);
  c.chats = c.chats.slice(0, MAX_CHATS);
  c.deleted = c.deleted.filter((d) => Date.now() - d.at < 90 * 864e5).slice(-500);
  fs.mkdirSync(app.getPath('userData'), { recursive: true });
  const tmp = file() + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(c));
  fs.renameSync(tmp, file());
}

const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const titleFrom = (messages) => {
  const first = messages.find((m) => m.role === 'user');
  const t = String(first?.content || 'New chat').replace(/^About this selected text:[\s\S]*?"""\s*/, '').replace(/\s+/g, ' ').trim();
  return t.length > 60 ? t.slice(0, 57) + '…' : t || 'New chat';
};
const clean = (messages) => (Array.isArray(messages) ? messages : [])
  .filter((m) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
  .slice(-MAX_MESSAGES)
  .map((m) => ({ role: m.role, content: m.content }));

let onChange = () => {};

module.exports = {
  setOnChange(fn) { onChange = fn; },
  // summaries for the list (no message bodies)
  list() {
    return load().chats.map((c) => ({ id: c.id, title: c.title, assistantId: c.assistantId || '', updatedAt: c.updatedAt, count: c.messages.length, pinned: !!c.pinned }));
  },
  get(id) { return load().chats.find((c) => c.id === id) || null; },
  // create or update; returns the saved chat
  put({ id, messages, assistantId, title }) {
    const c = load();
    const msgs = clean(messages);
    if (!msgs.length) return null;
    let chat = id && c.chats.find((x) => x.id === id);
    if (!chat) { chat = { id: id || newId(), createdAt: Date.now() }; c.chats.unshift(chat); }
    chat.messages = msgs;
    chat.assistantId = assistantId || chat.assistantId || '';
    chat.title = title || (chat.renamed ? chat.title : titleFrom(msgs));
    chat.updatedAt = Date.now();
    save();
    onChange('put', chat);
    return chat;
  },
  rename(id, title) {
    const chat = this.get(id);
    if (!chat) return null;
    chat.title = String(title || '').trim().slice(0, 80) || chat.title;
    chat.renamed = true;
    chat.updatedAt = Date.now();
    save();
    onChange('put', chat);
    return chat;
  },
  remove(id) {
    const c = load();
    const before = c.chats.length;
    c.chats = c.chats.filter((x) => x.id !== id);
    if (c.chats.length !== before) { c.deleted.push({ id, at: Date.now() }); save(); onChange('remove', { id }); }
    return true;
  },
  // used by sync: apply a chat that came from the account, without echoing it back
  absorb(chat) {
    const c = load();
    if (c.deleted.some((d) => d.id === chat.id)) return false;
    const i = c.chats.findIndex((x) => x.id === chat.id);
    if (i >= 0 && c.chats[i].updatedAt >= chat.updatedAt) return false;
    const fresh = { ...chat, messages: clean(chat.messages) };
    if (i >= 0) c.chats[i] = fresh; else c.chats.push(fresh);
    save();
    return true;
  },
  markSynced(id, at) { const chat = this.get(id); if (chat) { chat.syncedAt = at; save(); } },
  drop(id) { const c = load(); c.chats = c.chats.filter((x) => x.id !== id); save(); },
  deleted() { return load().deleted.slice(); },
  forgetDeleted(ids) { const c = load(); c.deleted = c.deleted.filter((d) => !ids.includes(d.id)); save(); },
  all() { return load().chats.slice(); },
  _reset() { cache = null; },
};
