// Windows: register Fuzzy Atlas as a web browser, so it shows up in
// Settings › Apps › Default apps and can be picked as the default browser.
// Everything goes under HKEY_CURRENT_USER (this person only), so no admin password is needed.
// Windows never lets an app make itself the default; the person clicks "Set default" in Settings.
// The installer removes these entries when Fuzzy Atlas is uninstalled (build/installer.nsh).
const { execFile } = require('child_process');

const NAME = 'Fuzzy Atlas';
const KEY = 'FuzzyAtlas';
const BASE = `HKCU\\Software\\Clients\\StartMenuInternet\\${KEY}`;

const reg = (args) => new Promise((resolve) => {
  execFile('reg.exe', args, { windowsHide: true }, (err, stdout) => resolve({ ok: !err, out: String(stdout || '') }));
});
const set = (key, name, value) => reg(['add', key, ...(name === null ? ['/ve'] : ['/v', name]), '/t', 'REG_SZ', '/d', value, '/f']);

function entries(exe) {
  const run = `"${exe}"`;
  const icon = `${exe},0`;
  return [
    [BASE, null, NAME],
    [`${BASE}\\Capabilities`, 'ApplicationName', NAME],
    [`${BASE}\\Capabilities`, 'ApplicationDescription', 'An AI web browser'],
    [`${BASE}\\Capabilities`, 'ApplicationIcon', icon],
    [`${BASE}\\Capabilities\\StartMenu`, 'StartMenuInternet', KEY],
    [`${BASE}\\Capabilities\\URLAssociations`, 'http', 'FuzzyAtlasURL'],
    [`${BASE}\\Capabilities\\URLAssociations`, 'https', 'FuzzyAtlasURL'],
    [`${BASE}\\Capabilities\\FileAssociations`, '.html', 'FuzzyAtlasHTML'],
    [`${BASE}\\Capabilities\\FileAssociations`, '.htm', 'FuzzyAtlasHTML'],
    [`${BASE}\\DefaultIcon`, null, icon],
    [`${BASE}\\shell\\open\\command`, null, run],
    ['HKCU\\Software\\Classes\\FuzzyAtlasURL', null, 'Fuzzy Atlas web page'],
    ['HKCU\\Software\\Classes\\FuzzyAtlasURL', 'URL Protocol', ''],
    ['HKCU\\Software\\Classes\\FuzzyAtlasURL\\DefaultIcon', null, icon],
    ['HKCU\\Software\\Classes\\FuzzyAtlasURL\\shell\\open\\command', null, `${run} "%1"`],
    ['HKCU\\Software\\Classes\\FuzzyAtlasHTML', null, 'Fuzzy Atlas HTML document'],
    ['HKCU\\Software\\Classes\\FuzzyAtlasHTML\\DefaultIcon', null, icon],
    ['HKCU\\Software\\Classes\\FuzzyAtlasHTML\\shell\\open\\command', null, `${run} "%1"`],
    // last, so Windows only lists Fuzzy Atlas once everything above is in place
    ['HKCU\\Software\\RegisteredApplications', NAME, `Software\\Clients\\StartMenuInternet\\${KEY}\\Capabilities`],
  ];
}

// Registers (or re-registers if Fuzzy Atlas moved). Returns true when it's in place.
async function register(exe) {
  const now = await reg(['query', `${BASE}\\shell\\open\\command`, '/ve']);
  const listed = await reg(['query', 'HKCU\\Software\\RegisteredApplications', '/v', NAME]);
  if (now.ok && listed.ok && now.out.includes(exe)) return true;
  let ok = true;
  for (const [key, name, value] of entries(exe)) ok = (await set(key, name, value)).ok && ok;
  return ok;
}

// Is Fuzzy Atlas the browser Windows uses for web links?
async function isDefault() {
  const q = (p) => reg(['query', `HKCU\\Software\\Microsoft\\Windows\\Shell\\Associations\\UrlAssociations\\${p}\\UserChoice`, '/v', 'ProgId']);
  const [a, b] = await Promise.all([q('http'), q('https')]);
  return /FuzzyAtlasURL/.test(a.out) && /FuzzyAtlasURL/.test(b.out);
}

// Opens Fuzzy Atlas's own page in Settings › Default apps (Windows 11; Windows 10 opens the list).
const settingsUrl = () => `ms-settings:defaultapps?registeredAppUser=${encodeURIComponent(NAME)}`;

module.exports = { register, isDefault, settingsUrl, entries, NAME, KEY };
