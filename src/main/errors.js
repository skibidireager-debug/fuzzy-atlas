// Friendly error pages ("This site can't be reached") drawn into Chromium's blank error page.
const { app } = require('electron');
const { S, settings } = require('./state');
const { hostOf, searchUrl } = require('./urls');

const certAllowed = new Map();    // host -> certificate fingerprint the person chose to trust (until restart)
const certSeen = new Map();       // host -> fingerprint of the last bad certificate we saw

function setup() {
  app.on('certificate-error', (e, _wc, url, _error, cert, callback) => {
    const host = hostOf(url);
    certSeen.set(host, cert.fingerprint);
    if (certAllowed.get(host) === cert.fingerprint) { e.preventDefault(); callback(true); } else callback(false);
  });
}

function describe(code, url) {
  const host = hostOf(url) || url;
  if (code <= -200 && code > -300) return { title: 'Your connection is not private', text: `Someone might be trying to steal your information from ${host} (for example passwords, messages or credit cards). The site's security certificate isn't valid.`, cert: true };
  switch (code) {
    case -105: case -137: return { title: 'This site can\'t be reached', text: `${host}'s server IP address could not be found. Check the spelling, or search for it instead.`, search: true };
    case -106: return { title: 'No internet', text: 'Check your Wi-Fi or network cable, then try again.' };
    case -102: return { title: 'This site can\'t be reached', text: `${host} refused to connect.` };
    case -7: case -118: return { title: 'This site can\'t be reached', text: `${host} took too long to respond.` };
    case -100: case -101: return { title: 'This site can\'t be reached', text: `The connection to ${host} was interrupted.` };
    case -310: return { title: 'This page isn\'t working', text: `${host} redirected you too many times. Clearing this site's cookies may help.` };
    case -324: return { title: 'This page isn\'t working', text: `${host} didn't send any data.` };
    case -20: return { title: 'This page was blocked', text: `Fuzzy Atlas's ad blocker blocked ${host}. Turn the ad blocker off for this site from the shield in the address bar.` };
    case -21: return { title: 'Network changed', text: 'Your network connection changed. Try again.' };
    case -300: return { title: 'Invalid address', text: 'This web address isn\'t valid.' };
    case -302: case -301: return { title: 'Can\'t open this link', text: 'This kind of link can only be opened by another app.' };
    default: return { title: 'This page couldn\'t load', text: `Something went wrong loading ${host}.` };
  }
}

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function html({ code, desc, url }) {
  const d = describe(code, url);
  const dark = require('electron').nativeTheme.shouldUseDarkColors;
  const fg = dark ? '#e8e8ee' : '#1d1d22', sub = dark ? '#a4a4b2' : '#5d5d6b', bg = dark ? '#1c1c21' : '#ffffff', acc = settings().accent || '#7c5cff';
  const icon = d.cert
    ? '<svg width="56" height="56" viewBox="0 0 24 24" fill="none" stroke="#e5484d" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="M12 8v5"/><path d="M12 16h.01"/></svg>'
    : '<svg width="56" height="56" viewBox="0 0 24 24" fill="none" stroke="' + sub + '" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="M8 15s1.5-2 4-2 4 2 4 2"/><path d="M9 9h.01M15 9h.01"/></svg>';
  return `<div style="all:initial;position:fixed;inset:0;background:${bg};color:${fg};font:15px/1.55 -apple-system,BlinkMacSystemFont,'Segoe UI',system-ui,sans-serif;display:flex;align-items:center;justify-content:center;">
  <div style="max-width:560px;padding:40px;">
    ${icon}
    <h1 style="font-size:26px;font-weight:650;margin:18px 0 10px;letter-spacing:-0.01em;">${esc(d.title)}</h1>
    <p style="margin:0 0 8px;color:${sub};">${esc(d.text)}</p>
    <p style="margin:0 0 26px;color:${sub};font-size:12.5px;font-family:ui-monospace,Menlo,Consolas,monospace;">${esc(desc || '')}</p>
    <div style="display:flex;gap:10px;flex-wrap:wrap;">
      <button id="fa-retry" style="all:unset;cursor:pointer;background:${acc};color:#fff;padding:9px 18px;border-radius:999px;font-weight:600;">Try again</button>
      ${d.search ? `<button id="fa-search" style="all:unset;cursor:pointer;border:1px solid ${dark ? '#3a3a44' : '#d6d6de'};padding:8px 17px;border-radius:999px;font-weight:600;">Search for ${esc(hostOf(url) || url)}</button>` : ''}
      ${d.cert ? `<button id="fa-proceed" style="all:unset;cursor:pointer;color:${sub};padding:9px 6px;text-decoration:underline;">Go to ${esc(hostOf(url))} anyway (unsafe)</button>` : ''}
    </div>
  </div></div>`;
}

function show(tab, wc, err) {
  const code = `(() => {
    const go = (u) => { location.href = u; };
    document.documentElement.innerHTML = '<head><title>' + ${JSON.stringify(esc(hostOf(err.url) || 'Error'))} + '</title></head><body>' + ${JSON.stringify(html(err))} + '</body>';
    const r = document.getElementById('fa-retry'); if (r) r.onclick = () => go(${JSON.stringify(err.url)});
    const s = document.getElementById('fa-search'); if (s) s.onclick = () => go(${JSON.stringify(searchUrl(hostOf(err.url) || err.url, settings()))});
    const p = document.getElementById('fa-proceed'); if (p) p.onclick = () => go(${JSON.stringify('atlas://proceed/?url=' + encodeURIComponent(err.url))});
  })()`;
  const inject = () => { if (!wc.isDestroyed() && tab.error && tab.error.url === err.url) wc.executeJavaScript(code).catch(() => {}); };
  wc.once('dom-ready', inject);
  setTimeout(inject, 300);
}

// The "go anyway" button on a certificate error navigates to atlas://proceed/?url=...; the tab intercepts it.
function proceed(tab, url) {
  const host = hostOf(url);
  if (!certSeen.has(host)) return false;
  certAllowed.set(host, certSeen.get(host));
  tab.load(url);
  return true;
}

module.exports = { setup, show, proceed, describe };
