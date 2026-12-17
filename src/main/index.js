// Fuzzy Atlas — a web browser with your Google account, wallpapers, a sidebar of your own sites,
// and Claude (from the Claude app) able to use it for you.
const { app, protocol, Menu, nativeTheme, session } = require('electron');
const path = require('path');

protocol.registerSchemesAsPrivileged([
  { scheme: 'atlas', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true, codeCache: true } },
]);
if (process.env.ATLAS_USER_DATA) app.setPath('userData', process.env.ATLAS_USER_DATA);

// An unexpected error must never freeze the browser behind an error box: write it to a log and carry on.
function logError(kind, e) {
  const line = `${new Date().toISOString()} ${kind}: ${e && e.stack || e}\n`;
  console.error(line);
  try {
    const dir = app.getPath('logs');
    require('fs').mkdirSync(dir, { recursive: true });
    require('fs').appendFileSync(path.join(dir, 'errors.log'), line);
  } catch {}
}
process.on('uncaughtException', (e) => logError('error', e));
process.on('unhandledRejection', (e) => logError('promise', e));
if (process.platform === 'win32') app.setAppUserModelId('app.fuzzyatlas.browser');

const pendingUrls = [];
const urlsFromArgv = (argv) => argv
  .filter((a) => /^(https?|file):\/\//i.test(a) || /\.(html?|pdf|svg)$/i.test(a))
  .map((a) => (/^[a-z]+:/i.test(a) ? a : require('url').pathToFileURL(path.resolve(a)).href));

if (!app.requestSingleInstanceLock() && !process.env.ATLAS_TEST) {
  app.quit();
} else {
  pendingUrls.push(...urlsFromArgv(process.argv.slice(app.isPackaged ? 1 : 2)));
  app.on('second-instance', (_e, argv) => {
    const urls = urlsFromArgv(argv.slice(1));
    if (urls.length) urls.forEach(openFromOutside);
    else focusOrCreate();
  });
  app.on('open-url', (e, url) => { e.preventDefault(); openFromOutside(url); });
  app.on('open-file', (e, file) => { e.preventDefault(); openFromOutside(require('url').pathToFileURL(file).href); });
  app.whenReady().then(start).catch((e) => { console.error(e); });
}

let started = false;
function openFromOutside(url) {
  if (!started) { pendingUrls.push(url); return; }
  const { activeWindow } = require('./state');
  const { AtlasWindow } = require('./window');
  const w = activeWindow({ allowPrivate: false });
  if (!w) { new AtlasWindow({ url }); return; }
  if (w.win.isMinimized()) w.win.restore();
  w.win.show(); w.win.focus();
  w.newTab(url);
}
function focusOrCreate() {
  const { activeWindow } = require('./state');
  const w = activeWindow();
  if (w) { if (w.win.isMinimized()) w.win.restore(); w.win.show(); w.win.focus(); }
  else new (require('./window').AtlasWindow)();
}

async function start() {
  const state = require('./state');
  state.init();
  const { S, settings } = state;
  nativeTheme.themeSource = settings().theme;
  require('./downloads').init();
  require('./migrate').run();
  require('./sidebar').ensureDefaults();
  require('./sessions').setupDefault();
  require('./errors').setup();
  require('./ipc').register();
  Menu.setApplicationMenu(require('./menus').appMenu());

  const { AtlasWindow } = require('./window');
  if (!process.env.ATLAS_NO_WINDOW) {
    for (const w of require('./sessionstore').startupWindows()) new AtlasWindow({ restore: w, bounds: w.bounds });
  }
  started = true;
  for (const u of pendingUrls.splice(0)) openFromOutside(u);

  require('./google').init();
  require('./wallpapers').startDailyTimer();
  require('./adblock').start([session.defaultSession]).catch(() => {});
  require('./bridge').start();
  if (!S.testing) require('./updater').schedule();
  const failed = require('./updater').lastFailure();
  if (failed) setTimeout(() => state.activeWindow()?.send('toast', { text: `The last update didn't install: ${failed}`, kind: 'warn', duration: 12000 }), 3000);
  startMemorySaver();

  app.on('activate', () => { if (![...S.windows].some((w) => !w.closed)) new AtlasWindow(); });
  if (process.env.ATLAS_TEST) setTimeout(() => require(process.env.ATLAS_TEST)(), 300);
}

// Memory saver: tabs you haven't looked at for a while go to sleep (they wake up when you click them).
function startMemorySaver() {
  const { S, settings } = require('./state');
  const A = require('./automation');
  setInterval(async () => {
    const st = settings();
    if (!st.memorySaver) return;
    const limit = (st.memorySaverMinutes || 60) * 60000;
    for (const w of S.windows) {
      for (const t of w.tabs) {
        if (!t.wc || t.pinned || t.audible || t.loading || t.id === w.activeId || Date.now() - t.lastActive < limit) continue;
        if (w.splitShown() && (w.split.left === t.id || w.split.right === t.id)) continue;
        if (w.claude?.tabId === t.id) continue;
        // never lose something you typed
        const dirty = await A.inPage(t.wc, `[...document.querySelectorAll('input,textarea')].some((e) => !/hidden|submit|button|checkbox|radio/.test(e.type) && e.value && e.value !== e.defaultValue) || !!document.querySelector('[contenteditable=""]:focus,[contenteditable=true]:focus')`).catch(() => true);
        if (!dirty && t.discard()) w.changed();
      }
    }
  }, 60000);
}

app.on('window-all-closed', () => { if (process.platform !== 'darwin' || process.env.ATLAS_TEST) app.quit(); });
app.on('before-quit', () => {
  const { S } = require('./state');
  if (!S.settings) return;
  S.quitting = true;
  try { require('./sessionstore').saveNow(); } catch (e) { console.error(e); }
});
app.on('will-quit', () => {
  try { require('./bridge').stop(); } catch {}
  try { require('./store').flushAll(); } catch {}
});
