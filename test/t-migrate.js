// Updating from Fuzzy Atlas 0.x: settings, sidebar, history, tabs and wallpapers come along.
const { ok, until, finish, main } = require('./lib');
module.exports = async () => {
  const { S, win } = main();
  try {
    const st = S.settings.data;
    ok(st.migratedFromV0, 'old data was found and brought over');
    ok(st.theme === 'dark' && st.searchEngine === 'duckduckgo' && st.name === 'Neo' && st.startup === 'restore', 'theme, search engine, name and start-up choice kept');
    ok(JSON.stringify(st.adblockAllow) === '["example.com"]', 'ad blocker exceptions kept');
    ok(!('openaiKey' in st), 'old API keys are not copied');
    const sites = S.sidebar.data.sites.map((s) => s.url);
    ok(sites.includes('https://chatgpt.com/') && sites.includes('https://web.whatsapp.com/') && sites.includes('https://www.youtube.com') && sites.includes('https://www.wikipedia.org'), 'old pinned sites and panels are now sidebar sites');
    ok(sites.includes('atlas://notes/') && S.sidebar.data.sites.length === 5, 'Quick notes becomes the Notes sidebar panel (downloads is built in now)');
    ok(S.sidebar.data.notes === 'Buy milk\nCall Sam at 5', 'your notes text comes along');
    ok(S.history.data.entries['https://www.youtube.com/watch?v=abc']?.v === 3, 'history imported with visit counts');
    ok(st.customWallpapers.length === 1 && st.wallpaper.kind === 'custom' && st.wallpaper.blur === 4 && Math.abs(st.wallpaper.dim - 0.3) < 0.001, 'your wallpaper (and its blur/darken) comes along');
    const w = await until(() => win());
    await until(() => w.uiReady);
    ok(w.tabs.length === 2 && w.tabs.some((t) => t.url === 'https://news.example/'), 'your open tabs come back');
    ok(require('../src/main/wallpapers').current().type === 'image', 'wallpaper shows');
  } catch (e) { ok(false, e.stack); }
  finish();
};
