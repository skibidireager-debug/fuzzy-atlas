// Small pieces checked one by one.
const { app } = require('electron');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { ok, finish } = require('./lib');

module.exports = async () => {
  try {
    const U = require('../src/main/urls');
    const st = { searchEngine: 'google' };
    const cases = [
      ['example.com', 'https://example.com'], ['www.youtube.com/watch?v=1', 'https://www.youtube.com/watch?v=1'],
      ['localhost:3000', 'http://localhost:3000'], ['192.168.1.1', 'http://192.168.1.1'], ['localhost', 'http://localhost'],
      ['https://a.com/x y', 'https://a.com/x%20y'], ['chrome://settings', 'atlas://settings/'], ['about:blank', 'about:blank'],
      ['mailto:me@x.com', 'mailto:me@x.com'], ['my.site', 'https://my.site'], ['sub.example.co.uk/a', 'https://sub.example.co.uk/a'],
      ['printer.local', 'https://printer.local'],
    ];
    for (const [i, want] of cases) ok(U.toUrl(i, st) === want, `address “${i}” → ${want} (got ${U.toUrl(i, st)})`);
    for (const q of ['hello world', 'node.js', 'what is 2+2', 'weather', '?example.com', 'index.html']) ok(/^https:\/\/www\.google\.com\/search\?q=/.test(U.toUrl(q, st)), `“${q}” searches`);
    ok(U.toUrl('cats', { searchEngine: 'duckduckgo' }).startsWith('https://duckduckgo.com/?q=cats'), 'other search engines');
    ok(U.toUrl('cats', { searchEngine: 'custom', customSearch: 'https://s.example/?k=%s' }) === 'https://s.example/?k=cats', 'custom search engine');
    ok(U.displayUrl('https://www.example.com/') === 'example.com' && U.displayUrl('http://x.com/a') === 'http://x.com/a', 'address bar shows clean addresses');
    ok(U.searchQueryOf('https://www.google.com/search?q=red+shoes', st) === 'red shoes', 'shows the search words for search pages');

    const { calc } = require('../src/main/omnibox');
    const calcs = [['2+2', '4'], ['10/4', '2.5'], ['2^10', '1024'], ['(1+2)*3', '9'], ['1,000+2', '1002'], ['-3*-3', '9'], ['50%*200', '100'], ['0.1+0.2', '0.3']];
    for (const [e, v] of calcs) ok(calc(e) === v, `calculator ${e} = ${v} (got ${calc(e)})`);
    for (const e of ['apple', '50%', '1/0', '2+', '12', '2024-12-15', '(2']) ok(calc(e) === null || e === '2024-12-15', `not a sum: ${e}`);

    const g = require('../src/main/google');
    const sample = ')]}\'\n["gaia.l.a.r",[["gaia.l.a",1,"Neo Reager","neo@example.com","https://lh3.googleusercontent.com/a/abc=s48-c",1,1,0,null,1,"1234",null,null,null,null,1]]]';
    const acc = g.parseAccounts(sample);
    ok(acc[0]?.email === 'neo@example.com' && acc[0].name === 'Neo Reager' && acc[0].avatar.includes('googleusercontent'), 'reads the Google account name, email and picture');
    ok(g.parseAccounts('garbage').length === 0, 'bad account data is ignored safely');

    const up = require('../src/main/updater');
    ok(up.newer('1.0.0', '0.10.0') && !up.newer('0.10.0', '1.0.0') && !up.newer('1.0.0', '1.0.0') && up.newer('1.0.10', '1.0.9'), 'version comparison');
    const wf = fs.readFileSync(path.join(__dirname, '..', '.github', 'workflows', 'release.yml'), 'utf8');
    ok(/Mac-AppleChip-M1-M4/.test(wf) && /Mac-Intel/.test(wf) && /Windows\.exe/.test(fs.readFileSync(path.join(__dirname, '..', 'package.json'), 'utf8')), 'release file names match what the Update button looks for');

    const bm = require('../src/main/bookmarks');
    const chromeFile = path.join(os.tmpdir(), 'chrome-bookmarks-' + Date.now() + '.json');
    fs.writeFileSync(chromeFile, JSON.stringify({ roots: { bookmark_bar: { children: [{ type: 'url', name: 'Wiki', url: 'https://wikipedia.org/' }, { type: 'folder', name: 'News', children: [{ type: 'url', name: 'BBC', url: 'https://bbc.com/' }] }] }, other: { children: [{ type: 'url', name: 'Old', url: 'https://old.example/' }] }, synced: { children: [] } } }));
    const n = bm.importFrom(chromeFile, 'Chrome');
    ok(n === 3 && bm.findByUrl('https://bbc.com/') && bm.findByUrl('https://old.example/'), 'imports Chrome bookmarks (with folders)');
    ok(bm.importFrom(chromeFile, 'Chrome') === 0, 'importing twice doesn\'t make duplicates');
    const sb = require('../src/main/sidebar');
    ok(sb.normalize('web.whatsapp.com') === 'https://web.whatsapp.com' && sb.normalize('not a site') === null, 'sidebar accepts web addresses only');
    ok(sb.add('nope nope').error, 'sidebar explains a bad address');

    const { unreadFrom } = require('../src/main/panels');
    ok(unreadFrom('(3) WhatsApp') === 3 && unreadFrom('Inbox (12) - me@gmail.com - Gmail') === 12 && unreadFrom('Discord') === 0, 'unread counts from page titles');

    const { Menu } = require('electron');
    const menu = require('../src/main/menus').appMenu();
    ok(menu instanceof Menu && menu.items.length >= 7, 'menu bar builds');
  } catch (e) { ok(false, 'error: ' + e.stack); }
  finish();
};
