// Finds the main colours in a picture, and the best accent colour for it.
// palette(img) -> { accent: '#rrggbb', colors: ['#..', ...] (up to 5 to choose from), dark: true if the picture is mostly dark }
(function () {
  const hex = (r, g, b) => '#' + [r, g, b].map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('');
  function rgbToHsl(r, g, b) {
    r /= 255; g /= 255; b /= 255;
    const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2;
    if (max === min) return [0, 0, l];
    const d = max - min, s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    const h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    return [h * 60, s, l];
  }
  function hslToHex(h, s, l) {
    const k = (n) => (n + h / 30) % 12, a = s * Math.min(l, 1 - l);
    const f = (n) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
    return hex(f(0) * 255, f(8) * 255, f(4) * 255);
  }
  // make a colour work as an accent: not too pale, not too dark, not too grey (buttons need white text on it)
  function usable(h, s, l) { return hslToHex(h, Math.max(0.5, Math.min(0.9, s * 1.15)), Math.max(0.4, Math.min(0.56, l))); }

  function fromPixels(data) {
    const BUCKETS = 24, w = new Array(BUCKETS).fill(0), sum = Array.from({ length: BUCKETS }, () => [0, 0, 0, 0]);
    let lum = 0, n = 0;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] < 128) continue;
      const r = data[i], g = data[i + 1], b = data[i + 2];
      const [h, s, l] = rgbToHsl(r, g, b);
      lum += 0.2126 * r + 0.7152 * g + 0.0722 * b; n++;
      // colourful, mid-bright pixels count most; greys, near-black and near-white barely count
      const weight = s * s * (1 - Math.abs(l - 0.5) * 1.8);
      if (weight <= 0.02) continue;
      const k = Math.floor(h / (360 / BUCKETS)) % BUCKETS;
      w[k] += weight; sum[k][0] += h * weight; sum[k][1] += s * weight; sum[k][2] += l * weight; sum[k][3] += weight;
    }
    const dark = n ? lum / n < 110 : false;
    // join each bucket with its neighbours so one colour isn't split in two
    const score = w.map((v, i) => v + 0.5 * (w[(i + 1) % BUCKETS] + w[(i + BUCKETS - 1) % BUCKETS]));
    const order = score.map((v, i) => [v, i]).filter(([v, i]) => w[i] > 0).sort((a, b) => b[0] - a[0]);
    const picked = [];
    for (const [, i] of order) {
      if (picked.some((j) => Math.min(Math.abs(i - j), BUCKETS - Math.abs(i - j)) < 2)) continue; // keep the choices different
      picked.push(i);
      if (picked.length === 5) break;
    }
    const total = w.reduce((a, b) => a + b, 0);
    const colors = picked.map((i) => { const [h, s, l, t] = sum[i]; return usable(h / t, s / t, l / t); });
    // a black-and-white or very grey picture: a calm slate blue
    if (!colors.length || total / Math.max(1, n) < 0.006) return { accent: '#5b6b8c', colors: ['#5b6b8c', ...colors].slice(0, 5), dark };
    return { accent: colors[0], colors, dark };
  }

  window.palette = function (img) {
    const size = 64, c = document.createElement('canvas');
    const ratio = (img.naturalWidth || img.videoWidth || img.width) / (img.naturalHeight || img.videoHeight || img.height) || 1;
    c.width = ratio >= 1 ? size : Math.max(8, Math.round(size * ratio));
    c.height = ratio >= 1 ? Math.max(8, Math.round(size / ratio)) : size;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(img, 0, 0, c.width, c.height);
    return fromPixels(ctx.getImageData(0, 0, c.width, c.height).data);
  };
  window.palette.fromPixels = fromPixels;
})();
