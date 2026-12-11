const fs = require('fs'); const { app } = require('electron');
const { history } = require('../src/store');
module.exports = async ({ win }) => {
  history.add('https://www.youtube.com/watch?v=zUyXElmBq-s', 'Secretly Living in my Viewers Base - YouTube');
  history.add('https://en.wikipedia.org/wiki/Atlas_(mythology)', 'Atlas (mythology) - Wikipedia');
  const js = (c) => win.webContents.executeJavaScript(c);
  await js(`document.getElementById('modal-close').click(); resetNewTab()`);
  await new Promise(r => setTimeout(r, 700));
  console.log(await js(`[...document.querySelectorAll('.recent small')].map(e=>e.textContent).join(' | ')`));
  await js(`document.getElementById('newtab').scrollTop = 400`);
  fs.writeFileSync('/tmp/shots/recent.png', (await win.webContents.capturePage()).toPNG());
  history.clear(); app.exit(0);
};
