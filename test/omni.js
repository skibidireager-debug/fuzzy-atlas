const fs = require('fs'); const path = require('path'); const { app } = require('electron');
const { history } = require('../src/store');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
module.exports = async ({ win, tabs, navigate }) => {
  history.clear();
  history.add('https://www.office.com/?auth=2', 'Working...'); history.add('https://www.office.com/?auth=2', 'Working...');
  history.add('https://outlook.office.com/mail/', 'Mail - Outlook');
  history.add('https://www.youtube.com/watch?v=abc', 'Cool video - YouTube');
  history.add('https://www.youtube.com/', 'YouTube');
  const js = (c) => win.webContents.executeJavaScript(c);
  await js(`document.getElementById('modal-close').click()`);
  navigate([...tabs.keys()][0], 'file://' + path.join(__dirname, 'page.html')); await sleep(1500);
  await js(`(() => { const a = document.getElementById('address'); a.focus(); a.value=''; })()`);
  for (const ch of ['o', 'f']) { win.webContents.sendInputEvent({ type: 'char', keyCode: ch }); await sleep(400); }
  await sleep(600);
  console.log('VALUE', await js(`(() => { const a = document.getElementById('address'); return a.value + ' | selected: ' + a.value.slice(a.selectionStart, a.selectionEnd); })()`));
  console.log('ROWS', await js(`[...document.querySelectorAll('.omni-row')].map(r => r.innerText.replace(/\\n/g,' ')).join(' || ')`));
  fs.writeFileSync('/tmp/shots/omni.png', (await win.webContents.capturePage()).toPNG());
  for (const ch of ['y']) { win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Backspace' }); win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Backspace' }); await sleep(300); }
  win.webContents.sendInputEvent({ type: 'char', keyCode: 'y' }); await sleep(800);
  console.log('VALUE2', await js(`document.getElementById('address').value`));
  win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Return' }); win.webContents.sendInputEvent({ type: 'char', keyCode: '\r' }); await sleep(800);
  console.log('NAV', [...tabs.values()][0].url);
  history.clear(); app.exit(0);
};
