// The Claude bridge: a small server only this computer can reach (127.0.0.1, secret token).
// The Fuzzy Atlas extension in the Claude app talks to it so Claude can use your browser when you ask.
const { app } = require('electron');
const http = require('http');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { S, settings, updateSettings, activeWindow } = require('./state');
const A = require('./automation');
const history = require('./history');
const bookmarks = require('./bookmarks');
const { toUrl, isNewTab, isWeb, isInternal, hostOf } = require('./urls');

let server = null;
let token = null;
let port = 0;
let blockedUntil = 0;
let queue = Promise.resolve();
const bridgeFile = () => path.join(app.getPath('userData'), 'claude-bridge.json');

// Where Claude's extension can find (and start) Fuzzy Atlas.
function launchPath() {
  if (!app.isPackaged) return null;
  if (process.platform === 'darwin') return path.resolve(process.execPath, '..', '..', '..');
  return process.execPath;
}

function writeFile() {
  const data = { port, token, pid: process.pid, launch: launchPath(), version: app.getVersion(), started: Date.now() };
  const f = bridgeFile();
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f + '.tmp', JSON.stringify(data), { mode: 0o600 });
  fs.renameSync(f + '.tmp', f);
  try { fs.chmodSync(f, 0o600); } catch {}
}

function start() {
  if (server || !settings().claudeEnabled) return;
  token = crypto.randomBytes(24).toString('hex');
  server = http.createServer(onRequest);
  server.on('error', (e) => { console.error('Claude bridge:', e.message); server = null; });
  server.listen(0, '127.0.0.1', () => { port = server.address().port; writeFile(); });
}

function stop() {
  if (!server) return;
  server.close();
  server = null;
  try {
    const d = JSON.parse(fs.readFileSync(bridgeFile(), 'utf8'));
    if (d.pid === process.pid) fs.writeFileSync(bridgeFile(), JSON.stringify({ ...d, port: 0, token: '', stopped: Date.now() }), { mode: 0o600 });
  } catch {}
}

function send(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body), 'Cache-Control': 'no-store' });
  res.end(body);
}

function authorized(req) {
  // Only local programs that know the secret: block web pages (they send Origin) and DNS-rebinding tricks (Host).
  if (req.headers.origin) return false;
  const host = String(req.headers.host || '');
  if (host !== `127.0.0.1:${port}` && host !== `localhost:${port}`) return false;
  const auth = String(req.headers.authorization || '');
  const given = Buffer.from(auth.replace(/^Bearer /, ''));
  const want = Buffer.from(token || '');
  return given.length === want.length && want.length > 0 && crypto.timingSafeEqual(given, want);
}

function onRequest(req, res) {
  if (!authorized(req)) return send(res, 403, { ok: false, error: 'forbidden' });
  if (req.method === 'GET' && req.url === '/v1/ping') { seen(); return send(res, 200, { ok: true, version: app.getVersion() }); }
  if (req.method !== 'POST' || req.url !== '/v1/call') return send(res, 404, { ok: false, error: 'not found' });
  let body = '';
  req.setEncoding('utf8');
  req.on('data', (c) => { body += c; if (body.length > 1e6) req.destroy(); });
  req.on('end', () => {
    let msg;
    try { msg = JSON.parse(body); } catch { return send(res, 400, { ok: false, error: 'bad json' }); }
    seen();
    const job = queue.then(() => runTool(msg.tool, msg.args || {}));
    queue = job.catch(() => {});
    job.then((r) => send(res, 200, { ok: true, ...r }), (e) => send(res, 200, { ok: true, isError: true, content: [{ type: 'text', text: String(e?.message || e) }] }));
  });
}

function seen() {
  if (!settings().claudeConnectedAt) {
    updateSettings({ claudeConnectedAt: Date.now() }, { trusted: true });
    for (const w of S.windows) w.send('toast', { text: 'Claude is connected. Ask Claude in the Claude app to use Fuzzy Atlas.' });
    require('./menus').refreshAppMenu();
  }
}

function stopClaude(win) {
  blockedUntil = Date.now() + 2 * 60 * 1000;
  for (const w of S.windows) w.setClaude(null);
  (win || activeWindow())?.send('toast', { text: 'Stopped Claude. It can\'t use the browser for 2 minutes unless you allow it again in Settings.' });
}
function allowClaude() { blockedUntil = 0; }

function log(tool, summary, url) {
  const items = S.claudeLog.data.items;
  items.push({ time: Date.now(), tool, summary: String(summary).slice(0, 200), url: url || '' });
  if (items.length > 200) items.splice(0, items.length - 200);
  S.claudeLog.save();
  S.bus.emit('claude-log');
}

// ---------------- the tools ----------------
const text = (t) => ({ content: [{ type: 'text', text: t }] });
const fail = (t) => ({ isError: true, content: [{ type: 'text', text: t }] });

function normalWindows() { return [...S.windows].filter((w) => !w.isPrivate && !w.closed); }
function targetWindow() {
  let w = activeWindow({ allowPrivate: false });
  if (!w) w = new (require('./window').AtlasWindow)();
  if (w.win.isMinimized()) w.win.restore();
  if (!w.win.isVisible()) w.win.showInactive();
  return w;
}
function findTab(id) {
  for (const w of normalWindows()) { const t = w.tab(Number(id)); if (t) return { win: w, tab: t }; }
  return null;
}
// The tab to work in: the one asked for, or the front tab of the front window. Brings it to the front of its window.
async function useTab(args, what) {
  let found = args.tab_id != null ? findTab(args.tab_id) : null;
  if (args.tab_id != null && !found) throw new Error(`There's no tab ${args.tab_id}. Call list_tabs to see the open tabs.`);
  if (!found) { const w = targetWindow(); found = { win: w, tab: w.active() }; }
  const { win, tab } = found;
  if (win.activeId !== tab.id) win.activate(tab.id, { focus: false });
  if (!tab.wc) tab.ensure();
  if (!tab.wc) throw new Error('That tab isn\'t ready.');
  win.setClaude(tab.id, what);
  if (tab.wc.isLoading()) await A.settle(tab.wc, { max: 8000 });
  return { win, tab, wc: tab.wc };
}

const pageLine = (wc, tab) => `“${wc.getTitle() || tab.title || 'Untitled'}” — ${wc.getURL()}`;

function formatElements(els) {
  return els.map((e) => {
    let s = `[${e.ref}] ${e.role}`;
    if (e.name) s += ` "${e.name}"`;
    if (e.href && e.role === 'link') s += ` → ${e.href}`;
    if (e.secret) s += ' (password/payment field: the user must fill it)';
    else if (e.value !== undefined && e.value !== '') s += ` value="${e.value}"`;
    if (e.placeholder) s += ` placeholder="${e.placeholder}"`;
    if (e.options) s += ` options=[${e.options.join(' | ')}]`;
    if (e.checked !== undefined) s += e.checked ? ' (checked)' : ' (not checked)';
    if (e.expanded !== undefined) s += e.expanded ? ' (expanded)' : ' (collapsed)';
    if (e.disabled) s += ' (disabled)';
    if (!e.inView) s += ' (off screen)';
    return s;
  }).join('\n');
}

function internalGuard(tab) {
  if (isInternal(tab.url) && !isNewTab(tab.url)) throw new Error('That tab is one of Fuzzy Atlas\'s own pages (settings, history...). Claude can\'t use those; open a website instead.');
}

const TOOLS = {
  async list_tabs() {
    const wins = normalWindows();
    if (!wins.length) return text('No browser windows are open. Use open_url to open one.');
    const front = activeWindow({ allowPrivate: false });
    const lines = [];
    wins.forEach((w, i) => {
      lines.push(`Window ${i + 1}${w === front ? ' (front)' : ''}:`);
      for (const t of w.tabs) lines.push(`  [tab ${t.id}]${t.id === w.activeId ? ' (active)' : ''}${t.pinned ? ' (pinned)' : ''}${t.audible ? ' (playing sound)' : ''} ${isNewTab(t.url) ? 'New Tab' : `“${t.title || 'Untitled'}” — ${t.url}`}`);
    });
    const priv = [...S.windows].filter((w) => w.isPrivate && !w.closed).length;
    if (priv) lines.push(`(${priv} private window${priv > 1 ? 's are' : ' is'} open; Claude can't see or use private windows.)`);
    return text(lines.join('\n'));
  },

  async open_url({ url, new_tab = true }) {
    const target = toUrl(String(url || ''), settings());
    if (!target) throw new Error('Give a web address or something to search for.');
    if (/^(file|javascript|data|atlas|view-source):/i.test(target) && !isNewTab(target)) throw new Error('Claude can only open websites.');
    const win = targetWindow();
    let tab;
    if (new_tab || !win.active()) tab = win.newTab(target, { active: true, focus: false });
    else { tab = win.active(); tab.load(target); }
    win.setClaude(tab.id, `Opening ${hostOf(target) || target}`);
    await A.settle(tab.wc, { max: 15000, quiet: 500 });
    log('open_url', target, target);
    return text(`Opened [tab ${tab.id}] ${pageLine(tab.wc, tab)}\nCall read_page to see what's on it.`);
  },

  async switch_tab({ tab_id }) {
    const f = findTab(tab_id);
    if (!f) throw new Error(`There's no tab ${tab_id}.`);
    f.win.activate(f.tab.id, { focus: false });
    if (!f.tab.wc) f.tab.ensure();
    f.win.setClaude(f.tab.id, 'Switched here');
    return text(`Now on [tab ${f.tab.id}] “${f.tab.title}” — ${f.tab.url}`);
  },

  async close_tab({ tab_id }) {
    const f = findTab(tab_id);
    if (!f) throw new Error(`There's no tab ${tab_id}.`);
    const t = `“${f.tab.title}”`;
    f.win.closeTab(f.tab.id);
    log('close_tab', t, f.tab.url);
    return text(`Closed tab ${tab_id} ${t}.`);
  },

  async read_page(args) {
    const { tab, wc } = await useTab(args, 'Reading the page');
    if (isNewTab(tab.url)) return text(`[tab ${tab.id}] is a new tab page (empty). Use open_url to go somewhere.`);
    internalGuard(tab);
    const snap = await A.call(wc, 'snapshot', { offset: Number(args.offset) || 0, maxText: 9000, limit: 160 });
    const parts = [`[tab ${tab.id}] “${snap.title}” — ${snap.url}`, `Scrolled ${snap.scroll.pct}% (page is ${Math.max(1, Math.round(snap.scroll.height / Math.max(1, snap.scroll.view) * 10) / 10)} screens tall)`];
    if (snap.focused) parts.push(`Keyboard focus: "${snap.focused}"`);
    if (!args.offset) parts.push('', 'Interactive elements (refs work with click / type / select_option):', snap.elements.length ? formatElements(snap.elements) : '(none found; try screenshot)');
    parts.push('', `Page text${snap.offset ? ` (from character ${snap.offset})` : ''}:`, snap.text || '(no text)');
    if (snap.offset + snap.text.length < snap.textTotal) parts.push('', `[Text continues: call read_page with offset=${snap.offset + snap.text.length} for more]`);
    log('read_page', snap.title, snap.url);
    return text(parts.join('\n'));
  },

  async find({ query, tab_id }) {
    const { tab, wc } = await useTab({ tab_id }, `Looking for “${String(query).slice(0, 30)}”`);
    internalGuard(tab);
    const r = await A.call(wc, 'find', String(query || ''), 25);
    const out = [`Matches for “${query}” on ${pageLine(wc, tab)}:`];
    out.push(r.elements.length ? formatElements(r.elements) : 'No matching buttons, links or fields.');
    if (r.lines.length) out.push('', 'Matching text:', ...r.lines.map((l) => '- ' + l));
    return text(out.join('\n'));
  },

  async click({ ref, text: label, x, y, tab_id, new_tab = false }) {
    const { win, tab, wc } = await useTab({ tab_id }, 'Clicking');
    internalGuard(tab);
    let target = null;
    if (!ref && label) {
      const r = await A.call(wc, 'find', String(label), 5);
      const exact = r.elements.find((e) => e.name.toLowerCase() === String(label).toLowerCase()) || r.elements[0];
      if (!exact) throw new Error(`Couldn't find anything called “${label}”. Call read_page or find to get a ref.`);
      ref = exact.ref;
    }
    if (ref) {
      target = await A.call(wc, 'position', String(ref));
      if (target.error === 'gone') throw new Error(`Ref ${ref} isn't on the page anymore (the page changed). Call read_page again for fresh refs.`);
      if (target.error === 'hidden') throw new Error(`[${ref}] "${target.name}" is hidden right now. It may be in a closed menu; open the menu first.`);
      await A.sleep(60);
    } else if (Number.isFinite(x) && Number.isFinite(y)) {
      target = { x, y, role: 'point', name: `${x},${y}` };
    } else throw new Error('Say what to click: a ref from read_page (like "e12"), some text, or x/y from a screenshot.');
    win.setClaude(tab.id, `Clicking “${(target.name || '').slice(0, 40)}”`);
    const before = { url: wc.getURL(), tabs: win.tabs.length };
    const mods = new_tab ? [process.platform === 'darwin' ? 'meta' : 'control'] : [];
    await A.clickAt(wc, target.x, target.y, { modifiers: mods });
    await A.settle(wc, { max: 9000 });
    const lines = [`Clicked ${ref ? `[${ref}] ` : ''}${target.role} "${target.name}"${target.covered ? ` (note: it looked covered by ${target.covered})` : ''}.`];
    if (win.tabs.length > before.tabs) {
      const nt = win.tabs.filter((t) => t.id !== tab.id).sort((a, b) => b.id - a.id)[0];
      lines.push(`It opened a new tab: [tab ${nt.id}] ${nt.url}`);
    }
    lines.push(wc.getURL() !== before.url ? `The page changed to ${pageLine(wc, tab)}` : `Still on ${pageLine(wc, tab)}`);
    lines.push('Call read_page to see the result.');
    log('click', target.name, wc.getURL());
    return text(lines.join('\n'));
  },

  async type({ ref, text: value, clear = true, submit = false, tab_id }) {
    const { win, tab, wc } = await useTab({ tab_id }, 'Typing');
    internalGuard(tab);
    if (!ref) throw new Error('Give the ref of the field to type in (from read_page or find).');
    const f = await A.call(wc, 'focusForTyping', String(ref), !!clear);
    if (f.error === 'gone') throw new Error(`Ref ${ref} isn't on the page anymore. Call read_page again.`);
    if (f.error === 'secret') throw new Error('That is a password or payment field. Ask the user to type it themselves; Claude never enters passwords or card details.');
    if (f.error === 'not-editable') throw new Error(`[${ref}] ${f.role} "${f.name}" isn't a text field. Click it instead, or pick a textbox ref.`);
    win.setClaude(tab.id, `Typing in “${(f.name || 'a field').slice(0, 40)}”`);
    wc.focus();
    if (clear && f.hasValue) { wc.sendInputEvent({ type: 'keyDown', keyCode: 'Backspace' }); wc.sendInputEvent({ type: 'keyUp', keyCode: 'Backspace' }); await A.sleep(30); }
    if (value) wc.insertText(String(value));
    await A.sleep(120);
    const now = await A.call(wc, 'valueOf', String(ref));
    if (submit) { await A.pressKey(wc, 'Enter'); await A.settle(wc, { max: 9000 }); }
    log('type', `${f.name}: ${String(value).slice(0, 60)}`, wc.getURL());
    return text(`Typed into [${ref}] ${f.role} "${f.name}". It now says: "${now ?? ''}"${submit ? `\nPressed Enter. Now on ${pageLine(wc, tab)}` : ''}`);
  },

  async press_key({ key, tab_id }) {
    const { win, tab, wc } = await useTab({ tab_id }, `Pressing ${key}`);
    internalGuard(tab);
    const before = wc.getURL();
    wc.focus();
    await A.pressKey(wc, String(key || 'Enter'));
    await A.settle(wc, { max: 6000 });
    win.setClaude(tab.id, `Pressed ${key}`);
    return text(`Pressed ${key}. ${wc.getURL() !== before ? 'The page changed to ' : 'Now on '}${pageLine(wc, tab)}`);
  },

  async select_option({ ref, option, tab_id }) {
    const { win, tab, wc } = await useTab({ tab_id }, 'Choosing an option');
    internalGuard(tab);
    const r = await A.call(wc, 'choose', String(ref), String(option));
    if (r.error === 'not-select') throw new Error(`[${ref}] isn't a drop-down list. If it's a custom menu, click it and then click the option.`);
    if (r.error === 'no-option') throw new Error(`No option like “${option}”. Options: ${r.options.join(' | ')}`);
    win.setClaude(tab.id, `Chose “${r.chosen}”`);
    log('select_option', r.chosen, wc.getURL());
    return text(`Chose “${r.chosen}” in [${ref}].`);
  },

  async scroll({ direction = 'down', amount = 1, ref, tab_id }) {
    const { win, tab, wc } = await useTab({ tab_id }, 'Scrolling');
    internalGuard(tab);
    let info;
    if (ref || direction === 'top' || direction === 'bottom') info = await A.call(wc, 'scrollTo', direction, ref || null);
    else {
      const vp = await A.call(wc, 'viewport');
      const screens = Math.max(0.2, Math.min(10, Number(amount) || 1));
      await A.scrollWheel(wc, (direction === 'up' ? -1 : 1) * vp.h * 0.85 * screens);
      await A.sleep(250);
      info = await A.call(wc, 'scrollInfo');
    }
    if (info?.error) throw new Error(`Ref ${ref} isn't on the page anymore.`);
    win.setClaude(tab.id, 'Scrolling');
    return text(`Scrolled ${ref ? `to [${ref}]` : direction}. Now ${info.pct}% down the page.`);
  },

  async screenshot({ tab_id }) {
    const { tab, wc } = await useTab({ tab_id }, 'Looking at the page');
    let img = await wc.capturePage();
    const vp = await A.call(wc, 'viewport').catch(() => null);
    if (vp && vp.w > 0) img = img.resize({ width: Math.min(vp.w, 1400), quality: 'good' });
    else if (img.getSize().width > 1400) img = img.resize({ width: 1400, quality: 'good' });
    const { width, height } = img.getSize();
    const scale = vp ? Math.round((vp.w / width) * 100) / 100 : 1;
    log('screenshot', tab.title, tab.url);
    return { content: [
      { type: 'image', data: img.toJPEG(72).toString('base64'), mimeType: 'image/jpeg' },
      { type: 'text', text: `Screenshot of [tab ${tab.id}] ${pageLine(wc, tab)} (${width}×${height}${scale !== 1 ? `; page x/y = picture x/y × ${scale}` : '; picture x/y = page x/y for click'}).` },
    ] };
  },

  async navigate({ action = 'back', tab_id }) {
    const { win, tab, wc } = await useTab({ tab_id }, action === 'reload' ? 'Reloading' : action === 'forward' ? 'Going forward' : 'Going back');
    const nh = wc.navigationHistory;
    if (action === 'back') { if (!nh.canGoBack()) throw new Error('There\'s no page to go back to.'); nh.goBack(); }
    else if (action === 'forward') { if (!nh.canGoForward()) throw new Error('There\'s no page to go forward to.'); nh.goForward(); }
    else wc.reload();
    await A.settle(wc, { max: 12000 });
    return text(`Now on ${pageLine(wc, tab)}`);
  },

  async wait({ seconds = 2, for_text, tab_id }) {
    const { wc, tab } = await useTab({ tab_id }, 'Waiting');
    const limit = Math.min(20, Math.max(0.5, Number(seconds) || 2)) * 1000;
    const t0 = Date.now();
    if (for_text) {
      while (Date.now() - t0 < limit) {
        if (await A.call(wc, 'hasText', String(for_text)).catch(() => false)) return text(`“${for_text}” is on the page now. ${pageLine(wc, tab)}`);
        await A.sleep(400);
      }
      return text(`Waited ${Math.round(limit / 1000)}s; “${for_text}” didn't show up. ${pageLine(wc, tab)}`);
    }
    await A.sleep(limit);
    return text(`Waited ${Math.round(limit / 1000)}s. ${pageLine(wc, tab)}`);
  },

  async search_history({ query = '', limit = 20 }) {
    const items = history.visits({ query: String(query), limit: Math.min(50, Number(limit) || 20) });
    if (!items.length) return text(query ? `Nothing in the history matches “${query}”.` : 'The history is empty.');
    return text(items.map((v) => `${new Date(v.time).toLocaleString()} — “${v.title}” — ${v.url}`).join('\n'));
  },

  async search_bookmarks({ query = '' }) {
    const items = bookmarks.search(String(query), 30);
    if (!items.length) return text(`No bookmarks match “${query}”.`);
    return text(items.map((b) => `“${b.title}” — ${b.url}${b.folder ? ` (in ${b.folder})` : ''}`).join('\n'));
  },
};

async function runTool(name, args) {
  if (!settings().claudeEnabled) return fail('The user turned off Claude control in Fuzzy Atlas settings.');
  if (Date.now() < blockedUntil) return fail('The user pressed Stop in Fuzzy Atlas. Don\'t use the browser again unless they ask you to.');
  const fn = TOOLS[name];
  if (!fn) return fail(`Unknown tool ${name}.`);
  const timeout = new Promise((_, rej) => setTimeout(() => rej(new Error('That took too long (over 60 seconds).')), 60000));
  try { return await Promise.race([fn(args || {}), timeout]); }
  catch (e) { return fail(String(e?.message || e)); }
}

module.exports = { start, stop, stopClaude, allowClaude, runTool, TOOLS, bridgeFile, info: () => ({ running: !!server, port }) };
