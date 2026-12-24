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
let ready = null;    // an update downloaded in the background, waiting for a restart: { version, dir, file, src }
let applied = false;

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

// Download (and on Mac unpack) the newest version, without installing it yet.
async function prepare(onProgress = () => {}) {
  if (!latest) await check();
  if (!latest?.asset) throw new Error('No update file for this computer.');
  if (ready && ready.version === latest.version && fs.existsSync(ready.file)) return ready;
  if (busy) throw new Error('Already downloading the update.');
  busy = true;
  try {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fuzzy-atlas-update-'));
    const file = path.join(dir, latest.asset.name);
    await download(latest.asset.browser_download_url, file, onProgress);
    let src = null;
    if (process.platform === 'darwin') {
      const unpack = path.join(dir, 'new');
      fs.mkdirSync(unpack);
      await run('/usr/bin/ditto', ['-x', '-k', file, unpack]);
      const newApp = fs.readdirSync(unpack).find((n) => n.endsWith('.app'));
      if (!newApp) throw new Error('The update file looks broken.');
      src = path.join(unpack, newApp);
    }
    ready = { version: latest.version, dir, file, src, pageUrl: latest.pageUrl };
    return ready;
  } finally { busy = false; }
}

// Swap in the downloaded version once Fuzzy Atlas has closed. relaunch: open it again afterwards.
function apply(relaunch) {
  if (!ready || applied) return false;
  const { dir, file, src, version, pageUrl } = ready;
  const logDir = app.getPath('logs');
  fs.mkdirSync(logDir, { recursive: true });
  const log = path.join(logDir, 'update.log');
  if (process.platform === 'darwin') {
    // .../Fuzzy Atlas.app/Contents/MacOS/Fuzzy Atlas -> .../Fuzzy Atlas.app
    const bundle = path.resolve(app.getPath('exe'), '..', '..', '..');
    const parent = path.dirname(bundle);
    // macOS runs apps opened straight from Downloads from a hidden read-only copy.
    // Such a copy can't replace itself, so say what to do instead of failing silently.
    if (bundle.includes('/AppTranslocation/')) {
      throw new Error('macOS is running Fuzzy Atlas from a temporary copy, so it can\'t update itself. Quit it, drag Fuzzy Atlas into your Applications folder, open it from there and press Update again.');
    }
    try { fs.accessSync(parent, fs.constants.W_OK); } catch {
      throw new Error(`Fuzzy Atlas isn't allowed to change the "${parent}" folder. Download the new version from ${pageUrl} and drag it into Applications yourself.`);
    }
    const q = (x) => `'${String(x).replace(/'/g, `'\\''`)}'`; // safe shell quoting
    const B = q(bundle), OLD = q(bundle + '.old'), SRC = q(src);
    // Swap: keep the old app as a backup, copy the new one in, and put the old one
    // back if anything goes wrong. Everything is written to update.log.
    const script = path.join(dir, 'swap.sh');
    fs.writeFileSync(script, `#!/bin/bash
exec >>${q(log)} 2>&1
echo "=== Fuzzy Atlas update to ${version}, $(date) ==="
for i in $(seq 1 150); do kill -0 ${process.pid} 2>/dev/null || break; sleep 0.2; done
rm -rf ${OLD}
if ! mv ${B} ${OLD}; then
  echo "FAILED: could not move the old app aside"
  ${relaunch ? `open ${B}` : ''}; exit 1
fi
if /usr/bin/ditto ${SRC} ${B} && [ -d ${B}/Contents/MacOS ]; then
  xattr -cr ${B} 2>/dev/null
  rm -rf ${OLD}
  echo "OK: updated"
else
  echo "FAILED: could not copy the new app, restoring the old one"
  rm -rf ${B}; mv ${OLD} ${B}
fi
${relaunch ? `open ${B}` : ''}
`);
    spawn('/bin/bash', [script], { detached: true, stdio: 'ignore' }).unref();
  } else if (process.platform === 'win32') {
    const portable = process.env.PORTABLE_EXECUTABLE_FILE; // only the old portable builds (0.8.1 and earlier)
    const script = path.join(dir, 'swap.cmd');
    // Wait for Fuzzy Atlas to close, then run the new installer silently (it reopens the app if asked).
    fs.writeFileSync(script, `@echo off\r
echo === Fuzzy Atlas update to ${version} %date% %time% >> "${log}"\r
:wait\r
tasklist /FI "PID eq ${process.pid}" | find "${process.pid}" >nul && (timeout /t 1 /nobreak >nul & goto wait)\r
timeout /t 2 /nobreak >nul\r
${portable ? `move /y "${file}" "${portable}" >nul 2>nul\r
${relaunch ? `start "" "${portable}"\r\n` : ''}` : `"${file}" /S${relaunch ? ' --force-run' : ''}\r
if errorlevel 1 (echo FAILED: the installer stopped with error %errorlevel% >> "${log}") else (echo OK: updated >> "${log}")\r
`}`);
    spawn('cmd.exe', ['/c', script], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
  } else return false;
  applied = true;
  return true;
}

// Update now: download if needed, then restart into the new version.
async function install(onProgress) {
  if (!latest) await check();
  if (!latest?.asset) throw new Error('No update file for this computer.');
  if (!app.isPackaged) { shell.openExternal(latest.pageUrl); return 'opened'; }
  const r = await prepare(onProgress);
  onProgress('installing');
  if (process.platform !== 'darwin' && process.platform !== 'win32') { shell.showItemInFolder(r.file); return 'downloaded'; }
  apply(true);
  setTimeout(() => app.quit(), 300);
  return 'restarting';
}

// When you quit normally with an update waiting, install it quietly (it's there next time you open the app).
function installOnQuit() {
  if (!ready || applied || !app.isPackaged) return false;
  try { return apply(false); } catch { return false; }
}
const readyVersion = () => (ready && !applied ? ready.version : null);

// After a restart: did the last Mac update fail? Returns the failure line, or null.
function lastResult() {
  try {
    const log = path.join(app.getPath('logs'), 'update.log');
    const text = fs.readFileSync(log, 'utf8');
    const lastRun = text.slice(text.lastIndexOf('=== Fuzzy Atlas update'));
    if (/^REPORTED$/m.test(lastRun)) return null; // already told the person
    const fail = lastRun.match(/^FAILED: (.*)$/m);
    if (!fail) return null;
    fs.appendFileSync(log, 'REPORTED\n');
    return fail[1];
  } catch { return null; }
}

module.exports = { check, install, prepare, installOnQuit, readyVersion, lastResult };
