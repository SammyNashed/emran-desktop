// Starts the app: load, draw, then lift the splash and either onboard or open Home.
(async () => {
  cities = await invoke('get_cities');
  await refresh();
  go('home');
  await listen('changed', refresh);
  setInterval(tick, 1000);
  setInterval(() => { updateSky(); updateTrack(); }, 30000);
  if (!snap.settings.onboarded) Onboarding.start();
  setTimeout(() => {
    $('splash').classList.add('gone');
    setTimeout(() => $('splash').remove(), 600);
  }, 1200);
})();
