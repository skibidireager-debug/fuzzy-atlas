// Smoke test: the window opens, tabs work, pages load, the interface gets its state.
const { sleep, ok, until, serve, shot, finish, main } = require('./lib');

module.exports = async () => {
  const { S, win } = main();
  try {
    const { base } = await serve({
      '/a': { body: '<title>Page A</title><h1>Hello A</h1><a id="l" href="/b" target="_blank">to b</a>' },
      '/b': { body: '<title>Page B</title><h1>Hello B</h1>' },
    });
    const w = await until(() => win(), { msg: 'window' });
    await until(() => w.uiReady, { msg: 'ui ready' });
    ok(w.tabs.length === 1, 'starts with one tab');
    ok(/^atlas:\/\/newtab/.test(w.active().url), 'first tab is the new tab page');
    w.navigate(base + '/a');
    await until(() => w.active().title === 'Page A', { msg: 'page A title' });
    ok(true, 'navigates to a page');
    w.newTab(base + '/b');
    await until(() => w.active().title === 'Page B', { msg: 'page B' });
    ok(w.tabs.length === 2, 'second tab opened');
    const st = w.state();
    ok(st.tabs.length === 2 && st.activeId === w.active().id, 'state has both tabs');
    await sleep(600);
    shot('smoke-1');
  } catch (e) { ok(false, 'error: ' + e.stack); }
  finish();
};
