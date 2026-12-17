// Restart test, part 2: the same profile opens again and everything is back.
const { sleep, ok, until, serve, finish, main } = require('./lib');
module.exports = async () => {
  const { win } = main();
  try {
    const old = require('fs').readFileSync('/tmp/fa-restart-base', 'utf8');
    const port = Number(old.split(':').pop());
    const http = require('http');
    const pages = { '/one': 'One', '/two': 'Two', '/three': 'Three' };
    await new Promise((r) => http.createServer((q, s) => { s.writeHead(200, { 'Content-Type': 'text/html' }); s.end(`<title>${pages[q.url] || 'x'}</title>`); }).listen(port, '127.0.0.1', r));
    const w = await until(() => win());
    await until(() => w.uiReady);
    ok(w.tabs.length === 2, 'both tabs come back after a restart');
    const pinned = w.tabs[0];
    ok(pinned.pinned && pinned.url.endsWith('/three'), 'pinned tab comes back pinned, first');
    const a = w.active();
    ok(a.url.endsWith('/two'), 'the tab you were on is in front');
    await until(() => a.wc && !a.loading && a.title === 'Two', { msg: 'active loaded', timeout: 6000 });
    ok(a.wc.navigationHistory.canGoBack(), 'its Back button still works (history restored)');
    ok(pinned.discarded && !pinned.view, 'other tabs wait until you open them (fast start)');
    w.activate(pinned.id);
    await until(() => pinned.title === 'Three', { msg: 'pinned loads', timeout: 6000 });
    ok(true, 'a waiting tab loads when you click it');
  } catch (e) { ok(false, e.stack); }
  finish();
};
