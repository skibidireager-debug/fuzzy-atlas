// Talking to Claude from the browser: "Ask Claude" opens the Claude app with your page ready to discuss,
// and "Connect" installs the Fuzzy Atlas extension in the Claude app so Claude can use the browser for you.
const { app, shell, dialog } = require('electron');
const fs = require('fs');
const path = require('path');
const { S, settings } = require('./state');
const { isWeb } = require('./urls');

const hasClaudeApp = () => !!app.getApplicationNameForProtocol('claude://claude.ai/new');

function bundlePath() {
  const packaged = path.join(process.resourcesPath || '', 'fuzzy-atlas.mcpb');
  if (app.isPackaged && fs.existsSync(packaged)) return packaged;
  const dev = path.join(__dirname, '..', '..', 'build', 'fuzzy-atlas.mcpb');
  return fs.existsSync(dev) ? dev : null;
}

function prompt(win, ctx = {}) {
  const tab = win?.active();
  const url = ctx.url || (tab && isWeb(tab.url) ? tab.url : '');
  const title = ctx.title || tab?.title || '';
  if (ctx.task) return `Use my Fuzzy Atlas browser to ${String(ctx.task).slice(0, 2000)}`;
  if (ctx.selection) return `In my Fuzzy Atlas browser I selected this on “${title}” (${url}):\n\n"${ctx.selection.slice(0, 3000)}"\n\n`;
  if (url) return `Use my Fuzzy Atlas browser. I'm on “${title}” (${url}). `;
  return 'Use my Fuzzy Atlas browser to ';
}

async function ask(win, ctx = {}) {
  if (!hasClaudeApp()) return needApp(win);
  if (!settings().claudeConnectedAt) {
    const r = S.testing ? { response: 1 } : await dialog.showMessageBox(win?.win, {
      type: 'question', buttons: ['Connect first', 'Just open Claude'], defaultId: 0, cancelId: 1,
      message: 'Let Claude use Fuzzy Atlas?',
      detail: 'Connect once, and Claude (in the Claude app) can open pages, read them, click and type in Fuzzy Atlas when you ask it to. You\'ll always see when it\'s working, and can stop it.',
    });
    if (r.response === 0) return connect(win);
  }
  const url = 'claude://claude.ai/new?q=' + encodeURIComponent(prompt(win, ctx));
  await shell.openExternal(url).catch(() => needApp(win));
}

function needApp(win) {
  win?.send('toast', { text: 'Get the Claude app first, then come back and press Connect.', action: { label: 'Download Claude', cmd: 'open-url', arg: 'https://claude.ai/download' } });
}

async function connect(win) {
  const file = bundlePath();
  if (!file) { win?.send('toast', { text: 'The Claude extension file is missing from this copy of Fuzzy Atlas.', kind: 'warn' }); return false; }
  if (!hasClaudeApp()) { needApp(win); return false; }
  // copy it somewhere normal so the Claude app can open it, then open it (the Claude app shows "Install")
  const out = path.join(app.getPath('userData'), 'Fuzzy Atlas for Claude.mcpb');
  fs.copyFileSync(file, out);
  require('./bridge').allowClaude();
  const err = await shell.openPath(out);
  if (err) { shell.showItemInFolder(out); win?.send('toast', { text: 'In the Claude app: Settings › Extensions › Advanced settings › Install Extension…, then pick “Fuzzy Atlas for Claude”.', duration: 15000 }); return false; }
  win?.send('toast', { text: 'In the Claude app, click Install. Then ask Claude to do things in your browser.', duration: 12000 });
  return true;
}

function status() {
  return { appInstalled: hasClaudeApp(), connectedAt: settings().claudeConnectedAt || 0, enabled: settings().claudeEnabled !== false, bundle: !!bundlePath(), bridge: require('./bridge').info() };
}

function revealBundle() {
  const file = bundlePath();
  if (!file) return false;
  const out = path.join(app.getPath('userData'), 'Fuzzy Atlas for Claude.mcpb');
  fs.copyFileSync(file, out);
  shell.showItemInFolder(out);
  return true;
}

module.exports = { ask, connect, status, revealBundle, hasClaudeApp };
