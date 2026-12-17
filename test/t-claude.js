// Claude control: the local bridge, every browser tool, the MCP server Claude Desktop runs, and safety rules.
const { app } = require('electron');
const fs = require('fs');
const path = require('path');
const http = require('http');
const { spawn } = require('child_process');
const { sleep, ok, until, serve, shot, finish, main } = require('./lib');

function call(info, tool, args = {}, headers = {}) {
  return new Promise((resolve, reject) => {
    const body = JSON.stringify({ tool, args });
    const req = http.request({ host: '127.0.0.1', port: info.port, path: '/v1/call', method: 'POST',
      headers: { Host: `127.0.0.1:${info.port}`, Authorization: `Bearer ${info.token}`, 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body), ...headers } }, (res) => {
      let d = ''; res.on('data', (c) => { d += c; }); res.on('end', () => resolve({ status: res.statusCode, json: (() => { try { return JSON.parse(d); } catch { return null; } })() }));
    });
    req.on('error', reject);
    req.end(body);
  });
}
const textOf = (r) => (r.json?.content || []).filter((c) => c.type === 'text').map((c) => c.text).join('\n');

module.exports = async () => {
  const { S, win } = main();
  try {
    const { base } = await serve({
      '/shop': { body: `<!doctype html><title>Shop</title>
        <h1>Tiny Shop</h1>
        <label for="q">Search products</label><input id="q" name="q" placeholder="Type here">
        <button id="go" onclick="document.getElementById('out').textContent = 'Results for ' + document.getElementById('q').value">Search</button>
        <p id="out"></p>
        <select id="size" aria-label="Size"><option value="s">Small</option><option value="m">Medium</option><option value="l">Large</option></select>
        <input type="password" id="pw" aria-label="Password">
        <a href="/item?id=7" id="item">Blue mug — 12 euros</a>
        <div style="height:3000px"></div><p id="bottom">The end of the shop</p>` },
      '/item': { body: '<title>Blue mug</title><h1>Blue mug</h1><p>Price: 12 euros</p><button onclick="document.title=\'Added!\'">Add to basket</button>' },
    });
    const w = await until(() => win(), { msg: 'window' });
    await until(() => w.uiReady, { msg: 'ui' });
    const file = path.join(app.getPath('userData'), 'claude-bridge.json');
    const info = await until(() => { try { const j = JSON.parse(fs.readFileSync(file, 'utf8')); return j.port ? j : null; } catch { return null; } }, { msg: 'bridge file' });
    ok(info.port > 0 && info.token.length >= 40, 'bridge starts on this computer only, with a secret token');
    if (process.platform !== 'win32') ok((fs.statSync(file).mode & 0o077) === 0, 'bridge file is readable only by you');

    // ---- security ----
    let r = await call({ ...info, token: 'wrong' }, 'list_tabs');
    ok(r.status === 403, 'wrong token is refused');
    r = await call(info, 'list_tabs', {}, { Origin: 'https://evil.example' });
    ok(r.status === 403, 'requests from web pages (with an Origin) are refused');
    r = await call(info, 'list_tabs', {}, { Host: 'evil.example:' + info.port });
    ok(r.status === 403, 'DNS-rebinding style Host is refused');

    // ---- tools ----
    r = await call(info, 'list_tabs');
    ok(r.status === 200 && /Window 1 \(front\)/.test(textOf(r)), 'list_tabs');
    ok(S.settings.data.claudeConnectedAt > 0, 'browser notices Claude is connected');
    r = await call(info, 'open_url', { url: base + '/shop' });
    ok(/Opened \[tab \d+\] “Shop”/.test(textOf(r)), 'open_url opens a tab and waits for it');
    const tabId = Number(textOf(r).match(/\[tab (\d+)\]/)[1]);
    ok(w.claude && w.claude.tabId === tabId, 'the tab Claude uses is marked (glow + Stop button)');
    await sleep(300);
    shot('claude-glow');
    r = await call(info, 'read_page', {});
    const page = textOf(r);
    ok(/textbox "Search products"/.test(page) && /button "Search"/.test(page) && /link "Blue mug/.test(page), 'read_page lists fields, buttons and links with refs');
    ok(/password\/payment field: the user must fill it/.test(page), 'password fields are flagged for the user');
    ok(/Tiny Shop/.test(page), 'read_page includes the page text');
    const ref = (re) => (page.match(re) || [])[1];
    const qRef = ref(/\[(e\d+)\] textbox "Search products"/), goRef = ref(/\[(e\d+)\] button "Search"/), sizeRef = ref(/\[(e\d+)\] select "Size"/), pwRef = ref(/\[(e\d+)\] textbox "Password"/), linkRef = ref(/\[(e\d+)\] link "Blue mug/);
    ok(qRef && goRef && sizeRef && pwRef && linkRef, 'every element got a ref');
    r = await call(info, 'type', { ref: qRef, text: 'coffee mug' });
    ok(/It now says: "coffee mug"/.test(textOf(r)), 'type fills a field like a keyboard');
    r = await call(info, 'type', { ref: qRef, text: 'tea', clear: true });
    ok(/It now says: "tea"/.test(textOf(r)), 'type replaces what was there');
    r = await call(info, 'click', { ref: goRef });
    const out = await w.tab(tabId).wc.executeJavaScript('document.getElementById("out").textContent');
    ok(out === 'Results for tea', 'click presses a real button');
    r = await call(info, 'select_option', { ref: sizeRef, option: 'large' });
    const size = await w.tab(tabId).wc.executeJavaScript('document.getElementById("size").value');
    ok(size === 'l' && /Large/.test(textOf(r)), 'select_option chooses from a drop-down');
    r = await call(info, 'type', { ref: pwRef, text: 'hunter2' });
    const pw = await w.tab(tabId).wc.executeJavaScript('document.getElementById("pw").value');
    ok(r.json.isError && pw === '' && /password/i.test(textOf(r)), 'Claude can\'t type into password fields');
    r = await call(info, 'find', { query: 'mug' });
    ok(/link "Blue mug/.test(textOf(r)), 'find locates things on the page');
    r = await call(info, 'scroll', { direction: 'bottom' });
    ok(/100% down/.test(textOf(r)), 'scroll to the bottom');
    r = await call(info, 'scroll', { direction: 'up', amount: 1 });
    ok(/Scrolled up/.test(textOf(r)), 'scroll up by a screen (mouse wheel)');
    const y = await w.tab(tabId).wc.executeJavaScript('scrollY');
    ok(y > 0 && y < 3200, 'wheel scrolling moved the page');
    r = await call(info, 'screenshot', {});
    const img = (r.json.content || []).find((c) => c.type === 'image');
    ok(img && img.mimeType === 'image/jpeg' && img.data.length > 1000, 'screenshot returns a picture');
    r = await call(info, 'click', { text: 'Blue mug' });
    ok(/The page changed to “Blue mug”/.test(textOf(r)), 'click by visible text follows a link and waits for the new page');
    r = await call(info, 'wait', { for_text: 'Price', seconds: 3 });
    ok(/is on the page now/.test(textOf(r)), 'wait for text');
    r = await call(info, 'navigate', { action: 'back' });
    ok(/Shop/.test(textOf(r)), 'navigate back');
    r = await call(info, 'press_key', { key: 'End' });
    ok(r.json && !r.json.isError, 'press_key');
    r = await call(info, 'click', { ref: 'e9999' });
    ok(r.json.isError && /read_page again/.test(textOf(r)), 'stale refs give a helpful error');
    r = await call(info, 'search_history', { query: 'mug' });
    ok(/Blue mug/.test(textOf(r)), 'search_history finds visited pages');
    r = await call(info, 'search_bookmarks', { query: 'nothing-here' });
    ok(/No bookmarks/.test(textOf(r)), 'search_bookmarks');
    r = await call(info, 'open_url', { url: 'file:///etc/passwd' });
    ok(r.json.isError, 'Claude can\'t open files on your computer');
    // private windows are invisible to Claude
    const { AtlasWindow } = require('../src/main/window');
    const pw2 = new AtlasWindow({ isPrivate: true, url: base + '/item' });
    await until(() => pw2.uiReady && pw2.active()?.title === 'Blue mug', { msg: 'private' });
    r = await call(info, 'list_tabs');
    ok(/private window is open; Claude can't see/.test(textOf(r)), 'private windows are hidden from Claude');
    ok(!textOf(r).includes(String(pw2.active().id) + ']'), 'private tab ids are not listed');
    r = await call(info, 'read_page', { tab_id: pw2.active().id });
    ok(r.json.isError, 'Claude can\'t read a private tab even by id');
    pw2.win.close();
    // Stop button
    require('../src/main/bridge').stopClaude(w);
    r = await call(info, 'list_tabs');
    ok(r.json.isError && /pressed Stop/.test(textOf(r)), 'Stop blocks Claude');
    require('../src/main/bridge').allowClaude();
    r = await call(info, 'close_tab', { tab_id: tabId });
    ok(/Closed tab/.test(textOf(r)), 'close_tab');
    ok(S.claudeLog.data.items.length > 5, 'activity log records what Claude did');

    // ---- the real MCP server (what the Claude app runs) talking to the bridge ----
    const server = spawn(process.env.NODE_BIN || 'node', [path.join(__dirname, '..', 'claude-extension', 'server', 'index.js')], { env: { ...process.env, FUZZY_ATLAS_BRIDGE: file, ELECTRON_RUN_AS_NODE: '1' }, stdio: ['pipe', 'pipe', 'pipe'] });
    let buf = '';
    const replies = new Map();
    server.stdout.on('data', (c) => { buf += c; let i; while ((i = buf.indexOf('\n')) >= 0) { const line = buf.slice(0, i); buf = buf.slice(i + 1); try { const m = JSON.parse(line); replies.set(m.id, m); } catch { replies.set('bad', line); } } });
    const rpc = async (id, method, params) => { server.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n'); return until(() => replies.get(id), { msg: 'rpc ' + method, timeout: 20000 }); };
    let m = await rpc(1, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } });
    ok(m.result?.protocolVersion === '2025-06-18' && m.result.serverInfo.name === 'fuzzy-atlas' && m.result.instructions.includes('read_page'), 'MCP initialize');
    server.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
    m = await rpc(2, 'tools/list', {});
    ok(m.result?.tools?.length === 16 && m.result.tools.every((t) => t.inputSchema?.type === 'object'), 'MCP tools/list (16 tools with schemas)');
    m = await rpc(3, 'tools/call', { name: 'list_tabs', arguments: {} });
    ok(/Window 1/.test(m.result?.content?.[0]?.text || ''), 'MCP tools/call reaches the browser');
    m = await rpc(4, 'tools/call', { name: 'open_url', arguments: { url: base + '/item' } });
    ok(/Blue mug/.test(m.result?.content?.[0]?.text || ''), 'MCP open_url works end to end');
    m = await rpc(5, 'nope/nothing', {});
    ok(m.error?.code === -32601, 'unknown methods get a proper error');
    m = await rpc(6, 'ping', {});
    ok(m.result && !m.error, 'ping');
    ok(!replies.has('bad'), 'server only writes clean JSON-RPC to stdout');
    server.kill();
  } catch (e) { ok(false, 'error: ' + e.stack); }
  finish();
};
