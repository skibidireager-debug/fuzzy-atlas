// Restart test, part 1: open some tabs, browse, then quit normally.
const { app } = require('electron');
const { sleep, ok, until, serve, finish, main } = require('./lib');
module.exports = async () => {
  const { win } = main();
  try {
    const { base } = await serve({ '/one': { body: '<title>One</title>' }, '/two': { body: '<title>Two</title>' }, '/three': { body: '<title>Three</title>' } });
    require('fs').writeFileSync('/tmp/fa-restart-base', base);
    const w = await until(() => win());
    await until(() => w.uiReady);
    w.navigate(base + '/one');
    await until(() => w.active().title === 'One');
    w.navigate(base + '/two');
    await until(() => w.active().title === 'Two');
    const t = w.newTab(base + '/three');
    await until(() => t.title === 'Three');
    w.setPinned(t.id, true);
    w.activate(w.tabs.find((x) => x.title === 'Two').id);
    await sleep(300);
    ok(w.tabs.length === 2, 'two tabs open before quitting');
    setTimeout(() => app.quit(), 200);   // a normal quit (saves the session)
    // keep the server alive until the quit happens
    await sleep(5000);
  } catch (e) { ok(false, e.stack); finish(); }
};
