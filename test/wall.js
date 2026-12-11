const fs = require('fs'); const { app } = require('electron'); const { pathToFileURL } = require('url');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
module.exports = async ({ win }) => {
  const js = (c) => win.webContents.executeJavaScript(c);
  const shot = async (n) => fs.writeFileSync('/tmp/shots/' + n, (await win.webContents.capturePage()).toPNG());
  const u = pathToFileURL('/tmp/wall.jpg').href;
  try {
    await js(`document.getElementById('modal-close').click()`);
    await js(`window.fuzzy.setSettings({wallpapers:['${u}'], background:'${u}', wallBlur:2, wallDim:15, tileShape:'rounded', aiAvatar:'🦊', chatStyle:'cards', sparkles:true}).then(s=>{settings=s;applyLook(s);resetNewTab()})`);
    await sleep(800); await shot('wall-newtab.png');
    await js(`window.fuzzy.setSettings({wallEverywhere:true}).then(s=>{settings=s;applyLook(s)}); document.getElementById('ask-btn').click()`);
    await sleep(800); await shot('wall-everywhere.png');
    await js(`openSettings().then(()=>document.querySelector('[data-sec=sec-wall]').click())`); await sleep(600); await shot('wall-settings.png');
    console.log('WALL', await js(`document.getElementById('wall').innerHTML.slice(0,60)`), await js(`document.body.className`));
    await js(`window.fuzzy.resetSettings()`);
  } catch (e) { console.log('ERR', e.message); }
  app.exit(0);
};
