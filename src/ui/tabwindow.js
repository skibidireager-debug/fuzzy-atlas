// Toolbar for a tab that was dragged out into its own window.
const M = window.fuzzy;
const $ = (id) => document.getElementById(id);
let typing = false;
M.onEvent('tw:state', (s) => {
  if (!typing) $('tw-url').value = s.url || '';
  $('tw-back').disabled = !s.canGoBack;
  $('tw-forward').disabled = !s.canGoForward;
  $('tw-reload').classList.toggle('loading', !!s.loading);
  $('tw-reload').title = s.loading ? 'Stop' : 'Reload';
  $('tw-reload').dataset.loading = s.loading ? '1' : '';
  const ic = $('tw-icon');
  if (s.favicon) { ic.innerHTML = ''; const img = document.createElement('img'); img.src = s.favicon; img.onerror = () => { ic.innerHTML = '<span class="logo-dot small"></span>'; }; ic.appendChild(img); }
  else ic.innerHTML = '<span class="logo-dot small"></span>';
  document.title = s.title || s.url || 'Fuzzy Atlas';
});
M.onEvent('tw:focus-address', () => { $('tw-url').focus(); $('tw-url').select(); });
$('tw-back').onclick = () => M.tw('back');
$('tw-forward').onclick = () => M.tw('forward');
$('tw-reload').onclick = () => M.tw($('tw-reload').dataset.loading ? 'stop' : 'reload');
$('tw-putback').onclick = () => M.tw('put-back');
$('tw-url').addEventListener('focus', () => { typing = true; $('tw-url').select(); });
$('tw-url').addEventListener('blur', () => { typing = false; });
$('tw-form').onsubmit = (e) => { e.preventDefault(); M.tw('go', $('tw-url').value); $('tw-url').blur(); };
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && typing) $('tw-url').blur(); });

// same look as the main window
M.getSettings().then((s) => {
  const r = document.documentElement;
  r.dataset.theme = s.theme || 'system';
  r.style.setProperty('--brand1', (s.autoAccent !== false && s.wallAccents?.[s.background]) || s.accent || '#3b82f6');
  window.useFont(r, s.fontFamily || 'caveat', s.fontSize);
  r.style.setProperty('--radius', (s.radius ?? 14) + 'px');
}).catch(() => {});
