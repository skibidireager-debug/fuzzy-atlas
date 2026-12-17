// Runs a test file inside Fuzzy Atlas on a virtual screen:  node test/run.js test/smoke.js
const { spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const files = process.argv.slice(2).length ? process.argv.slice(2) : fs.readdirSync(__dirname).filter((f) => /^t-.*\.js$/.test(f)).map((f) => path.join('test', f));
let failed = 0;
for (const f of files) {
  const userData = process.env.KEEP || fs.mkdtempSync(path.join(os.tmpdir(), 'fa-test-'));
  fs.mkdirSync(userData, { recursive: true });
  if (process.env.SEED) fs.cpSync(process.env.SEED, userData, { recursive: true });
  console.log(`\n=== ${f} ===`);
  const electron = path.join(__dirname, '..', 'node_modules', '.bin', 'electron');
  const r = spawnSync('xvfb-run', ['-a', '-s', '-screen 0 1440x900x24', electron, '--no-sandbox', '--disable-gpu-sandbox', path.join(__dirname, '..')], {
    stdio: 'inherit', timeout: Number(process.env.TIMEOUT || 180000),
    env: { ...process.env, ATLAS_TEST: path.resolve(f), ATLAS_USER_DATA: userData, ELECTRON_ENABLE_LOGGING: '0' },
  });
  if (r.status !== 0) { failed++; console.log(`!!! ${f} exited with ${r.status ?? r.signal}`); }
}
process.exit(failed ? 1 : 0);
