// Updates: Fuzzy Atlas checks GitHub Releases, downloads the new version, swaps it in and restarts.
// (Works without paid code signing.) Same release file names as Fuzzy Atlas 0.x, so old versions update to this one.
const { app, shell, dialog } = require('electron');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { S, settings } = require('./state');

const REPO = require('../../package.json').updateRepo;
let latest = null;
let busy = false;

function newer(a, b) {
  const pa = String(a).replace(/^v/, '').split('.').map(Number), pb = String(b).replace(/^v/, '').split('.').map(Number);
  for (let i = 0; i < 3; i++) if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0);
  return false;
}

function pickAsset(assets) {
  const want = process.platform === 'darwin' ? (process.arch === 'arm64' ? /Mac-AppleChip.*\.zip$/ : /Mac-Intel.*\.zip$/) : /Windows\.exe$/;
  return (assets || []).find((a) => want.test(a.name));
}

async function check() {
  if (!REPO) return { available: false };
  const res = await fetch(`https://api.github.com/repos/${REPO}/releases/latest`, { headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'Fuzzy-Atlas' } });
  if (!res.ok) throw new Error(res.status === 404 ? 'No releases yet.' : `GitHub said ${res.status}`);
  const r = await res.json();
  const version = String(r.tag_name || '').replace(/^v/, '');
  const asset = pickAsset(r.assets);
  latest = { version, notes: r.body || '', asset, page: r.html_url };
  const available = newer(version, app.getVersion()) && !!asset;
  S.update = available ? { version } : null;
  for (const w of S.windows) w.changed();
  return { current: app.getVersion(), latest: version, available };
}

async function checkNow(win, interactive = false) {
  try {
    const r = await check();
    if (interactive) win?.send('toast', { text: r.available ? `Fuzzy Atlas ${r.latest} is ready to install.` : `You're up to date (Fuzzy Atlas ${app.getVersion()}).`, action: r.available ? { label: 'Update now', cmd: 'install-update' } : null });
    return r;
  } catch (e) {
    if (interactive) win?.send('toast', { text: `Couldn't check for updates: ${e.message}`, kind: 'warn' });
    return { available: false, error: e.message };
  }
}

async function download(url, dest, onProgress) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Download failed (${res.status})`);
  const total = Number(res.headers.get('content-length')) || 0;
  const out = fs.createWriteStream(dest);
  const reader = res.body.getReader();
  let got = 0, last = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    got += value.length;
    if (!out.write(Buffer.from(value))) await new Promise((r) => out.once('drain', r));
    if (total && Date.now() - last > 200) { last = Date.now(); onProgress(got / total); }
  }
  await new Promise((r, j) => out.end((e) => (e ? j(e) : r())));
}

const q = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;

async function install(win) {
  if (busy) return;
  const say = (text, kind) => win?.send('toast', { text, kind, duration: 8000 });
  try {
    if (!latest) await check();
    if (!latest?.asset || !newer(latest.version, app.getVersion())) { say('You already have the newest version.'); return; }
    if (!app.isPackaged) { shell.openExternal(latest.page); return; }
    busy = true;
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fuzzy-atlas-update-'));
    const file = path.join(dir, latest.asset.name);
    say(`Downloading Fuzzy Atlas ${latest.version}…`);
    await download(latest.asset.browser_download_url, file, (p) => win?.send('update-progress', p));
    win?.send('update-progress', 1);
    const logDir = app.getPath('logs');
    fs.mkdirSync(logDir, { recursive: true });
    const log = path.join(logDir, 'update.log');
    if (process.platform === 'darwin') {
      const bundle = path.resolve(app.getPath('exe'), '..', '..', '..');
      const parent = path.dirname(bundle);
      if (bundle.includes('/AppTranslocation/')) throw new Error('macOS is running Fuzzy Atlas from a temporary copy. Drag Fuzzy Atlas into Applications, open it from there and update again.');
      try { fs.accessSync(parent, fs.constants.W_OK); } catch { throw new Error(`Fuzzy Atlas can't change the "${parent}" folder. Download the new version from GitHub and drag it into Applications.`); }
      const unpack = path.join(dir, 'new');
      fs.mkdirSync(unpack);
      await new Promise((res, rej) => { const p = spawn('/usr/bin/ditto', ['-x', '-k', file, unpack]); p.on('exit', (c) => (c === 0 ? res() : rej(new Error('Couldn\'t unpack the update.')))); p.on('error', rej); });
      const newApp = fs.readdirSync(unpack).find((n) => n.endsWith('.app'));
      if (!newApp) throw new Error('The update file looks broken.');
      const B = q(bundle), OLD = q(bundle + '.old'), SRC = q(path.join(unpack, newApp));
      const script = path.join(dir, 'swap.sh');
      fs.writeFileSync(script, `#!/bin/bash
exec >>${q(log)} 2>&1
echo "=== Fuzzy Atlas update to ${latest.version}, $(date) ==="
for i in $(seq 1 150); do kill -0 ${process.pid} 2>/dev/null || break; sleep 0.2; done
rm -rf ${OLD}
if ! mv ${B} ${OLD}; then echo "FAILED: could not move the old app aside"; open ${B}; exit 1; fi
if /usr/bin/ditto ${SRC} ${B} && [ -d ${B}/Contents/MacOS ]; then
  xattr -cr ${B} 2>/dev/null; rm -rf ${OLD}; echo "OK: updated"
else
  echo "FAILED: could not copy the new app, restoring the old one"; rm -rf ${B}; mv ${OLD} ${B}
fi
open ${B}
`);
      const child = spawn('/bin/bash', [script], { detached: true, stdio: 'ignore' });
      await new Promise((res, rej) => { child.once('spawn', res); child.once('error', rej); });
      child.unref();
    } else if (process.platform === 'win32') {
      const script = path.join(dir, 'swap.cmd');
      fs.writeFileSync(script, `@echo off\r
echo === Fuzzy Atlas update to ${latest.version} %date% %time% >> "${log}"\r
:wait\r
tasklist /FI "PID eq ${process.pid}" | find "${process.pid}" >nul && (timeout /t 1 /nobreak >nul & goto wait)\r
timeout /t 2 /nobreak >nul\r
"${file}" /S --force-run\r
if errorlevel 1 (echo FAILED: the installer stopped with error %errorlevel% >> "${log}") else (echo OK: updated >> "${log}")\r
`);
      spawn('cmd.exe', ['/c', script], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
    } else { shell.showItemInFolder(file); busy = false; return; }
    require('./sessionstore').saveNow();
    setTimeout(() => app.quit(), 300);
  } catch (e) {
    busy = false;
    say(`The update didn't install: ${e.message}`, 'warn');
  }
}

function lastFailure() {
  try {
    const log = path.join(app.getPath('logs'), 'update.log');
    const text = fs.readFileSync(log, 'utf8');
    const last = text.slice(text.lastIndexOf('=== Fuzzy Atlas update'));
    if (/^REPORTED$/m.test(last)) return null;
    const fail = last.match(/^FAILED: (.*)$/m);
    if (!fail) return null;
    fs.appendFileSync(log, 'REPORTED\n');
    return fail[1];
  } catch { return null; }
}

function schedule() {
  const tick = () => { if (settings().autoUpdate !== false) check().catch(() => {}); };
  setTimeout(tick, 8000);
  setInterval(tick, 6 * 60 * 60 * 1000);
}

module.exports = { check, checkNow, install, schedule, lastFailure, newer };
