// Puts the valley (valley.js) behind the whole window, lit by the real prayer times, and moves the camera between pages.
// A page is a place in the same valley, as on the phone: Home looks at the hills, inner pages keep them as a low strip.
(() => {
  const V = window.EmranValley, canvas = document.getElementById('valley'), painter = V.painter(canvas);
  const HOME = { horizon: .53, unit: 1, veil: 0 }, INNER = { horizon: .12, unit: .42, veil: 1 }, QURAN = { horizon: .33, unit: .62, veil: 0 }, SETUP = { horizon: .21, unit: .42, veil: 0 };
  const QUIET = '.page:not([hidden]) :is(.top > *, .hero > *, .q-hero > *, .t-name, .t-count, .t-of), .onb-copy';
  const still = matchMedia('(prefers-reduced-motion: reduce)');
  let times = null, minute = null, scene = HOME, from = HOME, movedAt = -1e9, sky = null, light = null, clock = Math.random() * 60, last = 0, dirty = true, quietAt = 0, touched = performance.now();
  // The valley lives while someone is here, then slows to a stop: an open window left alone costs nothing.
  const AWAKE = 15000, SETTLE = 4000;

  const ease = (t) => 1 - (1 - t) ** 3;
  const blend = (a, b, t) => ({ horizon: a.horizon + (b.horizon - a.horizon) * t, unit: a.unit + (b.unit - a.unit) * t, veil: a.veil + (b.veil - a.veil) * t });

  function setLight(to) {
    sky = to; painter.set({ sky: to });
    const s = document.documentElement.style, c = V.css;
    s.setProperty('--ground', c(to.ground)); s.setProperty('--panel', c(V.mix(to.ground, [1, 1, 1], .09)));
    s.setProperty('--ground-soft', c(to.ground, .58)); s.setProperty('--lamp', c(to.accent)); s.setProperty('--lamp-soft', c(to.accent, .5));
    dirty = true; inkFor();
  }
  // Navy on a bright sky, but only where the sky is open: under the veil and on the ground words are white.
  function inkFor() {
    const open = scene.veil < .3 && sky && sky.dark, s = document.documentElement.style;
    s.setProperty('--sky-ink', open ? V.css(sky.ink) : '#fff'); s.setProperty('--sky-soft', open ? V.css(sky.ink, .86) : 'rgb(255 255 255 / .86)');
  }

  /** The light for now, or for [minute] of the day while setup walks through one. */
  function update() {
    if (!times) return;
    const day = new Date(times.dhuhr); day.setHours(0, 0, 0, 0);
    const to = V.compute(minute == null ? Date.now() : day.getTime() + minute * 60000, times);
    if (minute == null || !sky || still.matches) { light = null; setLight(to); } else light = { a: sky, b: to, at: performance.now() };
  }
  function apply(next) {
    times = next; update();
    try { localStorage.setItem('valley-times', JSON.stringify(next)); } catch (e) { /* only the first moment of the next start uses it */ }
  }
  const mixSky = (a, b, t) => {
    const o = { ...b };
    for (const k of Object.keys(b)) if (Array.isArray(b[k]) && k !== 'ink') o[k] = V.mix(a[k], b[k], t); else if (typeof b[k] === 'number' && k !== 'moonPhase') o[k] = a[k] + (b[k] - a[k]) * t;
    return o;
  };

  function look(name) {
    const to = { home: HOME, quran: QURAN, setup: SETUP, tasbeeh: HOME }[name] ?? INNER;
    if (to === scene) return;
    from = painter.scene; scene = to; movedAt = performance.now(); dirty = true; inkFor();
  }
  function fit() {
    // Big windows are painted at one pixel per point: the hills are soft shapes and it halves the work.
    const ratio = Math.min(window.devicePixelRatio || 1, innerWidth > 1300 ? 1 : 1.5);
    if (painter.size(innerWidth, innerHeight, ratio)) dirty = true;
  }
  /** The hills never grow past the bottom of a wide window, where the day's times stand. */
  const fitUnit = (s) => ({ ...s, unit: s.unit * Math.min(1, innerWidth > innerHeight ? .40 * innerHeight / (205 * innerWidth / 892 * .9) : 1) });

  const FRAME = 1000 / 24;
  function frame(now) {
    requestAnimationFrame(frame);
    if (document.hidden || !sky || document.body.classList.contains('reading')) return;
    const moving = now - movedAt < 600 || !!light;
    // Alive while you look at it; a still picture behind lists, and when the window is not the one in use.
    const pace = Math.max(0, Math.min(1, 1 - (now - touched - AWAKE) / SETTLE));
    const alive = pace > 0 && !still.matches && scene.veil < .9 && document.hasFocus();
    if (!moving && !dirty && (!alive || now - last < FRAME - 2)) return;
    if (alive) clock += pace * Math.min(.1, (now - last) / 1000);
    last = now; dirty = false;
    if (light) { const t = Math.min(1, (now - light.at) / 900); setLight(t >= 1 ? light.b : mixSky(light.a, light.b, t)); if (t >= 1) light = null; }
    const t = Math.min(1, (now - movedAt) / 560);
    if (t >= 1 && sky.stars > 0 && now - quietAt > 1500) { quietAt = now; painter.set({ quiet: [...document.querySelectorAll(QUIET)].map((e) => e.getBoundingClientRect()).filter((r) => r.width) }); }
    painter.set({ scene: fitUnit(blend(from, scene, still.matches ? 1 : ease(t))), mirrored: document.documentElement.dir === 'rtl' });
    painter.draw(clock);
  }

  window.EmranSky = {
    apply, update, look,
    /** Setup shows a later hour at each step; null returns to the real one. */
    hour(m) { minute = m; update(); },
    redraw() { fit(); dirty = true; },
  };
  document.addEventListener('visibilitychange', () => { dirty = true; });
  const wake = () => { touched = performance.now(); };
  for (const name of ['pointermove', 'pointerdown', 'keydown', 'wheel']) addEventListener(name, wake, { passive: true });
  addEventListener('focus', wake);
  fit();
  // Before the first prayer times arrive, the splash stands in the last known light, moved to today.
  try {
    const saved = JSON.parse(localStorage.getItem('valley-times')), days = Math.floor((Date.now() - (saved.fajr - 6 * 3600e3)) / 864e5) * 864e5;
    for (const k of Object.keys(saved)) saved[k] += days;
    times = saved; update();
  } catch (e) { /* first start: the splash's own night */ }
  requestAnimationFrame(frame);
})();
