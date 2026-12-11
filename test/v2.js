const fs = require('fs'); const path = require('path'); const { app } = require('electron');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
module.exports = async ({ win, tabs, navigate, activeWC }) => {
  const ui = win.webContents; const js = (c) => ui.executeJavaScript(c);
  const shot = async (n) => fs.writeFileSync('/tmp/shots/' + n, (await ui.capturePage()).toPNG());
  try {
    await js(`window.fuzzy.setSettings({background:'aurora', theme:'light'}).then(s => { settings = s; applyLook(s); })`);
    await sleep(400);
    await shot('v2-settings-ai.png');
    await js(`document.querySelector('[data-sec=sec-look]').click()`); await sleep(300);
    await shot('v2-look.png');
    await js(`document.querySelector('[data-p=Midnight]').click()`); await sleep(300);
    await shot('v2-midnight-preview.png');
    await js(`document.querySelector('[data-p=Fuzzy]').click(); document.getElementById('s-save').click()`); await sleep(600);
    await js(`document.getElementById('ask-btn').click()`); await sleep(500);
    await shot('v2-newtab.png');
    navigate([...tabs.keys()][0], 'file://' + path.join(__dirname, 'page.html')); await sleep(1500);
    const v = [...tabs.values()][0].view;
    console.log('normal bounds', JSON.stringify(v.getBounds()));
    await activeWC().executeJavaScript('document.documentElement.requestFullscreen()', true); await sleep(1500);
    console.log('page-fs bounds', JSON.stringify(v.getBounds()), 'win', JSON.stringify(win.getContentBounds()), 'isFull', win.isFullScreen(), 'body', await js('document.body.className'));
    await activeWC().executeJavaScript('document.exitFullscreen()', true); await sleep(1500);
    console.log('after exit', JSON.stringify(v.getBounds()), 'isFull', win.isFullScreen(), 'body', await js('document.body.className'));
    activeWC().sendInputEvent({ type: 'keyDown', keyCode: 'F11' }); await sleep(1500); console.log('topbar visible', await js("getComputedStyle(document.getElementById('topbar')).display"));
    console.log('F11', JSON.stringify(v.getBounds()), 'isFull', win.isFullScreen(), 'body', await js('document.body.className'));
    await shot('v2-f11.png');
  } catch (e) { console.log('ERR', e); }
  app.exit(0);
};
