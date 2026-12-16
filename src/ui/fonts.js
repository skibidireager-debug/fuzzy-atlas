// Every font you can pick in Settings › Look. css = the font stack, scale = size fix so they all look about as big.
window.FONTS = [
  { group: 'Handwritten', fonts: [
    { id: 'caveat', name: 'Caveat', css: '"Caveat"', scale: 1.3 },
    { id: 'patrick-hand', name: 'Patrick Hand', css: '"Patrick Hand"', scale: 1.12 },
    { id: 'indie-flower', name: 'Indie Flower', css: '"Indie Flower"', scale: 1.08 },
    { id: 'gloria', name: 'Gloria', css: '"Gloria Hallelujah"', scale: 0.95 },
    { id: 'marker', name: 'Marker', css: '"Permanent Marker"', scale: 0.98 },
  ] },
  { group: 'Round and friendly', fonts: [
    { id: 'nunito', name: 'Nunito', css: '"Nunito"', scale: 1 },
    { id: 'fredoka', name: 'Fredoka', css: '"Fredoka"', scale: 1.02 },
    { id: 'quicksand', name: 'Quicksand', css: '"Quicksand"', scale: 1.02 },
    { id: 'comfortaa', name: 'Comfortaa', css: '"Comfortaa"', scale: 0.95 },
    { id: 'baloo', name: 'Baloo', css: '"Baloo 2"', scale: 1.04 },
  ] },
  { group: 'Clean and modern', fonts: [
    { id: 'system', name: 'System', css: 'var(--sys)', scale: 1 },
    { id: 'inter', name: 'Inter', css: '"Inter"', scale: 0.98 },
    { id: 'poppins', name: 'Poppins', css: '"Poppins"', scale: 0.95 },
    { id: 'outfit', name: 'Outfit', css: '"Outfit"', scale: 1.02 },
    { id: 'lexend', name: 'Lexend', css: '"Lexend"', scale: 0.95 },
    { id: 'space', name: 'Space Grotesk', css: '"Space Grotesk"', scale: 0.98 },
  ] },
  { group: 'Fancy', fonts: [
    { id: 'pacifico', name: 'Pacifico', css: '"Pacifico"', scale: 0.92 },
    { id: 'dancing', name: 'Dancing Script', css: '"Dancing Script"', scale: 1.22 },
    { id: 'lobster', name: 'Lobster', css: '"Lobster"', scale: 1.05 },
    { id: 'playfair', name: 'Playfair', css: '"Playfair Display"', scale: 1 },
    { id: 'lora', name: 'Lora', css: '"Lora"', scale: 1 },
    { id: 'serif', name: 'Bookish', css: '"Iowan Old Style", "Palatino Linotype", Georgia, serif', scale: 1.05 },
  ] },
  { group: 'Retro and games', fonts: [
    { id: 'pixel', name: 'Pixel', css: '"Press Start 2P"', scale: 0.62 },
    { id: 'vt323', name: 'Terminal', css: '"VT323"', scale: 1.35 },
    { id: 'bangers', name: 'Comic', css: '"Bangers"', scale: 1.12 },
    { id: 'mono', name: 'Typewriter', css: '"American Typewriter", "Courier New", ui-monospace, monospace', scale: 0.95 },
    { id: 'jetbrains', name: 'Code', css: '"JetBrains Mono"', scale: 0.92 },
  ] },
];
window.fontById = (id) => {
  if (typeof id === 'string' && id.startsWith('custom:')) { const n = id.slice(7).replace(/["\;{}<>]/g, '').trim(); return { id, name: n, css: `"${n}"`, scale: 1 }; }
  for (const g of window.FONTS) for (const f of g.fonts) if (f.id === id) return f;
  return window.FONTS[0].fonts[0];
};
// sets the font on a page: <html> gets --font and the right size
window.useFont = (root, id, size) => {
  const f = window.fontById(id);
  root.dataset.font = f.id.startsWith('custom:') ? 'custom' : f.id;
  root.style.setProperty('--font', `${f.css}, var(--sys)`);
  root.style.fontSize = Math.round((size || 14) * f.scale) + 'px';
};
