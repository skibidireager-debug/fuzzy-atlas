const fs = require('fs'); const { app } = require('electron');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
module.exports = async ({ win, tabs }) => {
  const js = (c) => win.webContents.executeJavaScript(c);
  const shot = async (n) => fs.writeFileSync('/tmp/shots/' + n, (await win.webContents.capturePage()).toPNG());
  try {
    await sleep(500); await shot('ob1.png');
    await js(`document.getElementById('ob-name').value='Fuzzy'; document.querySelector('[data-e="🐸"]').click(); document.getElementById('ob-1').click()`);
    await sleep(500); await shot('ob2.png');
    await js(`document.getElementById('ob-google').click()`); await sleep(1000);
    console.log('google tab', [...tabs.values()].map(t => t.url).join(' , '), 'returnBtn', await js(`!document.getElementById('ob-return').classList.contains('hidden')`));
    await js(`document.getElementById('ob-return').click()`); await sleep(300);
    await js(`document.getElementById('ob-2').click()`); await sleep(300); await shot('ob3.png');
    await js(`document.querySelector('#ob-presets [data-p=Midnight]').click()`); await sleep(300);
    await js(`document.getElementById('ob-3').click()`); await sleep(300); await shot('ob4.png');
    await js(`document.getElementById('ob-4skip').click()`); await sleep(600); await shot('ob-done.png');
    console.log('SETTINGS', await js(`window.fuzzy.getSettings().then(s => JSON.stringify([s.onboarded, s.profileName, s.profileEmoji, s.greeting, s.theme]))`));
    console.log('PROFILE', await js(`document.getElementById('profile-emoji').textContent`));
  } catch (e) { console.log('ERR', e.message); }
  app.exit(0);
};
