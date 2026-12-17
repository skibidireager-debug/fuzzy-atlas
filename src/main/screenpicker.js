// "Choose what to share" for screen sharing (Google Meet, Zoom on the web...) on computers
// without a system picker. Shows screens and windows with previews; nothing is shared until you pick.
const { desktopCapturer, webContents } = require('electron');
const { S } = require('./state');

async function pick(request) {
  const wc = request.frame ? webContents.fromFrame(request.frame) : null;
  const owner = wc ? require('./permissions').ownerOf(wc) : null;
  const win = owner?.win || [...S.windows].find((w) => !w.closed);
  if (!win || S.testing) return null;
  const sources = await desktopCapturer.getSources({ types: ['screen', 'window'], thumbnailSize: { width: 320, height: 200 }, fetchWindowIcons: false });
  if (!sources.length) return null;
  const items = sources.slice(0, 24).map((s) => ({ id: s.id, name: s.name, kind: s.id.startsWith('screen') ? 'screen' : 'window', thumb: s.thumbnail.isEmpty() ? '' : s.thumbnail.toDataURL() }));
  const origin = request.securityOrigin || '';
  const choice = await new Promise((resolve) => {
    win.screenPick = resolve;
    win.showScreenPicker({ items, origin, audio: process.platform === 'win32' && !!request.audioRequested });
  });
  win.screenPick = null;
  if (!choice?.id) return null;
  const src = sources.find((s) => s.id === choice.id);
  if (!src) return null;
  return { video: src, ...(choice.audio && process.platform === 'win32' ? { audio: 'loopback' } : {}) };
}

module.exports = { pick };
