const fs = require('fs'); const { app } = require('electron');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
module.exports = async ({ win, tabs, createTab, handleChat }) => {
  const js = (c) => win.webContents.executeJavaScript(c);
  const shot = async (n) => fs.writeFileSync('/tmp/shots/' + n, (await win.webContents.capturePage()).toPNG());
  const ud = app.getPath('userData');
  try {
    for (const f of ['admin.json', 'stats.json', 'errors.log']) try { fs.unlinkSync(ud + '/' + f); } catch {}
    await js(`window.fuzzy.setSettings({ onboarded: true, statsEnabled: false, featAI: true, featAgent: true })`);
    await js(`document.getElementById('onboard').classList.add('hidden')`);
    // locked IPC must refuse
    console.log('LOCKED info ->', await js(`window.fuzzy.admin.info().then(()=>'OPEN',e=>'refused')`));
    // shortcut opens it
    win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'A', modifiers: ['control', 'shift'] });
    await sleep(500); await shot('adm1-create.png');
    console.log('visible', await js(`!document.getElementById('admin').classList.contains('hidden')`), 'msg', await js(`document.getElementById('adm-gate-msg').textContent`));
    await js(`adm=document; adm.getElementById('adm-pin').value='1234'; adm.getElementById('adm-pin2').value='1235'; adm.getElementById('adm-go').click()`); await sleep(300);
    console.log('mismatch err', await js(`document.getElementById('adm-gate-err').textContent`));
    await js(`document.getElementById('adm-pin2').value='1234'; document.getElementById('adm-go').click()`); await sleep(800);
    await shot('adm2-overview.png');
    console.log('tiles', await js(`document.querySelectorAll('#adm-info .adm-tile').length`));
    // lock + wrong pin + right pin
    await js(`document.getElementById('adm-lockbtn').click()`); await sleep(300);
    await js(`document.getElementById('adm-pin').value='9999'; document.getElementById('adm-go').click()`); await sleep(300);
    console.log('wrong ->', await js(`document.getElementById('adm-gate-err').textContent`)); await shot('adm3-wrong.png');
    await js(`document.getElementById('adm-pin').value='1234'; document.getElementById('adm-go').click()`); await sleep(500);
    console.log('unlocked main', await js(`!document.getElementById('adm-main').classList.contains('hidden')`));
    // errors: an AI failure + test entry
    global.fetch = async () => ({ ok: false, status: 500, text: async () => 'boom', json: async () => ({}) });
    await handleChat({ reqId: 'x', messages: [{ role: 'user', content: 'hi' }] }).catch(() => {});
    await js(`document.querySelector('[data-sec=adm-errors]').click()`); await sleep(300);
    await js(`document.getElementById('adm-err-test').click()`); await sleep(500);
    console.log('errors', await js(`document.querySelectorAll('.adm-err-row').length`)); await shot('adm4-errors.png');
    // switches
    await js(`document.querySelector('[data-sec=adm-switches]').click()`); await sleep(300); await shot('adm5-switch.png');
    await js(`for (const f of ['featAI','featAgent']) { const c=document.querySelector('[data-feat='+f+']'); c.checked=false; c.dispatchEvent(new Event('change')); }`); await sleep(500);
    console.log('askbtn hidden', await js(`document.getElementById('ask-btn').classList.contains('hidden')`), 'ntagent hidden', await js(`document.getElementById('nt-agent').classList.contains('hidden')`));
    await js(`for (const f of ['featAI','featAgent']) { const c=document.querySelector('[data-feat='+f+']'); c.checked=true; c.dispatchEvent(new Event('change')); }`); await sleep(300);
    // stats: on, then use the browser
    await js(`document.querySelector('[data-sec=adm-stats]').click()`); await sleep(300);
    await js(`const c=document.getElementById('adm-stats-on'); c.checked=true; c.dispatchEvent(new Event('change'))`); await sleep(400);
    createTab('file://' + __dirname + '/page.html', false); createTab(undefined, false);
    await sleep(2500);
    await js(`document.querySelector('[data-sec=adm-overview]').click()`); await sleep(200);
    await js(`document.querySelector('[data-sec=adm-stats]').click()`); await sleep(600);
    await shot('adm6-stats.png');
    console.log('stats', await js(`window.fuzzy.admin.stats().then(s=>JSON.stringify(s.counts))`));
    await js(`document.querySelector('[data-sec=adm-updates]').click()`); await sleep(300); await shot('adm7-updates.png');
    console.log('files', fs.readdirSync(ud).filter(f => /admin|stats|errors/.test(f)).join(','), 'pin stored hashed', !fs.readFileSync(ud + '/admin.json', 'utf8').includes('1234'));
    // forgot pin wipes data
    await js(`window.fuzzy.admin.forget()`);
    console.log('after forget', await js(`window.fuzzy.admin.state().then(JSON.stringify)`));
  } catch (e) { console.log('ERR', e.stack); }
  app.exit(0);
};
