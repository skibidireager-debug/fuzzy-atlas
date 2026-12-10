const fs = require('fs'); const { app } = require('electron');
module.exports = async ({ win }) => {
  global.fetch = async (url) => {
    console.log('FETCH', url);
    return new Response(JSON.stringify({ tag_name: 'v0.3.0', body: 'New stuff', html_url: 'https://github.com/x', assets: [
      { name: 'Fuzzy-Atlas-0.3.0-Mac-AppleChip-M1-M4.zip', browser_download_url: 'u1' }, { name: 'Fuzzy-Atlas-0.3.0-Windows.exe', browser_download_url: 'u2' }, { name: 'Fuzzy-Atlas-0.3.0-Linux.AppImage' } ] }), { status: 200 });
  };
  const js = (c) => win.webContents.executeJavaScript(c);
  await js(`document.getElementById('modal-close').click()`);
  console.log('CHECK', JSON.stringify(await js('window.fuzzy.checkUpdate()')));
  await js(`document.querySelector('[data-sec=sec-privacy]') && 0`);
  await js(`window.fuzzy.checkUpdate().then(r => showUpdate(r))`);
  await new Promise(r => setTimeout(r, 400));
  fs.writeFileSync('/tmp/shots/update.png', (await win.webContents.capturePage()).toPNG());
  console.log('BTN', await js(`document.getElementById('update-btn').innerText`));
  app.exit(0);
};
