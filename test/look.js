const fs = require('fs'); const { app } = require('electron');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
module.exports = async ({ win }) => {
  const ui = win.webContents; const js = (c) => ui.executeJavaScript(c);
  const shot = async (n) => fs.writeFileSync('/tmp/shots/' + n, (await ui.capturePage()).toPNG());
  try {
    await sleep(800);
    await shot('6-ai-settings.png');
    await js(`document.querySelector('[data-sec=sec-look]').click()`);
    await js(`document.querySelectorAll('#accent-swatches .swatch')[2].click(); document.getElementById('s-side').value='left'; document.getElementById('s-theme').value='dark'; document.getElementById('s-theme').dispatchEvent(new Event('input'));`);
    await sleep(300); await shot('7-look.png');
    await js(`document.querySelector('[data-sec=sec-newtab]').click(); document.querySelector('[data-bg=aurora]').click(); document.getElementById('s-greeting').value='Hey Fuzzy, where to?'; document.getElementById('s-greeting').dispatchEvent(new Event('input'));`);
    await sleep(300); await shot('8-newtab-settings.png');
    await js(`document.getElementById('s-save').click()`);
    await sleep(500);
    await js(`document.getElementById('ask-btn').click()`);
    await sleep(500); await shot('9-result.png');
    console.log('SAVED', await js(`window.fuzzy.getSettings().then(s => JSON.stringify([s.theme, s.accent, s.sidebarSide, s.background, s.greeting]))`));
  } catch (e) { console.log('ERR', e); }
  app.exit(0);
};
