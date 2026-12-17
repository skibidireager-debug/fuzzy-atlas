// Screenshots of the main screens, for a human (me) to look at.
const { sleep, ok, until, serve, shot, finish, main } = require('./lib');
module.exports = async () => {
  const { S, win } = main();
  const { updateSettings } = require('../src/main/state');
  try {
    const { base } = await serve({
      '/a': { body: '<title>Example article</title><style>body{font:16px/1.6 system-ui;max-width:720px;margin:40px auto;color:#222}</style><h1>Mountain lakes</h1><p>Some text about <a href="/b">a lovely place</a> to visit. ' + 'Lorem ipsum dolor sit amet. '.repeat(40) + '</p>' },
      '/b': { body: '<title>Second page</title><h1>Second</h1>' },
      '/chat': { body: '<title>(2) Chat</title><style>body{font:14px system-ui;margin:0;background:#f0f2f5}header{background:#128c7e;color:#fff;padding:14px}</style><header>Chats</header><p style="padding:14px">Hi! 👋</p>' },
      '/notify': { body: '<title>News site</title><h1>News</h1><script>setTimeout(() => Notification.requestPermission(), 300)</script>' },
    });
    const w = await until(() => win());
    await until(() => w.uiReady);
    await sleep(1500);
    shot('v1-newtab');
    // customize drawer
    await w.active().wc.executeJavaScript('document.getElementById("customize").click()', true);
    await sleep(900);
    shot('v2-customize');
    await w.active().wc.executeJavaScript('document.getElementById("drawer-close").click()', true);
    // a page with the sidebar panel open
    w.navigate(base + '/a');
    await until(() => w.active().title === 'Example article');
    const sidebar = require('../src/main/sidebar');
    const r = sidebar.add(base + '/chat', 'Chat');
    w.panels.open(r.site.id);
    await sleep(1500);
    shot('v3-panel');
    // address bar suggestions
    await w.ui.executeJavaScript(`(async () => { const a = document.getElementById('address'); a.focus(); a.value = 'exam'; a.dispatchEvent(new Event('input')); })()`);
    await sleep(900);
    shot('v4-omnibox');
    await w.ui.executeJavaScript(`document.getElementById('address').blur()`);
    w.panels.close();
    // permission prompt + link preview bubble
    w.navigate(base + '/notify');
    await until(() => w.overlay.isOpen('permission'), { timeout: 5000 });
    w.setStatus(w.active(), 'https://www.example.com/a/very/long/link/to/somewhere');
    await sleep(700);
    shot('v5-permission');
    w.permissionPrompt?.finish('block');
    w.status.hideNow();
    // dark theme + classic look on settings
    updateSettings({ theme: 'dark' });
    require('../src/main/commands').run('settings', w);
    await sleep(1500);
    shot('v6-settings-dark');
    updateSettings({ look: 'classic' });
    w.navigate(base + '/a');
    await sleep(1200);
    shot('v7-classic-dark');
    updateSettings({ look: 'glass', theme: 'light' });
    require('../src/main/wallpapers').set({ kind: 'builtin', id: 'bloom' });
    w.newTab();
    await sleep(1500);
    shot('v8-newtab-light-wall');
    // sidebar add form
    w.send('sidebar-add', { url: '' });
    await sleep(700);
    shot('v9-sidebar-add');
    // private window
    const { AtlasWindow } = require('../src/main/window');
    const pw = new AtlasWindow({ isPrivate: true });
    await until(() => pw.uiReady);
    await sleep(1500);
    shot('v10-private');
    const pt = pw.active();
    const ntp = await until(() => pt.wc && !pt.wc.isLoading() && pt.wc.executeJavaScript(`({ priv: document.body.classList.contains('private'), light: document.body.classList.contains('light-wall'), tiles: getComputedStyle(document.getElementById('tiles')).display, corner: getComputedStyle(document.getElementById('corner')).display, note: document.getElementById('welcome').innerText, clock: getComputedStyle(document.getElementById('time')).color })`, true));
    ok(ntp.priv && !ntp.light && ntp.tiles === 'none' && ntp.corner === 'none' && /private window/.test(ntp.note), 'private new tab: no shortcuts or account, explains private browsing');
    ok(/rgb\(2[0-5]\d, 2[0-5]\d, 2[0-5]\d\)/.test(ntp.clock), 'private new tab: clock text is light on the dark background (' + ntp.clock + ')');
    ok(true, 'screenshots taken');
  } catch (e) { ok(false, e.stack); }
  finish();
};
