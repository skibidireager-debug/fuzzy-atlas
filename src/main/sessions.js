// Sets up the browsing sessions: your normal one (cookies, sign-ins, kept between restarts)
// and a fresh throwaway one for each private window.
const { app, session, desktopCapturer } = require('electron');
const { registerProtocol } = require('./protocol');
const permissions = require('./permissions');
const downloads = require('./downloads');
const adblock = require('./adblock');

// Look exactly like Chrome to websites. Sites (Google sign-in, WhatsApp Web, Teams...) treat unknown
// browsers worse, and Electron's default adds "Electron/xx" and the app name to the user agent.
function chromeUserAgent() {
  const major = process.versions.chrome.split('.')[0];
  const platform = process.platform === 'darwin' ? 'Macintosh; Intel Mac OS X 10_15_7'
    : process.platform === 'win32' ? 'Windows NT 10.0; Win64; x64' : 'X11; Linux x86_64';
  return `Mozilla/5.0 (${platform}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${major}.0.0.0 Safari/537.36`;
}

const ready = new WeakSet();
function configure(ses, { isPrivate = false } = {}) {
  if (ready.has(ses)) return ses;
  ready.add(ses);
  ses.setUserAgent(chromeUserAgent());
  registerProtocol(ses);
  permissions.setup(ses);
  downloads.attach(ses, { isPrivate });
  adblock.hook(ses);
  // Screen sharing (Google Meet "Present", Zoom web...): the Mac's own picker where available, ours elsewhere.
  ses.setDisplayMediaRequestHandler((request, callback) => {
    require('./screenpicker').pick(request).then((choice) => callback(choice || {})).catch(() => callback({}));
  }, { useSystemPicker: true });
  return ses;
}

const privates = new Set();
function privateSession(n) {
  const ses = session.fromPartition(`private-${n}-${Date.now()}`);
  privates.add(ses);
  return configure(ses, { isPrivate: true });
}

function dropPrivate(ses) {
  if (!privates.has(ses)) return;
  privates.delete(ses);
  ses.clearStorageData().catch(() => {});
  ses.clearCache().catch(() => {});
}

function setupDefault() {
  app.userAgentFallback = chromeUserAgent();
  configure(session.defaultSession);
}

module.exports = { setupDefault, configure, privateSession, dropPrivate, chromeUserAgent, privates };
