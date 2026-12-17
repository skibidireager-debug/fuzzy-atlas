#!/usr/bin/env python3
"""Generates Fuzzy Atlas's built-in wallpapers (original artwork, made from code).
Run: python3 scripts/make-wallpapers.py   ->  assets/wallpapers/*.jpg and thumbs/*.jpg
"""
import math, os, sys, json
import numpy as np
import cv2

W, H = 2560, 1600
OUT = os.path.join(os.path.dirname(__file__), '..', 'assets', 'wallpapers')
os.makedirs(os.path.join(OUT, 'thumbs'), exist_ok=True)
rng = np.random.default_rng(7)

def hex2rgb(h):
    h = h.lstrip('#'); return np.array([int(h[i:i+2], 16) for i in (0, 2, 4)], np.float32) / 255.0

def vgrad(stops, h=H, w=W):
    """Vertical gradient from [(pos, '#hex'), ...]."""
    ys = np.linspace(0, 1, h, dtype=np.float32)
    pos = [p for p, _ in stops]; cols = np.stack([hex2rgb(c) for _, c in stops])
    out = np.stack([np.interp(ys, pos, cols[:, k]) for k in range(3)], -1)
    return np.repeat(out[:, None, :], w, axis=1)

def noise(h, w, scale, octaves=4, seed=0, persistence=0.5):
    """Fractal value noise in [0,1], built from upsampled random grids."""
    r = np.random.default_rng(seed)
    total = np.zeros((h, w), np.float32); amp = 1.0; norm = 0.0
    for o in range(octaves):
        gh, gw = max(2, int(h / scale * 2 ** o) + 2), max(2, int(w / scale * 2 ** o) + 2)
        g = r.random((gh, gw)).astype(np.float32)
        total += amp * cv2.resize(g, (w, h), interpolation=cv2.INTER_CUBIC)
        norm += amp; amp *= persistence
    total /= norm
    return np.clip((total - total.min()) / (total.max() - total.min() + 1e-6), 0, 1)

def blobs(base, spots, blur, h=H, w=W, small=4):
    """Soft colored light blobs (mesh-gradient look), computed small then scaled up."""
    sh, sw = h // small, w // small
    img = np.ones((sh, sw, 3), np.float32) * hex2rgb(base)
    for (cx, cy, r, col, a) in spots:
        layer = np.zeros((sh, sw), np.float32)
        cv2.circle(layer, (int(cx * sw), int(cy * sh)), int(r * sw), 1.0, -1, cv2.LINE_AA)
        k = int(blur * sw) | 1
        layer = cv2.GaussianBlur(layer, (k, k), 0) * a
        img = img * (1 - layer[..., None]) + hex2rgb(col) * layer[..., None]
    return cv2.resize(img, (w, h), interpolation=cv2.INTER_CUBIC)

def ridge(w, base_y, amp, seed, rough=0.55, octaves=7):
    """A mountain ridge line (y per x) from layered noise."""
    r = np.random.default_rng(seed)
    xs = np.zeros(w, np.float32); a = 1.0; tot = 0
    for o in range(octaves):
        n = 2 ** (o + 2)
        pts = r.random(n + 1).astype(np.float32)
        xs += a * np.interp(np.linspace(0, n, w), np.arange(n + 1), pts)
        tot += a; a *= rough
    xs /= tot
    return base_y - (xs - 0.5) * 2 * amp

def fill_below(img, ys, color, alpha=1.0, feather=0):
    h, w = img.shape[:2]
    mask = np.zeros((h, w), np.uint8)
    pts = np.array([[0, h]] + [[x, int(y)] for x, y in enumerate(ys)] + [[w - 1, h]], np.int32)
    cv2.fillPoly(mask, [pts], 255, cv2.LINE_AA)
    m = mask.astype(np.float32) / 255.0
    if feather: m = cv2.GaussianBlur(m, (feather | 1, feather | 1), 0)
    m *= alpha
    if isinstance(color, np.ndarray) and color.ndim == 3: img[:] = img * (1 - m[..., None]) + color * m[..., None]
    else: img[:] = img * (1 - m[..., None]) + hex2rgb(color) * m[..., None]

def stars(img, n, seed, ymax=1.0, big=40):
    r = np.random.default_rng(seed)
    h, w = img.shape[:2]
    layer = np.zeros((h, w), np.float32)
    xs = r.integers(0, w, n); ys = (r.random(n) ** 1.3 * ymax * h).astype(int)
    b = r.random(n) ** 3
    for x, y, v in zip(xs, ys, b):
        cv2.circle(layer, (int(x), int(y)), 1 if v < 0.7 else 2, float(0.35 + 0.65 * v), -1, cv2.LINE_AA)
    glow = cv2.GaussianBlur(layer, (0, 0), 3) * 1.6
    for i in range(big):
        x, y = int(r.integers(0, w)), int(r.random() ** 1.5 * ymax * h)
        cv2.circle(glow, (x, y), 2, 1.0, -1, cv2.LINE_AA)
    glow = cv2.GaussianBlur(glow, (0, 0), 1.2) + layer
    img[:] = np.clip(img + glow[..., None] * np.array([0.92, 0.95, 1.0], np.float32), 0, 1)

def grain(img, amount=0.012, seed=1):
    r = np.random.default_rng(seed)
    n = r.normal(0, amount, img.shape[:2]).astype(np.float32)
    return np.clip(img + n[..., None], 0, 1)

def vignette(img, strength=0.35):
    h, w = img.shape[:2]
    y, x = np.ogrid[-1:1:complex(h), -1:1:complex(w)]
    d = np.sqrt(x * x * 0.8 + y * y)
    v = 1 - strength * np.clip(d - 0.35, 0, 1) ** 1.6
    return img * v[..., None].astype(np.float32)

def save(name, img):
    img = np.clip(grain(img), 0, 1)
    bgr = (img[..., ::-1] * 255 + 0.5).astype(np.uint8)
    cv2.imwrite(os.path.join(OUT, f'{name}.jpg'), bgr, [cv2.IMWRITE_JPEG_QUALITY, 86, cv2.IMWRITE_JPEG_PROGRESSIVE, 1, cv2.IMWRITE_JPEG_OPTIMIZE, 1])
    thumb = cv2.resize(bgr, (480, 300), interpolation=cv2.INTER_AREA)
    cv2.imwrite(os.path.join(OUT, 'thumbs', f'{name}.jpg'), thumb, [cv2.IMWRITE_JPEG_QUALITY, 82])
    lum = float((0.2126 * img[..., 0] + 0.7152 * img[..., 1] + 0.0722 * img[..., 2]).mean())
    print(f'{name:10s} luminance {lum:.2f} -> {"light" if lum > 0.58 else "dark"}', flush=True)
    return lum

# ---------------- the wallpapers ----------------
def aurora():
    img = vgrad([(0, '#020613'), (0.45, '#061a2b'), (0.8, '#0b2a33'), (1, '#0d2027')])
    stars(img, 1400, 3, ymax=0.75)
    hh, ww = H // 2, W // 2
    xs = np.linspace(0, 1, ww, dtype=np.float32)
    yy = np.linspace(0, 1, hh, dtype=np.float32)[:, None]
    light = np.zeros((hh, ww, 3), np.float32)
    streak = cv2.GaussianBlur(noise(1, ww, 18, octaves=3, seed=11), (0, 0), 3)[0]
    streak2 = noise(1, ww, 5, octaves=2, seed=12)[0]
    swell = noise(1, ww, 2.2, octaves=2, seed=13)[0]
    for i, (base, amp, col, intensity, top) in enumerate([
        (0.46, 0.08, '#35f2a8', 1.0, 0.16), (0.38, 0.09, '#22d3ee', 0.6, 0.12), (0.54, 0.05, '#8b5cf6', 0.5, 0.10)]):
        ph = i * 1.7
        cy = base + amp * np.sin(xs * 5.1 + ph) + amp * 0.5 * np.sin(xs * 11.3 + ph * 2) + 0.03 * np.sin(xs * 23 + ph)
        d = yy - cy[None, :]
        below = np.exp(-(np.maximum(d, 0) / 0.018) ** 2)          # sharp lower edge
        above = np.exp(-np.maximum(-d, 0) / top)                   # curtain fading upward
        curtain = np.where(d > 0, below, above)
        s = (0.55 + 0.45 * streak ** 1.3) * (0.5 + 0.5 * streak2) * (0.25 + 0.75 * swell ** 1.5)
        light += (curtain * s[None, :] * intensity)[..., None] * hex2rgb(col)
    light = cv2.GaussianBlur(light, (0, 0), 2.5)
    light = cv2.resize(light, (W, H), interpolation=cv2.INTER_CUBIC)
    img = 1 - (1 - img) * (1 - np.clip(light * 0.85, 0, 1))      # screen blend
    img += cv2.GaussianBlur(light, (0, 0), 40) * 0.25
    # mountains with a faint rim light
    r1 = ridge(W, H * 0.86, H * 0.08, 21)
    fill_below(img, r1, '#081a1f')
    r2 = ridge(W, H * 0.93, H * 0.05, 22)
    fill_below(img, r2, '#03090c')
    return vignette(np.clip(img, 0, 1), 0.4)

def dusk():
    img = vgrad([(0, '#1b1036'), (0.25, '#4b1d5c'), (0.48, '#c2416b'), (0.62, '#f28f5c'), (0.72, '#fcd29f'), (1, '#fcd29f')])
    # sun
    sun = np.zeros((H, W), np.float32)
    cv2.circle(sun, (int(W * 0.62), int(H * 0.6)), int(H * 0.07), 1.0, -1, cv2.LINE_AA)
    glow = cv2.GaussianBlur(sun, (0, 0), 90) * 1.4 + sun
    img = np.clip(img + glow[..., None] * hex2rgb('#ffe2b0') * 0.6, 0, 1)
    layers = [(0.62, 0.10, '#b0587a', 31), (0.68, 0.09, '#8a3f6b', 32), (0.75, 0.08, '#5e2a5a', 33), (0.83, 0.07, '#3a1a45', 34), (0.92, 0.06, '#1d0f2b', 35)]
    for i, (y, amp, col, seed) in enumerate(layers):
        r = ridge(W, H * y, H * amp, seed, rough=0.5 + i * 0.03)
        fill_below(img, r, col)
        haze = vgrad([(0, '#000000'), (1, '#000000')])
    # mist between layers
    mist = noise(H, W, 500, octaves=3, seed=36)
    band = np.exp(-((np.linspace(0, 1, H)[:, None] - 0.7) / 0.06) ** 2).astype(np.float32)
    img = np.clip(img + (mist * band)[..., None] * hex2rgb('#ffb3a0') * 0.12, 0, 1)
    return vignette(img, 0.25)

def lagoon():
    img = blobs('#04263a', [
        (0.15, 0.2, 0.35, '#0e7490', 0.9), (0.8, 0.15, 0.3, '#0ea5e9', 0.75), (0.55, 0.65, 0.4, '#14b8a6', 0.8),
        (0.2, 0.85, 0.3, '#1d4ed8', 0.7), (0.9, 0.8, 0.28, '#22d3ee', 0.55), (0.45, 0.35, 0.2, '#a7f3d0', 0.35)], 0.45)
    # gentle light shafts from the top right
    hh, ww = H // 4, W // 4
    y, x = np.mgrid[0:hh, 0:ww].astype(np.float32)
    ang = np.arctan2(y + hh * 0.3, (ww * 1.05 - x))
    shafts = (0.5 + 0.5 * np.sin(ang * 23)) ** 3 * np.clip(1 - np.hypot(x - ww, y + hh * 0.3) / (ww * 1.2), 0, 1)
    shafts = cv2.resize(cv2.GaussianBlur(shafts, (0, 0), 3), (W, H), interpolation=cv2.INTER_CUBIC)
    img = np.clip(img + shafts[..., None] * hex2rgb('#cffafe') * 0.18, 0, 1)
    return vignette(img, 0.3)

def dunes():
    img = vgrad([(0, '#f7e6d3'), (0.45, '#f6d7bd'), (1, '#e8b996')])
    sun = np.zeros((H, W), np.float32)
    cv2.circle(sun, (int(W * 0.25), int(H * 0.22)), int(H * 0.06), 1.0, -1, cv2.LINE_AA)
    img = np.clip(img + cv2.GaussianBlur(sun, (0, 0), 120)[..., None] * hex2rgb('#fff4e0') * 0.5 + sun[..., None] * 0.15, 0, 1)
    xs = np.linspace(0, 1, W, dtype=np.float32)
    specs = [(0.5, '#efc9a8', '#dba882', 51), (0.6, '#e9bb95', '#cf9670', 52), (0.7, '#e0a985', '#c2805a', 53), (0.82, '#d4936d', '#aa6a48', 54), (0.94, '#c27e5a', '#8f5638', 55)]
    for i, (y, lit, shade, seed) in enumerate(specs):
        r = np.random.default_rng(seed)
        ph = r.random() * 6
        cy = H * y + H * 0.04 * np.sin(xs * (2.2 + i * 0.6) + ph) + H * 0.015 * np.sin(xs * (7 + i) + ph * 1.7)
        # each dune: light side left of the crest, shaded side right (a vertical gradient fill with sideways shading)
        layer = vgrad([(0, lit), (1, shade)])
        side = (0.5 + 0.5 * np.sin(xs * (2.2 + i * 0.6) + ph + 1.2)).astype(np.float32)
        layer = layer * (0.9 + 0.1 * side[None, :, None])
        fill_below(img, cy, layer)
    return np.clip(img, 0, 1)

def nebula():
    img = vgrad([(0, '#03020a'), (1, '#07051a')])
    n1 = noise(H, W, 900, octaves=6, seed=61, persistence=0.55)
    n2 = noise(H, W, 600, octaves=6, seed=62, persistence=0.55)
    n3 = noise(H, W, 400, octaves=5, seed=63)
    cloud1 = np.clip((n1 - 0.45) * 2.4, 0, 1) ** 1.6
    cloud2 = np.clip((n2 - 0.5) * 2.6, 0, 1) ** 1.8
    dust = np.clip((n3 - 0.55) * 3, 0, 1)
    img += cloud1[..., None] * hex2rgb('#7c3aed') * 0.75
    img += cloud2[..., None] * hex2rgb('#ec4899') * 0.55
    img += (cloud1 * cloud2)[..., None] * hex2rgb('#38bdf8') * 0.9
    img *= (1 - dust[..., None] * 0.45)
    stars(img, 2600, 64, ymax=1.0, big=70)
    return vignette(np.clip(img, 0, 1), 0.45)

def bloom():
    img = blobs('#fdf2f8', [
        (0.12, 0.18, 0.35, '#fbcfe8', 0.95), (0.85, 0.2, 0.35, '#c7d2fe', 0.9), (0.6, 0.75, 0.4, '#fde68a', 0.6),
        (0.2, 0.85, 0.32, '#a5f3fc', 0.7), (0.5, 0.4, 0.25, '#f5d0fe', 0.7), (0.95, 0.85, 0.25, '#fecaca', 0.7)], 0.5)
    return np.clip(img, 0, 1)

def prism():
    img = vgrad([(0, '#07060f'), (1, '#0d0b1c')])
    hh, ww = H // 2, W // 2
    xs = np.linspace(0, 1, ww, dtype=np.float32)
    yy = np.linspace(0, 1, hh, dtype=np.float32)[:, None]
    light = np.zeros((hh, ww, 3), np.float32)
    ribbons = [(0.42, 0.16, 2.1, 0.0, ['#22d3ee', '#a855f7', '#ec4899']), (0.58, 0.12, 2.8, 1.9, ['#6366f1', '#06b6d4', '#a3e635']), (0.33, 0.08, 3.6, 3.1, ['#f472b6', '#818cf8', '#2dd4bf'])]
    for (base, amp, freq, ph, cols) in ribbons:
        cy = base + amp * np.sin(xs * freq * math.pi + ph) * (0.7 + 0.3 * np.sin(xs * 1.3 + ph))
        width = 0.035 + 0.025 * (0.5 + 0.5 * np.sin(xs * 4.0 + ph))
        d = (yy - cy[None, :]) / width[None, :]
        body = np.exp(-d ** 2)
        edge = np.exp(-((np.abs(d) - 0.9) / 0.12) ** 2) * 0.6
        t = (xs[None, :] + 0.15 * d).clip(0, 1)
        c = np.stack([np.interp(t, [0, 0.5, 1], [hex2rgb(k)[ch] for k in cols]) for ch in range(3)], -1).astype(np.float32)
        light += (body * 0.55 + edge)[..., None] * c
    light = cv2.GaussianBlur(light, (0, 0), 1.5)
    light = cv2.resize(light, (W, H), interpolation=cv2.INTER_CUBIC)
    img = 1 - (1 - img) * (1 - np.clip(light, 0, 1))
    img += cv2.GaussianBlur(light, (0, 0), 70) * 0.35
    return vignette(np.clip(img, 0, 1), 0.35)

def tide():
    img = vgrad([(0, '#0b1d3a'), (0.5, '#0b3a6b'), (1, '#061428')])
    xs = np.linspace(0, 1, W, dtype=np.float32)
    for i in range(14):
        y0 = 0.25 + i * 0.055
        ph = i * 0.9
        cy = H * (y0 + 0.035 * np.sin(xs * (3 + i * 0.35) + ph) + 0.012 * np.sin(xs * 13 + ph * 2))
        col = np.array([0.15 + i * 0.012, 0.45 + i * 0.02, 0.75 + i * 0.01], np.float32) * (0.45 + 0.04 * i)
        fill_below(img, cy, np.ones((H, W, 3), np.float32) * col, alpha=0.55)
        line = np.zeros((H, W), np.float32)
        cv2.polylines(line, [np.array([[x, int(y)] for x, y in zip(range(0, W, 4), cy[::4])], np.int32)], False, 1.0, 2, cv2.LINE_AA)
        img = np.clip(img + cv2.GaussianBlur(line, (0, 0), 1.5)[..., None] * hex2rgb('#a5f3fc') * (0.10 + 0.01 * i), 0, 1)
    return vignette(img, 0.35)

def meadow():
    img = vgrad([(0, '#dbeafe'), (0.45, '#eef6ff'), (0.6, '#f4f9ee'), (1, '#e7f2d6')])
    clouds = noise(H, W, 700, octaves=5, seed=91)
    cmask = np.clip((clouds - 0.55) * 3, 0, 1) * np.clip(1 - np.linspace(0, 1, H)[:, None] * 1.8, 0, 1)
    img = np.clip(img + cmask[..., None] * 0.25, 0, 1)
    specs = [(0.6, '#c9e4a6', 92), (0.68, '#a8d387', 93), (0.77, '#86bd6a', 94), (0.87, '#5f9e4e', 95), (0.97, '#3f7d3a', 96)]
    for i, (y, col, seed) in enumerate(specs):
        r = ridge(W, H * y, H * (0.06 - i * 0.006), seed, rough=0.35, octaves=4)
        fill_below(img, cv2.GaussianBlur(r.reshape(1, -1), (0, 0), 30).ravel(), col)
    return np.clip(img, 0, 1)

def midnight():
    img = blobs('#05060d', [(0.2, 0.15, 0.45, '#1e1b4b', 0.8), (0.85, 0.9, 0.45, '#0c4a6e', 0.6), (0.7, 0.25, 0.25, '#312e81', 0.45)], 0.5)
    # faint geometric grid of light
    grid = np.zeros((H, W), np.float32)
    for k in range(-H, W, 160):
        cv2.line(grid, (k, 0), (k + H, H), 1.0, 1, cv2.LINE_AA)
    mask = np.exp(-((np.linspace(-1, 1, W)[None, :] - 0.3) ** 2 + (np.linspace(-1, 1, H)[:, None] + 0.2) ** 2) / 0.35)
    img = np.clip(img + (grid * mask)[..., None] * hex2rgb('#818cf8') * 0.06, 0, 1)
    stars(img, 500, 97, ymax=1.0, big=12)
    return vignette(img, 0.4)

def sorbet():
    return np.clip(blobs('#ffe4e6', [
        (0.1, 0.2, 0.4, '#fb7185', 0.8), (0.9, 0.15, 0.38, '#fdba74', 0.85), (0.5, 0.9, 0.45, '#fde047', 0.6),
        (0.75, 0.65, 0.3, '#f9a8d4', 0.8), (0.25, 0.7, 0.3, '#fecdd3', 0.9)], 0.48), 0, 1)

def ember():
    img = vgrad([(0, '#0c0505'), (1, '#140706')])
    hh, ww = H // 2, W // 2
    xs = np.linspace(0, 1, ww, dtype=np.float32)
    yy = np.linspace(0, 1, hh, dtype=np.float32)[:, None]
    silk = np.zeros((hh, ww, 3), np.float32)
    for i in range(22):
        ph = i * 0.23
        cy = 0.55 + 0.18 * np.sin(xs * 3.2 + ph) * (0.6 + 0.4 * np.sin(xs * 1.3 + i * 0.1)) - 0.008 * i
        d = np.abs(yy - cy[None, :])
        line = np.exp(-(d / (0.0025 + 0.0004 * i)) ** 2)
        col = hex2rgb('#ea580c') * (1 - i / 26) + hex2rgb('#fbbf24') * (i / 26)
        silk += line[..., None] * col * 0.75 * (0.25 + 0.75 * np.exp(-((xs - 0.55) / 0.33) ** 2))[None, :, None]
    silk = cv2.GaussianBlur(silk, (0, 0), 1.2)
    silk = cv2.resize(silk, (W, H), interpolation=cv2.INTER_CUBIC)
    img = 1 - (1 - img) * (1 - np.clip(silk, 0, 1))
    img += cv2.GaussianBlur(silk, (0, 0), 50) * 0.5
    return vignette(np.clip(img, 0, 1), 0.4)

ALL = dict(aurora=aurora, dusk=dusk, lagoon=lagoon, dunes=dunes, nebula=nebula, bloom=bloom, prism=prism, tide=tide, meadow=meadow, midnight=midnight, sorbet=sorbet, ember=ember)
if __name__ == '__main__':
    names = sys.argv[1:] or list(ALL)
    tones = {}
    for n in names:
        tones[n] = save(n, ALL[n]())
    print(json.dumps({k: ('light' if v > 0.58 else 'dark') for k, v in tones.items()}))
