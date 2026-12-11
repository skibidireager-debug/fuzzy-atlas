const path = require('path'); const { app } = require('electron');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
module.exports = async ({ win, tabs, navigate, activeWC }) => {
  await win.webContents.executeJavaScript(`document.getElementById('modal-close').click()`);
  navigate([...tabs.keys()][0], 'file://' + path.join(__dirname, 'page.html')); await sleep(1500);
  await activeWC().executeJavaScript('document.documentElement.requestFullscreen()', true); await sleep(1200);
  console.log('in fs', win.isFullScreen(), await win.webContents.executeJavaScript('document.body.className'));
  activeWC().sendInputEvent({ type: 'keyDown', keyCode: 'Escape' }); await sleep(1500);
  console.log('after esc', win.isFullScreen(), await win.webContents.executeJavaScript('document.body.className'), await activeWC().executeJavaScript('!!document.fullscreenElement'));
  app.exit(0);
};
