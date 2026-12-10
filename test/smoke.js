const fs = require('fs');
const path = require('path');
const { app } = require('electron');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
module.exports = async ({ win, tabs, navigate, activeWC, readPage }) => {
  const out = process.env.OUT || '/tmp/shots';
  fs.mkdirSync(out, { recursive: true });
  const ui = win.webContents;
  const shot = async (name) => fs.writeFileSync(path.join(out, name), (await ui.capturePage()).toPNG());
  const js = (code) => ui.executeJavaScript(code);
  try {
    await sleep(800);
    await shot('1-settings-firstrun.png');
    await js(`document.getElementById('modal-close').click()`);
    await sleep(500);
    await shot('2-newtab.png');
    // open sidebar and ask without key -> error message expected
    await js(`document.getElementById('ask-btn').click(); document.getElementById('sb-input').value='Hello'; document.getElementById('sb-form').requestSubmit();`);
    await sleep(1500);
    console.log('SIDEBAR MSG:', await js(`document.getElementById('messages').innerText`));
    await shot('3-sidebar.png');
    // load a local page and check page reading + agent snapshot script
    const page = 'file://' + path.join(__dirname, 'page.html');
    navigate([...tabs.keys()][0], page);
    await sleep(2000);
    const wc = activeWC();
    console.log('URL:', wc.getURL());
    const p = await readPage(wc);
    console.log('PAGE:', p.title, '|', p.text.slice(0, 60));
    console.log('BOUNDS:', JSON.stringify([...tabs.values()][0].view.getBounds()), 'visible:', [...tabs.values()][0].view.getVisible());
    fs.writeFileSync(path.join(out, '4-page.png'), (await wc.capturePage()).toPNG());
    await shot('4-chrome.png');
    console.log('TABS UI:', await js(`document.getElementById('tabs').innerText`));
  } catch (e) { console.log('TEST ERROR', e); }
  app.exit(0);
};
