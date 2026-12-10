const { app } = require('electron');
module.exports = async ({ tabs, navigate, activeWC }) => {
  navigate([...tabs.keys()][0], 'file://' + __dirname + '/page.html');
  await new Promise(r => setTimeout(r, 1500));
  console.log('UA:', await activeWC().executeJavaScript('navigator.userAgent'));
  app.exit(0);
};
