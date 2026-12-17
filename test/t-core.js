// Core browsing: address bar, tabs, popups, errors, find, zoom, bookmarks, history, split view,
// private windows, downloads, permissions, sidebar panels, internal pages, shortcuts.
const { app, BrowserWindow, webContents, session } = require('electron');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { sleep, ok, until, serve, shot, finish, main } = require('./lib');

const consoleErrors = [];
app.on('web-contents-created', (_e, wc) => {
  wc.on('console-message', (e) => { if (e.level === 'error' && !/favicon|Failed to load resource|google\.com|gstatic|ERR_|net::/.test(e.message)) consoleErrors.push(`${wc.getURL()}: ${e.message}`); });
});

module.exports = async () => {
  const { S, win } = main();
  const dlDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fa-dl-'));
  app.setPath('downloads', dlDir);
  const commands = require('../src/main/commands');
  try {
    const { base } = await serve({
      '/a': { body: '<title>Page A</title><h1>Hello there A</h1><p>apple banana apple</p><a id="blank" href="/b" target="_blank">to b</a>' },
      '/b': { body: '<title>Page B</title><h1>Hello B</h1><script>document.title = window.opener ? "B with opener" : "Page B"</script>' },
      '/opener': { body: '<title>Opener</title><button id="pop" onclick="window.w = window.open(\'/popup\', \'p\', \'width=420,height=320\')">pop</button><button id="tab" onclick="window.t = window.open(\'/b\')">tab</button>' },
      '/popup': { body: '<title>Popup</title><p>I am a popup</p>' },
      '/leave': { body: '<title>Leave</title><script>addEventListener("beforeunload", (e) => { e.preventDefault(); e.returnValue = ""; })</script><input id="x">' },
      '/file': (req, res) => { res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Disposition': 'attachment; filename="hello.txt"' }); res.end('hello world'); },
      '/notify': { body: '<title>Notify</title><script>window.ask = () => Notification.requestPermission().then((p) => { document.title = "perm:" + p; })</script>' },
      '/panel': { body: '<title>(3) Panel Site</title><h1>Side panel</h1>' },
    });
    const w = await until(() => win(), { msg: 'window' });
    await until(() => w.uiReady, { msg: 'ui ready' });
    await sleep(300);

    // ---- address bar (typing, suggestions overlay, Enter) ----
    w.navigate(base + '/a');
    await until(() => w.active().title === 'Page A', { msg: 'page A' });
    const typed = await w.ui.executeJavaScript(`(async () => {
      const a = document.getElementById('address');
      a.focus(); a.value = '127.0.0.1'; a.dispatchEvent(new Event('input'));
      await new Promise((r) => setTimeout(r, 400));
      return true;
    })()`);
    ok(typed, 'typed into the address bar');
    await until(() => w.overlay.isOpen('omnibox'), { msg: 'suggestions open', timeout: 3000 });
    ok(true, 'suggestions drop-down opens over the page');
    shot('core-omnibox');
    await w.ui.executeJavaScript(`(() => { const a = document.getElementById('address'); a.value = ${JSON.stringify(base.replace('http://', '') + '/b')}; a.dispatchEvent(new Event('input')); })()`);
    await sleep(300);
    await w.ui.executeJavaScript(`document.getElementById('address').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))`);
    await until(() => w.active().url === base + '/b', { msg: 'Enter navigates', timeout: 5000 });
    ok(true, 'Enter in the address bar opens the typed address');
    await until(() => !w.overlay.isOpen('omnibox'), { msg: 'dropdown closes', timeout: 2000 });
    ok(true, 'drop-down closes after navigating');
    // a search
    const t1 = w.navigate('hello world search');
    ok(/google\.com\/search\?q=hello%20world%20search/.test(t1.url), 'words become a Google search');
    w.navigate(base + '/a');
    await until(() => w.active().title === 'Page A', { msg: 'back to A' });

    // ---- links with target=_blank open a tab next to the opener, keeping window.opener ----
    const before = w.tabs.length;
    await w.active().wc.executeJavaScript('document.getElementById("blank").click()', true);
    await until(() => w.tabs.length === before + 1, { msg: 'new tab from link' });
    const child = w.active();
    await until(() => child.title === 'B with opener' || child.title === 'Page B', { msg: 'child loaded' });
    ok(w.tabs.indexOf(child) === w.tabs.findIndex((t) => t.id === child.openerId) + 1, 'link tab opens right after its opener');
    w.closeTab(child.id);
    await until(() => w.tabs.length === before, { msg: 'child closed' });
    ok(w.active().title === 'Page A', 'closing it goes back to the opener tab');

    // ---- window.open popups (sign-in windows) and window.open tabs ----
    w.navigate(base + '/opener');
    await until(() => w.active().title === 'Opener', { msg: 'opener page' });
    const wins = BrowserWindow.getAllWindows().length;
    await w.active().wc.executeJavaScript('document.getElementById("pop").click()', true);
    await until(() => BrowserWindow.getAllWindows().length === wins + 1, { msg: 'popup window' });
    const popup = await until(() => BrowserWindow.getAllWindows().find((b) => b.webContents.getURL().includes('/popup')), { msg: 'popup url', timeout: 5000 }).catch(() => null);
    ok(!!popup, 'a sized window.open becomes a real pop-up window');
    const hasRef = await w.active().wc.executeJavaScript('!!window.w && !window.w.closed', true);
    ok(hasRef, 'the page keeps a handle to its pop-up (sign-in pop-ups work)');
    popup?.close();
    await w.active().wc.executeJavaScript('document.getElementById("tab").click()', true);
    await until(() => w.active().url.endsWith('/b'), { msg: 'window.open tab' });
    await until(() => w.active().title === 'B with opener', { msg: 'opener kept', timeout: 4000 });
    ok(true, 'window.open without size opens a tab that keeps window.opener');
    w.closeTab(w.active().id);

    // ---- error page and crash recovery ----
    const dead = await serve({}); const deadPort = dead.server.address().port; dead.server.close();
    const errTab = w.newTab(`http://127.0.0.1:${deadPort}/`);
    await until(() => errTab.error, { msg: 'error', timeout: 8000 });
    await sleep(700);
    const errText = await errTab.wc.executeJavaScript('document.body.innerText', true).catch(() => '');
    ok(/can.t be reached/i.test(errText), 'unreachable site shows a friendly error page');
    errTab.wc.forcefullyCrashRenderer();
    await until(() => errTab.crashed, { msg: 'crash noticed' });
    ok(!errTab.view.getVisible(), 'crashed page is hidden behind the "stopped working" card');
    errTab.load(base + '/a');
    await until(() => errTab.title === 'Page A' && !errTab.crashed, { msg: 'recovered', timeout: 8000 });
    ok(true, 'crashed tab reloads fine');
    w.closeTab(errTab.id);

    // ---- find in page ----
    w.activate(w.tabs.find((t) => t.title === 'Opener')?.id || w.active().id);
    w.navigate(base + '/a');
    await until(() => w.active().title === 'Page A', { msg: 'A for find' });
    w.startFind();
    w.findText('apple');
    await until(() => w.find.total === 2, { msg: 'find matches', timeout: 4000 });
    ok(w.find.total === 2, 'find in page counts matches');
    w.findNext(true);
    await until(() => w.find.active === 2, { msg: 'find next' });
    ok(true, 'find next moves to the next match');
    w.stopFind();

    // ---- zoom (remembered per site) ----
    w.zoom(null, 1);
    ok(Math.abs(w.active().wc.getZoomFactor() - 1.1) < 0.01, 'zoom in');
    ok(S.zoom.data['127.0.0.1'] === 1.1, 'zoom is remembered for the site');
    w.zoom(null, 0);
    ok(!S.zoom.data['127.0.0.1'], 'reset zoom forgets it');

    // ---- bookmarks and history ----
    commands.run('bookmark-page', w);
    const bm = require('../src/main/bookmarks');
    ok(!!bm.findByUrl(base + '/a'), 'bookmark the page');
    await sleep(50);
    ok(w.state().bookmarked === true, 'star shows as filled');
    commands.run('bookmark-page', w);
    ok(!bm.findByUrl(base + '/a'), 'pressing the star again removes it');
    const hv = require('../src/main/history').visits({ query: 'Page A' });
    ok(hv.length >= 1 && hv[0].url === base + '/a', 'history records visits with titles');
    const sug = require('../src/main/history').suggest('page a');
    ok(sug.some((x) => x.url === base + '/a'), 'history feeds address bar suggestions');

    // ---- reopen closed tab (with its back history) ----
    const rt = w.newTab(base + '/a');
    await until(() => rt.title === 'Page A', { msg: 'rt' });
    rt.load(base + '/b');
    await until(() => rt.url.endsWith('/b') && !rt.loading, { msg: 'rt b' });
    w.closeTab(rt.id);
    await until(() => !w.tab(rt.id), { msg: 'rt closed' });
    commands.run('reopen-closed-tab', w);
    await until(() => w.active().url.endsWith('/b'), { msg: 'reopened', timeout: 5000 });
    await until(() => w.active().wc && w.active().wc.navigationHistory.canGoBack(), { msg: 'history restored', timeout: 5000 });
    ok(true, 'reopened tab comes back with its back button working');

    // ---- "Leave site?" pages can still be closed ----
    const lt = w.newTab(base + '/leave');
    await until(() => lt.title === 'Leave', { msg: 'leave page' });
    await lt.wc.executeJavaScript('document.getElementById("x").focus(); document.getElementById("x").value = "typed"', true);
    lt.wc.sendInputEvent({ type: 'mouseDown', x: 10, y: 10, button: 'left', clickCount: 1 });
    lt.wc.sendInputEvent({ type: 'mouseUp', x: 10, y: 10, button: 'left', clickCount: 1 });
    await sleep(200);
    w.closeTab(lt.id);
    await until(() => !w.tab(lt.id), { msg: 'leave closed', timeout: 5000 });
    ok(true, 'pages with "Leave site?" close (after asking)');

    // ---- split view ----
    const left = w.active();
    w.openSplit();
    await sleep(200);
    ok(w.splitShown(), 'split view opens');
    const right = w.active();
    right.load(base + '/b');
    await until(() => right.title.startsWith('Page B') || right.title === 'B with opener', { msg: 'right side' });
    const lb = left.view.getBounds(), rb = right.view.getBounds();
    ok(left.view.getVisible() && right.view.getVisible() && lb.x + lb.width < rb.x, 'both tabs show side by side');
    w.closeSplit();
    await sleep(50);
    ok(!left.view.getVisible() || !right.view.getVisible(), 'closing split shows one tab again');

    // ---- downloads ----
    const dt = w.newTab(base + '/file');
    await until(() => fs.existsSync(path.join(dlDir, 'hello.txt')), { msg: 'download saved', timeout: 8000 });
    ok(fs.readFileSync(path.join(dlDir, 'hello.txt'), 'utf8') === 'hello world', 'files download to the Downloads folder');
    await until(() => require('../src/main/downloads').list()[0]?.state === 'completed', { msg: 'download done' });
    ok(true, 'download shows as finished');
    w.showDownloads();
    await until(() => w.overlay.isOpen('downloads'), { msg: 'downloads popup' });
    await sleep(400);
    shot('core-downloads');
    w.overlay.hide();
    if (w.tab(dt.id)) w.closeTab(dt.id);

    // ---- permission prompt ----
    const nt = w.newTab(base + '/notify');
    await until(() => nt.title === 'Notify', { msg: 'notify page' });
    nt.wc.executeJavaScript('window.ask()', true);
    await until(() => w.overlay.isOpen('permission') && w.permissionPrompt, { msg: 'permission prompt', timeout: 5000 });
    await sleep(300);
    shot('core-permission');
    w.permissionPrompt.finish('allow');
    await until(() => nt.title === 'perm:granted', { msg: 'permission granted', timeout: 5000 });
    ok(true, 'site permission prompt appears and "Allow" works');
    ok(require('../src/main/permissions').get(session.defaultSession, base, 'notifications') === 'allow', 'the answer is remembered');

    // ---- sidebar panel ----
    const sidebar = require('../src/main/sidebar');
    const r = sidebar.add(base + '/panel', 'Test Site');
    ok(!!r.site, 'add a site to the sidebar');
    w.panels.open(r.site.id);
    await until(() => w.panels.views.get(r.site.id)?.badge === 3, { msg: 'panel badge', timeout: 6000 });
    ok(true, 'sidebar panel loads and shows the unread count from its title');
    await until(() => w.rects.panel && w.panels.views.get(r.site.id).view.getVisible(), { msg: 'panel visible', timeout: 4000 });
    const pb = w.panels.views.get(r.site.id).view.getBounds();
    const cb = w.active().view.getBounds();
    ok(pb.x + pb.width <= cb.x, 'panel sits next to the page, not over it');
    await sleep(300);
    shot('core-sidebar');
    w.panels.close();
    await sleep(100);
    ok(!w.panels.views.get(r.site.id).view.getVisible(), 'closing the panel hides it (it keeps running)');
    w.panels.unload(r.site.id);
    sidebar.remove(r.site.id);

    // ---- internal pages load without errors ----
    for (const p of ['newtab', 'settings', 'history', 'bookmarks', 'downloads']) {
      const t = w.newTab(`atlas://${p}/`);
      await until(() => !t.loading && t.wc && t.wc.getURL().startsWith('atlas://' + p), { msg: p });
      await sleep(900);
      const api = await t.wc.executeJavaScript('typeof window.atlas === "object" && typeof window.atlas.call === "function"', true);
      ok(api, `atlas://${p} gets its page API`);
      shot('page-' + p);
      w.closeTab(t.id);
      await until(() => !w.tab(t.id), { msg: 'closed ' + p });
    }
    // websites must NOT get the API
    const plain = await w.active().wc.executeJavaScript('typeof window.atlas', true);
    ok(plain === 'undefined', 'websites can\'t see the browser\'s page API');
    // websites can't open our pages
    await w.active().wc.executeJavaScript('location.href = "atlas://settings/"', true);
    await sleep(600);
    ok(!w.active().url.startsWith('atlas://settings'), 'websites can\'t navigate to atlas:// pages');

    // ---- keyboard shortcuts (Windows/Linux path) ----
    const n0 = w.tabs.length;
    require('../src/main/shortcuts').handle(w, { type: 'keyDown', key: 't', code: 'KeyT', control: true, meta: false, alt: false, shift: false }, 'page');
    await sleep(100);
    ok(w.tabs.length === n0 + 1, 'Ctrl+T opens a new tab');
    require('../src/main/shortcuts').handle(w, { type: 'keyDown', key: 'w', code: 'KeyW', control: true, meta: false, alt: false, shift: false }, 'page');
    await until(() => w.tabs.length === n0, { msg: 'ctrl+w' });
    ok(true, 'Ctrl+W closes it');

    // ---- private window: separate cookies, no history ----
    const { AtlasWindow } = require('../src/main/window');
    const pw = new AtlasWindow({ isPrivate: true, url: base + '/a' });
    await until(() => pw.uiReady && pw.active()?.title === 'Page A', { msg: 'private window' });
    ok(pw.session !== session.defaultSession, 'private window has its own session');
    await pw.active().wc.executeJavaScript('document.cookie = "secret=1; path=/"', true);
    const normalCookies = await session.defaultSession.cookies.get({ name: 'secret' });
    ok(normalCookies.length === 0, 'private cookies don\'t leak into normal browsing');
    shot('core-private');
    pw.win.close();
    await until(() => pw.closed, { msg: 'private closed' });

    // ---- session is saved ----
    require('../src/main/sessionstore').saveNow();
    const saved = JSON.parse(fs.readFileSync(path.join(app.getPath('userData'), 'data', 'session.json'), 'utf8'));
    ok(saved.windows.length === 1 && saved.windows[0].tabs.some((t) => t.url === base + '/a'), 'open tabs are saved for next time (private ones aren\'t)');

    ok(consoleErrors.length === 0, 'no script errors in the browser\'s own pages' + (consoleErrors.length ? ':\n    ' + consoleErrors.slice(0, 8).join('\n    ') : ''));
  } catch (e) { ok(false, 'error: ' + e.stack); }
  finish();
};
