// Starts the app: load, draw, then lift the splash and either onboard or open Home.
(async () => {
  cities = await invoke('get_cities');
  await refresh();
  go('home');
  document.fonts.ready.then(fitAyah);
  await listen('changed', refresh);
  await Recite.reciters();
  $('player-toggle').addEventListener('click', () => Recite.control(Recite.state?.playing ? 'pause' : 'resume'));
  $('player-prev').addEventListener('click', () => Recite.control('previous'));
  $('player-next').addEventListener('click', () => Recite.control('next'));
  $('player-stop').addEventListener('click', () => Recite.control('stop'));
  $('player-repeat').addEventListener('click', () => Recite.repeatDialog());
  $('player-queue').addEventListener('click', () => Recite.queueDialog());
  $('player').addEventListener('dblclick', () => { const st = Recite.state; if (st) { go('quran'); Pages.quran.open(st.surah, Math.max(1, st.ayah)); } });
  setInterval(tick, 1000);
  setInterval(() => { EmranSky.update(); }, 20000);
  if (!snap.settings.onboarded) Onboarding.start();
  setTimeout(() => {
    $('splash').classList.add('gone');
    setTimeout(() => $('splash').remove(), 600);
  }, 1200);
})();
