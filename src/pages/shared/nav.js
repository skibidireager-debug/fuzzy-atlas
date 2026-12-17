// Left menu shared by History, Bookmarks and Downloads.
(() => {
  const { icon } = window.FA;
  const here = location.hostname;
  const links = [['history', 'History', 'history'], ['bookmarks', 'Bookmarks', 'star'], ['downloads', 'Downloads', 'download'], ['settings', 'Settings', 'gear']];
  const nav = document.getElementById('nav');
  if (nav) nav.innerHTML = '<div class="brand"><img src="atlas://assets/icon.png" alt="">Fuzzy Atlas</div>' +
    links.map(([h, label, ic]) => `<a class="nav${h === here ? ' on' : ''}" href="atlas://${h}/">${icon(ic, 17)}${label}</a>`).join('');
  window.FA.favImg = (url) => {
    const h = window.FA.host(url);
    const colors = ['#7c5cff', '#0ea5e9', '#10b981', '#f59e0b', '#ef4444', '#ec4899'];
    const c = colors[[...h].reduce((a, ch) => a + ch.charCodeAt(0), 0) % colors.length];
    return `<img class="fav" src="${window.FA.esc(window.FA.favicon(url))}" alt="" data-l="${window.FA.esc((h[0] || '?').toUpperCase())}" data-c="${c}">`;
  };
  window.FA.fixFavs = (root) => root.querySelectorAll('img.fav[data-l]').forEach((im) => { im.onerror = () => { im.outerHTML = `<span class="fav-letter" style="background:${im.dataset.c}">${im.dataset.l}</span>`; }; });
  window.FA.toast = (text) => { const t = document.createElement('div'); t.className = 'toast-inline'; t.textContent = text; document.body.appendChild(t); setTimeout(() => t.remove(), 2200); };
  window.atlas.call('settings.get').then((i) => document.documentElement.style.setProperty('--accent', i.settings.accent)).catch(() => {});
})();
