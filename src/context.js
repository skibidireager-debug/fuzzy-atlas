// What Ask AI can see: everything going on in the browser.
// The page in front (its text and a picture of it), the other side of split view, every other tab,
// open side panels (ChatGPT, Claude, WhatsApp...), recent downloads and recently visited pages.
// Banking, payment and password pages are never read, pictured or remembered.

// money and password sites anywhere in the name (mybank.com, online.lloydsbank.co.uk, paypal.com...)
const MONEY = /(bank|paypal|stripe|venmo|revolut|monzo|starling|chase|barclays|hsbc|santander|lloyds|natwest|halifax|nationwide|wellsfargo|capitalone|americanexpress|coinbase|binance|kraken|1password|bitwarden|lastpass|dashlane)/i;
const EXACT = /(^|\.)(wise\.com|amex\.com|citi\.com|keepersecurity\.com|accounts\.google\.com|appleid\.apple\.com|login\.microsoftonline\.com|login\.live\.com)$/i;
const SIGN_IN_HOST = /^(login|signin|auth|secure|myaccount|account|accounts|id|sso)\./i;
const SENSITIVE_PATH = /\/(login|log-in|signin|sign-in|signup|sign-up|password|reset-password|checkout|payment|payments|billing|wallet|2fa|mfa|otp)(\/|$|\?)/i;

function sensitive(url) {
  try {
    const u = new URL(url);
    return MONEY.test(u.hostname) || EXACT.test(u.hostname) || SIGN_IN_HOST.test(u.hostname) || SENSITIVE_PATH.test(u.pathname);
  } catch { return true; }
}

// Runs inside a page: its text, any selected text, and whether it shows a password box.
const READ = (max) => `(() => ({ url: location.href, title: document.title,
  selection: String(getSelection() || '').slice(0, 4000),
  password: !!document.querySelector('input[type=password]:not([hidden])'),
  text: (document.body ? document.body.innerText : '').replace(/\\n{3,}/g, '\\n\\n').slice(0, ${max}) }))()`;

const withTimeout = (p, ms) => Promise.race([p, new Promise((r) => setTimeout(() => r(null), ms))]);

async function read(wc, max) {
  if (!wc || wc.isDestroyed?.()) return null;
  try { return await withTimeout(wc.executeJavaScript(READ(max)), 1500); } catch { return null; }
}
async function picture(wc) {
  try {
    const img = await withTimeout(wc.capturePage(), 1500);
    if (!img || img.isEmpty?.()) return null;
    const small = img.getSize().width > 1280 ? img.resize({ width: 1280 }) : img;
    return 'data:image/jpeg;base64,' + small.toJPEG(60).toString('base64');
  } catch { return null; }
}
const clip = (s, n) => (s.length > n ? s.slice(0, n) + '…' : s);

/**
 * b: { front, split, others, panels, downloads, history, pictures }
 *   front/split: webContents; others: [{ title, url, asleep, wc }]; panels: [{ name, wc }]
 * Returns { text, images, page, seen } for the AI and for memory.
 */
async function gather(b) {
  const out = [];
  const images = [];
  const seen = []; // pages read this time, for memory
  let page = null;

  const one = async (wc, label, max, withPicture) => {
    const p = await read(wc, max);
    if (!p) return;
    if (sensitive(p.url) || p.password) { out.push(`## ${label}\n${p.title} (${p.url}): not read, because it's a sign-in, payment or banking page.`); return p; }
    out.push(`## ${label}\nTitle: ${p.title}\nURL: ${p.url}\n` + (p.selection ? `Selected text: """${p.selection}"""\n` : '') + `Text:\n"""${p.text}"""`);
    if (withPicture) { const pic = await picture(wc); if (pic) images.push(pic); }
    seen.push(p);
    return p;
  };

  if (b.front) page = await one(b.front, 'The page in front of the user (a picture of it is attached)', 20000, b.pictures);
  if (b.split) await one(b.split, 'The other side of split view (also on screen)', 8000, b.pictures);

  const others = (b.others || []).slice(0, 20);
  const read2 = await Promise.all(others.map((t) => (t.wc && !t.asleep ? read(t.wc, 1500) : null)));
  if (others.length) {
    out.push('## Other open tabs\n' + others.map((t, i) => {
      const p = read2[i];
      if (sensitive(t.url) || p?.password) return `- ${t.title} (${t.url}): private page, not read`;
      if (!p) return `- ${t.title} (${t.url})${t.asleep ? ' [sleeping]' : ''}`;
      seen.push(p);
      return `- ${p.title} (${p.url}):\n  """${clip(p.text.replace(/\s+/g, ' '), 1500)}"""`;
    }).join('\n'));
  }

  const panels = await Promise.all((b.panels || []).map(async (pn) => ({ pn, p: await read(pn.wc, 3000) })));
  const shown = panels.filter((x) => x.p && !x.p.password);
  if (shown.length) out.push('## Side panels the user has open\n' + shown.map(({ pn, p }) => `- ${pn.name} (${p.url}):\n  """${clip(p.text.replace(/\s+/g, ' '), 3000)}"""`).join('\n'));

  if (b.downloads?.length) out.push('## Recent downloads\n' + b.downloads.slice(0, 5).map((d) => `- ${d.name} (${d.state})`).join('\n'));
  if (b.history?.length) out.push('## Recently visited\n' + b.history.slice(0, 10).filter((h) => !sensitive(h.url)).map((h) => `- ${h.title || h.url} (${h.url}), ${new Date(h.time).toLocaleString()}`).join('\n'));

  return { text: out.join('\n\n'), images, page, seen };
}

module.exports = { gather, sensitive, READ };
