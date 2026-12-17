// The built-in Notes panel: opens from the sidebar, saves as you type, comes back after closing.
const { ok, until, finish, main, shot, sleep } = require('./lib');
module.exports = async () => {
  const { S, win } = main();
  try {
    const w = await until(() => win());
    await until(() => w.uiReady);
    const site = S.sidebar.data.sites.find((s) => s.url === 'atlas://notes/');
    ok(!!site, 'Notes is in the sidebar by default');
    // click its sidebar button like a person would
    await w.ui.executeJavaScript(`document.querySelector('#rail-sites .site[data-id="${site.id}"]').click()`);
    await until(() => w.ui.executeJavaScript(`!document.getElementById('notes').hidden && !document.getElementById('panel').hidden`), { msg: 'notes panel visible' });
    const ui = await w.ui.executeJavaScript(`({ title: document.getElementById('panel-title').textContent, body: document.getElementById('panel-body').hidden, reload: document.getElementById('panel-reload').hidden })`);
    ok(ui.title === 'Notes' && ui.body && ui.reload, 'Notes panel shows a note pad (no website buttons)');
    ok(!w.panels.views.get(site.id), 'Notes runs no web page');
    // type for real (keyboard input into the focused text box)
    await w.ui.executeJavaScript(`document.getElementById('notes').focus()`);
    w.ui.insertText('Shopping: eggs, bread');
    await until(() => S.sidebar.data.notes === 'Shopping: eggs, bread', { msg: 'notes saved', timeout: 4000 });
    ok(true, 'what you type is saved automatically');
    shot('notes-panel');
    // type then close right away: nothing is lost
    w.ui.insertText('\nmore');
    await w.ui.executeJavaScript(`document.getElementById('panel-close').click()`);
    await until(() => S.sidebar.data.notes === 'Shopping: eggs, bread\nmore', { msg: 'notes saved on close', timeout: 4000 });
    ok(true, 'closing the panel right after typing still saves');
    await until(() => w.ui.executeJavaScript(`document.getElementById('panel').hidden`), { msg: 'panel hidden' });
    // reopen: text is back
    w.panels.open(site.id);
    await until(() => w.ui.executeJavaScript(`!document.getElementById('notes').hidden`), { msg: 'reopen' });
    const val = await until(() => w.ui.executeJavaScript(`document.getElementById('notes').value`));
    ok(val === 'Shopping: eggs, bread\nmore', 'notes are there when you open the panel again');
    // switching to a website panel hides the note pad and shows the site
    const r = require('../src/main/sidebar').add('https://example.com/', 'Example');
    w.panels.open(r.site.id);
    await until(() => w.ui.executeJavaScript(`document.getElementById('notes').hidden && !document.getElementById('panel-body').hidden`), { msg: 'site panel' });
    ok(true, 'switching to a website panel swaps the note pad out');
    w.panels.close();
  } catch (e) { ok(false, e.stack); }
  finish();
};
