// Test helpers. Tests run inside the real app (main process) under a virtual screen.
const { app } = require('electron');
const http = require('http');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0, passes = 0;
const results = [];

function ok(cond, msg) {
  if (cond) { passes++; results.push('  ✓ ' + msg); }
  else { failures++; results.push('  ✗ ' + msg); }
  process.stdout.write((cond ? '  ✓ ' : '  ✗ ') + msg + '\n');
}

async function until(fn, { timeout = 8000, every = 50, msg = 'condition' } = {}) {
  const t0 = Date.now();
  let last;
  while (Date.now() - t0 < timeout) {
    try { last = await fn(); if (last) return last; } catch (e) { last = e; }
    await sleep(every);
  }
  throw new Error('Timed out waiting for ' + msg + (last instanceof Error ? ': ' + last.message : ''));
}

// A small local website for the tests.
function serve(pages) {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const u = new URL(req.url, 'http://x');
      const page = pages[u.pathname];
      if (!page) { res.writeHead(404); res.end('nope'); return; }
      if (typeof page === 'function') return page(req, res, u);
      const type = page.type || 'text/html; charset=utf-8';
      res.writeHead(page.status || 200, { 'Content-Type': type, ...(page.headers || {}) });
      res.end(page.body);
    });
    server.listen(0, '127.0.0.1', () => resolve({ server, base: `http://127.0.0.1:${server.address().port}` }));
  });
}

function shot(name) {
  const dir = '/tmp/fa-shots';
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, name + '.png');
  try { execFileSync('import', ['-window', 'root', file], { env: process.env, timeout: 10000 }); } catch (e) { console.log('screenshot failed', e.message); }
  return file;
}

function finish() {
  console.log(`\nRESULT ${passes} passed, ${failures} failed`);
  setTimeout(() => app.exit(failures ? 1 : 0), 200);
}

function main() {
  const { S } = require('../src/main/state');
  return { S, win: () => [...S.windows][0] };
}

module.exports = { sleep, ok, until, serve, shot, finish, main, get failures() { return failures; } };
