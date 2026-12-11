const fs = require('fs'); const path = require('path'); const { app } = require('electron');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
module.exports = async ({ win, tabs, createTab, navigate }) => {
  const js = (c) => win.webContents.executeJavaScript(c);
  await js(`document.getElementById('modal-close').click()`);
  navigate([...tabs.keys()][0], 'file://' + path.join(__dirname, 'page.html')); await sleep(1200);
  await js(`window.fuzzy.newTab()`); await sleep(60);
  fs.writeFileSync('/tmp/shots/tab-mid.png', (await win.webContents.capturePage()).toPNG());
  console.log('classes', await js(`[...document.querySelectorAll('.tab')].map(t=>t.className).join(' | ')`));
  await sleep(500);
  await js(`document.querySelectorAll('.tab')[0].click()`); await sleep(30);
  console.log('mid bounds', JSON.stringify([...tabs.values()][0].view.getBounds()));
  await sleep(300);
  console.log('end bounds', JSON.stringify([...tabs.values()][0].view.getBounds()));
  console.log('classes', await js(`[...document.querySelectorAll('.tab')].map(t=>t.className).join(' | ')`));
  app.exit(0);
};
