const { app } = require('electron'); const { settings } = require('../src/store');
module.exports = async ({ tabs }) => { console.log('RESTORED', [...tabs.values()].map(t => t.url).join(' , ')); settings.update({ startup: 'newtab', clock24h: false }); app.exit(0); };
