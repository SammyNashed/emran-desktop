(async () => {
  const { invoke } = window.__TAURI__.core;
  const card = await invoke('get_card');
  document.documentElement.lang = card.arabic ? 'ar' : 'en';
  document.documentElement.dir = card.arabic ? 'rtl' : 'ltr';
  document.getElementById('title').textContent = card.title;
  const stop = document.getElementById('stop');
  stop.textContent = card.stop;
  stop.addEventListener('click', () => invoke('stop_adhan'));

  // The valley as it is at this prayer.
  const snap = await invoke('get_snapshot', { offset: 0 });
  const at = (key) => snap.today.times.find((t) => t.key === key).epoch_ms;
  const V = window.EmranValley, painter = V.painter(document.getElementById('valley'));
  const sky = V.compute(Date.now(), { fajr: at('Fajr'), sunrise: at('Sunrise'), dhuhr: at('Dhuhr'), asr: at('Asr'), maghrib: at('Maghrib'), isha: at('Isha'), tomorrowFajr: snap.tomorrow_fajr_ms });
  painter.set({ sky, scene: { horizon: .72, unit: .62, veil: 0 }, mirrored: card.arabic });
  document.documentElement.style.setProperty('--ground', V.css(sky.ground));
  document.documentElement.style.setProperty('--sky-ink', V.css(sky.ink));
  const paint = (t) => { painter.size(innerWidth, innerHeight, devicePixelRatio || 1); painter.draw(t); };
  paint(12);
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  let last = 0;
  const frame = (now) => { requestAnimationFrame(frame); if (now - last < 40) return; last = now; paint(12 + now / 1000); };
  requestAnimationFrame(frame);
})();
