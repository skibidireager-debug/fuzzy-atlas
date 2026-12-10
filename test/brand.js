const fs = require('fs'); const { app } = require('electron');
module.exports = async ({ win }) => {
  const ui = win.webContents; const js = (c) => ui.executeJavaScript(c);
  await js(`document.getElementById('modal-close').click(); window.fuzzy.setSettings({theme:'light', accent:'#3b82f6', sidebarSide:'right', background:'aurora', greeting:'What can I help with?'}).then(s=>{})`);
  await new Promise(r=>setTimeout(r,300));
  await js(`window.fuzzy.getSettings().then(s=>applyLook(s))`); await new Promise(r=>setTimeout(r,500));
  await js(`document.getElementById('modal-close').click(); document.getElementById('ask-btn').click()`);
  await new Promise(r=>setTimeout(r,600));
  fs.writeFileSync('/tmp/shots/brand.png', (await ui.capturePage()).toPNG());
  app.exit(0);
};
