// Browser chrome: tabs, address bar, new tab page, AI sidebar, settings.
const M = window.fuzzy;
const $ = (id) => document.getElementById(id);
const NEWTAB = 'atlas://newtab';

let state = { tabs: [], activeId: null };
let settings = {};
let chat = [];               // sidebar conversation [{role, content}]
let currentReq = null;       // { id, kind: 'chat'|'agent', el, text, target }
let pendingSelection = '';
let agentMode = false;
let ntAgent = false;

const reqId = () => Math.random().toString(36).slice(2);
const escapeHtml = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// ---------- layout: tell the main process where web pages go ----------
function sendLayout() {
  const r = $('content').getBoundingClientRect();
  M.layout({ x: r.left, y: r.top, width: r.width, height: r.height });
}
new ResizeObserver(sendLayout).observe($('content'));
window.addEventListener('resize', sendLayout);

M.onPlatform((p) => { document.body.classList.add('platform-' + p); setTimeout(sendLayout, 50); });

// hide broken favicons (inline onerror is blocked by the security policy)
document.addEventListener('error', (e) => { if (e.target.tagName === 'IMG') e.target.style.visibility = 'hidden'; }, true);

// ---------- tabs ----------
M.onTabs((s) => {
  const prevActive = state.activeId;
  state = s;
  renderTabs();
  const t = activeTab();
  if (!t) return;
  if (document.activeElement !== $('address')) $('address').value = displayUrl(t.url);
  $('back').disabled = !t.canGoBack;
  $('forward').disabled = !t.canGoForward;
  const isNew = t.url === NEWTAB;
  $('newtab').classList.toggle('hidden', !isNew);
  if (prevActive !== t.id) {
    // replay the fade-in for the page area when switching tabs
    const c = $('content');
    c.classList.remove('tab-in'); void c.offsetWidth; c.classList.add('tab-in');
  }
  if (isNew && prevActive !== t.id) resetNewTab();
});
const activeTab = () => state.tabs.find((t) => t.id === state.activeId);

const seenTabs = new Set();
let lastActive = null;
function renderTabs() {
  const box = $('tabs');
  box.innerHTML = '';
  for (const t of state.tabs) {
    const el = document.createElement('div');
    el.className = 'tab' + (t.id === state.activeId ? ' active' : '');
    if (!seenTabs.has(t.id)) { el.classList.add('tab-enter'); seenTabs.add(t.id); }
    else if (t.id === state.activeId && lastActive !== t.id) el.classList.add('tab-switch');
    const icon = t.loading ? '<span class="spinner"></span>'
      : t.favicon ? `<img src="${escapeHtml(t.favicon)}">`
      : '<span class="logo-dot small"></span>';
    el.innerHTML = `${icon}<span class="tab-title">${escapeHtml(t.title)}</span><button class="tab-close" title="Close tab">×</button>`;
    el.onmousedown = (e) => { if (e.button === 1) { e.preventDefault(); M.closeTab(t.id); } };
    el.onclick = (e) => { if (e.target.classList.contains('tab-close')) M.closeTab(t.id); else M.activateTab(t.id); };
    box.appendChild(el);
  }
  lastActive = state.activeId;
}

$('newtab-btn').onclick = () => M.newTab();
$('back').onclick = () => M.command('back');
$('forward').onclick = () => M.command('forward');
$('reload').onclick = () => M.command('reload');
// ---------- smart address bar (autocomplete like Chrome) ----------
const omni = { typed: '', items: [], sel: 0, open: false, seq: 0, snapshotting: false };
const addr = $('address');

function omniClose() {
  if (!omni.open) return;
  omni.open = false;
  $('omni').classList.add('hidden');
  $('content').style.backgroundImage = '';
  M.overlay(false);
}
async function omniOpen() {
  if (omni.open) return;
  omni.open = true;
  // show a picture of the page behind the list so the page doesn't blink away
  const shot = await M.pageSnapshot();
  if (shot && omni.open) $('content').style.backgroundImage = `url(${shot})`;
  if (omni.open) M.overlay(true);
}

function omniRender() {
  const box = $('omni');
  if (!omni.items.length) { box.innerHTML = ''; return; }
  box.innerHTML = omni.items.map((it, i) => {
    const icon = it.kind === 'search'
      ? '<svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/></svg>'
      : `<img src="https://www.google.com/s2/favicons?sz=32&domain=${encodeURIComponent(it.bare.split('/')[0])}" alt="">`;
    const main = it.kind === 'search'
      ? `<b>${escapeHtml(it.text)}</b><span class="omni-sub"> – Search</span>`
      : `<span>${escapeHtml(it.title || it.bare)}</span><span class="omni-sub"> – </span><span class="omni-url">${escapeHtml(prettyUrl(it.url))}</span>`;
    return `<div class="omni-row${i === omni.sel ? ' sel' : ''}" data-i="${i}">${icon}<div class="omni-text">${main}</div></div>`;
  }).join('');
  box.querySelectorAll('.omni-row').forEach((r) => {
    r.onmousedown = (e) => { e.preventDefault(); omniGo(omni.items[r.dataset.i]); };
    r.onmouseenter = () => { omni.sel = Number(r.dataset.i); box.querySelectorAll('.omni-row').forEach((x, j) => x.classList.toggle('sel', j === omni.sel)); };
  });
}

function omniGo(it) {
  omniClose();
  if (!it) M.navigate(addr.value);
  else if (it.kind === 'search') M.navigate(settings.searchEngine.replace('%s', encodeURIComponent(it.text)));
  else M.navigate(it.url);
  addr.blur();
}

async function omniUpdate(allowInline) {
  const typed = omni.typed;
  const seq = ++omni.seq;
  if (!typed.trim()) { omni.items = []; omniRender(); omniClose(); return; }
  const r = await M.suggest(typed);
  if (seq !== omni.seq) return;   // a newer keystroke already arrived
  const items = [];
  const hist = r.history || [];
  // inline completion: best page whose link starts with what was typed
  const best = hist.find((h) => h.bare.startsWith(typed.toLowerCase()));
  if (best && allowInline && addr.value === typed && addr.selectionStart === typed.length) {
    const rest = prettyUrl(best.url).slice(typed.length);
    if (prettyUrl(best.url).toLowerCase().startsWith(typed.toLowerCase()) && rest) {
      addr.value = typed + rest;
      addr.setSelectionRange(typed.length, addr.value.length);
    }
  }
  if (best) items.push({ kind: 'page', ...best });
  items.push({ kind: 'search', text: typed });
  for (const q of (r.search || [])) if (q.toLowerCase() !== typed.toLowerCase() && items.filter((x) => x.kind === 'search').length < 4) items.push({ kind: 'search', text: q });
  for (const h of hist) if (h !== best && items.length < 9) items.push({ kind: 'page', ...h });
  omni.items = items;
  omni.sel = 0;
  omniRender();
  await omniOpen();
  $('omni').classList.remove('hidden');
}

addr.addEventListener('input', (e) => {
  omni.typed = addr.value.slice(0, addr.selectionStart);
  const adding = e.inputType && e.inputType.startsWith('insert');
  omniUpdate(adding);
});
addr.addEventListener('keydown', (e) => {
  if (!omni.open) return;
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    const n = omni.items.length;
    omni.sel = (omni.sel + (e.key === 'ArrowDown' ? 1 : n - 1)) % n;
    const it = omni.items[omni.sel];
    addr.value = it.kind === 'search' ? it.text : prettyUrl(it.url);
    omniRender();
  } else if (e.key === 'Escape') {
    e.preventDefault();
    omniClose();
    const t = activeTab(); addr.value = t && t.url !== NEWTAB ? t.url : '';
    addr.blur();
  } else if ((e.key === 'Tab' || e.key === 'ArrowRight') && addr.selectionStart !== addr.selectionEnd) {
    e.preventDefault();
    addr.setSelectionRange(addr.value.length, addr.value.length);
    omni.typed = addr.value;
  }
});
addr.addEventListener('blur', () => setTimeout(omniClose, 100));

$('address-form').onsubmit = (e) => {
  e.preventDefault();
  // Enter: if the highlighted row is the inline completion (first row) or nothing changed, use what's in the box
  const it = omni.open ? omni.items[omni.sel] : null;
  if (it && omni.sel > 0) return omniGo(it);
  omniClose();
  M.navigate(addr.value);
  addr.blur();
};
addr.onfocus = () => { const t = activeTab(); if (t && t.url !== NEWTAB) addr.value = t.url; setTimeout(() => addr.select(), 0); };
addr.addEventListener('blur', () => setTimeout(() => { if (document.activeElement !== addr && !omni.open) { const t = activeTab(); if (t) addr.value = displayUrl(t.url); } }, 150));
function displayUrl(u) {
  if (!u || u === NEWTAB) return '';
  if (settings.addressDomainOnly) { try { return new URL(u).hostname.replace(/^www\./, ''); } catch {} }
  return u;
}

M.onEvent('focus-address', () => { const t = activeTab(); if (t?.url === NEWTAB) $('nt-input').focus(); else { $('address').focus(); } });
M.onEvent('toggle-sidebar', () => toggleSidebar());
M.onEvent('summarize', () => { openSidebar(); sendSidebar('Summarize this page'); });
M.onEvent('ask-selection', (text) => {
  openSidebar();
  pendingSelection = text;
  $('selection-chip').textContent = '“' + text.slice(0, 120) + (text.length > 120 ? '…' : '') + '”';
  $('selection-chip').classList.remove('hidden');
  $('sb-input').focus();
});

// ---------- sidebar ----------
function openSidebar() { $('sidebar').classList.remove('hidden'); $('ask-btn').classList.add('on'); sendLayout(); $('sb-input').focus(); }
function toggleSidebar() { if ($('sidebar').classList.contains('hidden')) openSidebar(); else { $('sidebar').classList.add('hidden'); $('ask-btn').classList.remove('on'); sendLayout(); } }
$('ask-btn').onclick = toggleSidebar;
$('sb-close').onclick = toggleSidebar;
$('sb-newchat').onclick = () => {
  if (currentReq) M.stop(currentReq.id);
  chat = [];
  $('messages').innerHTML = $('messages').dataset.empty;
  bindSuggestions();
};
$('messages').dataset.empty = $('messages').innerHTML;
function bindSuggestions() { document.querySelectorAll('[data-prompt]').forEach((b) => (b.onclick = () => sendSidebar(b.dataset.prompt))); }
bindSuggestions();

$('page-toggle').onclick = () => $('page-toggle').classList.toggle('on');
$('agent-toggle').onclick = () => {
  agentMode = !agentMode;
  $('agent-toggle').classList.toggle('on', agentMode);
  $('sb-input').placeholder = agentMode ? 'Tell the agent what to do, e.g. “find a 4-star hotel in Lisbon for next weekend”' : 'Ask anything';
};

function autoGrow(t) { t.style.height = 'auto'; t.style.height = Math.min(t.scrollHeight, 200) + 'px'; }
for (const id of ['sb-input', 'nt-input']) {
  const t = $(id);
  t.addEventListener('input', () => autoGrow(t));
  t.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); t.form.requestSubmit(); } });
}

$('sb-form').onsubmit = (e) => {
  e.preventDefault();
  if (currentReq) { M.stop(currentReq.id); return; }
  const text = $('sb-input').value.trim();
  if (!text) return;
  $('sb-input').value = ''; autoGrow($('sb-input'));
  if (agentMode) runAgent(text); else sendSidebar(text);
};

function addMessage(role, html) {
  const box = $('messages');
  box.querySelector('.empty')?.remove();
  const el = document.createElement('div');
  el.className = 'msg ' + role;
  el.innerHTML = html;
  box.appendChild(el);
  box.scrollTop = box.scrollHeight;
  return el;
}

function setBusy(busy) {
  $('sb-send').classList.toggle('stop', busy);
  $('sb-send').innerHTML = busy ? '<svg viewBox="0 0 24 24"><rect x="7" y="7" width="10" height="10" rx="1"/></svg>' : '<svg viewBox="0 0 24 24"><path d="M12 19V5M5 12l7-7 7 7"/></svg>';
}

function sendSidebar(text) {
  if (currentReq) return;
  let content = text;
  const includePage = $('page-toggle').classList.contains('on') && activeTab()?.url !== NEWTAB;
  let shown = escapeHtml(text);
  if (pendingSelection) {
    content = `About this selected text:\n"""${pendingSelection}"""\n\n${text}`;
    shown = `<div class="quote">${escapeHtml(pendingSelection.slice(0, 300))}</div>` + shown;
    pendingSelection = '';
    $('selection-chip').classList.add('hidden');
  }
  addMessage('user', shown);
  chat.push({ role: 'user', content });
  const el = addMessage('assistant', '<span class="typing"><i></i><i></i><i></i></span>');
  currentReq = { id: reqId(), kind: 'chat', el, text: '', target: 'sidebar' };
  setBusy(true);
  M.chat({ reqId: currentReq.id, messages: chat, includePage });
}

M.onChatDelta(({ reqId: id, text }) => {
  if (!currentReq || currentReq.id !== id) return;
  currentReq.text += text;
  currentReq.el.innerHTML = renderMarkdown(currentReq.text);
  const box = currentReq.target === 'sidebar' ? $('messages') : null;
  if (box) box.scrollTop = box.scrollHeight;
});

M.onChatDone(({ reqId: id, error, page, memories }) => {
  if (!currentReq || currentReq.id !== id) return;
  const r = currentReq;
  currentReq = null;
  setBusy(false);
  if (error) {
    r.el.innerHTML = `<div class="error">${escapeHtml(error)}</div>`;
    if (r.target === 'sidebar') chat.pop();
    return;
  }
  if (!r.text) r.el.innerHTML = '<em>(stopped)</em>';
  if (r.target === 'sidebar') {
    chat.push({ role: 'assistant', content: r.text || '(stopped)' });
    const notes = [];
    if (page) notes.push(`Read: ${escapeHtml(page.title || page.url)}`);
    if (memories) notes.push(`Used ${memories} memor${memories === 1 ? 'y' : 'ies'}`);
    if (notes.length) r.el.insertAdjacentHTML('beforeend', `<div class="meta">${notes.join(' · ')}</div>`);
  }
});

// ---------- agent ----------
function runAgent(task, target = 'sidebar') {
  if (currentReq) return;
  if (target === 'sidebar') addMessage('user', '🤖 ' + escapeHtml(task));
  const el = target === 'sidebar' ? addMessage('assistant agent', '<div class="steps"></div>') : null;
  currentReq = { id: reqId(), kind: 'agent', el, text: '', target };
  setBusy(true);
  M.agent({ reqId: currentReq.id, task });
}

M.onAgentStep((s) => {
  if (!currentReq || currentReq.id !== s.reqId) return;
  const steps = currentReq.el.querySelector('.steps');
  const describe = (a) => {
    switch (a.action) {
      case 'click': return `Clicking element #${a.id}`;
      case 'type': return `Typing “${escapeHtml(a.text || '')}”${a.submit ? ' and pressing Enter' : ''}`;
      case 'navigate': return `Opening ${escapeHtml(a.url)}`;
      case 'scroll': return `Scrolling ${a.direction}`;
      case 'back': return 'Going back';
      case 'wait': return 'Waiting for the page';
      default: return escapeHtml(a.action);
    }
  };
  steps.querySelector('.thinking')?.remove();
  if (s.type === 'thinking') steps.insertAdjacentHTML('beforeend', `<div class="step thinking"><span class="spinner"></span> Looking at the page…</div>`);
  if (s.type === 'action' && !['done', 'ask'].includes(s.action.action)) {
    steps.insertAdjacentHTML('beforeend', `<div class="step"><b>${describe(s.action)}</b>${s.action.thought ? `<div class="thought">${escapeHtml(s.action.thought)}</div>` : ''}</div>`);
  }
  const finish = (html) => { currentReq.el.insertAdjacentHTML('beforeend', html); currentReq = null; setBusy(false); };
  if (s.type === 'done') finish(`<div class="agent-result">${renderMarkdown(s.answer)}</div>`);
  if (s.type === 'ask') finish(`<div class="agent-result ask">${renderMarkdown(s.question)}<div class="meta">Reply below to continue (Agent mode is still on).</div></div>`);
  if (s.type === 'error') finish(`<div class="error">${escapeHtml(s.message)}</div>`);
  if (s.type === 'stopped') finish(`<div class="meta">Stopped.</div>`);
  $('messages').scrollTop = $('messages').scrollHeight;
});

// ---------- new tab page ----------
function refreshNewTab() { if (activeTab()?.url === NEWTAB) resetNewTab(); }
// "https://www.youtube.com/watch?v=abc" -> "youtube.com/watch?v=abc"
function prettyUrl(u) {
  return u.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '');
}
async function resetNewTab() {
  $('nt-input').value = '';
  $('nt-answer').classList.add('hidden');
  $('nt-answer').innerHTML = '';
  const recent = settings.showRecent === false ? [] : await M.historySearch('', settings.recentCount || 6);
  applyWallpaper(settings, true);
  $('nt-recent').innerHTML = recent.length ? '<div class="recent-title">Recently visited</div>' + recent.map((h) =>
    `<a class="recent" href="#" data-url="${escapeHtml(h.url)}" title="${escapeHtml(h.url)}"><img class="rfav" src="https://www.google.com/s2/favicons?sz=32&domain=${encodeURIComponent(new URL(h.url).hostname)}" alt=""><span>${escapeHtml(h.title || h.url)}</span><small>${escapeHtml(prettyUrl(h.url))}</small></a>`).join('') : '';
  $('nt-recent').querySelectorAll('[data-url]').forEach((a) => (a.onclick = (e) => { e.preventDefault(); M.navigate(a.dataset.url); }));
  setTimeout(() => $('nt-input').focus(), 30);
}

const looksLikeUrl = (s) => /^[a-z]+:\/\//i.test(s) || (!/\s/.test(s) && /^[^\s]+\.[a-z]{2,}(\/.*)?$/i.test(s)) || /^localhost/.test(s);

$('nt-search').onclick = () => { const q = $('nt-input').value.trim(); if (q) M.navigate(settings.searchEngine.replace('%s', encodeURIComponent(q))); };
$('nt-agent').onclick = () => { ntAgent = !ntAgent; $('nt-agent').classList.toggle('on', ntAgent); $('nt-input').focus(); };
$('nt-form').onsubmit = (e) => {
  e.preventDefault();
  const q = $('nt-input').value.trim();
  if (!q) return;
  if (looksLikeUrl(q)) return M.navigate(q);
  if (ntAgent) {
    openSidebar();
    if (!agentMode) $('agent-toggle').click();
    return runAgent(q);
  }
  if (currentReq) return;
  const box = $('nt-answer');
  box.classList.remove('hidden');
  box.innerHTML = `<div class="nt-q">${escapeHtml(q)}</div><div class="nt-a"><span class="typing"><i></i><i></i><i></i></span></div>
    <div class="nt-actions"><a href="#" id="nt-web">Search the web for “${escapeHtml(q)}”</a> · <a href="#" id="nt-cont">Continue in sidebar</a></div>`;
  $('nt-web').onclick = (ev) => { ev.preventDefault(); M.navigate(settings.searchEngine.replace('%s', encodeURIComponent(q))); };
  const el = box.querySelector('.nt-a');
  currentReq = { id: reqId(), kind: 'chat', el, text: '', target: 'newtab' };
  const r = currentReq;
  $('nt-cont').onclick = (ev) => {
    ev.preventDefault();
    if (!r.text) return;
    chat.push({ role: 'user', content: q }, { role: 'assistant', content: r.text });
    addMessage('user', escapeHtml(q));
    addMessage('assistant', renderMarkdown(r.text));
    openSidebar();
  };
  setBusy(true);
  M.chat({ reqId: r.id, messages: [{ role: 'user', content: q }], includePage: false });
};

// links inside AI answers open in a new tab
document.addEventListener('click', (e) => {
  const a = e.target.closest('a[data-link]');
  if (a) { e.preventDefault(); M.newTab(a.dataset.link); }
  const ext = e.target.closest('a[data-ext]');
  if (ext) { e.preventDefault(); M.openExternal(ext.dataset.ext); }
});

// ---------- appearance ----------
const ACCENTS = ['#3b82f6', '#8b5cf6', '#ec4899', '#ef4444', '#f97316', '#eab308', '#22c55e', '#14b8a6', '#64748b'];
const BACKGROUNDS = {
  none: 'none',
  aurora: 'radial-gradient(1200px 600px at 20% 10%, rgba(59,130,246,.25), transparent 60%), radial-gradient(900px 600px at 80% 30%, rgba(236,72,153,.2), transparent 60%), radial-gradient(900px 700px at 50% 100%, rgba(139,92,246,.25), transparent 60%)',
  sunset: 'linear-gradient(160deg, #ffecd2 0%, #fcb69f 45%, #ff8a80 100%)',
  ocean: 'linear-gradient(160deg, #a1c4fd 0%, #c2e9fb 50%, #e0f7fa 100%)',
  forest: 'linear-gradient(160deg, #d4fc79 0%, #96e6a1 50%, #43c6ac 100%)',
  night: 'linear-gradient(160deg, #0f2027 0%, #203a43 50%, #2c5364 100%)',
  candy: 'linear-gradient(160deg, #fbc2eb 0%, #a6c1ee 100%)',
};
BACKGROUNDS.lavender = 'linear-gradient(160deg, #e0c3fc 0%, #c7d2fe 50%, #bfdbfe 100%)';
BACKGROUNDS.peach = 'linear-gradient(160deg, #fff1eb 0%, #ffd6c9 50%, #fbc2eb 100%)';
BACKGROUNDS.mint = 'linear-gradient(160deg, #e6fffa 0%, #b2f5ea 50%, #c6f6d5 100%)';
BACKGROUNDS.galaxy = 'radial-gradient(800px 500px at 30% 20%, rgba(168,85,247,.55), transparent 60%), radial-gradient(700px 500px at 75% 70%, rgba(59,130,246,.5), transparent 60%), linear-gradient(160deg, #0b0820, #1a1240)';
BACKGROUNDS.dusk = 'linear-gradient(160deg, #2b1055 0%, #7597de 100%)';
const DARK_BGS = ['night', 'galaxy', 'dusk'];
const FONT_SCALE = { caveat: 1.3, nunito: 1, system: 1, serif: 1.05, mono: 0.95 };

// One-click looks: theme + accent + background + top bar + font together.
const PRESETS = {
  'Fuzzy': { theme: 'system', accent: '#8b5cf6', background: 'aurora', toolbarStyle: 'tint', fontFamily: 'caveat', radius: 14, tabStyle: 'soft' },
  'Midnight': { theme: 'dark', accent: '#6366f1', background: 'galaxy', toolbarStyle: 'glass', fontFamily: 'caveat', radius: 16, tabStyle: 'pill' },
  'Sakura': { theme: 'light', accent: '#ec4899', background: 'peach', toolbarStyle: 'tint', fontFamily: 'caveat', radius: 20, tabStyle: 'pill' },
  'Forest': { theme: 'light', accent: '#16a34a', background: 'mint', toolbarStyle: 'tint', fontFamily: 'nunito', radius: 12, tabStyle: 'soft' },
  'Sunset': { theme: 'light', accent: '#f97316', background: 'sunset', toolbarStyle: 'gradient', fontFamily: 'caveat', radius: 18, tabStyle: 'soft' },
  'Ocean': { theme: 'light', accent: '#0ea5e9', background: 'ocean', toolbarStyle: 'glass', fontFamily: 'nunito', radius: 16, tabStyle: 'underline' },
  'Plain': { theme: 'system', accent: '#3b82f6', background: 'none', toolbarStyle: 'plain', fontFamily: 'system', radius: 10, tabStyle: 'soft' },
};

function applyLook(s) {
  const root = document.documentElement;
  root.dataset.theme = s.theme || 'system';
  root.style.setProperty('--brand1', s.accent || '#3b82f6');
  root.style.setProperty('--sidebar', (s.sidebarWidth || 400) + 'px');
  clock24 = !!s.clock24h;
  const fam = s.fontFamily || 'caveat';
  root.dataset.font = fam;
  root.style.fontSize = Math.round((s.fontSize || 14) * (FONT_SCALE[fam] || 1)) + 'px';
  root.style.setProperty('--radius', (s.radius ?? 14) + 'px');
  root.dataset.toolbar = s.toolbarStyle || 'plain';
  document.body.classList.toggle('fs-hide', !!s.hideBarsInFullscreen);
  root.dataset.tabs = s.tabStyle || 'soft';
  root.classList.toggle('no-anim', s.animations === false);
  $('newtab').classList.toggle('bg-anim', s.bgAnimated !== false);
  $('nt-clock').classList.toggle('hidden', s.showClock === false);
  document.querySelector('.nt-logo').classList.toggle('hidden', s.showLogo === false);
  tickClock();
  document.querySelector('main').classList.toggle('left', s.sidebarSide === 'left');
  document.body.classList.toggle('compact', !!s.compactTabs);
  applyWallpaper(s, false);
  // top bar colour
  if (s.toolbarColor) { root.style.setProperty('--toolbar-color', s.toolbarColor); root.dataset.toolbar = 'custom'; }
  // new tab layout
  root.style.setProperty('--tile', (s.tileSize || 44) + 'px');
  root.dataset.tileshape = s.tileShape || 'circle';
  $('nt-greeting').classList.toggle('hidden', s.showGreeting === false);
  $('nt-form').classList.toggle('hidden', s.showSearchBox === false);
  // chat
  $('messages').dataset.style = s.chatStyle || 'bubbles';
  root.style.setProperty('--avatar', JSON.stringify(s.aiAvatar || ''));
  document.body.classList.toggle('has-avatar', !!s.aiAvatar);
  sparklesOn = !!s.sparkles;
  $('nt-greeting').textContent = s.greeting || 'What can I help with?';
  renderQuickLinks(s.quickLinks || []);
  $('ai-name').textContent = s.aiName || 'Fuzzy Atlas';
  $('home').classList.toggle('hidden', s.showHomeButton === false);
  $('custom-css').textContent = s.customCss || '';
  setTimeout(sendLayout, 30);
}

// ---------- wallpaper ----------
const isMedia = (u) => /^(https?|file):\/\//.test(u || '');
const isVideo = (u) => /\.(mp4|webm|mov)(\?|$)/i.test(u || '');
let wallCurrent = null;
function pickWallpaper(s, fresh) {
  const list = (s.wallpapers || []).filter(Boolean);
  if (s.wallRotate === 'daily' && list.length) return list[Math.floor(Date.now() / 86400000) % list.length];
  if (s.wallRotate === 'newtab' && list.length) {
    if (!fresh && wallCurrent) return wallCurrent;
    const others = list.filter((u) => u !== wallCurrent);
    return (others.length ? others : list)[Math.floor(Math.random() * (others.length || list.length))];
  }
  return s.background || 'none';
}
function applyWallpaper(s, fresh) {
  const bg = pickWallpaper(s, fresh);
  const nt = $('newtab');
  const wall = $('wall');
  const media = isMedia(bg);
  if (bg !== wallCurrent || !wall.dataset.ready) {
    wallCurrent = bg;
    wall.dataset.ready = '1';
    const safe = String(bg).replace(/"/g, '%22');
    wall.innerHTML = !media ? '' : isVideo(bg)
      ? `<video src="${safe}" autoplay muted loop playsinline></video>`
      : `<img src="${safe}" alt="">`;
  }
  nt.style.background = !media && BACKGROUNDS[bg] && bg !== 'none' ? BACKGROUNDS[bg] : '';
  if (media) nt.style.background = 'transparent';
  nt.classList.toggle('on-image', media || DARK_BGS.includes(bg));
  document.documentElement.style.setProperty('--wall-blur', (s.wallBlur || 0) + 'px');
  document.documentElement.style.setProperty('--wall-dim', String((s.wallDim || 0) / 100));
  const everywhere = !!s.wallEverywhere && media;
  document.body.classList.toggle('wall-everywhere', everywhere);
  // where the wallpaper layer lives: inside the new tab page, or behind the whole window
  const home = everywhere ? document.body : nt;
  if (wall.parentElement !== home) home.prepend(wall);
}

// ---------- click sparkles ----------
let sparklesOn = false;
document.addEventListener('pointerdown', (e) => {
  if (!sparklesOn) return;
  for (let i = 0; i < 8; i++) {
    const p = document.createElement('i');
    p.className = 'spark';
    const a = (Math.PI * 2 * i) / 8, d = 18 + Math.random() * 16;
    p.style.left = e.clientX + 'px'; p.style.top = e.clientY + 'px';
    p.style.setProperty('--dx', Math.cos(a) * d + 'px'); p.style.setProperty('--dy', Math.sin(a) * d + 'px');
    document.body.appendChild(p);
    setTimeout(() => p.remove(), 600);
  }
}, true);

let clock24 = false;
function tickClock() {
  const d = new Date();
  $('nt-clock').querySelector('.time').textContent = d.toLocaleTimeString([], { hour: clock24 ? '2-digit' : 'numeric', minute: '2-digit', hour12: !clock24 });
  $('nt-clock').querySelector('.date').textContent = d.toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' });
}
setInterval(tickClock, 15000);

// ---------- fullscreen ----------
M.onEvent('fullscreen', ({ window: w, page }) => {
  document.body.classList.toggle('fs-window', w && !page);
  document.body.classList.toggle('fs-hide', !!settings.hideBarsInFullscreen);
  document.body.classList.toggle('fs-page', page);
  document.body.classList.remove('peek');
  setTimeout(sendLayout, 50);
});
$('peek-strip').onmouseenter = () => { document.body.classList.add('peek'); setTimeout(sendLayout, 10); };
$('topbar').onmouseleave = () => { if (document.body.classList.contains('peek')) { document.body.classList.remove('peek'); setTimeout(sendLayout, 10); } };

function renderQuickLinks(links) {
  const tiles = links.map((l, i) => {
    let host = ''; try { host = new URL(l.url).hostname; } catch {}
    return `<a href="#" class="qlink" data-i="${i}" title="${escapeHtml(l.url)}"><span class="qicon"><img src="https://www.google.com/s2/favicons?sz=64&domain=${encodeURIComponent(host)}" alt=""></span><span>${escapeHtml(l.title)}</span><button class="qdel" data-del="${i}" title="Remove">×</button></a>`;
  });
  tiles.push(`<a href="#" class="qlink qadd" title="Add a shortcut"><span class="qicon">＋</span><span>Add</span></a>`);
  $('nt-links').innerHTML = tiles.join('') + `<form id="qform" class="qform hidden"><input id="q-name" placeholder="Name" /><input id="q-url" placeholder="Web address, e.g. roblox.com" /><button class="small" type="submit">Add</button><button class="small" type="button" id="q-cancel">Cancel</button></form>`;
  $('nt-links').querySelectorAll('.qlink:not(.qadd)').forEach((a) => (a.onclick = (e) => {
    e.preventDefault();
    if (e.target.dataset.del !== undefined) return removeQuickLink(Number(e.target.dataset.del));
    M.navigate(links[a.dataset.i].url);
  }));
  $('nt-links').querySelector('.qadd').onclick = (e) => { e.preventDefault(); $('qform').classList.remove('hidden'); $('q-name').focus(); };
  $('q-cancel').onclick = () => $('qform').classList.add('hidden');
  $('qform').onsubmit = async (e) => {
    e.preventDefault();
    let url = $('q-url').value.trim();
    if (!url) return;
    if (!/^[a-z]+:\/\//i.test(url)) url = 'https://' + url;
    const title = $('q-name').value.trim() || url.replace(/^https?:\/\/(www\.)?/, '').split('/')[0];
    settings = await M.setSettings({ quickLinks: [...(settings.quickLinks || []), { title, url }] });
    applyLook(settings);
  };
}
async function removeQuickLink(i) {
  const list = [...(settings.quickLinks || [])];
  list.splice(i, 1);
  settings = await M.setSettings({ quickLinks: list });
  applyLook(settings);
}

// ---------- updates ----------
let updateInfo = null;
function showUpdate(info) {
  updateInfo = info;
  $('update-btn').classList.remove('hidden');
  $('update-btn').querySelector('span').textContent = `Update to ${info.latest}`;
  setTimeout(sendLayout, 30);
}
M.onEvent('update-available', showUpdate);
M.onEvent('update-progress', (p) => {
  const label = $('update-btn').querySelector('span');
  label.textContent = p === 'installing' ? 'Installing… restarting' : `Downloading ${p}%`;
  $('update-status').textContent = label.textContent;
});
async function installUpdate() {
  $('update-btn').disabled = true;
  try {
    const r = await M.installUpdate();
    if (r === 'opened') $('update-status').textContent = 'Opened the download page.';
  } catch (e) {
    $('update-btn').disabled = false;
    const msg = e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
    $('update-btn').querySelector('span').textContent = 'Update failed, try again';
    $('update-status').textContent = 'Update failed: ' + msg;
  }
}
$('update-btn').onclick = installUpdate;
$('check-update').onclick = async () => {
  $('update-status').textContent = 'Checking…';
  try {
    const r = await M.checkUpdate();
    if (r.error) $('update-status').textContent = r.error;
    else if (r.available) { showUpdate(r); $('update-status').innerHTML = `Version ${escapeHtml(r.latest)} is ready. <a href="#" id="do-update">Update now</a>`; $('do-update').onclick = (e) => { e.preventDefault(); closeSettings(); installUpdate(); }; }
    else $('update-status').textContent = 'You have the newest version.';
  } catch (e) { $('update-status').textContent = 'Could not check: ' + e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, ''); }
};

// ---------- default browser ----------
async function refreshDefaultStatus() {
  const yes = await M.isDefaultBrowser();
  $('default-status').textContent = yes ? '✓ Fuzzy Atlas is your default browser. Links you click in other apps open here.' : 'Links you click in other apps (email, messages) open in another browser.';
  $('make-default').classList.toggle('hidden', yes);
}
$('make-default').onclick = async () => {
  const r = await M.makeDefaultBrowser();
  if (r.platform === 'darwin') $('default-status').textContent = 'Your Mac will ask you to confirm. Choose "Use Fuzzy Atlas".';
  if (r.platform === 'win32') $('default-status').textContent = 'Windows Settings opened. Under "Web browser", pick Fuzzy Atlas.';
  setTimeout(refreshDefaultStatus, 4000);
};

// ---------- profile + Google ----------
async function refreshProfile() {
  $('profile-emoji').textContent = settings.profileEmoji || '🦊';
  $('profile-btn').title = settings.profileName ? `${settings.profileName}'s profile` : 'Your profile';
  const g = await M.googleStatus();
  $('profile-google').classList.toggle('hidden', !g.signedIn);
  $('g-status').textContent = g.signedIn ? '✓ Connected. You are signed in to Google in Fuzzy Atlas.' : 'Not connected.';
  $('g-connect').classList.toggle('hidden', g.signedIn);
  $('g-disconnect').classList.toggle('hidden', !g.signedIn);
  return g;
}
$('profile-btn').onclick = async () => { await openSettings(); document.querySelector('[data-sec=sec-profile]').click(); };
$('g-connect').onclick = async (e) => { e.preventDefault(); closeSettings(); await M.googleConnect(); };
$('g-disconnect').onclick = async (e) => { e.preventDefault(); await M.googleDisconnect(); refreshProfile(); };
M.onEvent('google-status', async (st) => {
  await refreshProfile();
  if (onboarding.active && st.signedIn) {
    $('ob-gstatus').textContent = '✓ Connected to Google!';
    showOnboard(true); obStep(2);
    setTimeout(() => obStep(3), 1200);
  }
});

// ---------- first-start welcome / sign up ----------
const onboarding = { active: false, step: 1, emoji: '🦊' };
const OB_EMOJIS = ['🦊', '🐼', '🐸', '🦄', '🐙', '🐯', '🐧', '🌸', '⚡', '🔥', '🎮', '🚀'];
function showOnboard(on) { $('onboard').classList.toggle('hidden', !on); $('ob-return').classList.toggle('hidden', on || !onboarding.active); M.overlay(on); }
function obStep(n) {
  onboarding.step = n;
  document.querySelectorAll('.ob-step').forEach((el) => el.classList.toggle('hidden', Number(el.dataset.step) !== n));
  document.querySelectorAll('.ob-dots i').forEach((d, i) => d.classList.toggle('on', i < n));
}
function startOnboarding() {
  onboarding.active = true;
  $('ob-name').value = settings.profileName || '';
  onboarding.emoji = settings.profileEmoji || '🦊';
  $('ob-emojis').innerHTML = OB_EMOJIS.map((e) => `<button class="ob-emoji${e === onboarding.emoji ? ' on' : ''}" data-e="${e}">${e}</button>`).join('');
  $('ob-emojis').querySelectorAll('.ob-emoji').forEach((b) => (b.onclick = () => { onboarding.emoji = b.dataset.e; $('ob-emojis').querySelectorAll('.ob-emoji').forEach((x) => x.classList.toggle('on', x === b)); }));
  $('ob-presets').innerHTML = $('presets').innerHTML;
  $('ob-presets').querySelectorAll('.preset').forEach((b) => (b.onclick = async () => {
    $('ob-presets').querySelectorAll('.preset').forEach((x) => x.classList.toggle('on', x === b));
    settings = await M.setSettings(PRESETS[b.dataset.p]); applyLook(settings);
  }));
  obStep(1); showOnboard(true);
  setTimeout(() => $('ob-name').focus(), 100);
}
$('ob-1').onclick = async () => {
  const name = $('ob-name').value.trim();
  if (!name) { $('ob-name').classList.add('shake'); setTimeout(() => $('ob-name').classList.remove('shake'), 400); $('ob-name').focus(); return; }
  settings = await M.setSettings({ profileName: name, profileEmoji: onboarding.emoji, greeting: `Hey ${name}, what can I help with?` });
  applyLook(settings); refreshProfile();
  const g = await M.googleStatus();
  $('ob-gstatus').textContent = g.signedIn ? '✓ Already connected to Google.' : '';
  obStep(2);
};
$('ob-google').onclick = async () => { showOnboard(false); await M.googleConnect(); };
$('ob-return').onclick = () => { showOnboard(true); obStep(onboarding.step); };
$('ob-2').onclick = () => obStep(3);
$('ob-3').onclick = () => obStep(4);
async function finishOnboarding() {
  settings = await M.setSettings({ onboarded: true });
  onboarding.active = false;
  showOnboard(false); $('ob-return').classList.add('hidden');
  refreshNewTab();
}
$('ob-4').onclick = async () => {
  const key = $('ob-key').value.trim();
  if (key) settings = await M.setSettings({ geminiKey: key, provider: 'gemini' });
  updateBadge();
  finishOnboarding();
};
$('ob-4skip').onclick = finishOnboarding;

// ---------- settings ----------
function updateBadge() {
  const names = { gemini: 'Gemini', ollama: 'Ollama', openai: 'ChatGPT', anthropic: 'Claude' };
  $('provider-badge').textContent = names[settings.provider] || '';
}

const keyPlaceholder = (has, def) => (has ? 'Saved ••••••• (paste to replace)' : def);
let draftBg = 'none';

function showProviderGroups() {
  const p = $('s-provider').value;
  document.querySelectorAll('[data-provider]').forEach((g) => g.classList.toggle('hidden', g.dataset.provider !== p));
}
$('s-provider').onchange = showProviderGroups;

document.querySelectorAll('.mtab').forEach((b) => (b.onclick = () => {
  document.querySelectorAll('.mtab').forEach((x) => x.classList.toggle('on', x === b));
  document.querySelectorAll('.sec').forEach((sec) => sec.classList.toggle('hidden', sec.id !== b.dataset.sec));
}));

function renderSwatches() {
  $('accent-swatches').innerHTML = ACCENTS.map((c) => `<button class="swatch" data-c="${c}" style="background:${c}"></button>`).join('');
  $('accent-swatches').querySelectorAll('.swatch').forEach((b) => (b.onclick = () => { $('s-accent').value = b.dataset.c; previewLook(); }));
  $('bg-swatches').innerHTML = Object.entries(BACKGROUNDS).map(([k, v]) => `<button class="swatch bg ${k === 'none' ? 'none' : ''}" data-bg="${k}" title="${k}" style="background:${v === 'none' ? 'var(--bg)' : v}"></button>`).join('');
  $('bg-swatches').querySelectorAll('.swatch').forEach((b) => (b.onclick = () => { draftBg = b.dataset.bg; $('s-bg-url').value = ''; previewLook(); }));
}
renderSwatches();

function renderPresets() {
  $('presets').innerHTML = Object.entries(PRESETS).map(([name, p]) =>
    `<button class="preset" data-p="${name}"><span class="pv" style="background:${BACKGROUNDS[p.background] === 'none' ? 'var(--chrome)' : BACKGROUNDS[p.background]}"><i style="background:${p.accent}"></i></span><span>${name}</span></button>`).join('');
  $('presets').querySelectorAll('.preset').forEach((b) => (b.onclick = () => {
    const p = PRESETS[b.dataset.p];
    $('s-theme').value = p.theme; $('s-accent').value = p.accent; $('s-toolbar').value = p.toolbarStyle;
    $('s-font-family').value = p.fontFamily; $('s-radius').value = p.radius; $('s-tabstyle').value = p.tabStyle;
    draftBg = p.background; $('s-bg-url').value = '';
    previewLook();
  }));
}
renderPresets();

function parseLinks(text) {
  return text.split('\n').map((line) => {
    const [title, ...rest] = line.split('|');
    let url = rest.join('|').trim() || title.trim();
    if (!url) return null;
    if (!/^[a-z]+:\/\//i.test(url)) url = 'https://' + url;
    return { title: (rest.length ? title.trim() : url.replace(/^https?:\/\/(www\.)?/, '').split('/')[0]) || url, url };
  }).filter(Boolean).slice(0, 24);
}

function lookFromForm() {
  return {
    theme: $('s-theme').value,
    accent: $('s-accent').value,
    sidebarSide: $('s-side').value,
    sidebarWidth: Number($('s-width').value),
    fontSize: Number($('s-font').value),
    compactTabs: $('s-compact').checked,
    greeting: $('s-greeting').value.trim() || 'What can I help with?',
    background: $('s-bg-url').value.trim() || draftBg,
    quickLinks: parseLinks($('s-links').value),
    showRecent: $('s-recent').checked,
    fontFamily: $('s-font-family').value,
    toolbarStyle: $('s-toolbar').value,
    radius: Number($('s-radius').value),
    tabStyle: $('s-tabstyle').value,
    animations: $('s-anim').checked,
    showClock: $('s-clock').checked,
    bgAnimated: $('s-bganim').checked,
    showLogo: $('s-logo').checked,
    hideBarsInFullscreen: $('s-fshide').checked,
    aiName: $('s-ainame').value.trim() || 'Fuzzy Atlas',
    clock24h: $('s-24h').checked,
    showHomeButton: $('s-home').checked,
    startup: $('s-startup').value,
    customCss: $('s-css').value,
    profileName: $('s-pname').value.trim(),
    profileEmoji: $('s-pemoji').value.trim() || '🦊',
    wallRotate: $('s-wallrotate').value,
    wallBlur: Number($('s-wallblur').value),
    wallDim: Number($('s-walldim').value),
    wallEverywhere: $('s-walleverywhere').checked,
    wallpapers: draftWalls,
    toolbarColor: draftToolbarColor,
    tileShape: $('s-tileshape').value,
    tileSize: Number($('s-tilesize').value),
    showGreeting: $('s-showgreet').checked,
    showSearchBox: $('s-showsearch').checked,
    recentCount: Math.max(1, Math.min(20, Number($('s-recentcount').value) || 6)),
    chatStyle: $('s-chatstyle').value,
    aiAvatar: $('s-avatar').value.trim(),
    sparkles: $('s-sparkles').checked,
    addressDomainOnly: $('s-domainonly').checked,
  };
}
function previewLook() {
  const l = lookFromForm();
  $('s-width-val').textContent = l.sidebarWidth + 'px';
  $('s-font-val').textContent = l.fontSize;
  $('s-radius-val').textContent = l.radius;
  $('s-wallblur-val').textContent = l.wallBlur;
  $('s-walldim-val').textContent = l.wallDim + '%';
  $('s-tilesize-val').textContent = l.tileSize;
  document.querySelectorAll('#wall-gallery .wthumb').forEach((b) => b.classList.toggle('on', b.dataset.u === l.background));
  document.querySelectorAll('#accent-swatches .swatch').forEach((b) => b.classList.toggle('on', b.dataset.c === l.accent));
  document.querySelectorAll('#bg-swatches .swatch').forEach((b) => b.classList.toggle('on', b.dataset.bg === l.background));
  applyLook({ ...settings, ...l });
}
['s-theme', 's-accent', 's-side', 's-width', 's-font', 's-compact', 's-greeting', 's-bg-url', 's-links', 's-font-family', 's-toolbar', 's-radius', 's-tabstyle', 's-anim', 's-clock', 's-bganim', 's-logo', 's-recent', 's-ainame', 's-24h', 's-home', 's-css', 's-fshide', 's-wallrotate', 's-wallblur', 's-walldim', 's-walleverywhere', 's-tileshape', 's-tilesize', 's-showgreet', 's-showsearch', 's-chatstyle', 's-avatar', 's-sparkles', 's-domainonly'].forEach((id) => $(id).addEventListener('input', previewLook));

async function openSettings() {
  settings = await M.getSettings();
  $('s-provider').value = settings.provider;
  for (const p of ['openai', 'anthropic', 'gemini']) $(`s-${p}-key`).value = '';
  $('s-openai-key').placeholder = keyPlaceholder(settings.hasOpenaiKey, 'sk-...');
  $('s-anthropic-key').placeholder = keyPlaceholder(settings.hasAnthropicKey, 'sk-ant-...');
  $('s-gemini-key').placeholder = keyPlaceholder(settings.hasGeminiKey, 'AIza...');
  for (const p of ['openai', 'anthropic', 'gemini', 'ollama']) $(`s-${p}-model`).value = settings[p + 'Model'] || '';
  $('s-ollama-url').value = settings.ollamaUrl;
  $('s-instructions').value = settings.customInstructions || '';
  $('s-search').value = settings.searchEngine;
  $('s-steps').value = settings.agentMaxSteps;
  $('s-memories').checked = settings.memoriesEnabled;
  $('s-theme').value = settings.theme;
  $('s-accent').value = settings.accent;
  $('s-side').value = settings.sidebarSide;
  $('s-width').value = settings.sidebarWidth;
  $('s-font').value = settings.fontSize;
  $('s-compact').checked = settings.compactTabs;
  $('s-greeting').value = settings.greeting;
  draftBg = /^(https?|file):/.test(settings.background) ? 'none' : settings.background;
  $('s-bg-url').value = /^(https?|file):/.test(settings.background) ? settings.background : '';
  $('s-links').value = (settings.quickLinks || []).map((l) => `${l.title} | ${l.url}`).join('\n');
  $('s-recent').checked = settings.showRecent;
  $('s-font-family').value = settings.fontFamily;
  $('s-toolbar').value = settings.toolbarStyle;
  $('s-radius').value = settings.radius;
  $('s-tabstyle').value = settings.tabStyle;
  $('s-anim').checked = settings.animations;
  $('s-clock').checked = settings.showClock;
  $('s-bganim').checked = settings.bgAnimated;
  $('s-logo').checked = settings.showLogo;
  $('s-fshide').checked = !!settings.hideBarsInFullscreen;
  $('s-ainame').value = settings.aiName || 'Fuzzy Atlas';
  $('s-24h').checked = !!settings.clock24h;
  $('s-home').checked = settings.showHomeButton !== false;
  $('s-startup').value = settings.startup || 'newtab';
  $('s-css').value = settings.customCss || '';
  $('s-pname').value = settings.profileName || '';
  $('s-pemoji').value = settings.profileEmoji || '🦊';
  refreshProfile();
  draftWalls = [...(settings.wallpapers || [])];
  draftToolbarColor = settings.toolbarColor || '';
  $('s-toolbarcolor').value = settings.toolbarColor || '#e9e4f5';
  $('s-wallrotate').value = settings.wallRotate || 'never';
  $('s-wallblur').value = settings.wallBlur || 0;
  $('s-walldim').value = settings.wallDim || 0;
  $('s-walleverywhere').checked = !!settings.wallEverywhere;
  $('s-tileshape').value = settings.tileShape || 'circle';
  $('s-tilesize').value = settings.tileSize || 44;
  $('s-showgreet').checked = settings.showGreeting !== false;
  $('s-showsearch').checked = settings.showSearchBox !== false;
  $('s-recentcount').value = settings.recentCount || 6;
  $('s-chatstyle').value = settings.chatStyle || 'bubbles';
  $('s-avatar').value = settings.aiAvatar ?? '🌐';
  $('s-sparkles').checked = !!settings.sparkles;
  $('s-domainonly').checked = !!settings.addressDomainOnly;
  renderWallGallery();
  $('s-status').textContent = '';
  $('app-version').textContent = await M.version();
  refreshDefaultStatus();
  showProviderGroups();
  previewLook();
  await renderMemories();
  $('modal').classList.remove('hidden');
  M.overlay(true);
}
function closeSettings() { $('modal').classList.add('hidden'); M.overlay(false); applyLook(settings); refreshNewTab(); }

async function renderMemories() {
  const list = await M.memories.list();
  $('mem-list').innerHTML = list.length ? list.slice(0, 100).map((m) =>
    `<div class="mem"><div><b>${escapeHtml(m.title || m.url)}</b><small>${escapeHtml(m.url)}</small></div><button class="small" data-del="${m.id}">Delete</button></div>`).join('')
    : '<p class="hint">No memories yet.</p>';
  $('mem-list').querySelectorAll('[data-del]').forEach((b) => (b.onclick = async () => { await M.memories.remove(b.dataset.del); renderMemories(); }));
}

$('settings-btn').onclick = openSettings;
$('home').onclick = () => M.command('home');
let draftWalls = [];
let draftToolbarColor = '';
function renderWallGallery() {
  $('wall-gallery').innerHTML = draftWalls.length ? draftWalls.map((u) => {
    const safe = escapeHtml(u);
    const inner = isVideo(u) ? `<video src="${safe}" muted></video><span class="vbadge">▶</span>` : `<img src="${safe}" alt="">`;
    return `<div class="wthumb" data-u="${safe}" title="Use this">${inner}<button class="wdel" title="Remove">×</button></div>`;
  }).join('') : '<p class="hint">No wallpapers yet.</p>';
  $('wall-gallery').querySelectorAll('.wthumb').forEach((t) => (t.onclick = (e) => {
    if (e.target.classList.contains('wdel')) {
      draftWalls = draftWalls.filter((x) => x !== t.dataset.u);
      if ($('s-bg-url').value === t.dataset.u) $('s-bg-url').value = '';
      renderWallGallery(); previewLook(); return;
    }
    $('s-bg-url').value = t.dataset.u; previewLook();
  }));
}
$('pick-wallpaper').onclick = async (e) => {
  e.preventDefault();
  const urls = await M.pickWallpaper();
  if (!urls?.length) return;
  draftWalls = [...draftWalls, ...urls];
  $('s-bg-url').value = urls[0];
  renderWallGallery(); previewLook();
};
$('s-toolbarcolor').addEventListener('input', () => { draftToolbarColor = $('s-toolbarcolor').value; previewLook(); });
$('toolbarcolor-clear').onclick = (e) => { e.preventDefault(); draftToolbarColor = ''; previewLook(); };
$('export-setup').onclick = async (e) => { e.preventDefault(); if (await M.exportSettings()) $('export-setup').textContent = 'Saved ✓'; };
$('import-setup').onclick = async (e) => { e.preventDefault(); const s2 = await M.importSettings(); if (s2) { settings = s2; applyLook(settings); closeSettings(); openSettings(); } };
$('reset-setup').onclick = async (e) => {
  e.preventDefault();
  if ($('reset-setup').dataset.sure !== '1') { $('reset-setup').dataset.sure = '1'; $('reset-setup').textContent = 'Click again to reset'; return; }
  settings = await M.resetSettings(); applyLook(settings); closeSettings(); openSettings();
  $('reset-setup').dataset.sure = ''; $('reset-setup').textContent = 'Reset everything';
};
$('modal-close').onclick = closeSettings;
$('s-cancel').onclick = closeSettings;
$('modal').onclick = (e) => { if (e.target === $('modal')) closeSettings(); };
$('mem-clear').onclick = async () => { await M.memories.clear(); renderMemories(); };
$('clear-history').onclick = async () => { await M.historyClear(); $('clear-history').textContent = 'History cleared ✓'; };

async function saveSettings() {
  const patch = {
    provider: $('s-provider').value,
    customInstructions: $('s-instructions').value.trim(),
    ollamaUrl: $('s-ollama-url').value.trim() || 'http://localhost:11434',
    searchEngine: $('s-search').value,
    agentMaxSteps: Math.max(1, Math.min(100, Number($('s-steps').value) || 25)),
    memoriesEnabled: $('s-memories').checked,
    ...lookFromForm(),
  };
  for (const p of ['openai', 'anthropic', 'gemini', 'ollama']) {
    const v = $(`s-${p}-model`).value.trim();
    if (v) patch[p + 'Model'] = v;
  }
  for (const p of ['openai', 'anthropic', 'gemini']) {
    const v = $(`s-${p}-key`).value.trim();
    if (v) patch[p + 'Key'] = v;
  }
  settings = await M.setSettings(patch);
  updateBadge();
}
$('s-save').onclick = async () => { await saveSettings(); closeSettings(); refreshProfile(); };

document.querySelectorAll('[data-load]').forEach((b) => (b.onclick = async (e) => {
  e.preventDefault();
  const p = b.dataset.load;
  await saveSettings();
  $('s-status').textContent = 'Checking…';
  try {
    const models = await M.listModels(p);
    $(p + '-models').innerHTML = models.map((m) => `<option value="${escapeHtml(m)}">`).join('');
    $('s-status').textContent = `It works! Found ${models.length} models. Click the Model box to pick a different one, or keep the current one.`;
  } catch (err) {
    $('s-status').textContent = 'Not working yet: ' + err.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
  }
}));

document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('modal').classList.contains('hidden')) closeSettings(); });

(async () => {
  settings = await M.getSettings();
  applyLook(settings);
  updateBadge();
  sendLayout();
  refreshProfile();
  if (!settings.onboarded) setTimeout(startOnboarding, 300);
})();
