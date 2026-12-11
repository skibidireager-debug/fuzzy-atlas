// Mocks Firestore + Firebase Auth to test the opt-in user count and the owner dashboard.
const fs = require('fs'); const { app } = require('electron');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
module.exports = async ({ win }) => {
  const js = (c) => win.webContents.executeJavaScript(c);
  const shot = async (n) => fs.writeFileSync('/tmp/shots/' + n, (await win.webContents.capturePage()).toPNG());
  const db = {}; const calls = [];
  const day = 86400000;
  for (let i = 0; i < 23; i++) { const c = new Date(Date.now() - (i * 1.3) * day - 3600e3); db['seed' + String(i).padStart(4, '0') + 'abcdef'] = { createdAt: c.toISOString(), lastSeen: new Date(Date.now() - i * 5 * 3600e3).toISOString(), version: i < 10 ? '0.6.0' : '0.5.0', platform: i % 3 ? 'mac-arm' : 'windows' }; }
  const real = global.fetch;
  global.fetch = async (url, o = {}) => {
    url = String(url);
    const ok = (j, status = 200) => ({ ok: status < 300, status, json: async () => j, text: async () => JSON.stringify(j) });
    if (url.includes('identitytoolkit')) { const b = JSON.parse(o.body); calls.push('signin'); return b.password === 'pw' ? ok({ idToken: 'T', email: b.email, expiresIn: '3600' }) : ok({ error: { message: 'INVALID_LOGIN_CREDENTIALS' } }, 400); }
    if (url.includes('firestore')) {
      const m = url.match(/installs\/?([^?]*)/); const id = m[1]; const meth = o.method || 'GET';
      calls.push(meth + ' ' + (id ? 'doc' : 'list') + (url.includes('exists=false') ? ' create' : url.includes('exists=true') ? ' update' : ''));
      if (meth === 'GET') { if (o.headers?.Authorization !== 'Bearer T') return ok({}, 403); return ok({ documents: Object.entries(db).map(([k, v]) => ({ name: 'p/installs/' + k, fields: { createdAt: { timestampValue: v.createdAt }, lastSeen: { timestampValue: v.lastSeen }, version: { stringValue: v.version }, platform: { stringValue: v.platform } } })) }); }
      if (meth === 'DELETE') { delete db[id]; return ok({}); }
      const f = JSON.parse(o.body).fields;
      if (url.includes('exists=true') && !db[id]) return ok({}, 404);
      if (url.includes('exists=false') && db[id]) return ok({}, 409);
      db[id] = { ...db[id], createdAt: f.createdAt?.timestampValue || db[id]?.createdAt, lastSeen: f.lastSeen.timestampValue, version: f.version.stringValue, platform: f.platform.stringValue };
      return ok({});
    }
    return real(url, o);
  };
  try {
    for (const f of ['admin.json']) try { fs.unlinkSync(app.getPath('userData') + '/' + f); } catch {}
    await js(`window.fuzzy.setSettings({ onboarded: false, shareUsage: false })`);
    await js(`startOnboarding()`); await sleep(500);
    await js(`document.getElementById('ob-name').value='Fuzzy'; document.getElementById('ob-share').checked = true`);
    await shot('on1-consent.png');
    await js(`finishOnboarding()`); await sleep(1500);
    let s = await js(`window.fuzzy.getSettings()`);
    console.log('after signup shareUsage', s.shareUsage, 'id?', !!s.installId, 'registered', s.installRegistered, 'docs', Object.keys(db).length, calls.join(' | '));
    calls.length = 0;
    // second ping updates
    await js(`window.fuzzy.setSettings({ shareUsage: false })`); await sleep(500);
    s = await js(`window.fuzzy.getSettings()`);
    console.log('opt out -> id cleared', !s.installId, 'docs', Object.keys(db).length, calls.join(' | '));
    await js(`window.fuzzy.setSettings({ shareUsage: true })`); await sleep(1000);
    console.log('opt in again docs', Object.keys(db).length);
    // admin online tab
    await js(`window.fuzzy.admin.setPin('1234')`);
    await js(`openAdmin()`); await sleep(500);
    await js(`document.querySelector('[data-sec=adm-online]').click()`); await sleep(500);
    await js(`document.getElementById('adm-on-email').value='owner@example.com'; document.getElementById('adm-on-pass').value='bad'; document.getElementById('adm-on-go').click()`); await sleep(500);
    console.log('bad login ->', await js(`document.getElementById('adm-on-err').textContent`)); await shot('on2-login.png');
    await js(`document.getElementById('adm-on-pass').value='pw'; document.getElementById('adm-on-go').click()`); await sleep(1200);
    await shot('on3-dash.png');
    console.log('rows', await js(`document.querySelectorAll('.adm-table tbody tr').length`), 'total', await js(`document.querySelector('#adm-on-body .adm-tile b').textContent`));
    await js(`document.querySelector('#adm-on-body h3:last-of-type').scrollIntoView()`); await sleep(300); await shot('on4-table.png');
    await js(`document.querySelector('[data-sec=adm-stats]').click()`); await sleep(400); await shot('on5-stats.png');
  } catch (e) { console.log('ERR', e.stack); }
  app.exit(0);
};
