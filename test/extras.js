const fs = require('fs'); const path = require('path'); const { app } = require('electron');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
module.exports = async ({ win, tabs }) => {
  const js = (c) => win.webContents.executeJavaScript(c);
  try {
    await js(`document.getElementById('modal-close').click()`); await sleep(300);
    // add a shortcut
    await js(`document.querySelector('.qadd').click(); document.getElementById('q-name').value='Roblox'; document.getElementById('q-url').value='roblox.com'; document.getElementById('qform').requestSubmit()`);
    await sleep(500);
    console.log('TILES', await js(`[...document.querySelectorAll('.qlink:not(.qadd) span:nth-child(2)')].map(e=>e.textContent).join(',')`));
    await js(`document.querySelector('.qdel[data-del="0"]').click()`); await sleep(500);
    console.log('TILES2', await js(`[...document.querySelectorAll('.qlink:not(.qadd) span:nth-child(2)')].map(e=>e.textContent).join(',')`));
    await js(`window.fuzzy.setSettings({aiName:'Fuzz', clock24h:true, customCss:'#nt-greeting{color:rgb(255,0,0)}', startup:'restore'}).then(s=>{settings=s;applyLook(s)})`); await sleep(400);
    console.log('NAME', await js(`document.getElementById('ai-name').textContent`), 'CSS', await js(`getComputedStyle(document.getElementById('nt-greeting')).color`), 'CLOCK', await js(`document.querySelector('#nt-clock .time').textContent`));
    fs.writeFileSync('/tmp/shots/extras.png', (await win.webContents.capturePage()).toPNG());
    await js(`openSettings().then(()=>document.querySelector('[data-sec=sec-extras]').click())`); await sleep(500);
    fs.writeFileSync('/tmp/shots/extras-settings.png', (await win.webContents.capturePage()).toPNG());
    await js(`window.fuzzy.setSettings({aiName:'Fuzzy Atlas', clock24h:false, customCss:'', startup:'newtab', quickLinks: undefined})`);
  } catch (e) { console.log('ERR', e.message); }
  app.exit(0);
};
