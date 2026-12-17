// What Claude uses to see and work a page: read it (text + numbered buttons/links/fields), find things,
// click with a real mouse click, type like a keyboard, scroll, and take screenshots.
// Page scripts run in a private "isolated world", so the website's own code can't see or tamper with them.
const WORLD = 1717;

// Installed once per page; keeps element refs (e1, e2...) stable while the page stays the same.
const AGENT = String.raw`(() => {
  if (window.__fa) return true;
  const refs = new Map(), ids = new WeakMap();
  let next = 1;
  const INTERACTIVE = 'a[href],button,input:not([type=hidden]),textarea,select,summary,[role=button],[role=link],[role=checkbox],[role=radio],[role=tab],[role=menuitem],[role=menuitemcheckbox],[role=option],[role=switch],[role=combobox],[role=textbox],[role=searchbox],[role=slider],[role=treeitem],[contenteditable=""],[contenteditable=true],[onclick],[tabindex]:not([tabindex="-1"])';
  function* roots(doc, ox, oy, depth) {
    yield { root: doc, ox, oy };
    if (depth > 3) return;
    for (const f of doc.querySelectorAll('iframe,frame')) {
      let d = null; try { d = f.contentDocument; } catch {}
      if (!d || !d.documentElement) continue;
      const r = f.getBoundingClientRect();
      yield* roots(d, ox + r.left + f.clientLeft, oy + r.top + f.clientTop, depth + 1);
    }
  }
  function* all(root, budget) {
    const stack = [root];
    let n = 0;
    while (stack.length) {
      const r = stack.pop();
      const list = r.querySelectorAll('*');
      for (const el of list) {
        if (++n > budget) return;
        yield el;
        if (el.shadowRoot) stack.push(el.shadowRoot);
      }
    }
  }
  const visible = (el, r) => r.width > 1 && r.height > 1 && (!el.checkVisibility || el.checkVisibility({ opacityProperty: true, visibilityProperty: true }));
  const clean = (s, n = 90) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, n);
  function textOf(id, el) { const t = el.ownerDocument.getElementById(id); return t ? t.innerText || t.textContent : ''; }
  function nameOf(el) {
    const aria = el.getAttribute('aria-label');
    if (aria) return clean(aria);
    const lb = el.getAttribute('aria-labelledby');
    if (lb) { const t = lb.split(/\s+/).map((id) => textOf(id, el)).join(' '); if (clean(t)) return clean(t); }
    if (el.labels && el.labels.length) { const t = [...el.labels].map((l) => l.innerText).join(' '); if (clean(t)) return clean(t); }
    if (el.tagName === 'IMG') return clean(el.alt);
    if (el.tagName === 'INPUT' && /^(submit|button|reset)$/i.test(el.type)) return clean(el.value);
    const inner = clean(el.innerText || el.textContent, 90);
    if (inner) return inner;
    const img = el.querySelector && el.querySelector('img[alt],svg[aria-label]');
    if (img) return clean(img.getAttribute('alt') || img.getAttribute('aria-label'));
    return clean(el.getAttribute('placeholder') || el.getAttribute('title') || el.getAttribute('name') || el.id);
  }
  function roleOf(el) {
    const r = el.getAttribute('role');
    if (r) return r;
    const t = el.tagName;
    if (t === 'A') return 'link';
    if (t === 'BUTTON' || t === 'SUMMARY') return 'button';
    if (t === 'SELECT') return 'select';
    if (t === 'TEXTAREA') return 'textbox';
    if (t === 'INPUT') {
      const ty = (el.type || 'text').toLowerCase();
      if (['button', 'submit', 'reset', 'image'].includes(ty)) return 'button';
      if (ty === 'checkbox' || ty === 'radio') return ty;
      if (ty === 'range') return 'slider';
      if (ty === 'search') return 'searchbox';
      return 'textbox';
    }
    if (el.isContentEditable) return 'textbox';
    return 'clickable';
  }
  const refOf = (el) => { let id = ids.get(el); if (!id) { id = 'e' + next++; ids.set(el, id); } refs.set(id, el); return id; };
  function isSecret(el) {
    const ty = (el.type || '').toLowerCase(), ac = (el.getAttribute('autocomplete') || '').toLowerCase();
    return ty === 'password' || /password|cc-number|cc-csc|cc-exp|one-time-code/.test(ac);
  }
  function describe(el, r, ox, oy) {
    const role = roleOf(el);
    const d = { ref: refOf(el), role, name: nameOf(el) };
    if (role === 'link') { try { d.href = new URL(el.getAttribute('href'), el.baseURI).href.slice(0, 160); } catch {} }
    if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') {
      d.type = (el.type || 'text').toLowerCase();
      if (isSecret(el)) d.secret = true; else if (!/checkbox|radio/.test(d.type)) d.value = clean(el.value, 80);
      if (el.placeholder && el.placeholder !== d.name) d.placeholder = clean(el.placeholder, 60);
    }
    if (el.tagName === 'SELECT') { d.value = clean(el.selectedOptions[0]?.text, 60); d.options = [...el.options].slice(0, 25).map((o) => clean(o.text, 40)); }
    if (el.isContentEditable && !el.tagName.match(/INPUT|TEXTAREA/)) d.value = clean(el.innerText, 80);
    if ('checked' in el && /checkbox|radio/.test(el.type)) d.checked = el.checked;
    const ac = el.getAttribute('aria-checked'); if (ac) d.checked = ac === 'true';
    const ae = el.getAttribute('aria-expanded'); if (ae) d.expanded = ae === 'true';
    if (el.disabled || el.getAttribute('aria-disabled') === 'true') d.disabled = true;
    d.x = Math.round(r.left + ox + r.width / 2); d.y = Math.round(r.top + oy + r.height / 2);
    d.inView = r.bottom + oy > 0 && r.top + oy < innerHeight && r.right + ox > 0 && r.left + ox < innerWidth;
    return d;
  }
  function elements(limit) {
    const out = [], seen = new Set();
    for (const { root, ox, oy } of roots(document, 0, 0, 0)) {
      for (const el of all(root, 20000)) {
        if (!el.matches || !el.matches(INTERACTIVE)) continue;
        // skip elements nested inside another link/button we already list (keeps the list short)
        if (el.parentElement && el.parentElement.closest && el.parentElement.closest('a[href],button') && !/INPUT|TEXTAREA|SELECT/.test(el.tagName)) continue;
        const r = el.getBoundingClientRect();
        if (!visible(el, r) || seen.has(el)) continue;
        seen.add(el);
        out.push(describe(el, r, ox, oy));
        if (out.length >= limit * 3) break;
      }
    }
    out.sort((a, b) => (b.inView - a.inView));
    return out.slice(0, limit).sort((a, b) => (a.y - b.y) || (a.x - b.x));
  }
  function find(el0) { return refs.get(el0) || null; }
  function position(ref) {
    const el = find(ref);
    if (!el || !el.isConnected) return { error: 'gone' };
    el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
    let ox = 0, oy = 0, w = el.ownerDocument.defaultView;
    while (w && w !== window && w.frameElement) { const fr = w.frameElement.getBoundingClientRect(); ox += fr.left; oy += fr.top; w = w.parent; }
    const r = el.getBoundingClientRect();
    if (!visible(el, r)) return { error: 'hidden', name: nameOf(el) };
    const pts = [[0.5, 0.5], [0.25, 0.5], [0.75, 0.5], [0.5, 0.25], [0.5, 0.75]];
    let pick = null, blocker = null;
    for (const [fx, fy] of pts) {
      const x = r.left + r.width * fx, y = r.top + r.height * fy;
      const hit = el.ownerDocument.elementFromPoint(x, y);
      if (hit && (hit === el || el.contains(hit) || hit.contains(el) || (hit.getRootNode && hit.getRootNode().host && el.contains(hit.getRootNode().host)))) { pick = { x: x + ox, y: y + oy }; break; }
      if (!blocker && hit) blocker = hit;
    }
    const d = describe(el, r, ox, oy);
    if (!pick) return { ...d, x: Math.round(r.left + ox + r.width / 2), y: Math.round(r.top + oy + r.height / 2), covered: blocker ? clean(roleOf(blocker) + ' "' + nameOf(blocker) + '"', 80) : 'something' };
    return { ...d, x: Math.round(pick.x), y: Math.round(pick.y) };
  }
  window.__fa = {
    snapshot(opts) {
      const els = elements(opts.limit || 180);
      const raw = (document.body ? document.body.innerText : '') || '';
      const text = raw.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
      const off = Math.max(0, opts.offset || 0), max = opts.maxText || 9000;
      const h = Math.max(document.documentElement.scrollHeight, document.body ? document.body.scrollHeight : 0);
      return { title: document.title, url: location.href, elements: els, text: text.slice(off, off + max), textTotal: text.length, offset: off,
        scroll: { y: Math.round(scrollY), height: h, view: innerHeight, pct: h > innerHeight ? Math.round(scrollY / (h - innerHeight) * 100) : 100 },
        focused: document.activeElement && document.activeElement !== document.body ? nameOf(document.activeElement) : '' };
    },
    find(q, limit) {
      const words = String(q).toLowerCase().split(/\s+/).filter(Boolean);
      const hit = (s) => { const l = String(s || '').toLowerCase(); return words.every((w) => l.includes(w)); };
      const els = elements(1500).filter((e) => hit([e.name, e.placeholder, e.href, e.value].join(' '))).slice(0, limit || 20);
      const raw = (document.body ? document.body.innerText : '') || '';
      const lines = raw.split(/\n+/).map((l) => l.trim()).filter((l) => l && hit(l)).slice(0, 12).map((l) => l.slice(0, 240));
      return { elements: els, lines };
    },
    position,
    focusForTyping(ref, clear) {
      const el = find(ref);
      if (!el || !el.isConnected) return { error: 'gone' };
      if (isSecret(el)) return { error: 'secret' };
      el.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
      el.focus();
      const editable = el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable;
      if (!editable) return { error: 'not-editable', role: roleOf(el), name: nameOf(el) };
      if (clear) {
        if (el.select) { try { el.select(); } catch { el.setSelectionRange && el.setSelectionRange(0, el.value.length); } }
        else { const s = el.ownerDocument.getSelection(); const rg = el.ownerDocument.createRange(); rg.selectNodeContents(el); s.removeAllRanges(); s.addRange(rg); }
      } else if (el.setSelectionRange && typeof el.value === 'string') { try { el.setSelectionRange(el.value.length, el.value.length); } catch {} }
      return { ok: true, role: roleOf(el), name: nameOf(el), hasValue: !!(el.value || el.innerText) };
    },
    valueOf(ref) { const el = find(ref); if (!el) return null; return clean(el.value != null ? el.value : el.innerText, 200); },
    choose(ref, want) {
      const el = find(ref);
      if (!el || el.tagName !== 'SELECT') return { error: 'not-select' };
      const w = String(want).toLowerCase().trim();
      const opt = [...el.options].find((o) => o.value.toLowerCase() === w || o.text.toLowerCase().trim() === w) || [...el.options].find((o) => o.text.toLowerCase().includes(w));
      if (!opt) return { error: 'no-option', options: [...el.options].slice(0, 30).map((o) => o.text.trim()) };
      el.value = opt.value;
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      return { ok: true, chosen: opt.text.trim() };
    },
    scrollTo(where, ref) {
      if (ref) { const el = find(ref); if (!el) return { error: 'gone' }; el.scrollIntoView({ block: 'center', behavior: 'instant' }); }
      else if (where === 'top') scrollTo({ top: 0, behavior: 'instant' });
      else if (where === 'bottom') scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' });
      const h = document.documentElement.scrollHeight;
      return { y: Math.round(scrollY), pct: h > innerHeight ? Math.round(scrollY / (h - innerHeight) * 100) : 100 };
    },
    scrollInfo() { const h = document.documentElement.scrollHeight; return { y: Math.round(scrollY), pct: h > innerHeight ? Math.round(scrollY / (h - innerHeight) * 100) : 100, w: innerWidth, h: innerHeight }; },
    hasText(t) { return ((document.body && document.body.innerText) || '').toLowerCase().includes(String(t).toLowerCase()); },
    viewport() { return { w: innerWidth, h: innerHeight }; },
  };
  return true;
})()`;

async function inPage(wc, expr) {
  await wc.executeJavaScriptInIsolatedWorld(WORLD, [{ code: AGENT }]);
  return wc.executeJavaScriptInIsolatedWorld(WORLD, [{ code: expr }]);
}
const call = (wc, method, ...args) => inPage(wc, `window.__fa.${method}(${args.map((a) => JSON.stringify(a ?? null)).join(',')})`);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Wait until the page stops loading (or a time limit).
async function settle(wc, { max = 10000, quiet = 350 } = {}) {
  const t0 = Date.now();
  await sleep(120);
  while (Date.now() - t0 < max) {
    if (wc.isDestroyed()) return;
    if (!wc.isLoading()) { await sleep(quiet); if (!wc.isLoading()) return; }
    await sleep(150);
  }
}

// Real mouse click at page coordinates (CSS pixels), so the site sees a genuine click.
async function clickAt(wc, x, y, { button = 'left', modifiers = [] } = {}) {
  const z = wc.getZoomFactor() || 1;
  const X = Math.round(x * z), Y = Math.round(y * z);
  wc.sendInputEvent({ type: 'mouseMove', x: X, y: Y, modifiers });
  await sleep(30);
  wc.sendInputEvent({ type: 'mouseDown', x: X, y: Y, button, clickCount: 1, modifiers });
  await sleep(40);
  wc.sendInputEvent({ type: 'mouseUp', x: X, y: Y, button, clickCount: 1, modifiers });
}

const KEYMAP = { enter: 'Enter', return: 'Enter', esc: 'Escape', escape: 'Escape', tab: 'Tab', space: 'Space', backspace: 'Backspace', delete: 'Delete',
  up: 'Up', down: 'Down', left: 'Left', right: 'Right', arrowup: 'Up', arrowdown: 'Down', arrowleft: 'Left', arrowright: 'Right',
  pageup: 'PageUp', pagedown: 'PageDown', home: 'Home', end: 'End' };
const MODS = { ctrl: 'control', control: 'control', cmd: 'meta', command: 'meta', meta: 'meta', shift: 'shift', alt: 'alt', option: 'alt' };

async function pressKey(wc, combo) {
  const parts = String(combo).split('+').map((p) => p.trim()).filter(Boolean);
  const keyRaw = parts.pop() || '';
  const modifiers = parts.map((p) => MODS[p.toLowerCase()]).filter(Boolean);
  const key = KEYMAP[keyRaw.toLowerCase()] || (keyRaw.length === 1 ? keyRaw : keyRaw);
  wc.sendInputEvent({ type: 'keyDown', keyCode: key, modifiers });
  if (key === 'Enter') wc.sendInputEvent({ type: 'char', keyCode: '\r', modifiers });
  else if (keyRaw.length === 1 && !modifiers.some((m) => m === 'control' || m === 'meta')) wc.sendInputEvent({ type: 'char', keyCode: keyRaw, modifiers });
  await sleep(25);
  wc.sendInputEvent({ type: 'keyUp', keyCode: key, modifiers });
  await sleep(60);
}

async function scrollWheel(wc, dy, at) {
  const vp = await call(wc, 'viewport');
  const z = wc.getZoomFactor() || 1;
  const x = Math.round((at?.x ?? vp.w / 2) * z), y = Math.round((at?.y ?? vp.h / 2) * z);
  const steps = Math.max(1, Math.min(20, Math.round(Math.abs(dy) / 120)));
  for (let i = 0; i < steps; i++) {
    wc.sendInputEvent({ type: 'mouseWheel', x, y, deltaX: 0, deltaY: -Math.sign(dy) * Math.min(120, Math.abs(dy) / steps * 1), canScroll: true });
    await sleep(16);
  }
}

module.exports = { WORLD, AGENT, inPage, call, settle, clickAt, pressKey, scrollWheel, sleep };
