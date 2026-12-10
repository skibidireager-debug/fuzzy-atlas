// In-app updates: checks GitHub Releases for a newer version, downloads it,
// swaps it in place and restarts. Works without code signing (no Squirrel).
const { app, shell } = require('electron');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const REPO = require('../package.json').updateRepo; // "owner/name"

let latest = null;   // { version, notes, url, asset, pageUrl }
let busy = false;

function newer(a, b) { // is version a newer than b?
  const pa = a.replace(/^v/, '').split('.').map(Number);
  const pb = b.replace(/^v/, '').split('.').map(Number);
  for (let i = 0; i < 3; i++) { if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0); }
  return false;
}

function pickAsset(assets) {
  const want = process.platform === 'darwin'
    ? (process.arch === 'arm64' ? /Mac-AppleChip.*\.zip$/ : /Mac-Intel.*\.zip$/)
    : /Windows\.exe$/;
  return assets.find((a) => want.test(a.name));
}

async function check() {
  if (!REPO) return { current: app.getVersion(), available: false, error: 'Updates are not set up yet.' };
  const res = await fetch(`https://api.github.com/repos/${REPO}/releases/latest`, { headers: { Accept: 'application/vnd.github+json' } });
  if (!res.ok) throw new Error(res.status === 404 ? 'No releases published yet.' : `GitHub said ${res.status}`);
  const r = await res.json();
  const version = r.tag_name.replace(/^v/, '');
  const asset = pickAsset(r.assets || []);
  latest = { version, notes: r.body || '', asset, pageUrl: r.html_url };
  return { current: app.getVersion(), latest: version, available: newer(version, app.getVersion()) && !!asset, notes: latest.notes };
}

async function download(url, dest, onProgress) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Download failed (${res.status})`);
  const total = Number(res.headers.get('content-length')) || 0;
  const out = fs.createWriteStream(dest);
  const reader = res.body.getReader();
  let got = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    got += value.length;
    if (!out.write(Buffer.from(value))) await new Promise((r) => out.once('drain', r));
    if (total) onProgress(Math.round((got / total) * 100));
  }
  await new Promise((r, j) => out.end((e) => (e ? j(e) : r())));
}

function run(cmd, args) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { stdio: 'ignore' });
    p.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`${cmd} failed (${code})`))));
    p.on('error', reject);
  });
}

async function install(onProgress) {
  if (busy) return;
  if (!latest) await check();
  if (!latest?.asset) throw new Error('No update file for this computer.');
  if (!app.isPackaged) { shell.openExternal(latest.pageUrl); return 'opened'; }
  busy = true;
  try {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fuzzy-atlas-update-'));
    const file = path.join(dir, latest.asset.name);
    await download(latest.asset.browser_download_url, file, onProgress);
    onProgress('installing');

    if (process.platform === 'darwin') {
      // .../Fuzzy Atlas.app/Contents/MacOS/Fuzzy Atlas -> .../Fuzzy Atlas.app
      const bundle = path.resolve(app.getPath('exe'), '..', '..', '..');
      const unpack = path.join(dir, 'new');
      fs.mkdirSync(unpack);
      await run('/usr/bin/ditto', ['-x', '-k', file, unpack]);
      const newApp = fs.readdirSync(unpack).find((n) => n.endsWith('.app'));
      if (!newApp) throw new Error('The update file looks broken.');
      const script = path.join(dir, 'swap.sh');
      fs.writeFileSync(script, `#!/bin/bash
while kill -0 ${process.pid} 2>/dev/null; do sleep 0.3; done
rm -rf "${bundle}.old"
mv "${bundle}" "${bundle}.old" && mv "${path.join(unpack, newApp)}" "${bundle}" && rm -rf "${bundle}.old"
xattr -cr "${bundle}" 2>/dev/null
open "${bundle}"
`);
      spawn('/bin/bash', [script], { detached: true, stdio: 'ignore' }).unref();
    } else if (process.platform === 'win32') {
      const exe = process.env.PORTABLE_EXECUTABLE_FILE || app.getPath('exe');
      const script = path.join(dir, 'swap.cmd');
      fs.writeFileSync(script, `@echo off\r
:wait\r
tasklist /FI "PID eq ${process.pid}" | find "${process.pid}" >nul && (timeout /t 1 /nobreak >nul & goto wait)\r
timeout /t 1 /nobreak >nul\r
set n=0\r
:mv\r
move /y "${file}" "${exe}" >nul 2>nul || (set /a n+=1 & timeout /t 1 /nobreak >nul & if %n% lss 30 goto mv)\r
start "" "${exe}"\r
`);
      spawn('cmd.exe', ['/c', script], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
    } else {
      shell.showItemInFolder(file);
      return 'downloaded';
    }
    setTimeout(() => app.quit(), 300);
    return 'restarting';
  } finally { busy = false; }
}

module.exports = { check, install };
