const { app } = require('electron');
module.exports = async ({ tabs }) => { await new Promise(r=>setTimeout(r,1000)); console.log('TABS', [...tabs.values()].map(t=>t.url).join(' , ')); app.exit(0); };
