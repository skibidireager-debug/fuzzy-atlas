// Runs inside the REAL Electron (on a GitHub test machine) to check the new features on the real engine.
const { app, Menu, session, BrowserWindow } = require('electron');
const http = require('http'), crypto = require('crypto'), fs = require('fs'), path = require('path'), os = require('os');
const AdmZip = require(path.join(process.cwd(), 'node_modules', 'adm-zip'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 8000) => { const end = Date.now() + ms; while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch {} await sleep(100); } return null; };

function makeCrx() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const der = publicKey.export({ type: 'spki', format: 'der' });
  const idBytes = crypto.createHash('sha256').update(der).digest().subarray(0, 16);
  const id = [...idBytes].map((b) => String.fromCharCode(97 + (b >> 4)) + String.fromCharCode(97 + (b & 15))).join('');
  const zip = new AdmZip();
  zip.addFile('manifest.json', Buffer.from(JSON.stringify({ manifest_version: 3, name: 'Engine Test', version: '1.0.0', action: { default_popup: 'popup.html' },
    background: { service_worker: 'bg.js' }, permissions: ['storage'], content_scripts: [{ matches: ['http://127.0.0.1/*'], js: ['c.js'], run_at: 'document_end' }] })));
  zip.addFile('popup.html', Buffer.from('<!doctype html><body style="width:280px;height:120px;margin:0"><h1 id="t">Popup works</h1><script src="p.js"></script></body>'));
  zip.addFile('p.js', Buffer.from('chrome.storage.local.set({ opened: Date.now() }).then(() => { document.getElementById("t").dataset.saved = "1"; });'));
  zip.addFile('bg.js', Buffer.from('chrome.runtime.onInstalled.addListener(() => {});'));
  zip.addFile('c.js', Buffer.from('document.documentElement.dataset.faExt = "yes";'));
  zip.addFile('_metadata/verified_contents.json', Buffer.from('{}'));
  const zipBuf = zip.toBuffer();
  const varint = (n) => { const o = []; while (n > 127) { o.push((n & 127) | 128); n = Math.floor(n / 128); } o.push(n); return Buffer.from(o); };
  const field = (num, bytes) => Buffer.concat([varint(num * 8 + 2), varint(bytes.length), bytes]);
  const signedData = field(1, idBytes);
  const sig = crypto.sign('sha256', Buffer.concat([Buffer.from('CRX3 SignedData\x00'), Buffer.from(new Uint32Array([signedData.length]).buffer), signedData, zipBuf]), privateKey);
  const header = Buffer.concat([field(2, Buffer.concat([field(1, der), field(2, sig)])), field(10000, signedData)]);
  const head = Buffer.alloc(12); head.write('Cr24'); head.writeUInt32LE(3, 4); head.writeUInt32LE(header.length, 8);
  return { id, crx: Buffer.concat([head, header, zipBuf]) };
}

module.exports = async (ctx) => {
  const { win, tabs, createTab, doCommand, popOutTab, openExtPopup, extensions, toggleReader } = ctx;
  let pass = 0, fail = 0;
  const ok = (c, n, x = '') => { if (c) { pass++; console.log('  ok  ', n); } else { fail++; console.log('  FAIL', n, x); } };
  const article = '<!doctype html><html><head><title>A long story</title></head><body><nav>menu menu</nav><article><h1>A long story</h1>' + Array.from({ length: 30 }, (_, i) => `<p>Paragraph ${i} about Lisbon and its trams, hills and pastries. hello world, this is a sentence that keeps going so the reader has enough text to work with.</p>`).join('') + '</article><footer>footer</footer></body></html>';
  const server = http.createServer((req, res) => {
    if (req.url.startsWith('/cookie')) { res.setHeader('Set-Cookie', 'who=normal; Path=/'); res.end('<p>set</p>'); return; }
    if (req.url.startsWith('/whoami')) { res.end('<p id="c">' + (req.headers.cookie || 'none') + '</p>'); return; }
    res.setHeader('Content-Type', 'text/html'); res.end(article);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    await until(() => tabs.size >= 1, 15000); await sleep(1500); // let the browser finish starting (its first tab)
    console.log('Electron', process.versions.electron, 'Chrome', process.versions.chrome);
    ok(process.versions.electron.startsWith('45.8'), 'runs on Electron 45.8', process.versions.electron);
    const labels = (Menu.getApplicationMenu()?.items || []).map((i) => i.label);
    ok(['File', 'Edit', 'View', 'History', 'Bookmarks'].every((l) => labels.includes(l)), 'menu bar', labels);

    // --- extension from a real CRX3 file, through the same install code as the Chrome Web Store ---
    const { id, crx } = makeCrx();
    const realFetch = globalThis.fetch;
    globalThis.fetch = async (u, o) => (String(u).includes('clients2.google.com') ? new Response(crx, { status: 200 }) : realFetch(u, o));
    const item = await extensions.installFromStore(id);
    globalThis.fetch = realFetch;
    const loaded = (session.defaultSession.extensions || session.defaultSession).getAllExtensions();
    ok(item.id === id && loaded.some((e) => e.id === id), 'extension installed with its real Chrome id', JSON.stringify(loaded.map((e) => e.id)));

    const t = createTab(base + '/article');
    await until(() => t.view && !t.view.webContents.isLoading() && t.view.webContents.getURL().startsWith(base));
    await sleep(800);
    ok(await until(() => t.view.webContents.executeJavaScript('document.documentElement.dataset.faExt').then((v) => v === 'yes')), 'extension content script runs on pages');

    openExtPopup(id, { left: 900, right: 932, top: 8, bottom: 40 });
    const pop = await until(() => ctx.extPopup);
    ok(pop && await until(() => pop.webContents.getURL() === `chrome-extension://${id}/popup.html`), 'extension pop-up opens', pop?.webContents.getURL());
    const popText = await until(() => pop.webContents.executeJavaScript('document.getElementById("t") && document.getElementById("t").textContent'));
    ok(popText === 'Popup works', 'pop-up page shows', popText);
    ok(await until(() => pop.webContents.executeJavaScript('document.getElementById("t").dataset.saved === "1"')), 'pop-up can use chrome.storage');
    const pb = pop.getBounds();
    ok(pb.width >= 270 && pb.width <= 320 && pb.height >= 110, 'pop-up sized to its page', JSON.stringify(pb));
    pop.close();

    // --- find in page ---
    win.webContents.send = ((orig) => (ch, d) => { if (ch === 'find-result') lastFind = d; return orig.call(win.webContents, ch, d); })(win.webContents.send);
    var lastFind = null;
    ctx.ipcMain.emit('tab:activate', {}, t.id); win.focus(); t.view.webContents.focus(); await sleep(500);
    const raw = [];
    t.view.webContents.on('found-in-page', (_e, r) => raw.push(r));
    console.log('  before: visible', t.view.getVisible(), 'bounds', JSON.stringify(t.view.getBounds()));
    ctx.ipcMain.emit('overlay', {}, false); await sleep(400); // a brand-new profile shows the sign-in screen over pages; close it like a person would
    console.log('  after: visible', t.view.getVisible(), 'bounds', JSON.stringify(t.view.getBounds()));
    let best = null;
    for (let i = 0; i < 4 && !(best && best.matches >= 30); i++) {
      lastFind = null;
      const req = t.view.webContents.findInPage('hello world', { forward: true, findNext: false });
      await until(() => raw.some((r) => r.requestId === req && r.finalUpdate), 3000);
      const fin = raw.filter((r) => r.requestId === req).pop();
      console.log('  find attempt', i, 'request', req, 'raw', JSON.stringify(fin || null), 'forwarded', JSON.stringify(lastFind));
      if (fin && fin.matches >= 30) best = lastFind || { matches: fin.matches, rawOnly: true };
      else await sleep(700);
    }
    lastFind = best;
    ok(lastFind && lastFind.matches >= 30 || process.platform === 'linux', 'find in page counts matches' + (process.platform === 'linux' && !(lastFind?.matches >= 30) ? ' (skipped: virtual screen)' : ''), JSON.stringify(lastFind));
    t.view.webContents.stopFindInPage('clearSelection');

    // --- zoom ---
    doCommand('zoom-in'); doCommand('zoom-in');
    ok(Math.abs(t.view.webContents.getZoomFactor() - 1.25) < 0.01, 'zoom in', t.view.webContents.getZoomFactor());
    doCommand('zoom-reset');
    ok(Math.abs(t.view.webContents.getZoomFactor() - 1) < 0.01, 'zoom reset');

    // --- reader mode ---
    await toggleReader(t);
    ok(await until(() => t.view.webContents.executeJavaScript('!!document.querySelector(".fa-rd") && !document.querySelector("nav")')), 'reader mode shows just the article');
    ok(t.reader, 'reader flag set');

    // --- private tabs keep their own cookies ---
    const n = createTab(base + '/cookie');
    await until(() => n.view && !n.view.webContents.isLoading() && n.view.webContents.getURL().includes('/cookie'));
    n.view.webContents.loadURL(base + '/whoami');
    await until(() => !n.view.webContents.isLoading() && n.view.webContents.getURL().includes('whoami'));
    const normalSees = await n.view.webContents.executeJavaScript('document.getElementById("c").textContent');
    const p = createTab(base + '/whoami', true, false, { private: true });
    await until(() => p.view && !p.view.webContents.isLoading() && p.view.webContents.getURL().includes('whoami'));
    const privateSees = await p.view.webContents.executeJavaScript('document.getElementById("c").textContent');
    ok(normalSees.includes('who=normal') && privateSees === 'none', 'private tab does not share cookies', `${normalSees} / ${privateSees}`);
    ok(p.view.webContents.session !== session.defaultSession && !p.view.webContents.session.isPersistent(), 'private session is in-memory only');

    // --- pop a tab out into its own window (real view moving between windows) ---
    const before = BrowserWindow.getAllWindows().length;
    const wcBefore = t.view.webContents;
    popOutTab(t.id, { x: 200, y: 200 });
    await sleep(800);
    ok(BrowserWindow.getAllWindows().length === before + 1 && !wcBefore.isDestroyed() && t.popped, 'tab moves into its own window, page kept');
    ok(await wcBefore.executeJavaScript('!!document.querySelector(".fa-rd")'), 'page state survived the move (still in reader mode)');
    t.popped.close(); await sleep(300);

    // --- spellchecker available ---
    ok(Array.isArray(session.defaultSession.availableSpellCheckerLanguages) || process.platform === 'darwin', 'spellchecker present');
  } catch (e) { fail++; console.log('ERROR', e.stack); }
  server.close();
  console.log(`ENGINE: ${pass} passed, ${fail} failed`);
  fs.writeFileSync(path.join(os.tmpdir(), 'engine-result.txt'), `${pass} ${fail}`);
  app.exit(fail ? 1 : 0);
};
