// Keyboard shortcuts (the same ones Chrome uses). On a Mac most of them live in the menu bar;
// on Windows and Linux they are handled here so they work wherever the keyboard focus is.
const { run } = require('./commands');

const isMac = process.platform === 'darwin';

// [command, arg, mac accelerator(s), windows/linux accelerator(s)]
const TABLE = [
  ['new-tab', null, 'Cmd+T', 'Ctrl+T'],
  ['new-window', null, 'Cmd+N', 'Ctrl+N'],
  ['new-private-window', null, 'Cmd+Shift+N', 'Ctrl+Shift+N'],
  ['close-tab', null, 'Cmd+W', ['Ctrl+W', 'Ctrl+F4']],
  ['close-window', null, 'Cmd+Shift+W', 'Ctrl+Shift+W'],
  ['reopen-closed-tab', null, 'Cmd+Shift+T', 'Ctrl+Shift+T'],
  ['focus-address', null, ['Cmd+L', 'Alt+Cmd+F'], ['Ctrl+L', 'Alt+D', 'F6']],
  ['reload', null, 'Cmd+R', ['Ctrl+R', 'F5']],
  ['force-reload', null, 'Cmd+Shift+R', ['Ctrl+Shift+R', 'Ctrl+F5', 'Shift+F5']],
  ['back', null, 'Cmd+[', ['Alt+Left']],
  ['forward', null, 'Cmd+]', ['Alt+Right']],
  ['home', null, 'Cmd+Shift+H', 'Alt+Home'],
  ['next-tab', null, ['Ctrl+Tab', 'Alt+Cmd+Right', 'Cmd+Shift+]'], ['Ctrl+Tab', 'Ctrl+PageDown']],
  ['prev-tab', null, ['Ctrl+Shift+Tab', 'Alt+Cmd+Left', 'Cmd+Shift+['], ['Ctrl+Shift+Tab', 'Ctrl+PageUp']],
  ...[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => ['select-tab', n, `Cmd+${n}`, [`Ctrl+${n}`, `Alt+${n}`]]),
  ['zoom-in', null, ['Cmd+=', 'Cmd+Shift+=', 'Cmd+Plus'], ['Ctrl+=', 'Ctrl+Shift+=', 'Ctrl+Plus']],
  ['zoom-out', null, 'Cmd+-', 'Ctrl+-'],
  ['zoom-reset', null, 'Cmd+0', 'Ctrl+0'],
  ['find', null, 'Cmd+F', 'Ctrl+F'],
  ['find-next', null, 'Cmd+G', ['Ctrl+G', 'F3']],
  ['find-prev', null, 'Cmd+Shift+G', ['Ctrl+Shift+G', 'Shift+F3']],
  ['print', null, 'Cmd+P', 'Ctrl+P'],
  ['bookmark-page', null, 'Cmd+D', 'Ctrl+D'],
  ['toggle-bookmarks-bar', null, 'Cmd+Shift+B', 'Ctrl+Shift+B'],
  ['bookmarks', null, 'Alt+Cmd+B', 'Ctrl+Shift+O'],
  ['history', null, 'Cmd+Y', 'Ctrl+H'],
  ['downloads', null, 'Cmd+Shift+J', 'Ctrl+J'],
  ['settings', null, 'Cmd+,', 'Ctrl+,'],
  ['clear-data', null, 'Cmd+Shift+Backspace', 'Ctrl+Shift+Delete'],
  ['devtools', null, ['Alt+Cmd+I', 'Alt+Cmd+J'], ['F12', 'Ctrl+Shift+I', 'Ctrl+Shift+J']],
  ['view-source', null, 'Alt+Cmd+U', 'Ctrl+U'],
  ['fullscreen', null, 'Ctrl+Cmd+F', 'F11'],
  ['screenshot', null, 'Cmd+Shift+S', 'Ctrl+Shift+S'],
];

function parse(acc) {
  const parts = acc.split('+');
  let key = parts.pop();
  if (key === '' ) key = '+';
  const mods = new Set(parts.map((p) => p.toLowerCase()));
  return { key, cmd: mods.has('cmd'), ctrl: mods.has('ctrl'), alt: mods.has('alt'), shift: mods.has('shift') };
}

const CODE = { '=': 'Equal', '-': 'Minus', '[': 'BracketLeft', ']': 'BracketRight', ',': 'Comma', '.': 'Period', Left: 'ArrowLeft', Right: 'ArrowRight', Plus: 'NumpadAdd' };

function matches(p, input) {
  if (!!input.meta !== p.cmd || !!input.control !== p.ctrl || !!input.alt !== p.alt || !!input.shift !== p.shift) return false;
  const k = p.key;
  if (CODE[k]) return input.code === CODE[k] || (k === '=' && input.key === '=') || (k === 'Plus' && input.key === '+');
  if (/^F\d{1,2}$/.test(k) || ['Tab', 'PageUp', 'PageDown', 'Home', 'Backspace', 'Delete'].includes(k)) return input.key === k || input.code === k;
  if (/^\d$/.test(k)) return input.code === 'Digit' + k || input.key === k;
  return String(input.key).toLowerCase() === k.toLowerCase() || input.code === 'Key' + k.toUpperCase();
}

// On a Mac the first shortcut of each command lives in the menu bar (macOS handles it);
// every other one is handled here. On Windows and Linux everything is handled here.
const compiled = TABLE.flatMap(([cmd, arg, mac, other]) => [].concat(isMac ? mac : other).map((acc, i) => ({ cmd, arg, p: parse(acc), inMenu: isMac && i === 0 && !/^Ctrl\+/.test(acc) })));

function handle(win, input, where) {
  if (input.type !== 'keyDown') return false;
  if (input.key === 'Escape') {
    if (win.pageFullscreenTab) { win.pageFullscreenTab.wc?.executeJavaScript('document.fullscreenElement && document.exitFullscreen()', true).catch(() => {}); return true; }
    if (where === 'overlay' && win.overlay.isOpen()) { win.overlay.hide(); win.focusActive(); return true; }
    if (where === 'page' && win.overlay.isOpen()) win.overlay.hide();
    if (where === 'page' && win.active()?.loading) win.stop();
    return false;
  }
  for (const s of compiled) {
    if (!matches(s.p, input)) continue;
    if (s.inMenu) return false; // the Mac menu bar runs it
    run(s.cmd, win, s.arg);
    return true;
  }
  return false;
}

// Accelerator for a command, for the menu bar ("CmdOrCtrl" style strings Electron understands).
function acceleratorFor(cmd, arg = null) {
  const row = TABLE.find((r) => r[0] === cmd && r[1] === arg);
  if (!row) return undefined;
  const first = [].concat(isMac ? row[2] : row[3])[0];
  if (isMac && /^Ctrl\+/.test(first)) return undefined;
  return first.replace(/\bCmd\b/, 'Command').replace(/\bCtrl\b/, 'Control').replace(/\bAlt\b/, isMac ? 'Option' : 'Alt');
}

module.exports = { handle, acceleratorFor, TABLE };
