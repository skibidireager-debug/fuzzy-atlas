// AI tab organiser: sorts open tabs into a few named, coloured groups.
// Uses the AI when a key is set up; otherwise groups tabs from the same website.
const COLORS = ['blue', 'green', 'yellow', 'red', 'purple', 'pink', 'cyan', 'orange'];
const site = (url) => { try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return ''; } };
const nice = (host) => { const p = host.split('.'); const n = p.length > 2 ? p[p.length - 2] : p[0]; return n.charAt(0).toUpperCase() + n.slice(1); };

// tabs: [{ id, title, url }] -> [{ name, color, tabs: [ids] }]
function bySite(tabs) {
  const groups = new Map();
  for (const t of tabs) {
    const h = site(t.url);
    if (!groups.has(h)) groups.set(h, []);
    groups.get(h).push(t.id);
  }
  return [...groups].filter(([, ids]) => ids.length > 1).map(([h, ids], i) => ({ name: nice(h), color: COLORS[i % COLORS.length], tabs: ids }));
}

// Checks the AI's answer: known tab ids only, each tab in one group, sensible names and colours.
function clean(groups, tabs) {
  const known = new Set(tabs.map((t) => t.id));
  const used = new Set();
  const out = [];
  for (const g of Array.isArray(groups) ? groups : []) {
    const ids = (Array.isArray(g.tabs) ? g.tabs : []).map(Number).filter((id) => known.has(id) && !used.has(id));
    if (!ids.length) continue;
    ids.forEach((id) => used.add(id));
    const name = String(g.name || 'Group').replace(/[^\p{L}\p{N} &'-]/gu, '').trim().slice(0, 18) || 'Group';
    const color = COLORS.includes(g.color) ? g.color : COLORS[out.length % COLORS.length];
    out.push({ name, color, tabs: ids });
  }
  return out;
}

async function organize(tabs, chatJSON) {
  if (chatJSON) {
    try {
      const list = tabs.map((t) => `${t.id}: ${String(t.title).slice(0, 80)} (${site(t.url)})`).join('\n');
      const r = await chatJSON({
        system: 'You sort web browser tabs into groups by topic or task. Make 2 to 6 groups with short names (1 or 2 words). '
          + `Pick each group's colour from: ${COLORS.join(', ')}. Every tab id must be in exactly one group. `
          + 'Reply with JSON only: {"groups":[{"name":"...","color":"...","tabs":[ids]}]}',
        messages: [{ role: 'user', content: 'My open tabs (id: title (website)):\n' + list }],
      });
      const groups = clean(r.groups, tabs);
      if (groups.length) return { groups, by: 'ai' };
    } catch (e) {
      return { groups: bySite(tabs), by: 'site', error: e.message };
    }
  }
  return { groups: bySite(tabs), by: 'site' };
}

module.exports = { organize, bySite, clean, COLORS };
