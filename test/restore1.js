const path = require('path'); const { app } = require('electron');
const { settings } = require('../src/store');
module.exports = async ({ tabs, createTab, win }) => {
  settings.update({ startup: 'restore', clock24h: true });
  createTab('file://' + path.join(__dirname, 'page.html'));
  createTab('https://example.com/');
  await new Promise(r => setTimeout(r, 2000));
  console.log('CLOCK', await win.webContents.executeJavaScript(`window.fuzzy.getSettings().then(s=>{applyLook(s); return document.querySelector('#nt-clock .time').textContent})`));
  app.exit(0);
};
