// The Valley: Emran's living landscape, painted for the hour of the day.
// A port of the phone's ui/design/Valley.kt and Sky.kt: same seeds, same hills, village, trees and lights.
// ONE FILE, TWO HOMES: ui/valley.js (Emran Desktop) and site/valley.js (emran-app.pages.dev). Keep them identical.
(() => {
  'use strict';
  // ---------- colour (Compose blends in Oklab, so this does too) ----------
  const hex = (h) => [(h >> 16 & 255) / 255, (h >> 8 & 255) / 255, (h & 255) / 255];
  const toLinear = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  const toGamma = (c) => (c <= 0.0031308 ? 12.92 * c : 1.055 * Math.max(c, 0) ** (1 / 2.4) - 0.055);
  const luminance = ([r, g, b]) => 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
  function toOklab([sr, sg, sb]) {
    const r = toLinear(sr), g = toLinear(sg), b = toLinear(sb);
    const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
    const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
    const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
    return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
  }
  function fromOklab([L, a, b]) {
    const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
    const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
    const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
    const c = (v) => Math.min(1, Math.max(0, toGamma(v)));
    return [c(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s), c(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s), c(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s)];
  }
  function mix(a, b, t) {
    if (t <= 0) return a;
    if (t >= 1) return b;
    const A = toOklab(a), B = toOklab(b);
    return fromOklab(A.map((v, i) => v + (B[i] - v) * t));
  }
  const css = (c, alpha = 1) => `rgba(${Math.round(c[0] * 255)},${Math.round(c[1] * 255)},${Math.round(c[2] * 255)},${Math.min(1, Math.max(0, alpha))})`;
  const WHITE = [1, 1, 1], BLACK = [0, 0, 0], INK_DARK = hex(0x06213A);

  // ---------- the light ----------
  const COLOURS = ['top', 'mid', 'low', 'glow', 'far', 'ground', 'cloud', 'accent', 'sun'];
  const mood = (top, mid, low, glow, far, ground, cloud, accent, sun, sunGlow, stars, lights) =>
    ({ top: hex(top), mid: hex(mid), low: hex(low), glow: hex(glow), far: hex(far), ground: hex(ground), cloud: hex(cloud), accent: hex(accent), sun: hex(sun), sunGlow, stars, lights });
  const ISHA = mood(0x050A1C, 0x0C1A3A, 0x1C3560, 0x39577F, 0x34517A, 0x050A16, 0x7896C8, 0xBCD2FF, 0xFFD9B8, 0, 1, 1);
  const FAJR = mood(0x10204A, 0x3C4F86, 0xA9869F, 0xF0B49A, 0xA88BA6, 0x101A33, 0xFFCDBE, 0xFFC9A8, 0xFFD9B8, 1, .45, .5);
  const SUNRISE = mood(0x5B83B8, 0xA6A9C9, 0xF0BFA0, 0xFFD8A0, 0xB79FA6, 0x182A30, 0xFFE2CF, 0xFFD8A0, 0xFFE6B4, 1, 0, .08);
  const DHUHR = mood(0x3F86C6, 0x77B0DC, 0xB9D8E8, 0xEEF0E2, 0xA9C6CF, 0x17352F, 0xFFFFFF, 0xFFF0B0, 0xFFFBE6, 1, 0, 0);
  const ASR = mood(0x4A86B8, 0x9DBFCB, 0xECD9AB, 0xF7C883, 0xD3B48E, 0x26301F, 0xFFF0D7, 0xFFDC93, 0xFFF0C0, 1, 0, 0);
  const MAGHRIB = mood(0x2A2350, 0x7C3F6C, 0xE2735C, 0xFFBE78, 0xD0796A, 0x1B1326, 0xFFAA82, 0xFFB777, 0xFFE9B0, 1, .12, .55);

  const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
  const smooth = (x) => { const t = clamp(x); return t * t * (3 - 2 * t); };
  const between = (x, a, b) => (b <= a ? (x >= b ? 1 : 0) : smooth((x - a) / (b - a)));
  const lerp = (a, b, t) => a + (b - a) * t;

  /** 0 new moon, .5 full, from the mean lunar month (new moon of 2000-01-06 18:14 UTC). */
  const moonPhase = (ms) => { const d = (ms / 1000 - 947182440) / 86400 / 29.530588853; return d - Math.floor(d); };

  /** The light at [nowMs]. [t] holds today's prayer instants in ms: fajr, sunrise, dhuhr, asr, maghrib, isha, tomorrowFajr. */
  function compute(nowMs, t) {
    const m = (ms) => ms / 60000;
    const n = m(nowMs), fajr = m(t.fajr), sunrise = m(t.sunrise), dhuhr = m(t.dhuhr), maghrib = m(t.maghrib), isha = m(t.isha), nextFajr = m(t.tomorrowFajr);
    const keys = [[fajr - 80, ISHA], [fajr - 15, FAJR], [sunrise, SUNRISE], [sunrise + 75, DHUHR], [dhuhr + 20, DHUHR], [m(t.asr), ASR], [maghrib, MAGHRIB], [isha, ISHA], [nextFajr - 80, ISHA]].sort((a, b) => a[0] - b[0]);
    let i = 0;
    keys.forEach((k, j) => { if (k[0] <= n) i = j; });
    i = Math.min(i, keys.length - 2);
    const a = keys[i][1], b = keys[i + 1][1], f = between(n, keys[i][0], keys[i + 1][0]);
    const s = {};
    for (const c of COLOURS) s[c] = mix(a[c], b[c], f);
    const half = n < dhuhr ? (dhuhr - n) / Math.max(1, dhuhr - sunrise) : (n - dhuhr) / Math.max(1, maghrib - dhuhr);
    const fall = clamp(half, 0, 1.25) ** 1.25;
    // Large words stand on the middle of the sky: white or navy, whichever reads better there.
    const behind = luminance(mix(s.mid, s.low, .2)) + .05;
    const dark = behind / (luminance(INK_DARK) + .05) >= 1.05 / behind;
    const limit = (c, max) => { const l = luminance(c); return l <= max ? c : mix(c, BLACK, 1 - (max / l) ** (1 / 2.2)); };
    const lift = (c, min) => {
      if (luminance(c) >= min) return c;
      let lo = 0, hi = 1;
      for (let j = 0; j < 10; j++) { const q = (lo + hi) / 2; if (luminance(mix(c, WHITE, q)) >= min) hi = q; else lo = q; }
      return mix(c, WHITE, hi);
    };
    if (dark) { s.top = lift(s.top, .205); s.mid = lift(s.mid, .28); } else { s.mid = limit(s.mid, .18); s.low = limit(s.low, .31); }
    s.stars = lerp(a.stars, b.stars, f); s.lights = lerp(a.lights, b.lights, f); s.sunGlow = lerp(a.sunGlow, b.sunGlow, f);
    s.sunX = lerp(.76, .70, between(n, dhuhr, maghrib)); s.sunY = .17 + .325 * fall; s.sunHigh = clamp(1 - fall);
    s.sunDisc = between(n, sunrise - 6, sunrise + 4) * (1 - between(n, maghrib + 12, maghrib + 24));
    s.moon = Math.max(between(n, maghrib + 15, maghrib + 45), 1 - between(n, fajr - 60, fajr - 10)) * (1 - between(n, nextFajr - 60, nextFajr - 10));
    s.moonPhase = Math.floor(moonPhase(nowMs) * 200) / 200;
    s.dark = dark; s.ink = dark ? INK_DARK : WHITE;
    return s;
  }

  // ---------- the land ----------
  function rng(seed) {
    let s = seed | 0;
    return () => { s = (s + 0x6D2B79F5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  }
  const list = (n, f) => Array.from({ length: n }, (_, i) => f(i));
  function noise(seed) {
    const r = rng(seed), p = list(256, () => r());
    return (x) => { const i = Math.floor(x), f = x - i, u = f * f * (3 - 2 * f); return p[i & 255] * (1 - u) + p[(i + 1) & 255] * u; };
  }
  const RIDGES = 7;
  const AMP = [26, 30, 34, 40, 40, 40, 34], OFF = [-26, -4, 22, 52, 92, 142, 205], FREQ = [1.5, 1.9, 1.6, 1.3, 1.1, .9, .75];
  const N1 = list(RIDGES, (i) => noise(31 + i * 17)), N2 = list(RIDGES, (i) => noise(90 + i));
  const ridge = (k, x) => OFF[k] - AMP[k] * (N1[k](x * FREQ[k] * 2 + k * 3) * 1.5 - .55) - (k < 3 ? 9 - k * 2 : 2.2) * N2[k](x * (k < 3 ? 13 : 8));

  const TREES = [], BUSHES = [];
  for (let k = 2; k <= 5; k++) {
    const q = rng(200 + k);
    const centres = { 2: [.3, .62], 3: [.10, .42, .95], 4: [.16, .86], 5: [.95] }[k];
    const base = [0, 0, 13, 21, 34, 54][k];
    for (const c of centres) {
      const n = 3 + Math.floor(q() * 4);
      for (let b = 0; b < n; b++) {
        const s = base * (.62 + q() * .55);
        TREES.push({ k, x: c, dx: (b - n / 2) * s * .24 + q() * 3, s, phase: c * 9 + b * .55 });
      }
    }
    for (let b = 0; b < [0, 0, 16, 14, 7, 0][k]; b++) { const x = q(); BUSHES.push({ k, x, s: [0, 0, 2, 3.2, 5, 8][k] * (.7 + q() * .6) }); }
  }
  const HOUSES = (() => { const q = rng(5); return list(19, (a) => { const x = .54 + .30 * (a / 19) + q() * 4 / 412, w = 6 + q() * 8, h = 5 + q() * 8; return { x, w, h, shade: q() * .35 }; }); })();
  const LAMPS = (() => { const q = rng(12); return list(40, (i) => { const x = .565 + .26 * q(), dy = q() * 9 - 5, r = .5 + q() * .6; return { x, dy, r, a: .55 + q() * .45, phase: i * 2.399, speed: .35 + (i % 7) * .22 }; }); })();
  const CLOUDS = (() => { const r = rng(41); return list(12, () => { const x = r(), y = .40 + r() * .52, w = 90 + r() * 170, h = 7 + r() * 12, a = .26 + r() * .26; return { x, y, w, h, a, speed: 12 + r() * 18 }; }); })();
  const STARS = (() => { const q = rng(7); return list(150, (i) => { const x = q(), y = q() ** 1.25 * .85, r = .38 + q() ** 5 * 1.1; return { x, y, r, a: .25 + q() * .65, phase: i * 1.7, speed: .7 + (i % 6) * .4 }; }); })();
  const MINARET_X = .665, MOON_X = .74, MOON_Y = .27;
  const MARIA = [[.25, -.35, .3], [.5, .2, .22], [-.1, .3, .26], [.1, -.65, .14]];
  const LAMP = hex(0xFFDEA0), LAMP_HALO = hex(0xFFC878);

  const frame = (w, h, unit) => { const base = w > h ? w / 892 * .9 : h / 892; const u = base * unit; return { w, h, unit, base, u, y: (k, x) => u * ridge(k, x) }; };
  const ridgeColour = (sky, k) => mix(sky.far, sky.ground, (k / (RIDGES - 1)) ** .82);
  const canvas = (w, h) => { const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h)); return c; };

  /** A cypress [h] tall standing at (x, y). */
  function treePath(g, x, y, h) {
    const w = h * .2;
    g.beginPath(); g.moveTo(x, y - h);
    g.bezierCurveTo(x + w * .5, y - h * .72, x + w * .62, y - h * .2, x + w * .22, y);
    g.lineTo(x - w * .22, y);
    g.bezierCurveTo(x - w * .62, y - h * .2, x - w * .5, y - h * .72, x, y - h);
    g.closePath();
  }

  /** The hills, painted once per light and size into three pictures; only what stands between them moves. */
  function paintPlates(sky, w, h, unit, mirrored) {
    const f = frame(w, h, unit), u = f.u, above = 78 * u, bottom = 250 * u;
    const sunX = (mirrored ? 1 - sky.sunX : sky.sunX) * w;
    const paintRidge = (g, k, floor) => {
      const col = ridgeColour(sky, k), plant = mix(col, sky.ground, .35);
      g.fillStyle = css(plant);
      if (k < 4) for (const t of TREES) if (t.k === k) { const x = t.x * w + t.dx * u; treePath(g, x, f.y(k, x / w) + 2 * u, t.s * u); g.fill(); }
      for (const b of BUSHES) if (b.k === k) { const s = b.s * u; g.beginPath(); g.ellipse(b.x * w, f.y(k, b.x) - s * .35, s * 1.25, s, 0, 0, 7); g.fill(); }
      if (k === 3) village(g, col);
      const mist = mix(sky.far, sky.glow, .45), foot = k < RIDGES - 1 ? mix(col, mist, .5 - .05 * k) : col;
      const step = Math.max(1, w / 360), line = [];
      for (let x = 0; x < w + step; x += step) line.push([x, f.y(k, x / w)]);
      const crest = () => { g.beginPath(); line.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y))); };
      const body = () => { crest(); g.lineTo(line[line.length - 1][0], floor); g.lineTo(0, floor); g.closePath(); };
      let p = g.createLinearGradient(0, u * (OFF[k] - AMP[k]), 0, u * (OFF[k] + 90 + k * 16));
      p.addColorStop(0, css(col)); p.addColorStop(1, css(foot));
      g.fillStyle = p; body(); g.fill();
      if (k > 1 && sky.sunGlow > .02) { // low light catching the crest, strongest under the sun
        p = g.createRadialGradient(sunX, 0, 0, sunX, 0, w * .7);
        p.addColorStop(0, css(sky.sun, (.55 - .06 * k) * sky.sunGlow)); p.addColorStop(1, css(sky.sun, 0));
        g.strokeStyle = p; g.lineWidth = 1.1 * f.base; crest(); g.stroke();
      }
      if (k >= 4) { // the nearest hills dissolve into the ground the words stand on
        p = g.createLinearGradient(0, 110 * u, 0, 246 * u);
        p.addColorStop(0, css(sky.ground, 0)); p.addColorStop(1, css(sky.ground));
        g.fillStyle = p; body(); g.fill();
      }
    };
    const village = (g, col) => {
      const base = mix(col, sky.far, .18);
      for (const b of HOUSES) {
        const x = b.x * w, y = f.y(3, b.x) + 3 * u;
        g.fillStyle = css(mix(base, sky.ground, b.shade)); g.fillRect(x, y - b.h * u, b.w * u, (b.h + 4) * u);
        if (sky.sunGlow > .5) { g.fillStyle = css(sky.sun, .22); g.fillRect(x, y - b.h * u, b.w * u, .9 * f.base); }
      }
      const x = MINARET_X * w, y = f.y(3, MINARET_X);
      g.fillStyle = css(mix(base, sky.ground, .3)); g.fillRect(x, y - 25 * u, 3.4 * u, 27 * u);
      g.beginPath(); g.moveTo(x - .4 * u, y - 25 * u); g.lineTo(x + 1.7 * u, y - 31 * u); g.lineTo(x + 3.8 * u, y - 25 * u); g.closePath(); g.fill();
    };
    const plates = [[0, 1, 2, 3], [4], [5, 6]].map((group) => {
      const c = canvas(w, above + bottom), g = c.getContext('2d');
      g.translate(0, above);
      for (const k of group) paintRidge(g, k, c.height - above);
      return c;
    });
    return { sky, w, h, unit, mirrored, u, above, plates };
  }

  const near = (a, b) => Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]);
  const sameLight = (a, b, e) => near(a.far, b.far) < e && near(a.ground, b.ground) < e && near(a.glow, b.glow) < e && Math.abs(a.sunGlow - b.sunGlow) < .04;

  /**
   * Puts the valley on [cv]. Call set({ sky, scene, mirrored }) when something changes and draw(t) to paint second [t].
   * scene = { horizon: how far down the hills begin, unit: their size, veil: how much ground colour covers the picture }.
   * place = { sun, moon: where they stand across the window (null = as in the app), birds: how low the flock flies } for pages whose words need the app's places.
   */
  function painter(cv) {
    const g = cv.getContext('2d', { alpha: false });
    let sky = null, scene = { horizon: .53, unit: 1, veil: 0 }, mirrored = false, place = { sun: null, moon: MOON_X, birds: .66 }, density = 1, quiet = [], plates = null, back = null, backKey = null, moonArt = null, moonKey = '';
    const blots = new Map();

    /** A soft round blot in one colour, stretched into clouds, mist and lamp halos. */
    function blot(x, y, rx, ry, colour, alpha) {
      if (alpha <= .004) return;
      const key = css(colour);
      let art = blots.get(key);
      if (!art) {
        if (blots.size > 40) blots.clear();
        art = canvas(64, 64);
        const b = art.getContext('2d'), p = b.createRadialGradient(32, 32, 0, 32, 32, 32);
        p.addColorStop(0, css(colour)); p.addColorStop(1, css(colour, 0));
        b.fillStyle = p; b.fillRect(0, 0, 64, 64);
        blots.set(key, art);
      }
      g.globalAlpha = Math.min(1, alpha); g.drawImage(art, x - rx, y - ry, rx * 2, ry * 2); g.globalAlpha = 1;
    }

    function paintSky(b, w, h) {
      const hz = h * scene.horizon, X = (v) => (mirrored ? 1 - v : v) * w, Y = (v) => v * h * (scene.horizon / .53);
      let p = b.createLinearGradient(0, 0, 0, Math.max(1, hz * 1.06));
      p.addColorStop(0, css(sky.top)); p.addColorStop(.42, css(sky.mid)); p.addColorStop(.8, css(sky.low)); p.addColorStop(1, css(sky.glow));
      b.fillStyle = p; b.fillRect(0, 0, w, h);
      const reach = Math.min(w, h), u = frame(w, h, scene.unit).u;
      if (sky.sunGlow > .01) {
        const x = X(place.sun ?? sky.sunX), y = Y(sky.sunY);
        for (const [r, a] of [[1.1, .34], [.5, .38], [.2, .5]]) {
          p = b.createRadialGradient(x, y, 0, x, y, reach * r);
          p.addColorStop(0, css(sky.sun, a * sky.sunGlow)); p.addColorStop(.4, css(sky.sun, a * .32 * sky.sunGlow)); p.addColorStop(1, css(sky.sun, 0));
          b.fillStyle = p; b.fillRect(x - reach * r, y - reach * r, 2 * reach * r, 2 * reach * r);
        }
        if (sky.sunDisc > .01) { b.fillStyle = css(sky.sun, sky.sunDisc); b.beginPath(); b.arc(x, y, (24 - 7 * sky.sunHigh) * u, 0, 7); b.fill(); }
      }
      if (sky.moon > .01) {
        const lit = (1 - Math.cos(sky.moonPhase * 2 * Math.PI)) / 2, x = X(place.moon), y = Y(MOON_Y), r = 138 * u;
        p = b.createRadialGradient(x, y, 0, x, y, r);
        p.addColorStop(0, `rgba(200,218,255,${.30 * sky.moon * (.25 + .75 * lit)})`); p.addColorStop(1, 'rgba(200,218,255,0)');
        b.fillStyle = p; b.fillRect(x - r, y - r, 2 * r, 2 * r);
      }
    }

    function moon(x, y, r) {
      const half = r * 1.1, key = `${sky.moonPhase}|${Math.ceil(half / 8)}`;
      if (moonKey !== key) {
        const n = Math.max(2, Math.ceil(half * 2)), c = canvas(n, n), m = c.getContext('2d'), R = n / 2.2, ph = sky.moonPhase;
        m.translate(n / 2, n / 2); m.rotate((ph < .5 ? -28 : 28) * Math.PI / 180);
        m.fillStyle = 'rgba(143,166,210,.46)'; m.beginPath(); m.arc(0, 0, R, 0, 7); m.fill();
        const k = Math.cos(ph * 2 * Math.PI), wide = Math.max(.5, Math.abs(k) * R);
        if (ph >= .5) m.scale(-1, 1);
        m.beginPath(); m.arc(0, 0, R, -Math.PI / 2, Math.PI / 2); m.ellipse(0, 0, wide, R, 0, Math.PI / 2, k < 0 ? Math.PI * 1.5 : -Math.PI / 2, k >= 0); m.closePath();
        const p = m.createLinearGradient(-R, 0, R, 0); p.addColorStop(0, '#C9D6F0'); p.addColorStop(1, '#FBFAF2');
        m.fillStyle = p; m.fill(); m.clip();
        m.fillStyle = 'rgba(120,140,180,.16)';
        for (const [a, b, s] of MARIA) { m.beginPath(); m.arc(a * R, b * R, s * R, 0, 7); m.fill(); }
        moonArt = c; moonKey = key;
      }
      g.globalAlpha = clamp(sky.moon); g.drawImage(moonArt, x - half, y - half, half * 2, half * 2); g.globalAlpha = 1;
    }

    function starVisible(x, y) { // a star never sits beside a word, where it reads as a stray full stop
      let v = 1;
      const margin = 6 * density, fade = 26 * density;
      for (const r of quiet) {
        const dx = Math.max(r.left * density - margin - x, 0, x - r.right * density - margin), dy = Math.max(r.top * density - margin - y, 0, y - r.bottom * density - margin);
        v = Math.min(v, Math.hypot(dx, dy) / fade);
      }
      return v;
    }
    function stars(w, hz, t) {
      if (sky.stars <= .01) return;
      g.fillStyle = '#fff';
      const count = Math.floor(STARS.length * clamp(sky.stars));
      for (let i = 0; i < count; i++) {
        const s = STARS[i], x = s.x * w, y = s.y * hz, q = quiet.length ? starVisible(x, y) : 1;
        if (q <= .01) continue;
        g.globalAlpha = clamp(s.a * (.62 + .38 * Math.sin(t * s.speed * 1.5 + s.phase)) * q * (1 - s.y));
        g.beginPath(); g.arc(x, y, s.r * density, 0, 7); g.fill();
      }
      g.globalAlpha = 1;
      const p = (t % 13) / .9; // now and then, one falls
      if (sky.stars < .6 || p >= 1) return;
      const n = Math.floor(t / 13), r = rng(700 + n), dir = n % 2 ? -1 : 1, reach = Math.min(w, cv.height) * .42;
      const hx = (.15 + r() * .6) * w + dir * reach * p, hy = (.06 + r() * .38) * hz + reach * .36 * p, a = Math.sin(p * Math.PI), long = reach * .34 * a;
      const tail = g.createLinearGradient(hx - dir * long, hy - long * .36, hx, hy);
      tail.addColorStop(0, 'rgba(255,255,255,0)'); tail.addColorStop(1, `rgba(255,255,255,${.9 * a * sky.stars})`);
      g.strokeStyle = tail; g.lineWidth = 1.6 * density; g.lineCap = 'round'; g.beginPath(); g.moveTo(hx - dir * long, hy - long * .36); g.lineTo(hx, hy); g.stroke();
    }
    function clouds(f, hz, t) {
      for (const c of CLOUDS) {
        const half = c.w * f.base / (f.w > f.h ? .9 : 1), span = f.w + 2 * half, rise = c.h * f.base;
        const x = ((c.x * span + t * c.speed * f.base) % span) - half, y = hz * c.y, a = c.a * (1 - .45 * sky.stars);
        blot(x, y, half, rise, sky.cloud, a);
        blot(x - half * .22, y - rise * .7, half * .42, rise * 1.25, sky.cloud, a * .9);
      }
    }
    function birds(f, hz, t) {
      const day = clamp(1 - sky.stars * 2.2), p = (t % 34) / 24;
      if (day <= .01 || p >= 1) return;
      const n = Math.floor(t / 34), dir = n % 2 ? -1 : 1, u = f.base;
      const lead = dir > 0 ? -60 * u + p * (f.w + 170 * u) : f.w + 60 * u - p * (f.w + 170 * u), line = hz * (place.birds + .10 * Math.sin(n * 1.7));
      g.strokeStyle = css(mix(sky.ground, sky.far, .25), .78 * day); g.lineWidth = 1.5 * u; g.lineCap = g.lineJoin = 'round';
      for (let i = 0; i < 7; i++) {
        const row = (i + 1) >> 1, side = i % 2 ? -1 : 1, span = (6.6 - row * .5) * u;
        const x = lead - dir * row * 15 * u + 3 * u * Math.sin(t * .5 + i * 1.9);
        const y = line + side * row * 7.5 * u + 4 * u * Math.sin(t * .62 + i * 1.3) - 22 * u * Math.sin(p * Math.PI);
        const beat = Math.sin(t * 9.5 + i * 1.1) * (.35 + .65 * (Math.sin(t * .8 + i * .7) * .5 + .5)), tip = -span * (.28 + .42 * beat);
        g.beginPath(); g.moveTo(x - span, y + tip); g.quadraticCurveTo(x - span * .45, y - span * .3 + tip * .35, x, y); g.quadraticCurveTo(x + span * .45, y - span * .3 + tip * .35, x + span, y + tip); g.stroke();
      }
    }
    function mist(f, hz, t, layer) {
      const col = mix(sky.far, sky.glow, .55);
      for (let i = 0; i < 3; i++) {
        const half = (120 + 45 * i) * f.u, span = f.w + 2 * half, speed = (layer ? 17 : 11) + i * 4;
        const x = (((i * .27 + layer * .13) * span + t * speed * f.u) % span) - half;
        blot(x, hz + (layer ? 118 + 16 * i : 58 + 13 * i) * f.u, half, (9 + 3 * i) * f.u, col, layer ? .17 : .26);
      }
    }
    function lamps(f, hz, t) {
      if (sky.lights <= .01) return;
      for (const l of LAMPS) {
        const on = sky.lights * (.80 + .20 * Math.sin(t * l.speed * 2.2 + l.phase)) * (Math.sin(t * l.speed * .53 + l.phase * 3) > .93 ? .45 : 1);
        const x = l.x * f.w, y = hz + f.y(3, l.x) + l.dy * f.u, r = l.r * f.base * (.5 + .5 * f.unit);
        blot(x, y, r * 8, r * 8, LAMP_HALO, on * .30);
        g.fillStyle = css(LAMP, on * l.a); g.beginPath(); g.arc(x, y, r, 0, 7); g.fill();
      }
    }
    function trees(k, f, hz, t) {
      g.fillStyle = css(mix(ridgeColour(sky, k), sky.ground, .35));
      for (const tr of TREES) {
        if (tr.k !== k) continue;
        const x = tr.x * f.w + tr.dx * f.u, gust = .55 + .45 * Math.sin(t * .42 - tr.x * 4);
        const lean = gust * (.045 + .075 * Math.sin(t * 1.35 - tr.phase * .6 - tr.x * 5) + .022 * Math.sin(t * 3.1 - tr.phase * 1.7));
        g.save(); g.translate(x, hz + f.y(k, x / f.w) + 2 * f.u); g.transform(1, 0, -lean, 1, 0, 0); treePath(g, 0, 0, tr.s * f.u); g.fill(); g.restore();
      }
    }

    function draw(t) {
      const w = cv.width, h = cv.height;
      if (!sky || !w || !h) return;
      const hz = h * scene.horizon, f = frame(w, h, scene.unit);
      const key = `${w}|${h}|${scene.horizon}|${scene.unit}|${mirrored}|${place.sun}|${place.moon}`;
      if (!back || backKey !== key || back.sky !== sky) {
        const c = back && back.art.width === w && back.art.height === h ? back.art : canvas(w, h);
        paintSky(c.getContext('2d'), w, h); back = { art: c, sky }; backKey = key;
      }
      // Hills are kept while the light is too close to theirs to tell apart, and only scaled while the camera moves.
      if (!plates || plates.w !== w || plates.h !== h || plates.mirrored !== mirrored || Math.abs(plates.unit / scene.unit - 1) > .35 || !sameLight(plates.sky, sky, .018)) plates = paintPlates(sky, w, h, Math.max(scene.unit, .4), mirrored);
      g.drawImage(back.art, 0, 0);
      stars(w, hz, t);
      clouds(f, hz, t);
      if (sky.moon > .01) moon((mirrored ? 1 - place.moon : place.moon) * w, MOON_Y * h * (scene.horizon / .53), 23 * f.u);
      birds(f, hz, t);
      g.fillStyle = css(sky.ground); g.fillRect(0, hz + 205 * f.u, w, h);
      const k = f.u / plates.u, plate = (i) => { const p = plates.plates[i]; g.drawImage(p, 0, hz - plates.above * k, w, p.height * k); };
      plate(0); mist(f, hz, t, 0); lamps(f, hz, t); trees(4, f, hz, t);
      plate(1); mist(f, hz, t, 1); trees(5, f, hz, t);
      plate(2);
      if (scene.veil > .01) {
        const v = scene.veil, p = g.createLinearGradient(0, 0, 0, Math.max(1, hz + 110 * f.u));
        for (const [at, a] of [[0, .34], [.30, .50], [.62, .86], [1, 1]]) p.addColorStop(at, css(sky.ground, a * v));
        g.fillStyle = p; g.fillRect(0, 0, w, h);
      }
    }
    return {
      draw,
      set(o) { if (o.sky) sky = o.sky; if (o.scene) scene = { ...scene, ...o.scene }; if (o.mirrored !== undefined) mirrored = o.mirrored; if (o.quiet) quiet = o.quiet; if (o.place) place = { ...place, ...o.place }; },
      /** Fits the canvas to [w] x [h] CSS pixels at [ratio] pixels each. True if it changed. */
      size(w, h, ratio) { const W = Math.round(w * ratio), H = Math.round(h * ratio); density = ratio; if (cv.width === W && cv.height === H) return false; cv.width = W; cv.height = H; return true; },
      get sky() { return sky; }, get scene() { return scene; },
    };
  }

  window.EmranValley = { compute, painter, mix, css, luminance };
})();
