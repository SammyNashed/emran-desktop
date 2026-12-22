// First run, the phone's four steps on a two-panel desktop layout.
const Onboarding = (() => {
  let step = 0, term = '', city = null;
  const STEPS = 4;

  function finish() {
    $('onboarding').classList.add('gone');
    document.body.classList.remove('setup');
    EmranSky.hour(null);
    save({ onboarded: true });
    setTimeout(() => { $('onboarding').hidden = true; $('onboarding').classList.remove('gone'); }, 500);
    go('home');
    EmranSky.look('home');
  }

  function copy(h, p) {
    const c = el('div', 'onb-copy');
    c.append(el('h1', '', h));
    if (p) c.append(el('p', 'soft', p));
    return c;
  }

  function welcome(right) {
    const pick = (code, text) => { const b = button(`choice${snap.settings.lang === code ? ' selected' : ''}`, text, () => save({ lang: code }).then(draw)); if (snap.settings.lang === code) b.insertAdjacentHTML('beforeend', CHECK); return b; };
    right.classList.add('big');
    right.append(pick('ar', 'العربية'), pick('en', 'English'));
    return copy(tr('عِمران', 'Emran'), tr('الصلاة والقرآن والأذكار\nبهدوء، ودون إنترنت', 'Prayer, Quran and dhikr,\nquietly and offline.'));
  }

  function location(right) {
    const search = document.createElement('input');
    search.type = 'text'; search.placeholder = tr('ابحث عن مدينة أو دولة', 'Search a city or country'); search.value = term;
    const list = el('div', 'list');
    const fill = () => {
      const q = search.value.trim().toLowerCase();
      list.replaceChildren(...cities.filter((c) => !q || c.name.toLowerCase().includes(q) || c.name_ar.includes(q)).map((c) => {
        const chosen = c.name === (city?.name ?? snap.settings.city);
        const b = button(`choice${chosen ? ' selected' : ''}`, ar() ? c.name_ar : c.name, async () => {
          city = c;
          await save({ city: c.name, lat: c.lat, lon: c.lon, zone: c.zone });
          fill();
          // The answer takes the question's place.
          const title = $('onboarding').querySelector('.onb-copy h1'); if (title) title.textContent = ar() ? c.name_ar : c.name;
        });
        if (chosen) b.insertAdjacentHTML('beforeend', CHECK);
        return b;
      }));
    };
    search.addEventListener('input', () => { term = search.value; fill(); });
    fill();
    right.append(search, list);
    return copy(city ? (ar() ? city.name_ar : city.name) : tr('أين أنت؟', 'Where are you?'), tr('لحساب مواقيت الصلاة في مدينتك.', 'To work out the prayer times for your city.'));
  }

  function adhan(right) {
    const s = snap.settings;
    right.append(el('h2', '', tr('اختر صوت الأذان', 'Choose the adhan')));
    for (const [key, a, e] of VOICES) {
      const line = button(`choice${s.voice === key ? ' selected' : ''}`, ar() ? a : e, () => save({ voice: key }).then(draw));
      const play = el('span', 'listen'); play.innerHTML = ICON('i-play');
      play.setAttribute('role', 'button'); play.setAttribute('aria-label', tr('استماع', 'Listen'));
      play.addEventListener('click', async (ev) => { ev.stopPropagation(); await save({ voice: key }); invoke('preview_adhan', { prayer: 'Maghrib' }); draw(); });
      line.append(play);
      right.append(line);
    }
    right.append(el('h2', '', tr('طول الأذان', 'Adhan length')));
    const length = el('div', 'segmented');
    length.append(button(s.full ? '' : 'on', tr('أوّله فقط', 'Opening only'), () => save({ full: false }).then(draw)), button(s.full ? 'on' : '', tr('الأذان كاملًا', 'The whole adhan'), () => save({ full: true }).then(draw)));
    right.append(length);
    return copy(tr('التذكيرات', 'Reminders'), tr('ينبّهك عِمران عند كل صلاة، دون أن يرسل شيئًا إلى أي مكان.', 'Emran tells you at each prayer, and sends nothing anywhere.'));
  }

  function review(right) {
    const s = snap.settings;
    const rows = el('div', 'review');
    row(rows, tr('المدينة', 'City'), cityLabel(), () => { step = 1; draw(); });
    row(rows, tr('طريقة الحساب', 'Calculation'), label(METHODS, s.method), () => choice(tr('طريقة الحساب', 'Calculation method'), options(METHODS), s.method, (v) => save({ method: v }).then(draw)));
    row(rows, tr('العصر', 'Asr'), label(SCHOOLS, s.school), () => choice(tr('حساب العصر', 'Asr calculation'), options(SCHOOLS), s.school, (v) => save({ school: v }).then(draw)));
    row(rows, tr('الأذان', 'Adhan'), label(VOICES, s.voice), () => { step = 2; draw(); });
    right.append(rows);
    return copy(tr('كل شيء جاهز', "You're all set"), tr('يمكنك تغيير أي شيء لاحقًا من الإعدادات.', 'You can change any of this later in Settings.'));
  }

  const VIEWS = [welcome, location, adhan, review];

  function draw() {
    const root = $('onboarding');
    root.replaceChildren();
    const panel = el('div', 'onb enter');
    const body = el('div', 'onb-body');
    panel.append(VIEWS[step](body), body);
    const nav = el('div', 'onb-foot');
    nav.append(button('primary-pill', step === 0 ? tr('ابدأ', 'Get started') : step === STEPS - 1 ? tr('ابدأ باستخدام عِمران', 'Start using Emran') : tr('متابعة', 'Continue'), () => { if (step === STEPS - 1) finish(); else { step += 1; draw(); } }));
    if (step > 0) nav.append(button('action', tr('رجوع', 'Back'), () => { step -= 1; draw(); }));
    panel.append(nav);
    root.append(panel);
    // Each step is a later hour, as on the phone; the light glides there.
    EmranSky.look(step === 0 || step === STEPS - 1 ? 'home' : 'setup');
    EmranSky.hour([405, 570, 1035, 1210][step]);
  }

  return { start() { step = 0; document.body.classList.add('setup'); $('onboarding').hidden = false; draw(); } };
})();
