// Browser chrome: tabs, address bar, new tab page, AI sidebar, settings.
const M = window.fuzzy;
const $ = (id) => document.getElementById(id);
const NEWTAB = 'atlas://newtab';

let state = { tabs: [], activeId: null };
let settings = {};
let chat = [];               // sidebar conversation [{role, content}]
let currentChatId = null;    // saved chat being continued (null = new chat)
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

M.onPlatform((p) => { document.body.classList.add('platform-' + p); document.querySelectorAll('.kbd-mod').forEach((k) => (k.textContent = p === 'darwin' ? '⌘' : 'Ctrl')); setTimeout(sendLayout, 50); });

// hide broken favicons (inline onerror is blocked by the security policy)
document.addEventListener('error', (e) => { if (e.target.tagName === 'IMG') e.target.style.visibility = 'hidden'; }, true);

// ---------- pinned sites sidebar ----------
const hostOf = (u) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return ''; } };
function renderRail(s = settings) {
  if (!s) return;
  const rail = $('rail');
  rail.classList.toggle('hidden', s.showRail === false);
  rail.classList.toggle('wide', !!s.railExpanded);
  $('rail-toggle').title = s.railExpanded ? 'Hide names' : 'Show names';
  const cur = hostOf(activeTab()?.url || '');
  $('rail-pins').innerHTML = (s.pinnedSites || []).map((p, i) => {
    const h = hostOf(p.url);
    return `<a href="#" class="rail-pin${h && h === cur ? ' on' : ''}" data-i="${i}" title="${escapeHtml(p.title)}"><span class="rp-icon"><img src="https://www.google.com/s2/favicons?sz=64&domain=${encodeURIComponent(h)}" alt=""><b>${escapeHtml((p.title || h || '?')[0].toUpperCase())}</b></span><span class="rp-name">${escapeHtml(p.title)}</span><button class="rail-x" data-del="${i}" title="Unpin">×</button></a>`;
  }).join('');
  renderPanels();
  setTimeout(sendLayout, 30);
}
$('rail-pins').onclick = async (e) => {
  e.preventDefault();
  const del = e.target.closest('[data-del]');
  const list = [...(settings.pinnedSites || [])];
  if (del) { list.splice(Number(del.dataset.del), 1); settings = await M.setSettings({ pinnedSites: list }); return renderRail(); }
  const a = e.target.closest('.rail-pin'); if (!a) return;
  const pin = list[Number(a.dataset.i)]; if (!pin) return;
  const open = state.tabs.find((t) => hostOf(t.url) === hostOf(pin.url));
  if (open) M.activateTab(open.id); else M.newTab(pin.url);
};
$('rail-add').onclick = async () => {
  const t = activeTab();
  if (!t || !/^https?:/.test(t.url || '')) { const b = $('rail-add'); b.title = 'Open a website first, then press + to pin it'; b.classList.add('shake'); setTimeout(() => b.classList.remove('shake'), 400); return; }
  const list = [...(settings.pinnedSites || [])];
  if (list.some((p) => hostOf(p.url) === hostOf(t.url))) return;
  list.push({ title: (t.title || hostOf(t.url)).slice(0, 40), url: t.url });
  settings = await M.setSettings({ pinnedSites: list });
  renderRail();
};
$('rail-toggle').onclick = async () => { settings = await M.setSettings({ railExpanded: !settings.railExpanded }); renderRail(); };

// ---------- tabs ----------
M.onTabs((s) => {
  setTimeout(() => renderRail(), 0);
  const prevActive = state.activeId;
  if (prevActive && prevActive !== s.activeId) closeFind?.();
  state = s;
  renderTabs();
  renderTools();
  const t = activeTab();
  if (!t) return;
  $('store-add').classList.toggle('hidden', !storeDetailId(t.url));
  renderAddrActs(t);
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
const collapsed = new Set(); // names of tab groups folded shut
// ---------- drag tabs: to a new place, or out of the window to open them in their own window ----------
let tabDrag = null, tabDragRender = false, tabNoClick = false;
function tabDragStart(e, t, el) {
  if (e.button !== 0 || e.target.closest('.tab-close')) return;
  tabDrag = { id: t.id, el, x0: e.clientX, y0: e.clientY, started: false, beforeId: undefined, tear: false };
  try { el.setPointerCapture(e.pointerId); } catch {}
}
function tabDragMove(e) {
  const d = tabDrag;
  if (!d) return;
  const dx = e.clientX - d.x0, dy = e.clientY - d.y0;
  if (!d.started) {
    if (Math.hypot(dx, dy) < 6) return;
    d.started = true;
    d.el.classList.add('dragging');
    document.body.classList.add('tab-dragging');
  }
  const box = $('tabs'), strip = box.getBoundingClientRect();
  // pulled well below the tab strip, or out of the window: it will open in its own window
  d.tear = e.clientY > strip.bottom + 50 || e.clientY < -8 || e.clientX < -8 || e.clientX > innerWidth + 8 || e.clientY > innerHeight + 8;
  d.el.classList.toggle('tearing', d.tear);
  if (d.tear && !d.overlay) {
    // web pages sit on top of the browser's own drawing, so swap the page for a still picture while you pull the tab out
    d.overlay = true;
    M.overlay(true);
    M.pageSnapshot().then((shot) => { if (tabDrag === d && shot) $('content').style.backgroundImage = `url(${shot})`; }).catch(() => {});
    document.body.classList.add('tab-tearing');
    $('tab-tear-name').textContent = state.tabs.find((x) => x.id === d.id)?.title || 'this tab';
  }
  d.el.style.transform = `translate(${dx}px, ${d.tear ? Math.max(0, dy) : Math.max(-6, Math.min(6, dy))}px)`;
  const hint = $('tab-tear-hint');
  hint.classList.toggle('hidden', !d.tear);
  if (d.tear) { hint.style.left = Math.min(innerWidth - 380, e.clientX + 14) + 'px'; hint.style.top = Math.min(innerHeight - 40, e.clientY + 14) + 'px'; }
  // where it would land
  const others = [...box.querySelectorAll('.tab')].filter((x) => x !== d.el);
  const before = others.find((x) => { const r = x.getBoundingClientRect(); return e.clientX < r.left + r.width / 2; });
  d.beforeId = before ? Number(before.dataset.id) : null;
  const mark = $('tab-drop');
  if (d.tear || !others.length) { mark.classList.add('hidden'); return; }
  const ref = before ? before.getBoundingClientRect() : others[others.length - 1].getBoundingClientRect();
  const x = before ? ref.left - 3 : ref.right + 1;
  mark.style.left = (x - strip.left + box.scrollLeft) + 'px';
  mark.classList.remove('hidden');
}
function tabDragEnd(e, cancelled) {
  const d = tabDrag;
  tabDrag = null;
  if (!d) return;
  $('tab-drop').classList.add('hidden');
  $('tab-tear-hint').classList.add('hidden');
  if (d.overlay) { $('content').style.backgroundImage = ''; document.body.classList.remove('tab-tearing'); M.overlay(false); }
  document.body.classList.remove('tab-dragging');
  if (d.started) {
    tabNoClick = true; setTimeout(() => (tabNoClick = false), 0);
    d.el.classList.remove('dragging', 'tearing');
    d.el.style.transform = '';
    if (!cancelled) {
      if (d.tear) M.popOutTab(d.id, { x: e.screenX, y: e.screenY });
      else if (d.beforeId !== undefined) {
        const ids = state.tabs.map((x) => x.id), from = ids.indexOf(d.id);
        const next = ids[from + 1] ?? null;
        if (d.beforeId !== d.id && d.beforeId !== next) M.moveTab(d.id, d.beforeId);
      }
    }
  }
  if (tabDragRender) { tabDragRender = false; renderTabs(); }
}

function renderTabs() {
  if (tabDrag?.started) { tabDragRender = true; return; } // don't redraw the strip under your mouse
  const box = $('tabs');
  box.innerHTML = '<i id="tab-drop" class="tab-drop hidden"></i>';
  let prevGroup = null;
  for (const t of state.tabs) {
    const g = t.group;
    if (g && g.name !== prevGroup) {
      const chip = document.createElement('button');
      chip.className = `tab-group g-${g.color}` + (collapsed.has(g.name) ? ' folded' : '');
      const n = state.tabs.filter((x) => x.group?.name === g.name).length;
      chip.textContent = collapsed.has(g.name) ? `${g.name} · ${n}` : g.name;
      chip.title = collapsed.has(g.name) ? 'Show these tabs' : 'Fold these tabs away';
      chip.onclick = () => { if (collapsed.has(g.name)) collapsed.delete(g.name); else collapsed.add(g.name); renderTabs(); };
      box.appendChild(chip);
    }
    prevGroup = g ? g.name : null;
    if (g && collapsed.has(g.name) && t.id !== state.activeId) continue;
    const el = document.createElement('div');
    const inSplit = state.split && (t.id === state.split.left || t.id === state.split.right);
    el.className = 'tab' + (t.id === state.activeId ? ' active' : '') + (g ? ` grouped g-${g.color}` : '') + (t.asleep ? ' asleep' : '') + (inSplit ? ' in-split' : '') + (t.private ? ' private' : '');
    el.oncontextmenu = (e) => { e.preventDefault(); M.tabMenu(t.id); };
    if (t.asleep) el.title = 'Sleeping to save memory. Click to wake it up.';
    if (!seenTabs.has(t.id)) { el.classList.add('tab-enter'); seenTabs.add(t.id); }
    else if (t.id === state.activeId && lastActive !== t.id) el.classList.add('tab-switch');
    const icon = t.loading ? '<span class="spinner"></span>'
      : t.favicon ? `<img src="${escapeHtml(t.favicon)}">`
      : '<span class="logo-dot small"></span>';
    const extra = (t.private ? '<span class="tab-priv" title="Private tab">🕶</span>' : '')
      + (t.muted ? '<button class="tab-sound muted" title="Unmute this tab">🔇</button>' : (t.audible || t.media) ? '<button class="tab-sound" title="Mute this tab">🔊</button>' : '')
      + (inSplit ? '<span class="tab-split" title="In split view">◫</span>' : '');
    el.innerHTML = `${icon}<span class="tab-title">${escapeHtml(t.title)}</span>${extra}<button class="tab-close" title="Close tab">×</button>`;
    el.dataset.id = t.id;
    el.onmousedown = (e) => { if (e.button === 1) { e.preventDefault(); M.closeTab(t.id); } };
    el.onclick = (e) => { if (tabNoClick) return; if (e.target.classList.contains('tab-close')) M.closeTab(t.id); else if (e.target.closest('.tab-sound')) M.muteTab(t.id); else M.activateTab(t.id); };
    el.onpointerdown = (e) => tabDragStart(e, t, el);
    el.onpointermove = tabDragMove;
    el.onpointerup = (e) => tabDragEnd(e, false);
    el.onpointercancel = (e) => tabDragEnd(e, true);
    el.title = el.title || 'Drag to move it, or drag it down out of the bar to open it in its own window';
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
M.onEvent('toggle-sidebar', () => { if (settings.featAI !== false) toggleSidebar(); });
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
  chat = []; currentChatId = null;
  showHistory(false);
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
  const includePage = $('page-toggle').classList.contains('on') && (settings.aiSees !== 'page' || activeTab()?.url !== NEWTAB);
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
  M.chat({ reqId: currentReq.id, messages: chat, includePage, assistantId: activeAsst().id });
}

M.onChatDelta(({ reqId: id, text }) => {
  if (!currentReq || currentReq.id !== id) return;
  currentReq.text += text;
  currentReq.el.innerHTML = renderMarkdown(currentReq.text);
  const box = currentReq.target === 'sidebar' ? $('messages') : null;
  if (box) box.scrollTop = box.scrollHeight;
});

M.onChatDone(({ reqId: id, error, page, memories, sawTabs, sawPanels }) => {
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
    // save the chat so it shows up in "Your chats" (and on your other computers)
    M.chats.put({ id: currentChatId, messages: chat, assistantId: activeAsst().id }).then((c) => { if (c) currentChatId = c.id; }).catch(() => {});
    const notes = [];
    if (sawTabs) notes.push(`Saw ${sawTabs} tab${sawTabs === 1 ? '' : 's'}${sawPanels ? ` and ${sawPanels} panel${sawPanels === 1 ? '' : 's'}` : ''}`);
    else if (page) notes.push(`Read: ${escapeHtml(page.title || page.url)}`);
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
  window.useFont(root, s.fontFamily || 'caveat', s.fontSize);
  markFont(s.fontFamily || 'caveat');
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
  renderAsstHeader(s);
  $('home').classList.toggle('hidden', s.showHomeButton === false);
  renderRail(s);
  $('custom-css').textContent = s.customCss || '';
  setTimeout(sendLayout, 30);
  applyFeatures(s);
}
function applyFeatures(s) {
  const ai = s.featAI !== false, agent = s.featAgent !== false;
  $('ask-btn').classList.toggle('hidden', !ai);
  if (!ai && !$('sidebar').classList.contains('hidden')) toggleSidebar();
  $('agent-toggle').classList.toggle('hidden', !agent);
  $('nt-agent').classList.toggle('hidden', !agent || !ai);
  if (!agent && agentMode) $('agent-toggle').click();
  if (!agent && ntAgent) $('nt-agent').click();
}

// ---------- wallpaper ----------
// the accent colour: the wallpaper's own colour (if matching is on), otherwise the one you picked
const wallAccent = (s, bg) => (s.autoAccent !== false && s.wallAccents?.[bg]) || s.accent || '#3b82f6';
const isMedia = (u) => /^(https?|file):\/\//.test(u || '');
const isVideo = (u) => /\.(mp4|webm|mov)(\?|$)/i.test(u || '');
let wallCurrent = null;
let wallLook = { fit: 'smart', polish: true };
// How the photo is shown. Smart: fill the screen if the photo is big enough and about the right shape;
// otherwise show the whole photo over a blurred, glowing copy of itself, so small or odd-shaped photos still look good.
function layoutWall() {
  const wall = $('wall');
  wall.classList.toggle('polish', wallLook.polish);
  const img = wall.querySelector('img.wall-main');
  let fit = wallLook.fit;
  if (!img) { wall.dataset.fit = 'fill'; return; }
  const W = wall.clientWidth || innerWidth, H = wall.clientHeight || innerHeight, dpr = devicePixelRatio || 1;
  const nw = img.naturalWidth, nh = img.naturalHeight;
  if (!nw || !nh) { wall.dataset.fit = fit === 'smart' ? 'fill' : fit; return; }
  const upscale = Math.max((W * dpr) / nw, (H * dpr) / nh);           // how much filling the screen would stretch it
  const shape = (nw / nh) / (W / H);                                  // 1 = same shape as the window
  if (fit === 'smart') fit = upscale > 1.7 || shape < 0.72 || shape > 1.8 ? 'fit' : 'fill';
  wall.dataset.fit = fit;
  img.style.width = img.style.height = '';
  if (fit === 'fit') {
    // whole photo, never stretched more than 1.8x (so it stays sharp), but at least 60% of the window tall
    const s = Math.min(W / nw, H / nh, Math.max((1.8 / dpr), (0.6 * H) / nh));
    img.style.width = Math.round(nw * s) + 'px';
    img.style.height = Math.round(nh * s) + 'px';
    const narrow = nw * s < W - 4, short = nh * s < H - 4;           // which edges melt into the background
    wall.dataset.edge = narrow && short ? 'all' : narrow ? 'sides' : 'ends';
  } else if (fit === 'fill') {
    // a little softening when a photo has to be stretched a lot, so you don't see the pixels
    wall.style.setProperty('--wall-soft', upscale > 1.4 ? Math.min(3, (upscale - 1.4) * 2).toFixed(1) + 'px' : '0px');
  }
}
let wallResizeT;
addEventListener('resize', () => { clearTimeout(wallResizeT); wallResizeT = setTimeout(layoutWall, 120); });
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
  document.documentElement.style.setProperty('--brand1', wallAccent(s, bg));
  const nt = $('newtab');
  const wall = $('wall');
  const media = isMedia(bg);
  if (bg !== wallCurrent || !wall.dataset.ready) {
    wallCurrent = bg;
    wall.dataset.ready = '1';
    const safe = String(bg).replace(/"/g, '%22');
    wall.innerHTML = !media ? '' : (isVideo(bg)
      ? `<video class="wall-main" src="${safe}" autoplay muted loop playsinline></video>`
      : `<div class="wall-bg" style="background-image:url(&quot;${safe}&quot;)"></div><img class="wall-main" src="${safe}" alt="">`)
      + '<div class="wall-fx"></div><div class="wall-grain"></div>';
    const img = wall.querySelector('img.wall-main');
    if (img) img.onload = () => layoutWall();
  }
  wallLook = { fit: s.wallFit || 'smart', polish: s.wallPolish !== false };
  layoutWall();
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
M.onEvent('update-ready', (info) => {
  updateInfo = info;
  $('update-btn').classList.remove('hidden');
  $('update-btn').classList.add('ready');
  $('update-btn').querySelector('span').textContent = 'Restart to update';
  $('update-btn').title = `Version ${info.latest} is downloaded. Restart now, or it installs by itself next time you quit.`;
  $('update-status').textContent = `Version ${info.latest} is ready. It installs when you restart or quit.`;
  setTimeout(sendLayout, 30);
});
M.onEvent('update-progress', (p) => {
  if (p && typeof p === 'object') { if (p.background) $('update-status').textContent = `Downloading version ${updateInfo?.latest || ''} in the background… ${p.p === 'installing' ? '' : p.p + '%'}`; return; }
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
    $('update-btn').title = msg;
    $('update-status').textContent = 'Update failed: ' + msg;
    toast('Update failed: ' + msg);
  }
}
$('update-btn').onclick = installUpdate;
M.onEvent('update-failed', (msg) => { $('update-status').textContent = 'The last update did not install: ' + msg + '. Download it from GitHub and drag it into Applications.'; });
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
  if (r.platform === 'win32') $('default-status').textContent = r.ok ? 'Windows Settings opened on Fuzzy Atlas. Click "Set default" at the top.' : 'Windows Settings opened. Find Fuzzy Atlas in the list and click "Set default".';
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
  settings = await M.setSettings({ onboarded: true, shareUsage: $('ob-share').checked });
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

const keyPlaceholder = (has, def, lost) => (has ? 'Saved ••••••• (paste to replace)' : lost ? 'Saved key couldn\'t be unlocked: paste it again' : def);
let draftBg = 'none';

function showProviderGroups() {
  const p = $('s-provider').value;
  document.querySelectorAll('[data-provider]').forEach((g) => g.classList.toggle('hidden', g.dataset.provider !== p));
}
$('s-provider').onchange = showProviderGroups;

document.querySelectorAll('.mtab').forEach((b) => (b.onclick = () => {
  document.querySelectorAll('.mtab').forEach((x) => x.classList.toggle('on', x === b));
  document.querySelectorAll('.sec').forEach((sec) => sec.classList.toggle('hidden', sec.id !== b.dataset.sec));
  $('set-title').textContent = b.lastChild.textContent.trim();
  $('set-sub').textContent = b.dataset.sub || '';
  document.querySelector('#modal .modal-body').scrollTop = 0;
}));

// Settings: put each heading and the settings under it into its own card
document.querySelectorAll('#modal .sec').forEach((sec) => {
  let card = null;
  for (const el of [...sec.children]) {
    if (el.tagName === 'H3') { card = document.createElement('div'); card.className = 'set-group'; sec.insertBefore(card, el); card.appendChild(el); continue; }
    if (el.tagName === 'DIV' && el.firstElementChild?.tagName === 'H3') { el.classList.add('set-group'); card = null; continue; }
    if (!card) { card = document.createElement('div'); card.className = 'set-group'; sec.insertBefore(card, el); }
    card.appendChild(el);
  }
});

// font picker: a tile per font, written in that font
function renderFontGrid() {
  $('font-grid').innerHTML = window.FONTS.map((g) => `<div class="font-sub">${g.group}</div>` + g.fonts.map((f) =>
    `<button class="font-tile" data-f="${f.id}" title="${f.name}" style="font-family:${f.css.replace(/"/g, "'")}, var(--sys)"><span class="fa" style="font-size:${Math.round(26 * f.scale)}px">Aa</span><span class="fn" style="font-size:${Math.round(14 * f.scale)}px">${f.name}</span></button>`).join('')).join('');
  $('font-grid').querySelectorAll('.font-tile').forEach((b) => (b.onclick = () => {
    $('s-font-custom').value = '';
    $('s-font-family').value = b.dataset.f;
    $('s-font-family').dispatchEvent(new Event('input'));
  }));
}
function markFont(id) {
  document.querySelectorAll('#font-grid .font-tile').forEach((b) => b.classList.toggle('on', b.dataset.f === id));
}
renderFontGrid();
$('s-font-custom').addEventListener('input', () => {
  const v = $('s-font-custom').value.trim();
  $('s-font-family').value = v ? 'custom:' + v : (settings.fontFamily?.startsWith('custom:') ? 'caveat' : settings.fontFamily || 'caveat');
  $('s-font-family').dispatchEvent(new Event('input'));
});

function renderSwatches() {
  $('accent-swatches').innerHTML = ACCENTS.map((c) => `<button class="swatch" data-c="${c}" style="background:${c}"></button>`).join('');
  $('accent-swatches').querySelectorAll('.swatch').forEach((b) => (b.onclick = () => setAccent(b.dataset.c)));
  $('bg-swatches').innerHTML = Object.entries(BACKGROUNDS).map(([k, v]) => `<button class="swatch bg ${k === 'none' ? 'none' : ''}" data-bg="${k}" title="${k}" style="background:${v === 'none' ? 'var(--bg)' : v}"></button>`).join('');
  $('bg-swatches').querySelectorAll('.swatch').forEach((b) => (b.onclick = () => { draftBg = b.dataset.bg; $('s-bg-url').value = ''; previewLook(); matchWallpaper(null, false); }));
}
renderSwatches();

function renderPresets() {
  $('presets').innerHTML = Object.entries(PRESETS).map(([name, p]) =>
    `<button class="preset" data-p="${name}"><span class="pv" style="background:${BACKGROUNDS[p.background] === 'none' ? 'var(--chrome)' : BACKGROUNDS[p.background]}"><i style="background:${p.accent}"></i></span><span>${name}</span></button>`).join('');
  $('presets').querySelectorAll('.preset').forEach((b) => (b.onclick = () => {
    const p = PRESETS[b.dataset.p];
    $('s-theme').value = p.theme; $('s-accent').value = p.accent; $('s-toolbar').value = p.toolbarStyle;
    $('s-font-family').value = p.fontFamily; $('s-font-custom').value = ''; $('s-radius').value = p.radius; $('s-tabstyle').value = p.tabStyle;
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
    showRail: $('s-rail').checked,
    startup: $('s-startup').value,
    customCss: $('s-css').value,
    profileName: $('s-pname').value.trim(),
    profileEmoji: $('s-pemoji').value.trim() || '🦊',
    wallRotate: $('s-wallrotate').value,
    wallBlur: Number($('s-wallblur').value),
    wallDim: Number($('s-walldim').value),
    wallFit: $('s-wallfit').value,
    wallPolish: $('s-wallpolish').checked,
    wallEverywhere: $('s-walleverywhere').checked,
    wallpapers: draftWalls,
    autoAccent: $('s-autoaccent').checked,
    wallAccents: draftWallAccents,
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
  markAccent();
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
$('s-accent').addEventListener('input', () => setAccent($('s-accent').value));
$('s-accent2').addEventListener('input', () => setAccent($('s-accent2').value));
$('s-autoaccent').addEventListener('change', () => { if ($('s-autoaccent').checked) matchWallpaper(null, true); else previewLook(); });
let bgUrlTimer;
$('s-bg-url').addEventListener('input', () => { clearTimeout(bgUrlTimer); bgUrlTimer = setTimeout(() => matchWallpaper($('s-bg-url').value.trim() || null, true), 700); });
['s-theme', 's-side', 's-width', 's-font', 's-compact', 's-greeting', 's-bg-url', 's-links', 's-font-family', 's-toolbar', 's-radius', 's-tabstyle', 's-anim', 's-clock', 's-bganim', 's-logo', 's-recent', 's-ainame', 's-24h', 's-home', 's-rail', 's-css', 's-fshide', 's-wallrotate', 's-wallblur', 's-walldim', 's-wallfit', 's-wallpolish', 's-walleverywhere', 's-tileshape', 's-tilesize', 's-showgreet', 's-showsearch', 's-chatstyle', 's-avatar', 's-sparkles', 's-domainonly'].forEach((id) => $(id).addEventListener('input', previewLook));

async function openSettings() {
  settings = await M.getSettings();
  $('s-provider').value = settings.provider;
  for (const p of ['openai', 'anthropic', 'gemini']) $(`s-${p}-key`).value = '';
  $('s-openai-key').placeholder = keyPlaceholder(settings.hasOpenaiKey, 'sk-...', settings.lostOpenaiKey);
  $('s-anthropic-key').placeholder = keyPlaceholder(settings.hasAnthropicKey, 'sk-ant-...', settings.lostAnthropicKey);
  $('s-gemini-key').placeholder = keyPlaceholder(settings.hasGeminiKey, 'AIza...', settings.lostGeminiKey);
  for (const p of ['openai', 'anthropic', 'gemini', 'ollama']) $(`s-${p}-model`).value = settings[p + 'Model'] || '';
  $('s-ollama-url').value = settings.ollamaUrl;
  $('s-instructions').value = settings.customInstructions || '';
  $('s-aboutme').value = settings.aboutMe || '';
  $('s-length').value = settings.replyLength || 'normal';
  $('s-tone').value = settings.replyTone || 'friendly';
  $('s-emojis').checked = !!settings.replyEmojis;
  draftAccent = settings.chatAccent || '';
  $('s-chat-accent').value = draftAccent || '#6366f1';
  renderAsstList(); $('asst-edit').classList.add('hidden');
  $('s-search').value = settings.searchEngine;
  $('s-steps').value = settings.agentMaxSteps;
  $('s-memories').checked = settings.memoriesEnabled;
  $('s-ai-sees').value = settings.aiSees === 'page' ? 'page' : 'all';
  toolsToForm();
  $('s-share').checked = !!settings.shareUsage;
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
  $('s-font-custom').value = settings.fontFamily?.startsWith('custom:') ? settings.fontFamily.slice(7) : '';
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
  $('s-rail').checked = settings.showRail !== false;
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
  $('s-wallfit').value = settings.wallFit || 'smart';
  $('s-wallpolish').checked = settings.wallPolish !== false;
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
  draftWallAccents = { ...(settings.wallAccents || {}) };
  $('s-autoaccent').checked = settings.autoAccent !== false;
  $('s-status').textContent = '';
  $('app-version').textContent = await M.version();
  $('set-me-emoji').textContent = settings.profileEmoji || '🦊';
  $('set-me-name').textContent = settings.profileName || 'You';
  refreshDefaultStatus();
  showProviderGroups();
  previewLook();
  // the Look colour shows the colour you're seeing now
  $('s-accent').value = wallAccent({ ...settings, wallAccents: draftWallAccents }, shownWall());
  matchWallpaper(null, false);
  matchMissing();
  await renderMemories();
  $('modal').classList.remove('hidden');
  M.overlay(true);
}
function closeSettings() { $('modal').classList.add('hidden'); M.overlay(false); applyLook(settings); refreshNewTab(); }

async function renderMemories() {
  const list = await M.memories.list();
  $('mem-list').innerHTML = list.length ? list.slice(0, 100).map((m) =>
    `<div class="mem"><div><b>${m.type === 'chat' ? '💬 ' : '📄 '}${escapeHtml(m.title || m.url)}</b><small>${escapeHtml(new Date(m.time).toLocaleString())}${m.url ? ' · ' + escapeHtml(m.url) : ''}</small></div><button class="small" data-del="${m.id}">Delete</button></div>`).join('')
    : '<p class="hint">No memories yet.</p>';
  $('mem-list').querySelectorAll('[data-del]').forEach((b) => (b.onclick = async () => { await M.memories.remove(b.dataset.del); renderMemories(); }));
}

$('settings-btn').onclick = openSettings;
$('home').onclick = () => M.command('home');
let draftWalls = [];
let draftWallAccents = {};
// ---- matching colour: read the picture's colours, suggest them, use the best one ----
const paletteCache = new Map();
async function wallPalette(url) {
  if (!isMedia(url) || isVideo(url)) return null;
  if (paletteCache.has(url)) return paletteCache.get(url);
  const job = (async () => {
    const src = await M.wallpaperImage(url).catch(() => null);
    if (!src) return null;
    const img = new Image();
    img.src = src;
    await img.decode();
    return window.palette(img);
  })().catch(() => null);
  paletteCache.set(url, job);
  const r = await job;
  if (!r) paletteCache.delete(url);
  return r;
}
const shownWall = () => pickWallpaper({ ...settings, ...lookFromForm() }, false);
// called when you choose a wallpaper (chosen = true) or open Settings (just show its colours)
async function matchWallpaper(url, chosen) {
  const want = url || shownWall();
  const media = isMedia(want);
  $('wm-preview').style.backgroundImage = media && !isVideo(want) ? `url("${want.replace(/"/g, '%22')}")` : '';
  $('wm-preview').classList.toggle('none', !media || isVideo(want));
  $('wall-swatches').innerHTML = '';
  if (!media) { $('wm-label').textContent = 'Choose a picture above to get matching colours'; $('wm-note').textContent = ''; return; }
  if (isVideo(want)) { $('wm-label').textContent = 'Videos don\'t get a matching colour yet'; $('wm-note').textContent = 'Pick a colour yourself.'; return; }
  $('wm-label').textContent = 'Reading the colours…'; $('wm-note').textContent = '';
  const pal = await wallPalette(want);
  if (want !== (url || shownWall())) return; // you picked something else meanwhile
  if (!pal) { $('wm-label').textContent = 'Couldn\'t read this picture\'s colours'; $('wm-note').textContent = 'Pick a colour yourself.'; return; }
  $('wm-label').textContent = 'Colours from your picture';
  $('wall-swatches').innerHTML = pal.colors.map((c) => `<button class="swatch" data-c="${c}" style="background:${c}" title="${c}"></button>`).join('');
  $('wall-swatches').querySelectorAll('.swatch').forEach((b) => (b.onclick = () => setAccent(b.dataset.c)));
  if (chosen && $('s-autoaccent').checked) {
    setAccent(pal.accent, want);
    $('wm-note').textContent = '✓ Matched to your picture. Tap another colour to change it.';
  }
  markAccent();
}
// set the accent; with matching on, this picture remembers it
function setAccent(c, forWall) {
  $('s-accent').value = c;
  if ($('s-autoaccent').checked) { const w = forWall || shownWall(); if (isMedia(w)) draftWallAccents = { ...draftWallAccents, [w]: c }; }
  previewLook();
}
function markAccent() {
  const c = $('s-accent').value;
  $('s-accent2').value = c;
  document.querySelectorAll('#wall-swatches .swatch').forEach((b) => b.classList.toggle('on', b.dataset.c === c));
}
// pictures added before this feature: keep the colour you have on the current one, match the rest
async function matchMissing() {
  const shown = shownWall();
  if (isMedia(shown) && !draftWallAccents[shown]) draftWallAccents = { ...draftWallAccents, [shown]: settings.accent || '#3b82f6' };
  for (const u of draftWalls) {
    if (draftWallAccents[u] || isVideo(u)) continue;
    const pal = await wallPalette(u);
    if (pal) draftWallAccents = { ...draftWallAccents, [u]: pal.accent };
  }
}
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
    $('s-bg-url').value = t.dataset.u; previewLook(); matchWallpaper(t.dataset.u, true);
  }));
}
$('pick-wallpaper').onclick = async (e) => {
  e.preventDefault();
  const urls = await M.pickWallpaper();
  if (!urls?.length) return;
  draftWalls = [...draftWalls, ...urls];
  $('s-bg-url').value = urls[0];
  renderWallGallery(); previewLook();
  matchWallpaper(urls[0], true);
  for (const u of urls.slice(1)) wallPalette(u).then((p) => { if (p && !draftWallAccents[u]) draftWallAccents = { ...draftWallAccents, [u]: p.accent }; });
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
    aboutMe: $('s-aboutme').value.trim(),
    replyLength: $('s-length').value, replyTone: $('s-tone').value, replyEmojis: $('s-emojis').checked,
    chatAccent: draftAccent,
    ollamaUrl: $('s-ollama-url').value.trim() || 'http://localhost:11434',
    searchEngine: $('s-search').value,
    agentMaxSteps: Math.max(1, Math.min(100, Number($('s-steps').value) || 25)),
    memoriesEnabled: $('s-memories').checked, shareUsage: $('s-share').checked,
    ...lookFromForm(),
    ...toolsFromForm(),
    aiSees: $('s-ai-sees').value,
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
  if (panelId && !(settings.panels || []).includes(panelId)) setPanel(null);
  renderRail(); renderTools();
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

document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  if (!$('admin').classList.contains('hidden')) closeAdmin();
  else if (!$('modal').classList.contains('hidden')) closeSettings();
});

(async () => {
  settings = await M.getSettings();
  applyLook(settings);
  updateBadge();
  sendLayout();
  refreshProfile();
  await initAccount();
  if (!settings.onboarded && !authOpen) setTimeout(startOnboarding, 300);
})();


// ---------- little messages in the toolbar ----------
let toastTimer = null;
function toast(msg) {
  const t = $('toast');
  t.textContent = msg; t.classList.remove('hidden');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.add('hidden'), 4500);
}
M.onEvent('toast', toast);

// ---------- toolbar tools: ad blocker, split view, video pop-out, translate ----------
$('organize-btn').onclick = () => M.command('organize-tabs');
$('split-btn').onclick = () => M.splitMenu();
$('shield-btn').onclick = () => M.adblockMenu();
$('pip-btn').onclick = () => M.command('pip');
$('shot-btn').onclick = () => startShot();
M.onEvent('settings-changed', async () => { settings = await M.getSettings(); renderTools(); renderAsstHeader(); });

let trOffer = null; // { tabId, lang, to }
const langName = (code) => { try { return new Intl.DisplayNames([navigator.language || 'en'], { type: 'language' }).of(code); } catch { return code; } };
M.onEvent('translate-offer', (o) => { trOffer = o; renderTools(); });
$('tr-offer').onclick = (e) => {
  if (e.target.id === 'tr-x') { e.stopPropagation(); trOffer = null; $('tr-offer').classList.add('hidden'); return; }
  trOffer = null;
  M.translate();
};
function renderSeeChip() {
  const all = settings.aiSees !== 'page';
  $('page-toggle').textContent = all ? '👁 Whole browser' : '📄 This page';
  $('page-toggle').title = all ? 'Ask AI can see every tab, the screen, split view and side panels. Click to turn off for this chat.' : 'Let the AI read the page you\'re on';
}
function renderTools() {
  renderSeeChip();
  const t = activeTab();
  if (!t) return;
  $('pip-btn').classList.toggle('hidden', !t.media);
  const ad = settings.adblock !== false;
  $('shield-btn').classList.toggle('off', !ad);
  $('shield-count').textContent = ad && t.blocked ? (t.blocked > 99 ? '99+' : String(t.blocked)) : '';
  $('shield-btn').title = ad ? `Ad blocker: ${t.blocked || 0} blocked on this page` : 'Ad blocker is off';
  $('split-btn').classList.toggle('on', !!state.split);
  $('split-btn').title = state.split ? 'Close split view' : 'Split view: two sites side by side';
  const sb = $('split-bar');
  sb.classList.toggle('hidden', !state.split);
  sb.classList.toggle('right', !!state.split && state.activeId === state.split.right);
  const tr = $('tr-offer');
  if (/\.translate\.goog\//.test(t.url)) { $('tr-text').textContent = 'Show original'; tr.classList.remove('hidden'); $('tr-x').classList.add('hidden'); }
  else if (trOffer && trOffer.tabId === t.id) { $('tr-text').textContent = `Translate from ${langName(trOffer.lang)}`; tr.classList.remove('hidden'); $('tr-x').classList.remove('hidden'); }
  else tr.classList.add('hidden');
}

// ---------- side panels: messengers, music, quick notes, downloads ----------
const PANEL_ICON = {
  notes: '<svg viewBox="0 0 24 24"><path d="M5 3h10l4 4v14H5z"/><path d="M9 9h6M9 13h6M9 17h4"/></svg>',
  downloads: '<svg viewBox="0 0 24 24"><path d="M12 4v11M7 10l5 5 5-5M5 20h14"/></svg>',
};
const PANELS = {
  whatsapp: { name: 'WhatsApp', site: 'web.whatsapp.com', kind: 'Messengers' },
  discord: { name: 'Discord', site: 'discord.com', kind: 'Messengers' },
  telegram: { name: 'Telegram', site: 'web.telegram.org', kind: 'Messengers' },
  messenger: { name: 'Messenger', site: 'messenger.com', kind: 'Messengers' },
  ytmusic: { name: 'YouTube Music', site: 'music.youtube.com', kind: 'Music' },
  soundcloud: { name: 'SoundCloud', site: 'soundcloud.com', kind: 'Music' },
  chatgpt: { name: 'ChatGPT', site: 'chatgpt.com', kind: 'AI' },
  claude: { name: 'Claude', site: 'claude.ai', kind: 'AI' },
  notes: { name: 'Quick notes', builtin: true, kind: 'Tools' },
  downloads: { name: 'Downloads', builtin: true, kind: 'Tools' },
};
let panelId = null;
const panelBadge = {}, panelPlaying = {};
let dlList = [];
function panelIcon(id) {
  const p = PANELS[id];
  if (p.builtin) return PANEL_ICON[id];
  return `<img src="https://www.google.com/s2/favicons?sz=64&domain=${p.site}" alt=""><b>${p.name[0]}</b>`;
}
function renderPanels() {
  const ids = (settings.panels || []).filter((id) => PANELS[id]);
  $('rail-panels-sep').classList.toggle('hidden', !ids.length);
  const busy = dlList.filter((d) => d.state === 'progressing').length;
  $('rail-panels').innerHTML = ids.map((id) => {
    const n = id === 'downloads' ? busy : panelBadge[id] || 0;
    return `<button class="rail-pin rail-panel${id === panelId ? ' on' : ''}" data-p="${id}" title="${escapeHtml(PANELS[id].name)}"><span class="rp-icon">${panelIcon(id)}</span><span class="rp-name">${escapeHtml(PANELS[id].name)}</span>${n ? `<i class="rp-badge">${n > 99 ? '99+' : n}</i>` : ''}${panelPlaying[id] ? '<i class="rp-playing" title="Playing"><s></s><s></s><s></s></i>' : ''}</button>`;
  }).join('');
}
$('rail-panels').onclick = (e) => { const b = e.target.closest('[data-p]'); if (b) setPanel(b.dataset.p === panelId ? null : b.dataset.p); };
function setPanel(id) {
  panelId = PANELS[id] ? id : null;
  const p = PANELS[panelId];
  $('panel').classList.toggle('hidden', !p);
  if (p) {
    $('panel-title').innerHTML = `<span class="rp-icon">${panelIcon(panelId)}</span> ${escapeHtml(p.name)}`;
    $('panel').classList.toggle('web', !p.builtin);
    $('pn-notes').classList.toggle('hidden', panelId !== 'notes');
    $('pn-downloads').classList.toggle('hidden', panelId !== 'downloads');
    $('pn-loading').classList.toggle('hidden', !!p.builtin);
    if (panelId === 'notes') { $('notes-text').value = settings.quickNotes || ''; setTimeout(() => $('notes-text').focus(), 50); }
    if (panelId === 'downloads') M.downloads.list().then((l) => { dlList = l; renderDownloads(); });
  }
  M.panel.open(p && !p.builtin ? panelId : null);
  renderPanels();
  setTimeout(() => { sendLayout(); sendPanelBounds(); }, 30);
}
function sendPanelBounds() {
  const web = panelId && !PANELS[panelId].builtin;
  const r = $('panel-body').getBoundingClientRect();
  M.panel.bounds(web ? { x: r.left, y: r.top, width: r.width, height: r.height } : { x: 0, y: 0, width: 0, height: 0 });
}
new ResizeObserver(sendPanelBounds).observe($('panel-body'));
window.addEventListener('resize', sendPanelBounds);
$('pn-close').onclick = () => setPanel(null);
$('pn-reload').onclick = () => M.panel.cmd(panelId, 'reload');
$('pn-back').onclick = () => M.panel.cmd(panelId, 'back');
$('pn-tab').onclick = () => M.panel.cmd(panelId, 'tab');
M.onEvent('panel-badge', ({ id, n }) => { panelBadge[id] = n; renderPanels(); });
M.onEvent('panel-playing', ({ id, playing }) => { panelPlaying[id] = playing; renderPanels(); });

// quick notes: saves itself as you type
let notesTimer = null;
$('notes-text').oninput = () => {
  $('notes-saved').textContent = '';
  clearTimeout(notesTimer);
  notesTimer = setTimeout(async () => { settings = await M.setSettings({ quickNotes: $('notes-text').value }); $('notes-saved').textContent = 'Saved'; }, 500);
};
$('notes-page').onclick = () => {
  const t = activeTab();
  if (!t || !/^https?:/.test(t.url)) return;
  const ta = $('notes-text');
  ta.value = (ta.value && !ta.value.endsWith('\n') ? ta.value + '\n' : ta.value) + `• ${t.title} — ${t.url}\n`;
  ta.oninput();
};
$('notes-copy').onclick = () => {
  const ta = $('notes-text'); ta.select(); document.execCommand('copy'); ta.setSelectionRange(ta.value.length, ta.value.length);
  $('notes-saved').textContent = 'Copied';
};

// downloads
const dlBytes = (n) => (!n ? '0 B' : n < 1024 ? n + ' B' : n < 1048576 ? (n / 1024).toFixed(0) + ' KB' : n < 1073741824 ? (n / 1048576).toFixed(1) + ' MB' : (n / 1073741824).toFixed(2) + ' GB');
function dlStatus(d) {
  if (d.state === 'progressing') return d.paused ? `Paused · ${dlBytes(d.received)} of ${dlBytes(d.total)}` : d.total ? `${dlBytes(d.received)} of ${dlBytes(d.total)}` : dlBytes(d.received);
  return { completed: dlBytes(d.total || d.received), cancelled: 'Cancelled', interrupted: 'Failed', removed: 'File moved or deleted' }[d.state] || d.state;
}
function renderDownloads() {
  renderPanels();
  renderDlBtn();
  if (panelId !== 'downloads') return;
  $('dl-list').innerHTML = dlList.length ? dlList.map((d) => {
    const pct = d.total ? Math.round((d.received / d.total) * 100) : 0;
    const prog = d.state === 'progressing';
    const ext = (d.name.split('.').pop() || '').slice(0, 4).toUpperCase();
    return `<div class="dl ${d.state}" data-id="${d.id}">
      <span class="dl-ic">${escapeHtml(ext || 'FILE')}</span>
      <div class="dl-main">
        <a href="#" class="dl-name" data-act="${d.state === 'completed' ? 'open' : ''}" title="${escapeHtml(d.name)}">${escapeHtml(d.name)}</a>
        ${prog ? `<div class="dl-bar"><i style="width:${pct}%"></i></div>` : ''}
        <span class="dl-st">${escapeHtml(dlStatus(d))}</span>
      </div>
      <div class="dl-acts">
        ${prog ? `<button class="icon-btn" data-act="${d.paused ? 'resume' : 'pause'}" title="${d.paused ? 'Resume' : 'Pause'}">${d.paused ? '▶' : '❚❚'}</button><button class="icon-btn" data-act="cancel" title="Cancel">×</button>`
          : `${d.state === 'completed' ? '<button class="icon-btn" data-act="show" title="Show in folder">📂</button>' : ''}<button class="icon-btn" data-act="remove" title="Remove from list">×</button>`}
      </div>
    </div>`;
  }).join('') : '<p class="hint dl-empty">Nothing downloaded yet. Files you download appear here and go to your Downloads folder.</p>';
}
$('dl-list').onclick = async (e) => {
  const b = e.target.closest('[data-act]'); if (!b || !b.dataset.act) return;
  e.preventDefault();
  dlList = await M.downloads.act(Number(b.closest('.dl').dataset.id), b.dataset.act);
  renderDownloads();
};
$('dl-clear').onclick = async () => { dlList = await M.downloads.clear(); renderDownloads(); };
$('dl-folder').onclick = () => M.downloads.act(0, 'folder');
// toolbar download button with a progress circle, and the pop-up (like Chrome's)
const appStart = Date.now();
const RING = 2 * Math.PI * 15;
function renderDlBtn() {
  const b = $('dl-btn');
  const active = dlList.filter((d) => d.state === 'progressing');
  b.classList.toggle('hidden', !active.length && !dlList.some((d) => (d.start || 0) >= appStart));
  const total = active.reduce((n, d) => n + (d.total || 0), 0), got = active.reduce((n, d) => n + (d.received || 0), 0);
  b.classList.toggle('busy', active.length > 0);
  b.classList.toggle('unknown', active.length > 0 && !total);
  const bar = b.querySelector('.bar');
  bar.style.strokeDasharray = RING;
  bar.style.strokeDashoffset = RING * (1 - (total ? Math.min(1, got / total) : 0.25));
  b.title = active.length ? `Downloading ${active.length === 1 ? active[0].name : active.length + ' files'}… ${total ? Math.round((got / total) * 100) + '%' : ''}` : 'Downloads';
}
const dlRect = () => { const r = $('dl-btn').getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom }; };
$('dl-btn').onclick = () => M.downloadsPopup(dlRect(), false);
M.onEvent('open-panel', (id) => setPanel(id));
M.onEvent('downloads', (l) => {
  const known = new Map(dlList.map((d) => [d.id, d.state]));
  const started = l.find((d) => d.state === 'progressing' && !known.has(d.id));
  const finished = l.some((d) => d.state === 'completed' && known.get(d.id) === 'progressing');
  dlList = l; renderDownloads();
  if (started) requestAnimationFrame(() => M.downloadsPopup(dlRect(), true)); // show what's downloading, like other browsers
  if (finished) { const b = $('dl-btn'); b.classList.remove('done'); void b.offsetWidth; b.classList.add('done'); }
});
M.downloads.list().then((l) => { dlList = l; renderPanels(); }).catch(() => {});

// settings > Tools: which panels show in the sidebar
function renderPanelPicks() {
  const on = new Set(settings.panels || []);
  const kinds = [...new Set(Object.values(PANELS).map((p) => p.kind))];
  $('s-panels').innerHTML = kinds.map((k) => `<div class="pp-kind"><b>${k}</b>${Object.entries(PANELS).filter(([, p]) => p.kind === k)
    .map(([id, p]) => `<label class="pp"><input type="checkbox" value="${id}"${on.has(id) ? ' checked' : ''}><span class="rp-icon">${panelIcon(id)}</span>${escapeHtml(p.name)}</label>`).join('')}</div>`).join('');
}
function toolsFromForm() {
  return {
    adblock: $('s-adblock').checked,
    sleepTabsAfter: Number($('s-sleep').value) || 0,
    offerTranslate: $('s-offer-tr').checked,
    translateTo: $('s-tr-to').value,
    panels: [...$('s-panels').querySelectorAll('input:checked')].map((i) => i.value),
  };
}
function toolsToForm() {
  $('s-adblock').checked = settings.adblock !== false;
  $('s-sleep').value = String(settings.sleepTabsAfter ?? 30);
  $('s-offer-tr').checked = settings.offerTranslate !== false;
  $('s-tr-to').value = settings.translateTo || '';
  renderPanelPicks();
}

// ---------- screenshots ----------
let shotData = null, shotSel = null;
M.onEvent('screenshot-start', () => startShot());
async function startShot(kind = 'visible') {
  if (!$('shot').classList.contains('hidden')) M.overlay(false); // show the page again so it can be captured
  try {
    await new Promise((r) => setTimeout(r, kind === 'visible' ? 0 : 120));
    shotData = await M.shot.capture(kind);
  } catch (e) { toast(cleanErr(e)); if (!$('shot').classList.contains('hidden')) M.overlay(true); return; }
  shotSel = null;
  $('shot-sel').classList.add('hidden');
  $('shot-img').src = shotData;
  $('shot-hint').textContent = kind === 'full' ? 'Whole page. Drag to pick an area, or keep it all.' : 'Drag to pick an area, or keep the whole picture.';
  $('shot').classList.remove('hidden');
  M.overlay(true);
}
function closeShot() { $('shot').classList.add('hidden'); shotData = null; M.overlay(false); }
$('shot-close').onclick = closeShot;
$('shot-visible').onclick = () => startShot('visible');
$('shot-full').onclick = () => startShot('full');
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('shot').classList.contains('hidden')) closeShot(); });
(() => {
  const wrap = $('shot-wrap'); let start = null;
  const pos = (e) => { const r = $('shot-img').getBoundingClientRect(); return { x: Math.max(0, Math.min(r.width, e.clientX - r.left)), y: Math.max(0, Math.min(r.height, e.clientY - r.top)) }; };
  wrap.onmousedown = (e) => { e.preventDefault(); start = pos(e); shotSel = null; };
  window.addEventListener('mousemove', (e) => {
    if (!start) return;
    const p = pos(e), x = Math.min(start.x, p.x), y = Math.min(start.y, p.y), w = Math.abs(p.x - start.x), h = Math.abs(p.y - start.y);
    const el = $('shot-sel'); el.classList.toggle('hidden', w < 4 || h < 4);
    Object.assign(el.style, { left: x + 'px', top: y + 'px', width: w + 'px', height: h + 'px' });
    shotSel = w >= 4 && h >= 4 ? { x, y, w, h } : null;
  });
  window.addEventListener('mouseup', () => { start = null; });
})();
function shotResult() {
  if (!shotSel) return shotData;
  const img = $('shot-img'), k = img.naturalWidth / img.getBoundingClientRect().width;
  const c = document.createElement('canvas');
  c.width = Math.round(shotSel.w * k); c.height = Math.round(shotSel.h * k);
  c.getContext('2d').drawImage(img, shotSel.x * k, shotSel.y * k, c.width, c.height, 0, 0, c.width, c.height);
  return c.toDataURL('image/png');
}
$('shot-copy').onclick = async () => { await M.shot.copy(shotResult()); $('shot-hint').textContent = '✓ Copied. Paste it anywhere.'; };
$('shot-save').onclick = async () => { const f = await M.shot.save(shotResult()); if (f) $('shot-hint').textContent = '✓ Saved to ' + f; };


// ---------- assistants (like custom GPTs) ----------
const mainAsst = (s = settings) => ({ id: '', name: s.aiName || 'Fuzzy Atlas', emoji: s.aiAvatar || '🌐', color: '' });
const allAssistants = (s = settings) => [mainAsst(s), ...(s.assistants || [])];
const activeAsst = (s = settings) => allAssistants(s).find((a) => a.id === (s.activeAssistant || '')) || mainAsst(s);
function renderAsstHeader(s = settings) {
  const a = activeAsst(s);
  $('ai-name').textContent = a.name;
  $('asst-avatar').textContent = a.emoji || '🌐';
  const sb = $('sidebar');
  if (a.id) sb.style.setProperty('--avatar', JSON.stringify(a.emoji || '🤖')); else sb.style.removeProperty('--avatar');
  sb.style.setProperty('--asst-color', a.color || 'var(--brand1)');
  if (s.chatAccent) sb.style.setProperty('--chat-accent', s.chatAccent); else sb.style.removeProperty('--chat-accent');
}
function renderAsstMenu() {
  const cur = activeAsst().id;
  $('asst-menu').innerHTML = allAssistants().map((a) => `<button class="am-item${a.id === cur ? ' on' : ''}" data-a="${escapeHtml(a.id)}"><span class="asst-av" style="${a.color ? `background:${escapeHtml(a.color)}22` : ''}">${escapeHtml(a.emoji || '🌐')}</span><span><b>${escapeHtml(a.name)}</b><small>${a.id ? escapeHtml((a.instructions || '').slice(0, 60)) : 'Your main assistant'}</small></span></button>`).join('')
    + '<button class="am-item am-new" data-a="__new"><span class="asst-av">＋</span><span><b>New assistant</b><small>Make your own, like a custom GPT</small></span></button>';
}
$('asst-pick').onclick = (e) => { e.stopPropagation(); renderAsstMenu(); $('asst-menu').classList.toggle('hidden'); };
document.addEventListener('click', (e) => { if (!e.target.closest('#asst-menu, #asst-pick')) $('asst-menu').classList.add('hidden'); });
$('asst-menu').onclick = async (e) => {
  const b = e.target.closest('[data-a]'); if (!b) return;
  $('asst-menu').classList.add('hidden');
  if (b.dataset.a === '__new') { await openSettings(); document.querySelector('.mtab[data-sec="sec-ai"]').click(); setTimeout(() => { editAssistant(null); $('asst-edit').scrollIntoView({ block: 'center' }); }, 100); return; }
  if (b.dataset.a === (settings.activeAssistant || '')) return;
  settings = await M.setSettings({ activeAssistant: b.dataset.a });
  renderAsstHeader();
  if (chat.length) $('sb-newchat').onclick(); // a different assistant starts a fresh chat
};

// Settings › AI › Your assistants (saved straight away)
let editingAsst = null;
function renderAsstList() {
  const list = settings.assistants || [];
  $('asst-list').innerHTML = list.length ? list.map((a) => `<div class="asst-row"><span class="asst-av" style="background:${escapeHtml(a.color || '#6366f1')}22">${escapeHtml(a.emoji || '🤖')}</span><div><b>${escapeHtml(a.name)}</b><small>${escapeHtml((a.instructions || '').slice(0, 80)) || 'No instructions yet'}${a.model ? ' · ' + escapeHtml(a.model) : ''}</small></div><button class="small" data-edit="${escapeHtml(a.id)}">Edit</button></div>`).join('')
    : '<p class="hint">No assistants yet.</p>';
  $('asst-list').querySelectorAll('[data-edit]').forEach((b) => (b.onclick = () => editAssistant(b.dataset.edit)));
}
function editAssistant(id) {
  const a = (settings.assistants || []).find((x) => x.id === id);
  editingAsst = a ? a.id : null;
  $('ae-emoji').value = a?.emoji || '';
  $('ae-name').value = a?.name || '';
  $('ae-color').value = a?.color || '#6366f1';
  $('ae-instr').value = a?.instructions || '';
  $('ae-model').value = a?.model || '';
  $('ae-model').setAttribute('list', ($('s-provider').value || settings.provider) + '-models');
  $('ae-delete').classList.toggle('hidden', !a);
  $('asst-edit').classList.remove('hidden');
  $('ae-name').focus();
}
$('asst-add').onclick = () => editAssistant(null);
$('ae-cancel').onclick = () => $('asst-edit').classList.add('hidden');
$('ae-save').onclick = async () => {
  const name = $('ae-name').value.trim();
  if (!name) { $('ae-name').focus(); return; }
  const a = { id: editingAsst || 'a' + Date.now().toString(36), name: name.slice(0, 40), emoji: $('ae-emoji').value.trim() || '🤖', color: $('ae-color').value, instructions: $('ae-instr').value.trim().slice(0, 8000), model: $('ae-model').value.trim() };
  const old = settings.assistants || [];
  const i = old.findIndex((x) => x.id === a.id);
  const list = i >= 0 ? old.map((x) => (x.id === a.id ? a : x)) : [...old, a];
  settings = await M.setSettings({ assistants: list });
  $('asst-edit').classList.add('hidden');
  renderAsstList(); renderAsstHeader();
};
$('ae-delete').onclick = async () => {
  if (!editingAsst || !confirm('Delete this assistant? Your chats with it stay.')) return;
  const patch = { assistants: (settings.assistants || []).filter((x) => x.id !== editingAsst) };
  if (settings.activeAssistant === editingAsst) patch.activeAssistant = '';
  settings = await M.setSettings(patch);
  $('asst-edit').classList.add('hidden');
  renderAsstList(); renderAsstHeader();
};
let draftAccent = '';
$('s-chat-accent').oninput = () => { draftAccent = $('s-chat-accent').value; };
$('s-chat-accent-reset').onclick = () => { draftAccent = ''; $('s-chat-accent').value = '#6366f1'; };

// ---------- your chats (history) ----------
function showHistory(on) {
  $('history-view').classList.toggle('hidden', !on);
  $('sb-history').classList.toggle('on', on);
  if (on) { $('history-search').value = ''; renderHistory(); setTimeout(() => $('history-search').focus(), 50); }
}
$('sb-history').onclick = () => showHistory($('history-view').classList.contains('hidden'));
$('history-search').oninput = () => renderHistory();
M.onEvent('chats-changed', () => { if (!$('history-view').classList.contains('hidden')) renderHistory(); });
function dayLabel(t) {
  const now = new Date(), day = 864e5;
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  if (t >= start) return 'Today';
  if (t >= start - day) return 'Yesterday';
  if (t >= start - 6 * day) return 'Last 7 days';
  if (t >= start - 29 * day) return 'Last 30 days';
  return new Date(t).toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
}
async function renderHistory() {
  const q = $('history-search').value.trim().toLowerCase();
  const list = (await M.chats.list()).filter((c) => !q || c.title.toLowerCase().includes(q));
  const emoji = (id) => (allAssistants().find((a) => a.id === (id || '')) || mainAsst()).emoji || '🌐';
  let last = '', html = '';
  for (const c of list) {
    const g = dayLabel(c.updatedAt);
    if (g !== last) { html += `<div class="h-group">${g}</div>`; last = g; }
    html += `<div class="h-item${c.id === currentChatId ? ' on' : ''}" data-id="${escapeHtml(c.id)}"><span class="h-em">${escapeHtml(emoji(c.assistantId))}</span><span class="h-title">${escapeHtml(c.title)}</span><button class="icon-btn h-act" data-rename title="Rename">✎</button><button class="icon-btn h-act" data-del title="Delete">×</button></div>`;
  }
  $('history-list').innerHTML = html || `<p class="hint h-empty">${q ? 'No chats match.' : 'Your chats will show up here. Every conversation with Ask AI is saved.'}</p>`;
}
$('history-list').onclick = async (e) => {
  const item = e.target.closest('.h-item'); if (!item) return;
  const id = item.dataset.id;
  if (e.target.closest('[data-del]')) {
    if (!confirm('Delete this chat?')) return;
    await M.chats.remove(id);
    if (id === currentChatId) $('sb-newchat').onclick();
    return renderHistory();
  }
  if (e.target.closest('[data-rename]')) {
    const t = item.querySelector('.h-title');
    const input = document.createElement('input'); input.className = 'h-rename'; input.value = t.textContent;
    t.replaceWith(input); input.focus(); input.select();
    let finished = false;
    const done = async (ok) => { if (finished) return; finished = true; if (ok && input.value.trim()) await M.chats.rename(id, input.value.trim()); renderHistory(); };
    input.onkeydown = (ev) => { if (ev.key === 'Enter') done(true); if (ev.key === 'Escape') done(false); };
    input.onblur = () => done(true);
    return;
  }
  if (e.target.closest('.h-rename')) return;
  openChat(id);
};
async function openChat(id) {
  const c = await M.chats.get(id);
  if (!c) return renderHistory();
  if (currentReq) M.stop(currentReq.id);
  chat = c.messages.slice(); currentChatId = c.id;
  if ((c.assistantId || '') !== (settings.activeAssistant || '') && allAssistants().some((a) => a.id === (c.assistantId || ''))) {
    settings = await M.setSettings({ activeAssistant: c.assistantId || '' });
    renderAsstHeader();
  }
  $('messages').innerHTML = '';
  for (const m of chat) {
    if (m.role === 'user') {
      const q = m.content.match(/^About this selected text:\n"""([\s\S]*?)"""\n\n([\s\S]*)$/);
      addMessage('user', q ? `<div class="quote">${escapeHtml(q[1].slice(0, 300))}</div>${escapeHtml(q[2])}` : escapeHtml(m.content));
    } else addMessage('assistant', renderMarkdown(m.content));
  }
  showHistory(false);
}

// ---------- save to my account ----------
function syncText(st) {
  if (!st || st.state === 'off') return '';
  if (st.state === 'syncing') return 'Syncing…';
  if (st.state === 'error') return '⚠ ' + st.error;
  const mins = Math.round((Date.now() - st.at) / 60000);
  return '✓ Synced ' + (mins < 1 ? 'just now' : mins === 1 ? '1 minute ago' : mins < 60 ? mins + ' minutes ago' : 'earlier');
}
M.onEvent('sync', (st) => { $('sync-status').textContent = syncText(st); });
$('s-sync').onchange = async () => { settings = await M.setSettings({ syncToAccount: $('s-sync').checked }); $('sync-status').textContent = $('s-sync').checked ? 'Syncing…' : ''; };
$('sync-now').onclick = async () => { $('sync-status').textContent = 'Syncing…'; $('sync-status').textContent = syncText(await M.sync.now()); };

// ---------- accounts (sign up / sign in) ----------
let authMode = 'up', authOpen = false, acct = { enabled: false };
function showAuth(on, mode) {
  authOpen = on;
  $('auth').classList.toggle('hidden', !on);
  M.overlay(on);
  if (on) setAuthMode(mode || authMode);
}
function setAuthMode(mode) {
  authMode = mode;
  document.querySelectorAll('.auth-tab').forEach((b) => b.classList.toggle('on', b.dataset.mode === mode));
  const up = mode === 'up', reset = mode === 'reset';
  $('auth-name-row').classList.toggle('hidden', !up);
  $('auth-pass-row').classList.toggle('hidden', reset);
  $('auth-pass').autocomplete = up ? 'new-password' : 'current-password';
  $('auth-pass').placeholder = up ? 'At least 6 characters' : 'Your password';
  $('auth-go').textContent = up ? 'Create account' : reset ? 'Send reset email' : 'Sign in';
  $('auth-sub').textContent = up ? 'Create your account to get started.' : reset ? 'Type your email and we\'ll send you a link to pick a new password.' : 'Welcome back! Sign in to continue.';
  $('auth-forgot').textContent = reset ? 'Back to sign in' : 'Forgot your password?';
  $('auth-err').textContent = ''; $('auth-err').classList.remove('ok');
  setTimeout(() => (up ? $('auth-name') : $('auth-email')).focus(), 50);
}
document.querySelectorAll('.auth-tab').forEach((b) => (b.onclick = () => setAuthMode(b.dataset.mode)));
$('auth-forgot').onclick = () => setAuthMode(authMode === 'reset' ? 'in' : 'reset');
$('auth-form').onsubmit = async (e) => {
  e.preventDefault();
  const name = $('auth-name').value.trim(), email = $('auth-email').value.trim(), pass = $('auth-pass').value;
  const err = $('auth-err'); err.textContent = ''; err.classList.remove('ok');
  $('auth-go').disabled = true;
  try {
    if (authMode === 'reset') {
      await M.account.reset(email);
      err.classList.add('ok'); err.textContent = 'Check your inbox for a link to reset your password.';
      return;
    }
    acct = authMode === 'up' ? await M.account.signUp(name, email, pass) : await M.account.signIn(email, pass);
    $('auth-pass').value = '';
    if (acct.name && acct.name !== settings.profileName) settings = await M.setSettings({ profileName: acct.name, greeting: `Hey ${acct.name}, what can I help with?` });
    showAuth(false);
    refreshProfile?.();
    if (!settings.onboarded) setTimeout(startOnboarding, 200);
  } catch (ex) {
    err.textContent = cleanErr(ex);
    $('auth').querySelector('.auth-card').classList.add('shake'); setTimeout(() => $('auth').querySelector('.auth-card').classList.remove('shake'), 400);
  } finally { $('auth-go').disabled = false; }
};
function renderAccountBox() {
  $('acct-box').classList.toggle('hidden', !acct.enabled);
  if (!acct.enabled) return;
  $('acct-status').innerHTML = acct.signedIn
    ? `Signed in as <b>${escapeHtml(acct.email)}</b>. ${acct.verified ? '✓ Email verified.' : acct.verifyError ? `The verification email couldn't be sent: ${escapeHtml(acct.verifyError)}` : `Email not verified yet: open the link we emailed you (from noreply@fuzzy-atlas.firebaseapp.com; check Spam).`}${acct.owner ? ' 🛡️ Owner.' : ''}`
    : 'Not signed in.';
  $('acct-resend').classList.toggle('hidden', !acct.signedIn || acct.verified);
  $('sync-box').classList.toggle('hidden', !acct.signedIn);
  $('s-sync').checked = settings.syncToAccount !== false;
  if (acct.signedIn) M.sync.state().then((st) => { $('sync-status').textContent = syncText(st); }).catch(() => {});
  $('acct-out').classList.toggle('hidden', !acct.signedIn);
  $('acct-delete').classList.toggle('hidden', !acct.signedIn);
}
$('acct-resend').onclick = async () => { try { await M.account.resend(); $('acct-status').textContent = `Sent to ${acct.email}! It comes from noreply@fuzzy-atlas.firebaseapp.com, so check Spam too. Open the link, then restart Fuzzy Atlas.`; } catch (e) { $('acct-status').textContent = cleanErr(e); } };
$('acct-out').onclick = async () => { acct = await M.account.signOut(); if (typeof closeSettings === 'function') closeSettings(); showAuth(true, 'in'); };
$('acct-delete').onclick = async () => {
  if (!confirm('Delete your Fuzzy Atlas account for good? This can\'t be undone.')) return;
  try { acct = await M.account.remove(); if (typeof closeSettings === 'function') closeSettings(); showAuth(true, 'up'); }
  catch (e) { $('acct-status').textContent = cleanErr(e) + ' (If it says to sign in again, sign out, sign back in, then try again.)'; }
};
M.onEvent('account', (st) => { acct = st; renderAccountBox(); M.admin.state().then((a) => $('admin-settings').classList.toggle('hidden', !a.owner)).catch(() => {}); });
async function initAccount() {
  try { acct = await M.account.state(); } catch { return; }
  renderAccountBox();
  if (!acct.enabled) return;
  if (!acct.signedIn) { showAuth(true, settings.onboarded ? 'in' : 'up'); return; }
  M.account.refresh().then((st) => { acct = st; renderAccountBox(); if (!st.signedIn) showAuth(true, 'in'); }).catch(() => {});
}

// ---------- admin panel (PIN-locked, everything stays on this computer) ----------
const cleanErr = (e) => String(e?.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
let admGateMode = 'unlock'; // 'unlock' | 'create' | 'change'
function fmtTime(t) { return t ? new Date(t).toLocaleString() : 'never'; }
function fmtBytes(n) { return n > 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB'; }
function fmtUptime(sec) { const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60); return h ? `${h} h ${m} min` : `${m} min`; }

async function openAdmin() {
  if (!$('modal').classList.contains('hidden')) closeSettings();
  if (!$('onboard').classList.contains('hidden')) return;
  $('admin').classList.remove('hidden');
  M.overlay(true);
  const st = await M.admin.state();
  if (!st.owner) return showGate(st.mode === 'account' ? 'account' : 'owner', st.account);
  if (st.unlocked) return showAdminMain();
  showGate(st.hasPin ? 'unlock' : 'create');
}
function closeAdmin() { $('admin').classList.add('hidden'); M.overlay(false); }
function showGate(mode, ac) {
  admGateMode = mode;
  const acc = mode === 'account';
  $('adm-gate-form').classList.toggle('hidden', acc);
  if (acc) {
    $('adm-gate').classList.remove('hidden'); $('adm-main').classList.add('hidden'); $('adm-lockbtn').classList.add('hidden'); $('adm-forgot').classList.add('hidden');
    $('adm-gate-err').textContent = '';
    $('adm-gate-msg').textContent = !ac?.signedIn ? 'Only the owner\'s account can open this. Sign in first.'
      : ac.ownerOffline ? 'Can\'t check your account right now. Connect to the internet and try again.'
      : 'Only the owner\'s account can open this.';
    return;
  }
  $('adm-gate').classList.remove('hidden');
  $('adm-main').classList.add('hidden');
  $('adm-lockbtn').classList.add('hidden');
  $('adm-pin').value = ''; $('adm-pin2').value = ''; $('adm-gate-err').textContent = '';
  const create = mode !== 'unlock' && mode !== 'owner';
  const pin = $('adm-pin');
  pin.maxLength = mode === 'owner' ? 40 : 8;
  pin.inputMode = mode === 'owner' ? 'text' : 'numeric';
  pin.placeholder = mode === 'owner' ? 'Owner code' : 'PIN';
  pin.classList.toggle('code', mode === 'owner');
  $('adm-pin2').classList.toggle('hidden', !create);
  $('adm-forgot').classList.toggle('hidden', mode !== 'unlock');
  $('adm-gate-msg').textContent = mode === 'create' ? 'Make a PIN (4 to 8 numbers) so only you can open this.' : mode === 'change' ? 'Type your new PIN.' : mode === 'owner' ? 'This panel is only for the owner of Fuzzy Atlas. Enter your owner code.' : 'Enter your admin PIN';
  $('adm-go').textContent = create ? 'Save PIN' : 'Unlock';
  setTimeout(() => $('adm-pin').focus(), 30);
}
$('adm-gate-form').onsubmit = async (e) => {
  e.preventDefault();
  const pin = $('adm-pin').value.trim();
  $('adm-gate-err').textContent = '';
  try {
    if (admGateMode === 'owner') {
      if (await M.admin.claim(pin)) { $('admin-settings').classList.remove('hidden'); const st = await M.admin.state(); showGate(st.hasPin ? 'unlock' : 'create'); }
      else { $('adm-gate-err').textContent = 'Wrong owner code.'; $('adm-pin').value = ''; $('adm-gate').classList.add('shake'); setTimeout(() => $('adm-gate').classList.remove('shake'), 400); }
      return;
    }
    if (admGateMode === 'unlock') {
      if (await M.admin.unlock(pin)) showAdminMain();
      else { $('adm-gate-err').textContent = 'Wrong PIN.'; $('adm-pin').value = ''; $('adm-gate').classList.add('shake'); setTimeout(() => $('adm-gate').classList.remove('shake'), 400); }
    } else {
      if (pin !== $('adm-pin2').value.trim()) { $('adm-gate-err').textContent = 'The two PINs are different.'; return; }
      await M.admin.setPin(pin);
      showAdminMain();
    }
  } catch (err) { $('adm-gate-err').textContent = cleanErr(err); }
};
$('adm-forgot').onclick = async () => {
  if (!confirm('Remove the PIN? To keep things private, this also deletes the error log and usage stats.')) return;
  await M.admin.forget();
  showGate('create');
};
$('adm-close').onclick = closeAdmin;
$('adm-lockbtn').onclick = async () => { await M.admin.lock(); showGate('unlock'); };
$('open-admin').onclick = (e) => { e.preventDefault(); openAdmin(); };
M.onEvent('open-admin', openAdmin);
M.admin.state().then((st) => $('admin-settings').classList.toggle('hidden', !st.owner)).catch(() => {});
document.querySelectorAll('.atab').forEach((b) => (b.onclick = () => {
  document.querySelectorAll('.atab').forEach((x) => x.classList.toggle('on', x === b));
  document.querySelectorAll('.asec').forEach((x) => x.classList.toggle('hidden', x.id !== b.dataset.sec));
  setAdmTitle(b);
  renderAdmin(b.dataset.sec);
}));
const ADM_SUB = { 'adm-overview': 'Your browser at a glance', 'adm-errors': 'Anything that went wrong', 'adm-updates': 'Keep Fuzzy Atlas up to date', 'adm-switches': 'Turn features on or off', 'adm-stats': 'How you use the browser', 'adm-online': 'People who opted in' };
function setAdmTitle(b) { if (!b) return; $('adm-title').innerHTML = `<h3>${escapeHtml([...b.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join('').trim())}</h3><p>${ADM_SUB[b.dataset.sec] || ''}</p>`; }

async function showAdminMain() {
  $('adm-gate').classList.add('hidden');
  $('adm-main').classList.remove('hidden');
  $('adm-lockbtn').classList.remove('hidden');
  setAdmTitle(document.querySelector('.atab.on'));
  const on = document.querySelector('.atab.on')?.dataset.sec || 'adm-overview';
  await renderAdmin(on);
}
async function renderAdmin(sec) {
  try {
    settings = await M.getSettings();
    if (sec === 'adm-overview') {
      const i = await M.admin.info();
      const rows = [
        ['Version', i.version], ['Computer', `${{ darwin: 'Mac', win32: 'Windows', linux: 'Linux' }[i.platform] || i.platform} (${i.arch === 'arm64' ? 'Apple chip / ARM' : i.arch})`],
        ['Running for', fmtUptime(i.uptime)], ['Memory used', i.memoryMB + ' MB'],
        ['Tabs open', i.tabsOpen], ['History entries', i.history], ['Memories', i.memories], ['Saved data', fmtBytes(i.dataBytes)],
        ['AI service', { gemini: 'Google Gemini', ollama: 'Ollama', openai: 'ChatGPT', anthropic: 'Claude' }[i.provider] || i.provider],
        ['Engine', `Chrome ${i.chrome.split('.')[0]} · Electron ${i.electron}`],
      ];
      const ICONS = { 'Version': '🏷️', 'Computer': '💻', 'Running for': '⏱️', 'Memory used': '🧠', 'Tabs open': '🗂️', 'History entries': '🕘', 'Memories': '💭', 'Saved data': '💾', 'AI service': '🤖', 'Engine': '⚙️' };
      const hour = new Date().getHours();
      const hello = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
      $('adm-info').innerHTML = `<div class="adm-hero"><div><h3>${hello} 👋</h3><p>Fuzzy Atlas ${escapeHtml(i.version)} is running smoothly.</p></div><span class="adm-pill"><i></i>Online</span></div>` +
        rows.map(([k, v]) => `<div class="adm-tile"><span class="at-ic">${ICONS[k] || '•'}</span><small>${escapeHtml(k)}</small><b>${escapeHtml(v)}</b></div>`).join('') +
        `<div class="adm-tile wide"><small>Data folder</small><code>${escapeHtml(i.dataFolder)}</code></div>`;
    }
    if (sec === 'adm-errors') {
      const list = await M.admin.errors();
      $('adm-err-list').innerHTML = list.length ? list.slice(0, 200).map((e) =>
        `<details class="adm-err-row"><summary><span class="adm-src src-${escapeHtml(e.source)}">${escapeHtml(e.source)}</span> ${escapeHtml(e.message)}<small>${escapeHtml(fmtTime(e.time))} · v${escapeHtml(e.version || '?')}</small></summary>${e.detail ? `<pre>${escapeHtml(e.detail)}</pre>` : ''}</details>`).join('')
        : '<p class="hint">No errors. Everything is running smoothly ✨</p>';
    }
    if (sec === 'adm-updates') {
      $('adm-ver').textContent = await M.version();
      $('adm-autoupdate').checked = settings.autoUpdate !== false;
    }
    if (sec === 'adm-switches') {
      document.querySelectorAll('[data-feat]').forEach((c) => (c.checked = !!settings[c.dataset.feat]));
    }
    if (sec === 'adm-online') await renderOnline();
    if (sec === 'adm-stats') {
      $('adm-stats-on').checked = !!settings.statsEnabled;
      const st = await M.admin.stats();
      const c = st.counts || {};
      const labels = [['appOpens', 'Times opened'], ['tabsOpened', 'Tabs opened'], ['pagesVisited', 'Pages visited'], ['searches', 'Searches'], ['aiMessages', 'AI messages'], ['agentRuns', 'Agent tasks']];
      const days = Object.entries(st.days || {}).sort().slice(-14);
      const max = Math.max(1, ...days.map((d) => d[1]));
      $('adm-stats-body').innerHTML = `<div class="adm-grid">${labels.map(([k, l]) => `<div class="adm-tile"><small>${l}</small><b>${c[k] || 0}</b></div>`).join('')}
        <div class="adm-tile"><small>Last used</small><b>${escapeHtml(fmtTime(st.lastUsed))}</b></div><div class="adm-tile"><small>Counting since</small><b>${escapeHtml(new Date(st.since).toLocaleDateString())}</b></div></div>` +
        (days.length ? `<h3>Activity, last ${days.length} days</h3><div class="adm-bars">${days.map(([d, n]) => `<div title="${escapeHtml(d)}: ${n}"><i style="height:${Math.round((n / max) * 100)}%"></i><small>${escapeHtml(d.slice(8))}</small></div>`).join('')}</div>` : '') +
        (st.topSites.length ? `<h3>Most visited sites</h3><ol class="adm-sites">${st.topSites.map(([h, n]) => `<li><span>${escapeHtml(h)}</span><b>${n}</b></li>`).join('')}</ol>` : '') +
        (!settings.statsEnabled ? '<p class="hint">Counting is off, so nothing new is being recorded.</p>' : '');
    }
  } catch (err) {
    if (cleanErr(err) === 'Locked') showGate('unlock');
  }
}
$('adm-opendata').onclick = () => M.admin.openData();
$('adm-restart').onclick = () => M.admin.restart();
$('adm-changepin').onclick = () => showGate('change');
$('adm-err-refresh').onclick = () => renderAdmin('adm-errors');
$('adm-err-clear').onclick = async () => { await M.admin.clearErrors(); renderAdmin('adm-errors'); };
$('adm-err-test').onclick = async () => { await M.admin.testError(); renderAdmin('adm-errors'); };
$('adm-err-copy').onclick = async () => {
  const list = await M.admin.errors();
  await navigator.clipboard.writeText(list.map((e) => `[${new Date(e.time).toISOString()}] (${e.source}) v${e.version} ${e.message}${e.detail ? '\n  ' + e.detail : ''}`).join('\n') || 'No errors');
  $('adm-err-copy').textContent = 'Copied!'; setTimeout(() => ($('adm-err-copy').textContent = 'Copy all'), 1500);
};
$('adm-upd-check').onclick = async () => {
  $('adm-upd-status').textContent = 'Checking…';
  try {
    const r = await M.checkUpdate();
    $('adm-upd-status').textContent = r.error || (r.available ? `Version ${r.latest} is ready. Press “Reinstall latest version” or the Update button at the top.` : `You have the newest version (${r.latest}).`);
    if (r.available) showUpdate(r);
  } catch (e) { $('adm-upd-status').textContent = 'Could not check: ' + cleanErr(e); }
};
$('adm-upd-force').onclick = async () => {
  if (!confirm('Download the latest version and restart Fuzzy Atlas?')) return;
  $('adm-upd-status').textContent = 'Starting…';
  try { const r = await M.admin.reinstall(); if (r === 'opened') $('adm-upd-status').textContent = 'Opened the download page.'; }
  catch (e) { $('adm-upd-status').textContent = 'Failed: ' + cleanErr(e); }
};
M.onEvent('update-progress', (p) => { if (!$('admin').classList.contains('hidden')) $('adm-upd-status').textContent = p === 'installing' ? 'Installing… restarting' : `Downloading ${p}%`; });
$('adm-autoupdate').onchange = async () => { settings = await M.setSettings({ autoUpdate: $('adm-autoupdate').checked }); };
document.querySelectorAll('[data-feat]').forEach((c) => (c.onchange = async () => {
  settings = await M.setSettings({ [c.dataset.feat]: c.checked });
  applyLook(settings);
}));
$('adm-stats-on').onchange = async () => { settings = await M.setSettings({ statsEnabled: $('adm-stats-on').checked }); renderAdmin('adm-stats'); };
$('adm-stats-reset').onclick = async () => { if (confirm('Reset all usage stats?')) { await M.admin.resetStats(); renderAdmin('adm-stats'); } };

// ---------- admin: online user dashboard (owner signs in with their Firebase login) ----------
function ago(t) {
  const m = Math.round((Date.now() - new Date(t)) / 60000);
  if (m < 2) return 'just now'; if (m < 60) return m + ' min ago';
  const h = Math.round(m / 60); if (h < 24) return h + ' h ago';
  const d = Math.round(h / 24); return d + (d === 1 ? ' day ago' : ' days ago');
}
async function renderOnline() {
  const enabled = await M.admin.onlineEnabled();
  $('adm-on-off').classList.toggle('hidden', enabled);
  if (!enabled) { $('adm-on-login').classList.add('hidden'); $('adm-on-dash').classList.add('hidden'); return; }
  const st = await M.admin.onlineState();
  $('adm-on-login').classList.toggle('hidden', st.signedIn);
  $('adm-on-dash').classList.toggle('hidden', !st.signedIn);
  if (!st.signedIn) return;
  $('adm-on-body').innerHTML = '<p class="hint">Loading…</p>';
  try {
    const { users, email } = await M.admin.onlineDashboard();
    $('adm-on-who').textContent = 'Signed in as ' + email;
    const day = 86400000, now = Date.now();
    const active = (n) => users.filter((u) => now - new Date(u.lastSeen) < n * day).length;
    const newWeek = users.filter((u) => now - new Date(u.createdAt) < 7 * day).length;
    // sign-ups per day, last 30 days, plus running total
    const days = [...Array(30)].map((_, i) => new Date(now - (29 - i) * day).toISOString().slice(0, 10));
    const per = Object.fromEntries(days.map((d) => [d, 0]));
    users.forEach((u) => { const d = String(u.createdAt).slice(0, 10); if (d in per) per[d]++; });
    const before = users.filter((u) => String(u.createdAt).slice(0, 10) < days[0]).length;
    let run = before; const totals = days.map((d) => (run += per[d]));
    const maxT = Math.max(1, ...totals), W = 600, H = 120;
    const pts = totals.map((t, i) => `${(i / 29) * W},${H - (t / maxT) * (H - 10)}`).join(' ');
    const maxD = Math.max(1, ...Object.values(per));
    const plat = {}; users.forEach((u) => { const p = u.platform.startsWith('mac') ? 'Mac' : u.platform.startsWith('windows') ? 'Windows' : 'Other'; plat[p] = (plat[p] || 0) + 1; });
    $('adm-on-body').innerHTML = `
      <div class="adm-grid">
        <div class="adm-tile"><small>Total users</small><b>${users.length}</b></div>
        <div class="adm-tile"><small>Active today</small><b>${active(1)}</b></div>
        <div class="adm-tile"><small>Active this week</small><b>${active(7)}</b></div>
        <div class="adm-tile"><small>New this week</small><b>${newWeek}</b></div>
        <div class="adm-tile"><small>Computers</small><b>${Object.entries(plat).map(([k, v]) => `${k} ${v}`).join(' · ') || '—'}</b></div>
      </div>
      <h3>Sign-ups, last 30 days</h3>
      <svg class="adm-chart" viewBox="0 0 ${W} ${H + 4}" preserveAspectRatio="none">
        ${days.map((d, i) => `<rect x="${(i / 30) * W + 2}" width="${W / 30 - 4}" y="${H - (per[d] / maxD) * (H * 0.5)}" height="${(per[d] / maxD) * (H * 0.5)}" rx="2"><title>${d}: ${per[d]} new</title></rect>`).join('')}
        <polyline points="${pts}" fill="none" stroke-width="2.5" />
      </svg>
      <div class="adm-legend"><span><i class="bar"></i>New per day</span><span><i class="line"></i>Total users</span><span>${escapeHtml(days[0].slice(5))} → today</span></div>
      <h3>Users (newest activity first)</h3>
      <table class="adm-table"><thead><tr><th>User</th><th>Computer</th><th>Version</th><th>Joined</th><th>Last connected</th></tr></thead><tbody>
        ${users.slice(0, 300).map((u) => `<tr><td><code>#${escapeHtml(u.id)}</code></td><td>${escapeHtml(u.platform)}</td><td>${escapeHtml(u.version)}</td><td>${escapeHtml(new Date(u.createdAt).toLocaleDateString())}</td><td title="${escapeHtml(new Date(u.lastSeen).toLocaleString())}">${escapeHtml(ago(u.lastSeen))}</td></tr>`).join('') || '<tr><td colspan="5" class="hint">No users counted yet.</td></tr>'}
      </tbody></table>`;
  } catch (e) {
    const msg = cleanErr(e);
    if (msg === 'Signed out' || msg === 'Locked') return renderOnline();
    $('adm-on-body').innerHTML = `<p class="adm-err">${escapeHtml(msg)}</p>`;
  }
}
$('adm-on-login').onsubmit = async (e) => {
  e.preventDefault();
  $('adm-on-err').textContent = '';
  $('adm-on-go').disabled = true;
  try { await M.admin.onlineSignIn($('adm-on-email').value.trim(), $('adm-on-pass').value); $('adm-on-pass').value = ''; renderOnline(); }
  catch (err) { $('adm-on-err').textContent = cleanErr(err); }
  finally { $('adm-on-go').disabled = false; }
};
$('adm-on-refresh').onclick = renderOnline;
$('adm-on-out').onclick = async () => { await M.admin.onlineSignOut(); renderOnline(); };


// ---------- extensions ----------
let extList = [];
const storeDetailId = (u) => { const m = /^https:\/\/(chromewebstore\.google\.com\/detail\/|chrome\.google\.com\/webstore\/detail\/)(?:[^/?#]+\/)?([a-p]{32})/.exec(u || ''); return m ? m[2] : null; };
const rectOf = (el) => { const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom }; };
function renderExt(list) {
  extList = list || [];
  // pinned extensions get their own toolbar button
  const pins = extList.filter((x) => x.enabled && x.pinned);
  $('ext-pins').innerHTML = pins.map((x) => `<button class="icon-btn ext-pin" data-id="${escapeHtml(x.id)}" title="${escapeHtml(x.name)}">${x.icon ? `<img src="${escapeHtml(x.icon)}" alt="">` : `<b>${escapeHtml(x.name[0] || '?')}</b>`}</button>`).join('');
  $('ext-pins').querySelectorAll('.ext-pin').forEach((b) => (b.onclick = () => { const x = extList.find((e) => e.id === b.dataset.id); if (x?.popup) M.ext.popup(x.id, rectOf(b)); else M.ext.menu(rectOf(b)); }));
  setTimeout(sendLayout, 30);
  // Settings › Extensions
  const box = $('ext-list');
  if (!box) return;
  box.innerHTML = extList.length ? extList.map((x) => `
    <div class="ext-item${x.enabled ? '' : ' off'}" data-id="${escapeHtml(x.id)}">
      <span class="ext-ic">${x.icon ? `<img src="${escapeHtml(x.icon)}" alt="">` : escapeHtml(x.name[0] || '?')}</span>
      <div class="ext-main"><b>${escapeHtml(x.name)}</b> <small>${escapeHtml(x.version)}${x.source === 'folder' ? ' · from a folder' : ''}</small>
        <span class="hint">${escapeHtml(x.error ? '⚠️ ' + x.error : x.description || '')}</span></div>
      <div class="ext-acts">
        ${x.options && x.enabled ? '<button class="small" data-a="options">Options</button>' : ''}
        <button class="small" data-a="pin" title="Show its button in the toolbar">${x.pinned ? 'Unpin' : 'Pin'}</button>
        <button class="small danger" data-a="remove">Remove</button>
        <label class="row check ext-on" title="On or off"><input type="checkbox" data-a="enabled" ${x.enabled ? 'checked' : ''}></label>
      </div>
    </div>`).join('') : '<p class="hint">No extensions yet.</p>';
  box.querySelectorAll('.ext-item').forEach((row) => {
    const id = row.dataset.id, x = extList.find((e) => e.id === id);
    row.querySelector('[data-a=enabled]').onchange = (e) => M.ext.set(id, 'enabled', e.target.checked).then(renderExt);
    row.querySelector('[data-a=pin]').onclick = () => M.ext.set(id, 'pinned', !x.pinned).then(renderExt);
    row.querySelector('[data-a=options]')?.addEventListener('click', () => M.ext.set(id, 'options'));
    row.querySelector('[data-a=remove]').onclick = () => { if (confirmInline(row.querySelector('[data-a=remove]'))) M.ext.set(id, 'remove').then(renderExt); };
  });
}
// click once to arm, again to confirm (no pop-up dialogs)
function confirmInline(btn) {
  if (btn.dataset.armed) return true;
  btn.dataset.armed = '1'; const old = btn.textContent; btn.textContent = 'Sure?';
  setTimeout(() => { delete btn.dataset.armed; btn.textContent = old; }, 2500);
  return false;
}
async function installExtension(input, from) {
  const status = $('ext-status');
  status.textContent = 'Downloading from the Chrome Web Store…';
  if (from) { from.disabled = true; from.dataset.old = from.innerHTML; from.textContent = 'Adding…'; }
  try {
    const name = await M.ext.install(input);
    status.textContent = `✓ ${name} added.`;
    toast(`🧩 ${name} added to Fuzzy Atlas`);
    $('ext-link').value = '';
    return true;
  } catch (e) {
    const msg = String(e.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
    status.textContent = msg; toast(msg);
    return false;
  } finally { if (from) { from.disabled = false; from.innerHTML = from.dataset.old; } }
}
M.onEvent('ext-progress', (p) => { $('ext-status').textContent = p === 'installing' ? 'Installing…' : 'Downloading from the Chrome Web Store…'; });
M.onEvent('extensions', renderExt);
M.onEvent('open-settings', async (sec) => { await openSettings(); document.querySelector(`.mtab[data-sec="${sec}"]`)?.click(); });
$('ext-btn').onclick = () => M.ext.menu(rectOf($('ext-btn')));
$('store-add').onclick = () => { const id = storeDetailId(activeTab()?.url); if (id) installExtension(id, $('store-add')); };
$('ext-install').onclick = () => installExtension($('ext-link').value, $('ext-install'));
$('ext-link').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); $('ext-install').click(); } });
$('ext-store').onclick = () => { M.newTab('https://chromewebstore.google.com/category/extensions'); closeSettings(); };
$('ext-folder').onclick = async () => { try { const n = await M.ext.installFolder(); if (n) $('ext-status').textContent = `✓ ${n} added.`; } catch (e) { $('ext-status').textContent = String(e.message).replace(/^Error invoking remote method '[^']+': (Error: )?/, ''); } };
$('ext-update').onclick = async () => {
  $('ext-status').textContent = 'Checking for newer versions…';
  const r = await M.ext.updateAll().catch(() => []);
  const changed = r.filter((x) => !x.error && x.from !== x.to);
  $('ext-status').textContent = r.length ? (changed.length ? `Updated ${changed.map((x) => x.name).join(', ')}.` : 'Everything is up to date.') : 'Nothing to update.';
};
M.ext.list().then(renderExt).catch(() => {});


// ---------- address bar extras: private badge, zoom, reader, bookmark star ----------
function renderAddrActs(t) {
  const web = t && t.url !== NEWTAB && /^(https?|file|chrome-extension):/.test(t.url);
  $('priv-badge').classList.toggle('hidden', !t?.private);
  document.body.classList.toggle('in-private', !!t?.private);
  $('star-btn').classList.toggle('hidden', !web);
  $('star-btn').classList.toggle('on', !!t?.bookmarked);
  $('star-btn').title = t?.bookmarked ? 'Remove bookmark (Ctrl/Cmd+D)' : 'Bookmark this page (Ctrl/Cmd+D)';
  $('reader-btn').classList.toggle('hidden', !web || !/^https?:/.test(t.url));
  $('reader-btn').classList.toggle('on', !!t?.reader);
  const z = Math.round((t?.zoom || 1) * 100);
  $('zoom-pill').classList.toggle('hidden', !web || z === 100);
  $('zoom-pill').textContent = z + '%';
}
$('star-btn').onclick = () => M.cmd('bookmark');
$('reader-btn').onclick = () => M.cmd('reader');
$('zoom-pill').onclick = () => M.zoomReset();

// ---------- find on page (Ctrl/Cmd+F) ----------
let findTimer = null;
function openFind() {
  $('findbar').classList.remove('hidden');
  document.body.classList.add('finding');
  $('find-text').focus(); $('find-text').select();
  if ($('find-text').value) M.find($('find-text').value, true, false);
  setTimeout(sendLayout, 30);
}
function closeFind() {
  if ($('findbar').classList.contains('hidden')) return;
  $('findbar').classList.add('hidden');
  document.body.classList.remove('finding');
  $('find-count').textContent = '';
  M.findStop();
  setTimeout(sendLayout, 30);
}
$('find-text').addEventListener('input', () => {
  clearTimeout(findTimer);
  const v = $('find-text').value;
  if (!v) { M.findStop(); $('find-count').textContent = ''; return; }
  findTimer = setTimeout(() => M.find(v, true, false), 120);
});
$('findbar').onsubmit = (e) => { e.preventDefault(); };
$('find-text').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') { e.preventDefault(); if ($('find-text').value) M.find($('find-text').value, !e.shiftKey, true); }
  if (e.key === 'Escape') { e.preventDefault(); closeFind(); }
});
$('find-next').onclick = () => { if ($('find-text').value) M.find($('find-text').value, true, true); };
$('find-prev').onclick = () => { if ($('find-text').value) M.find($('find-text').value, false, true); };
$('find-close').onclick = closeFind;
M.onEvent('find-open', openFind);
M.onEvent('find-step', (d) => { if ($('findbar').classList.contains('hidden')) return openFind(); if ($('find-text').value) M.find($('find-text').value, d > 0, true); });
M.onEvent('find-result', (r) => {
  $('find-count').textContent = r.matches ? `${r.active}/${r.matches}` : ($('find-text').value ? 'No matches' : '');
  $('findbar').classList.toggle('none', !r.matches && !!$('find-text').value);
});

$('newtab-btn').addEventListener('contextmenu', (e) => { e.preventDefault(); M.newPrivateTab(); });

// ---------- Library: history, bookmarks, memory ----------
let libPage = 'history', libData = [];
const favFor = (u) => { const h = hostOf(u); return h ? `https://www.google.com/s2/favicons?sz=32&domain=${encodeURIComponent(h)}` : ''; };
const mb = (b) => (b >= 1073741824 ? (b / 1073741824).toFixed(1) + ' GB' : Math.round(b / 1048576) + ' MB');
async function openLibrary(page = 'history') {
  const shot = await M.pageSnapshot().catch(() => null);
  if (shot) $('content').style.backgroundImage = `url(${shot})`;
  M.overlay(true);
  $('library').classList.remove('hidden');
  showLibPage(page);
}
function closeLibrary() {
  if ($('library').classList.contains('hidden')) return;
  $('library').classList.add('hidden');
  $('content').style.backgroundImage = '';
  M.overlay(false);
}
async function showLibPage(page) {
  libPage = page;
  document.querySelectorAll('.lib-tab').forEach((b) => b.classList.toggle('on', b.dataset.lib === page));
  const tab = document.querySelector(`.lib-tab[data-lib="${page}"]`);
  $('lib-title').textContent = tab.lastChild.textContent.trim();
  $('lib-sub').textContent = tab.dataset.sub;
  document.querySelectorAll('.lib-hist-only').forEach((x) => x.classList.toggle('hidden', page !== 'history'));
  $('lib-free').classList.toggle('hidden', page !== 'memory');
  $('lib-search').classList.toggle('hidden', page === 'memory');
  $('lib-search').value = '';
  libData = page === 'history' ? await M.historyAll() : page === 'bookmarks' ? await M.bookmarks.list() : [];
  renderLib();
  if (page !== 'memory') $('lib-search').focus();
}
function dayLabel(t) {
  const d = new Date(t), now = new Date();
  const days = Math.floor((new Date(now.toDateString()) - new Date(d.toDateString())) / 86400000);
  return days === 0 ? 'Today' : days === 1 ? 'Yesterday' : d.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' });
}
async function renderLib() {
  const body = $('lib-body');
  if (libPage === 'memory') {
    const m = await M.memStats();
    const max = Math.max(1, ...m.perTab.map((x) => x.bytes));
    body.innerHTML = `<div class="set-group"><div class="mem-total"><b>${mb(m.total)}</b><span>used by Fuzzy Atlas right now${m.sleeping ? ` · ${m.sleeping} tab${m.sleeping > 1 ? 's' : ''} sleeping` : ''}</span></div>
      <p class="hint">Tabs you haven't looked at for a while go to sleep by themselves (Settings › Tools). “Free up memory” puts every tab you aren't using to sleep now; they wake up when you click them.</p></div>
      <div class="set-group">${m.perTab.length ? m.perTab.map((x) => `<div class="mem-row"><span class="mem-name">${escapeHtml(x.title)}</span><span class="mem-bar"><i style="width:${Math.round((x.bytes / max) * 100)}%"></i></span><span class="mem-val">${x.bytes ? mb(x.bytes) : '—'}</span></div>`).join('') : '<p class="hint">No open pages.</p>'}</div>`;
    return;
  }
  const q = $('lib-search').value.trim().toLowerCase();
  const rows = libData.filter((x) => !q || x.url.toLowerCase().includes(q) || (x.title || '').toLowerCase().includes(q)).slice(0, 400);
  if (!rows.length) { body.innerHTML = `<p class="lib-empty">${q ? 'Nothing matches.' : libPage === 'history' ? 'No history yet.' : 'No bookmarks yet. Press the ☆ in the address bar to add one.'}</p>`; return; }
  let html = '', lastDay = '';
  for (const x of rows) {
    if (libPage === 'history') { const d = dayLabel(x.time); if (d !== lastDay) { html += `<div class="lib-day">${escapeHtml(d)}</div>`; lastDay = d; } }
    const time = libPage === 'history' ? new Date(x.time).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' }) : '';
    html += `<div class="lib-row" data-u="${escapeHtml(x.url)}">
      ${time ? `<span class="lib-time">${time}</span>` : ''}<img src="${escapeHtml(x.favicon || favFor(x.url))}" alt="">
      <span class="lib-text"><b>${escapeHtml(x.title || x.url)}</b><small>${escapeHtml(x.url.replace(/^https?:\/\/(www\.)?/, ''))}</small></span>
      ${libPage === 'bookmarks' ? '<button class="lib-x" data-a="rename" title="Rename">✎</button>' : ''}
      <button class="lib-x" data-a="remove" title="Remove">✕</button></div>`;
  }
  body.innerHTML = `<div class="set-group lib-list">${html}</div>`;
  body.querySelectorAll('.lib-row').forEach((row) => {
    const u = row.dataset.u;
    row.onclick = async (e) => {
      const a = e.target.closest('[data-a]')?.dataset.a;
      if (a === 'remove') { libData = libPage === 'history' ? await M.historyRemove(u) : await M.bookmarks.remove(u); renderLib(); return; }
      if (a === 'rename') {
        const b = row.querySelector('b'); const old = b.textContent;
        const inp = document.createElement('input'); inp.value = old; inp.className = 'lib-rename'; b.replaceWith(inp); inp.focus(); inp.select();
        const done = async (save) => { if (save && inp.value.trim()) libData = await M.bookmarks.rename(u, inp.value.trim()); renderLib(); };
        inp.onkeydown = (ev) => { ev.stopPropagation(); if (ev.key === 'Enter') done(true); if (ev.key === 'Escape') done(false); };
        inp.onblur = () => done(true); inp.onclick = (ev) => ev.stopPropagation();
        return;
      }
      closeLibrary();
      M.newTab(u);
    };
  });
}
document.querySelectorAll('.lib-tab').forEach((b) => (b.onclick = () => showLibPage(b.dataset.lib)));
$('lib-search').addEventListener('input', renderLib);
$('lib-close').onclick = closeLibrary;
$('library').addEventListener('mousedown', (e) => { if (e.target === $('library')) closeLibrary(); });
$('lib-clear').onclick = async () => {
  if (!confirmInline($('lib-clear'))) return;
  libData = await M.historyClearSince(Number($('lib-clear-range').value));
  renderLib(); toast('History cleared');
};
$('lib-free').onclick = async () => { const n = await M.memFree(); toast(n ? `Put ${n} tab${n > 1 ? 's' : ''} to sleep` : 'Nothing to free: every tab is in use'); renderLib(); };
M.onEvent('open-library', (p) => openLibrary(p));
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('library').classList.contains('hidden')) closeLibrary(); });

// ---------- Ctrl/Cmd+K: search open tabs, bookmarks, history and commands ----------
const COMMANDS = [
  ['New tab', 'new-tab', '➕'], ['New private tab', 'private-tab', '🕶'], ['Reopen closed tab', 'reopen-tab', '↩'],
  ['Reader mode', 'reader', '📖'], ['Bookmark this page', 'bookmark', '⭐'], ['Find on page', 'find', '🔍'],
  ['Take a screenshot', 'screenshot', '📸'], ['Pop out video', 'pip', '🖼'], ['Translate page', 'translate', '文'],
  ['Sort tabs with AI', 'organize-tabs', '✨'], ['Show history', 'history', '🕘'], ['Show bookmarks', 'bookmarks', '⭐'],
  ['Memory used by tabs', 'memory', '🧠'], ['Print', 'print', '🖨'], ['Zoom in', 'zoom-in', '＋'], ['Zoom out', 'zoom-out', '－'],
  ['Actual size', 'zoom-reset', '⊙'], ['Mute this tab', 'mute-tab', '🔇'], ['Full screen', 'fullscreen', '⛶'],
  ['Settings', 'settings', '⚙️'], ['Extensions', 'extensions', '🧩'], ['AI sidebar', 'toggle-sidebar', '🌐'],
];
let pal = { items: [], sel: 0, open: false };
async function openPalette() {
  if (pal.open) return;
  pal.open = true;
  const shot = await M.pageSnapshot().catch(() => null);
  if (shot && pal.open) $('content').style.backgroundImage = `url(${shot})`;
  M.overlay(true);
  $('palette').classList.remove('hidden');
  $('pal-input').value = '';
  $('pal-input').focus();
  palSearch();
}
function closePalette() {
  if (!pal.open) return;
  pal.open = false;
  $('palette').classList.add('hidden');
  $('content').style.backgroundImage = '';
  M.overlay(false);
}
async function palSearch() {
  const q = $('pal-input').value.trim().toLowerCase();
  const [tabsFound, marks, hist] = await Promise.all([M.searchTabs(q), M.bookmarks.list(), q ? M.historySearch(q, 5) : Promise.resolve([])]);
  const items = [];
  for (const t of tabsFound.slice(0, q ? 6 : 8)) items.push({ kind: 'tab', id: t.id, title: t.title, sub: t.url.replace(/^https?:\/\/(www\.)?/, ''), icon: t.favicon || favFor(t.url), tag: 'Switch to tab' });
  for (const c of COMMANDS.filter((c) => !q || c[0].toLowerCase().includes(q)).slice(0, q ? 5 : 6)) items.push({ kind: 'cmd', cmd: c[1], title: c[0], emoji: c[2], tag: 'Command' });
  for (const b of marks.filter((b) => q && (b.url.toLowerCase().includes(q) || (b.title || '').toLowerCase().includes(q))).slice(0, 4)) items.push({ kind: 'url', url: b.url, title: b.title, sub: b.url.replace(/^https?:\/\/(www\.)?/, ''), icon: b.favicon || favFor(b.url), tag: 'Bookmark' });
  for (const h of (hist || []).slice(0, 4)) if (!items.some((x) => x.url === h.url)) items.push({ kind: 'url', url: h.url, title: h.title || h.url, sub: h.url.replace(/^https?:\/\/(www\.)?/, ''), icon: favFor(h.url), tag: 'History' });
  if (q) items.push({ kind: 'go', text: $('pal-input').value.trim(), title: `Search or go to “${$('pal-input').value.trim()}”`, emoji: '↗', tag: 'Enter' });
  pal.items = items; pal.sel = 0;
  palRender();
}
function palRender() {
  $('pal-list').innerHTML = pal.items.length ? pal.items.map((it, i) => `<div class="pal-item${i === pal.sel ? ' sel' : ''}" data-i="${i}">
    <span class="pal-ic">${it.emoji ? escapeHtml(it.emoji) : `<img src="${escapeHtml(it.icon || '')}" alt="">`}</span>
    <span class="pal-text"><b>${escapeHtml(it.title || '')}</b>${it.sub ? `<small>${escapeHtml(it.sub)}</small>` : ''}</span>
    <span class="pal-tag">${escapeHtml(it.tag)}</span></div>`).join('') : '<p class="lib-empty">Nothing found.</p>';
  $('pal-list').querySelectorAll('.pal-item').forEach((el) => { el.onmouseenter = () => { pal.sel = Number(el.dataset.i); markPal(); }; el.onclick = () => palRun(pal.items[Number(el.dataset.i)]); });
  markPal();
}
function markPal() { $('pal-list').querySelectorAll('.pal-item').forEach((el, i) => el.classList.toggle('sel', i === pal.sel)); $('pal-list').querySelector('.sel')?.scrollIntoView({ block: 'nearest' }); }
function palRun(it) {
  if (!it) return;
  closePalette();
  if (it.kind === 'tab') M.activateTab(it.id);
  else if (it.kind === 'url') M.newTab(it.url);
  else if (it.kind === 'go') M.newTab(it.text);
  else if (it.cmd === 'memory') openLibrary('memory');
  else if (it.cmd === 'extensions') M.ext.menu(rectOf($('ext-btn')));
  else M.cmd(it.cmd);
}
let palTimer;
$('pal-input').addEventListener('input', () => { clearTimeout(palTimer); palTimer = setTimeout(palSearch, 60); });
$('pal-input').addEventListener('keydown', (e) => {
  if (e.key === 'ArrowDown') { e.preventDefault(); pal.sel = Math.min(pal.items.length - 1, pal.sel + 1); markPal(); }
  else if (e.key === 'ArrowUp') { e.preventDefault(); pal.sel = Math.max(0, pal.sel - 1); markPal(); }
  else if (e.key === 'Enter') { e.preventDefault(); palRun(pal.items[pal.sel]); }
  else if (e.key === 'Escape') { e.preventDefault(); closePalette(); }
});
$('palette').addEventListener('mousedown', (e) => { if (e.target === $('palette')) closePalette(); });
M.onEvent('command-open', openPalette);
