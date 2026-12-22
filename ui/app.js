const { invoke } = window.__TAURI__.core;
const { listen } = window.__TAURI__.event;
const $ = (id) => document.getElementById(id);

let snap = null;
let offset = 0;
let cities = null;
let dialogUpdate = null;

const ar = () => snap.settings.lang !== 'en';
const tr = (arabic, english) => (ar() ? arabic : english);

const PRAYERS = { Fajr: ['الفجر', 'Fajr'], Sunrise: ['الشروق', 'Sunrise'], Dhuhr: ['الظهر', 'Dhuhr'], Asr: ['العصر', 'Asr'], Maghrib: ['المغرب', 'Maghrib'], Isha: ['العشاء', 'Isha'] };
const FIVE = ['Fajr', 'Dhuhr', 'Asr', 'Maghrib', 'Isha'];
const OFFSET_KEYS = ['Fajr', 'Sunrise', 'Dhuhr', 'Asr', 'Maghrib', 'Isha'];
const WEEKDAYS = { ar: ['الإثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت', 'الأحد'], en: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'] };
const MONTHS = {
  ar: ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'],
  en: ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'],
};
const HIJRI = {
  ar: ['محرم', 'صفر', 'ربيع الأول', 'ربيع الآخر', 'جمادى الأولى', 'جمادى الآخرة', 'رجب', 'شعبان', 'رمضان', 'شوال', 'ذو القعدة', 'ذو الحجة'],
  en: ['Muharram', 'Safar', 'Rabi al-Awwal', 'Rabi al-Thani', 'Jumada al-Ula', 'Jumada al-Akhirah', 'Rajab', 'Shaban', 'Ramadan', 'Shawwal', 'Dhu al-Qidah', 'Dhu al-Hijjah'],
};
const METHODS = [
  ['EGYPTIAN', 'الهيئة المصرية العامة للمساحة', 'Egyptian General Authority'], ['UMM_AL_QURA', 'جامعة أم القرى (مكة المكرمة)', 'Umm Al-Qura (Mecca)'],
  ['MWL', 'رابطة العالم الإسلامي', 'Muslim World League'], ['ISNA', 'الجمعية الإسلامية لأمريكا الشمالية', 'Islamic Society of North America'],
  ['KARACHI', 'جامعة العلوم الإسلامية بكراتشي', 'University of Islamic Sciences, Karachi'], ['DUBAI', 'دبي (الإمارات)', 'Dubai (UAE)'],
  ['JORDAN', 'وزارة الأوقاف الأردنية', 'Ministry of Awqaf, Jordan'], ['MOROCCO', 'وزارة الأوقاف المغربية', 'Ministry of Habous, Morocco'], ['TUNISIA', 'تونس', 'Tunisia'],
  ['JAKIM', 'ماليزيا (جاكيم)', 'JAKIM (Malaysia)'], ['KEMENAG', 'إندونيسيا (وزارة الشؤون الدينية)', 'Kemenag (Indonesia)'], ['QATAR', 'قطر', 'Qatar'], ['KUWAIT', 'الكويت', 'Kuwait'],
  ['SINGAPORE', 'سنغافورة (المجلس الإسلامي)', 'Singapore (MUIS)'], ['TURKEY', 'الديانة التركية', 'Diyanet (Turkey)'], ['TEHRAN', 'معهد الجيوفيزياء، طهران', 'Institute of Geophysics, Tehran'],
  ['JAFARI', 'الجعفري (الإثنا عشري)', "Shia Ithna Ashari (Ja'fari)"],
];
const SCHOOLS = [['SHAFII', 'الجمهور (شافعي، مالكي، حنبلي)', "Standard (Shafi'i, Maliki, Hanbali)"], ['HANAFI', 'المذهب الحنفي', 'Hanafi School']];
const HIGH_LAT = [['AUTOMATIC', 'تلقائي (موصى به)', 'Automatic (recommended)'], ['MIDDLE_OF_NIGHT', 'منتصف الليل', 'Middle of the night'], ['ONE_SEVENTH_OF_NIGHT', 'سُبع الليل', 'One-seventh of the night'], ['ANGLE_BASED', 'حسب الزاوية (تناسبي)', 'Angle-based (proportional)'], ['NONE', 'بدون تعديل (فلكي بحت)', 'None (astronomical only)']];
const VOICES = [['ahmad_alnafees', 'أحمد النفيس', 'Ahmad Alnafys'], ['mishary_alafasy', 'مشاري العفاسي', 'Mishary Alafasy'], ['saad_alghamdi', 'سعد الغامدي', 'Saad Alghamdy']];

const lang = () => (ar() ? 'ar' : 'en');
const label = (table, key) => { const row = table.find((r) => r[0] === key); return row ? (ar() ? row[1] : row[2]) : key; };
const options = (table) => table.map((r) => [r[0], ar() ? r[1] : r[2]]);
function prayerName(key, weekday) {
  if (key === 'Dhuhr' && weekday === 5) return tr('الجمعة', "Jumu'ah");
  return PRAYERS[key][ar() ? 0 : 1];
}
const two = (n) => String(n).padStart(2, '0');

function cityLabel() {
  const s = snap.settings;
  if (s.city === 'custom') return tr('موقع مخصص', 'Custom location');
  const city = cities && cities.find((c) => c.name === s.city);
  const full = city ? (ar() ? city.name_ar : city.name) : s.city;
  return full.split(/[،,]/)[0].trim();
}

function hijriLine(day) {
  if (day.hijri_year == null) return WEEKDAYS[lang()][day.weekday - 1];
  const month = HIJRI[lang()][day.hijri_month - 1];
  return ar() ? `${WEEKDAYS.ar[day.weekday - 1]} ${day.hijri_day} ${month} ${day.hijri_year}` : `${WEEKDAYS.en[day.weekday - 1]}, ${day.hijri_day} ${month} ${day.hijri_year}`;
}
const gregorianLine = (day) => `${day.day} ${MONTHS[lang()][day.month - 1]} ${day.year}`;

function dayTitle(day) {
  if (day.offset === 0) return tr('اليوم', 'Today');
  if (day.offset === 1) return tr('غداً', 'Tomorrow');
  if (day.offset === -1) return tr('أمس', 'Yesterday');
  return `${WEEKDAYS[lang()][day.weekday - 1]} ${day.day} ${MONTHS[lang()][day.month - 1]}`;
}

function setClock(node, text) {
  const [time, suffix] = text.split(' ');
  node.textContent = time;
  if (suffix) node.append(el('small', '', suffix));
}

let pickedKey = null;

function hms(total) { return `${two(Math.floor(total / 3600))}:${two(Math.floor(total / 60) % 60)}:${two(total % 60)}`; }

function previewRow() {
  if (!pickedKey) return null;
  const row = snap.shown.times.find((t) => t.key === pickedKey);
  return row && row.epoch_ms !== snap.next.epoch_ms ? row : null;
}

/** A length of time the way a person says it (the phone's HumanTime): rounded up to the minute, in seconds under one. */
function say(seconds) {
  const unit = (n, one, two, few, many) => (n === 1 ? one : n === 2 ? two : n % 100 >= 3 && n % 100 <= 10 ? `${n} ${few}` : `${n} ${many}`);
  const s = Math.max(0, seconds);
  if (s < 60) return ar() ? unit(s, 'ثانية', 'ثانيتين', 'ثوانٍ', 'ثانية') : s === 1 ? '1 second' : `${s} seconds`;
  const total = Math.floor((s + 59) / 60), h = Math.floor(total / 60), m = total % 60;
  const hours = ar() ? unit(h, 'ساعة', 'ساعتين', 'ساعات', 'ساعة') : h === 1 ? '1 hour' : `${h} hours`;
  const mins = ar() ? unit(m, 'دقيقة', 'دقيقتين', 'دقائق', 'دقيقة') : m === 1 ? '1 minute' : `${m} minutes`;
  return h === 0 ? mins : m === 0 ? hours : ar() ? `${hours} و${mins}` : `${hours} ${mins}`;
}

// The same three states as the phone's Home: a picked prayer, the wait for iqama, or the next adhan.
function heroState() {
  const now = Date.now();
  const { next, today, shown } = snap;
  const small = (key, clock, iqama) => (key === 'Sunrise' ? clock : iqama ? tr(`الأذان ${clock}، الإقامة ${iqama}`, `Adhan ${clock}, iqama ${iqama}`) : tr(`الأذان ${clock}`, `Adhan ${clock}`));
  const until = (ms) => Math.floor((ms - now) / 1000);
  const preview = previewRow();
  if (preview) {
    const secs = until(preview.epoch_ms), ahead = secs >= 0;
    return { key: preview.key, name: prayerName(preview.key, shown.weekday), lead: ahead ? tr('بعد ', 'in ') : tr('منذ ', ''), strong: say(Math.abs(secs)), tail: ahead ? '' : tr('', ' ago'), small: small(preview.key, preview.clock, preview.iqama_clock) };
  }
  const live = today.times.find((t) => FIVE.includes(t.key) && t.iqama_ms && now >= t.epoch_ms && now < t.iqama_ms);
  if (live) return { key: live.key, name: prayerName(live.key, today.weekday), lead: tr('الإقامة بعد ', 'iqama in '), strong: say(until(live.iqama_ms)), tail: '', small: small(live.key, live.clock, live.iqama_clock) };
  return { key: next.key, name: prayerName(next.key, next.weekday), lead: tr('بعد ', 'in '), strong: say(until(next.epoch_ms)), tail: '', small: small(next.key, next.clock, next.iqama_clock) };
}

// Only touches what changed, so a tick of the clock repaints the seconds and nothing else.
function setText(id, value) { const node = $(id); if (node.textContent !== value) node.textContent = value; }
function setAttr(node, name, value) { if (node.getAttribute(name) !== value) node.setAttribute(name, value); }

function renderHero() {
  const h = heroState();
  setText('hero-name', h.name);
  setText('hero-lead', h.lead);
  setText('hero-strong', h.strong);
  setText('hero-tail', h.tail);
  setText('hero-small', h.small);
  const on = snap.settings.bells[h.key.toLowerCase()];
  const bell = $('bell');
  bell.dataset.key = h.key;
  setAttr(bell, 'aria-checked', String(on));
  setAttr(bell, 'aria-label', on ? tr('الأذان مفعّل', 'Adhan on') : tr('الأذان مغلق', 'Adhan off'));
  setAttr($('bell-glyph'), 'href', on ? '#i-bell' : '#i-bell-off');
  const back = $('back-next');
  const noPreview = !previewRow();
  if (back.hidden !== noPreview) back.hidden = noPreview;
  if (!noPreview) { const to = prayerName(snap.next.key, snap.next.weekday); setText('back-next', tr(`العودة إلى ${to}`, `Back to ${to}`)); }
}

function todaysAyah() {
  const list = window.EMRAN_DAILY;
  const { year, month, day } = snap.today;
  const epochDay = Math.floor(Date.UTC(year, month - 1, day) / 86400000);
  return list[((epochDay % list.length) + list.length) % list.length];
}

// Shows the whole ayah when it fits. Otherwise it shrinks a little, then ends on a whole word and says so.
function fitAyah() {
  const box = $('ayah-fit'), text = $('ayah-text'), more = $('ayah-more');
  if (!box.clientHeight || !text.dataset.full) return;
  more.hidden = true;
  text.textContent = text.dataset.full;
  text.style.fontSize = '';
  const largest = parseFloat(getComputedStyle(text).fontSize);
  const fits = () => text.scrollHeight <= box.clientHeight + 1;
  for (let size = largest; !fits() && size > largest * 0.8; size -= 1) text.style.fontSize = `${size - 1}px`;
  if (fits()) return;
  more.hidden = false;
  const words = text.dataset.full.split(' ');
  while (!fits() && words.length > 3) { words.pop(); text.textContent = words.join(' '); }
}

function renderAyah() {
  const a = todaysAyah();
  const arabicText = ar() || !a.tr;
  $('ayah-ref').textContent = ar() ? `${a.surahAr} : ${a.a}` : `${a.surahEn} ${a.s}:${a.a}`;
  $('ayah-text').dataset.full = arabicText ? a.text : `“${a.tr}”`;
  $('ayah-text').classList.toggle('quran', arabicText);
  $('ayah-text').dir = arabicText ? 'rtl' : 'ltr';
  $('ayah-more').textContent = tr('اقرأ الآية كاملة', 'Read the full ayah');
  $('ayah').setAttribute('aria-label', tr('آية اليوم', 'Ayah of the day'));
  fitAyah();
}

function openAyah() {
  const a = todaysAyah();
  showDialog((d) => {
    d.append(el('h3', '', tr('آية اليوم', 'Ayah of the day')));
    d.append(el('div', 'soft', ar() ? `سورة ${a.surahAr} · الآية ${a.a}` : `${a.surahEn} ${a.s}:${a.a}`));
    const reading = el('div', 'reading');
    const verse = el('div', 'quran', a.text); verse.dir = 'rtl'; verse.lang = 'ar';
    reading.append(verse);
    if (!ar() && a.tr) reading.append(el('p', '', a.tr));
    const explanation = ar() ? a.ar : a.en;
    if (explanation) reading.append(el('h4', '', tr('التفسير', 'Explanation')), el('p', '', explanation));
    d.append(reading, soundFooter());
  });
}

const ICON = (id) => `<svg class="icon"><use href="#${id}"/></svg>`;

function adhkarNow() {
  const at = (key) => snap.today.times.find((t) => t.key === key).epoch_ms;
  const now = Date.now();
  if (now >= at('Fajr') && now < at('Sunrise') + 3600000) return 'morning';
  if (now >= at('Asr') && now < at('Isha') + 5400000) return 'evening';
  return null;
}

// One suggestion for this moment, in the phone's order: adhkar time, Friday's Al-Kahf, otherwise Tasbeeh.
function renderNowCard() {
  const when = adhkarNow();
  const friday = snap.today.weekday === 5;
  let icon, title, reason, action;
  if (when) {
    icon = 'i-book'; title = when === 'morning' ? tr('أذكار الصباح', 'Morning Adhkar') : tr('أذكار المساء', 'Evening Adhkar');
    reason = tr('حان وقتها الآن', 'It is their time now');
    action = () => { go('adhkar'); Pages.adhkar.openFolder(when); };
  } else if (friday) {
    icon = 'i-book'; title = tr('سورة الكهف', 'Surah Al-Kahf'); reason = tr('سنّة يوم الجمعة', 'A Friday sunnah');
    action = () => { go('quran'); Pages.quran.open(18, 1); };
  } else {
    icon = 'i-beads'; title = tr('التسبيح', 'Tasbeeh'); reason = tr('ذكرٌ يملأ وقتك', 'A moment of remembrance');
    action = () => go('tasbeeh');
  }
  const card = $('now-card');
  card.onclick = action;
  card.innerHTML = `${ICON(icon)}<span class="now-text"><b></b><span class="soft"></span></span><svg class="icon chevron"><use href="#i-chevron"/></svg>`;
  card.querySelector('b').textContent = title;
  card.querySelector('.soft').textContent = reason;
}

const NAV = [['home', 'n-today', 'اليوم', 'Today'], ['quran', 'n-quran', 'القرآن', 'Quran'], ['adhkar', 'n-adhkar', 'الأذكار', 'Adhkar'], ['tasbeeh', 'n-dhikr', 'التسبيح', 'Tasbeeh'], ['hadith', 'n-hadith', 'الأحاديث', 'Hadith'], ['saved', 'n-saved', 'المحفوظات', 'Saved'], ['calendar', 'n-calendar', 'التقويم', 'Calendar'], ['settings', 'n-settings', 'الإعدادات', 'Settings']];

function renderNav() {
  $('brand-name').textContent = tr('عِمران', 'Emran');
  const nav = $('nav');
  if (!nav.querySelector('.nav-item')) {
    for (const [id, icon] of NAV) {
      const b = el('button', 'nav-item'); b.type = 'button'; b.dataset.page = id;
      b.innerHTML = `${ICON(icon)}<span></span>`;
      b.addEventListener('click', () => go(id));
      nav.append(b);
    }
  }
  for (const b of nav.querySelectorAll('.nav-item')) {
    const row = NAV.find((n) => n[0] === b.dataset.page);
    b.querySelector('span').textContent = ar() ? row[2] : row[3];
  }
}


function renderHome() {
  const { next, today, shown, playing } = snap;
  $('place').textContent = cityLabel();
  $('dates').textContent = `${hijriLine(today)} · ${gregorianLine(today)}`;
  const stop = $('stop-home');
  stop.hidden = !playing;
  stop.textContent = tr('إيقاف الأذان', 'Stop Adhan');
  $('prev-day').setAttribute('aria-label', tr('اليوم السابق', 'Previous day'));
  $('next-day').setAttribute('aria-label', tr('اليوم التالي', 'Next day'));
  const title = $('day-title');
  title.hidden = shown.offset === 0 && !shown.estimated;
  title.textContent = shown.estimated ? `${dayTitle(shown)} · ${tr('تقديري', 'Estimated')}` : dayTitle(shown);
  const picked = previewRow()?.key;
  $('times').replaceChildren(...shown.times.map((row) => {
    const key = row.key;
    const isNext = shown.offset === 0 && next.key === key;
    // After Isha the lit prayer is tomorrow's Fajr, so it shows tomorrow's minute.
    const at = isNext ? next : row;
    const on = picked ? picked === key : isNext;
    const passed = shown.offset === 0 && !isNext && row.epoch_ms < Date.now();
    const cell = el('button', `time${isNext ? ' lit' : ''}${on ? ' on' : ''}${passed && !on ? ' passed' : ''}`);
    cell.type = 'button'; cell.setAttribute('aria-pressed', String(on));
    cell.addEventListener('click', () => { pickedKey = pickedKey === key ? null : key; render(); });
    const clock = el('span', 'clock'); clock.dir = 'ltr'; setClock(clock, at.clock);
    cell.append(el('span', 'name', prayerName(key, shown.weekday)), clock);
    return cell;
  }));
  renderHero();
  renderNowCard();
  renderAyah();
}

function row(parent, title, value, onClick) {
  const b = document.createElement('button');
  b.className = 'row'; b.type = 'button';
  const t = document.createElement('span'); t.className = 'title'; t.textContent = title;
  const v = document.createElement('span'); v.className = 'value'; v.textContent = value ?? '';
  b.append(t, v);
  b.insertAdjacentHTML('beforeend', '<svg class="icon"><use href="#i-chevron"/></svg>');
  b.addEventListener('click', onClick);
  parent.append(b);
}

function toggleRow(parent, title, on, onClick) {
  const b = document.createElement('button');
  b.className = 'row'; b.type = 'button'; b.setAttribute('role', 'switch'); b.setAttribute('aria-checked', String(on));
  const t = document.createElement('span'); t.className = 'title'; t.textContent = title;
  const sw = document.createElement('span'); sw.className = 'switch';
  b.append(t, sw);
  b.addEventListener('click', onClick);
  parent.append(b);
}

function openIqama() {
  showDialog((d) => {
    d.append(el('h3', '', tr('الإقامة', 'Iqama')));
    const list = el('div', 'list');
    for (const key of FIVE) {
      const field = key.toLowerCase();
      const minutes = snap.settings.iqama[field];
      const change = (delta) => save({ iqama: { ...snap.settings.iqama, [field]: Math.min(90, Math.max(0, snap.settings.iqama[field] + delta)) } });
      const line = el('div', 'offset');
      const clock = el('span', 'clock', snap.today.times.find((t) => t.key === key).iqama_clock ?? ''); clock.dir = 'ltr';
      line.append(el('span', '', PRAYERS[key][ar() ? 0 : 1]), clock, button('step', '−', () => change(-1)), el('span', 'delta', `\u2066${minutes}\u2069 ${tr('د', 'min')}`), button('step', '+', () => change(1)));
      list.append(line);
    }
    d.append(list, soundFooter());
  });
}

const hhmm = (m) => `${two(Math.floor(m / 60))}:${two(m % 60)}`;

// Quiet hours: the notification still arrives, the adhan stays silent. Days are Monday = bit 0.
function openQuiet() {
  showDialog((d) => {
    const q = snap.settings.quiet;
    d.append(el('h3', '', tr('ساعات الهدوء', 'Quiet hours')));
    const seg = el('div', 'segmented');
    seg.append(button(q ? '' : 'on', tr('متوقف', 'Off'), () => save({ quiet: null })), button(q ? 'on' : '', tr('مفعّل', 'On'), () => { if (!q) save({ quiet: { days: 31, start: 480, end: 840 } }); }));
    d.append(seg);
    if (q) {
      const set = (patch) => save({ quiet: { ...q, ...patch } });
      const line = (label, key) => {
        const r = el('div', 'offset');
        const c = el('span', 'clock', hhmm(q[key])); c.dir = 'ltr';
        r.append(el('span', '', label), c, button('step', '−', () => set({ [key]: (q[key] + 1440 - 15) % 1440 })), el('span', 'delta', ''), button('step', '+', () => set({ [key]: (q[key] + 15) % 1440 })));
        return r;
      };
      d.append(line(tr('من', 'From'), 'start'), line(tr('إلى', 'To'), 'end'));
      const days = el('div', 'day-chips');
      const names = ar() ? ['الإثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت', 'الأحد'] : ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
      for (const bit of [5, 6, 0, 1, 2, 3, 4]) {
        const on = (q.days >> bit) & 1;
        days.append(button(`day-chip${on ? ' on' : ''}`, names[bit], () => set({ days: q.days ^ (1 << bit) })));
      }
      d.append(days);
    }
    d.append(soundFooter());
  });
}

function renderSettings() {
  const s = snap.settings;
  $('settings-title').textContent = tr('الإعدادات', 'Settings');
  $('group-times').textContent = tr('حساب المواقيت', 'Prayer calculation');
  $('group-adhan').textContent = tr('الأذان', 'Adhan');
  $('group-general').textContent = tr('عام', 'General');

  const times = $('rows-times'); times.replaceChildren();
  row(times, tr('الموقع', 'Location'), cityLabel(), openLocation);
  row(times, tr('الطريقة', 'Method'), label(METHODS, s.method), () => choice(tr('طريقة الحساب', 'Calculation method'), options(METHODS), s.method, (v) => save({ method: v })));
  row(times, tr('العصر', 'Asr'), label(SCHOOLS, s.school), () => choice(tr('وقت العصر', 'Asr time'), options(SCHOOLS), s.school, (v) => save({ school: v })));
  if (Math.abs(s.lat) > 48) row(times, tr('خطوط العرض العليا', 'High latitude'), label(HIGH_LAT, s.high_lat), () => choice(tr('خطوط العرض العليا', 'High latitude'), options(HIGH_LAT), s.high_lat, (v) => save({ high_lat: v })));
  row(times, tr('الإقامة', 'Iqama'), tr('بعد الأذان بدقائق', 'Minutes after adhan'), openIqama);
  row(times, tr('ضبط الدقائق يدوياً', 'Fine-tune minutes'), Object.values(s.offsets).some((m) => m !== 0) ? tr('مفعّل', 'On') : '', openOffsets);

  const adhan = $('rows-adhan'); adhan.replaceChildren();
  toggleRow(adhan, tr('صوت الأذان', 'Adhan sound'), !s.muted, () => invoke('toggle_mute'));
  row(adhan, tr('المؤذّن', 'Muezzin'), label(VOICES, s.voice), () => choice(tr('المؤذّن', 'Muezzin'), options(VOICES), s.voice, (v) => save({ voice: v }), 'Maghrib'));
  row(adhan, tr('طول الأذان', 'Adhan length'), s.full ? tr('الأذان كاملًا', 'The whole adhan') : tr('أوّله فقط', 'Opening only'), () => choice(tr('طول الأذان', 'Adhan length'), [['short', tr('أوّله فقط', 'Opening only')], ['full', tr('الأذان كاملًا', 'The whole adhan')]], s.full ? 'full' : 'short', (v) => save({ full: v === 'full' }), 'Maghrib'));
  const fajr = [['', tr('الأذان', 'The adhan')], ['mishary_alafasy', tr('«الصلاة خير من النوم»', '“Prayer is better than sleep”')]];
  row(adhan, tr('صوت الفجر', 'Fajr sound'), fajr.find((f) => f[0] === s.fajr_sound)[1], () => choice(tr('صوت الفجر', 'Fajr sound'), fajr, s.fajr_sound, (v) => save({ fajr_sound: v }), 'Fajr'));
  row(adhan, tr('حدّ الصوت', 'Volume limit'), `${s.loudness}%`, openLoudness);
  row(adhan, tr('ساعات الهدوء', 'Quiet hours'), s.quiet ? `\u2066${hhmm(s.quiet.start)}–${hhmm(s.quiet.end)}\u2069` : tr('متوقف', 'Off'), openQuiet);
  row(adhan, tr('مؤقّت الأذان القادم', 'Countdown to the adhan'), s.countdown ? tr(`قبل ${s.countdown} دقيقة`, `${s.countdown} min before`) : tr('متوقف', 'Off'), () => choice(tr('مؤقّت الأذان القادم', 'Countdown to the adhan'), [0, 5, 10, 15, 20, 30].map((m) => [m, m ? tr(`قبل ${m} دقيقة`, `${m} minutes before`) : tr('متوقف', 'Off')]), s.countdown, (v) => save({ countdown: v })));

  const general = $('rows-general'); general.replaceChildren();
  row(general, tr('اللغة', 'Language'), ar() ? 'العربية' : 'English', () => choice(tr('اللغة', 'Language'), [['ar', 'العربية'], ['en', 'English']], s.lang, (v) => save({ lang: v })));
  row(general, tr('صيغة الوقت', 'Time format'), s.clock24 ? tr('24 ساعة', '24-hour') : tr('12 ساعة', '12-hour'), () => choice(tr('صيغة الوقت', 'Time format'), [['24', tr('24 ساعة', '24-hour')], ['12', tr('12 ساعة', '12-hour')]], s.clock24 ? '24' : '12', (v) => save({ clock24: v === '24' })));
  toggleRow(general, tr('التشغيل مع النظام', 'Start with the system'), s.autostart, () => invoke('set_autostart', { on: !s.autostart }).then(refresh));
  // Updates, like the phone's Settings > Updates: a quiet notice only, nothing installs by itself.
  toggleRow(general, tr('إشعار بالإصدار الجديد', 'Tell me about new versions'), s.update_notice, () => save({ update_notice: !s.update_notice }));
  invoke('update_status').then((u) => {
    if (!$('rows-general') || $('settings').hidden) return;
    const v = (s) => s.split('.').map(Number), cmp = (a, b) => { for (let k = 0; k < Math.max(a.length, b.length); k++) { const d = (a[k] ?? 0) - (b[k] ?? 0); if (d) return d; } return 0; };
    const newer = !!u.latest && cmp(v(u.latest), v(u.current)) > 0;
    const value = newer ? tr(`${u.current} · متوفّر ${u.latest}`, `${u.current} · ${u.latest} is out`) : u.current;
    row(general, tr('الإصدار', 'Version'), value, newer ? () => invoke('open_releases') : null);
  });
}

function render() {
  document.documentElement.lang = lang();
  document.documentElement.dir = ar() ? 'rtl' : 'ltr';
  renderNav();
  renderHome();
  Pages[current]?.refresh?.();
  if (!$('settings').hidden) renderSettings();
  if (dialogUpdate) dialogUpdate();
  updateSky();
  tick();
}

function updateSky() {
  const at = (key) => snap.today.times.find((t) => t.key === key).epoch_ms;
  EmranSky.apply({ fajr: at('Fajr'), sunrise: at('Sunrise'), dhuhr: at('Dhuhr'), asr: at('Asr'), maghrib: at('Maghrib'), isha: at('Isha'), tomorrowFajr: snap.tomorrow_fajr_ms });
}

let refreshing = false;
function tick() {
  if (!snap) return;
  if (current === 'home') renderHero();
  const left = Math.max(0, Math.floor((snap.next.epoch_ms - Date.now()) / 1000));
  if (current !== 'home') { setText('mini-name', prayerName(snap.next.key, snap.next.weekday)); setText('mini-count', hms(left)); }
  if (snap.next.epoch_ms <= Date.now() && !refreshing) {
    refreshing = true;
    refresh().finally(() => { setTimeout(() => { refreshing = false; }, 1000); });
  }
}

async function refresh() {
  snap = await invoke('get_snapshot', { offset });
  render();
}

async function save(patch) {
  await invoke('update_settings', { new: { ...snap.settings, ...patch } });
  await refresh();
}

function showDialog(build) {
  const dialog = $('dialog');
  dialogUpdate = () => { const list = dialog.querySelector('.list'); const top = list ? list.scrollTop : 0; dialog.replaceChildren(); build(dialog); const next = dialog.querySelector('.list'); if (next) next.scrollTop = top; };
  dialogUpdate();
  $('overlay').hidden = false;
}
function closeDialog() { $('overlay').hidden = true; dialogUpdate = null; }

function el(tag, className, text) { const e = document.createElement(tag); if (className) e.className = className; if (text != null) e.textContent = text; return e; }
function button(className, text, onClick) { const b = el('button', className, text); b.type = 'button'; b.addEventListener('click', onClick); return b; }
const CHECK = '<svg class="icon"><use href="#i-check"/></svg>';

function soundFooter(prayer) {
  const footer = el('div', 'footer');
  if (prayer) {
    footer.append(button('action primary', tr('جرّب', 'Test'), () => invoke('preview_adhan', { prayer })));
    footer.append(button('action', tr('إيقاف', 'Stop'), () => invoke('stop_adhan')));
  }
  footer.append(button('action', tr('تم', 'Done'), closeDialog));
  return footer;
}

function choice(title, items, initial, pick, testPrayer) {
  let selected = initial;
  showDialog((d) => {
    d.append(el('h3', '', title));
    const list = el('div', 'list');
    for (const [key, text] of items) {
      const b = button(`choice${key === selected ? ' selected' : ''}`, text, async () => {
        selected = key;
        await pick(key);
        if (!testPrayer) closeDialog();
      });
      if (key === selected) b.insertAdjacentHTML('beforeend', CHECK);
      list.append(b);
    }
    d.append(list, soundFooter(testPrayer));
  });
}

function openLoudness() {
  showDialog((d) => {
    d.append(el('h3', '', tr('حدّ الصوت', 'Volume limit')));
    const line = el('div', 'loud');
    const value = el('span', '', `${snap.settings.loudness}%`); value.dir = 'ltr';
    const input = document.createElement('input');
    input.type = 'range'; input.min = 20; input.max = 100; input.value = snap.settings.loudness;
    input.setAttribute('aria-label', tr('حدّ الصوت', 'Volume limit'));
    input.addEventListener('input', () => { value.textContent = `${input.value}%`; });
    input.addEventListener('change', () => save({ loudness: Number(input.value) }));
    line.append(input, value);
    d.append(line, soundFooter('Maghrib'));
  });
}

function openOffsets() {
  showDialog((d) => {
    d.append(el('h3', '', tr('ضبط الدقائق يدوياً', 'Fine-tune minutes')));
    const list = el('div', 'list');
    for (const key of OFFSET_KEYS) {
      const field = key.toLowerCase();
      const minutes = snap.settings.offsets[field];
      const change = (delta) => {
        const value = Math.min(120, Math.max(-120, snap.settings.offsets[field] + delta));
        save({ offsets: { ...snap.settings.offsets, [field]: value } });
      };
      const line = el('div', 'offset');
      const clock = el('span', 'clock', snap.today.times.find((t) => t.key === key).clock); clock.dir = 'ltr';
      const delta = el('span', 'delta', minutes === 0 ? tr('بلا تعديل', 'No change') : `⁦${minutes > 0 ? '+' : ''}${minutes}⁩ ${tr('د', 'min')}`);
      line.append(el('span', '', prayerName(key, snap.today.weekday)), clock, button('step', '−', () => change(-1)), delta, button('step', '+', () => change(1)));
      list.append(line);
    }
    d.append(list, soundFooter());
  });
}

async function openLocation() {
  let term = '';
  showDialog((d) => {
    d.append(el('h3', '', tr('الموقع', 'Location')));
    const search = document.createElement('input');
    search.type = 'text'; search.placeholder = tr('بحث', 'Search'); search.value = term;
    const list = el('div', 'list');
    const fill = () => {
      const q = search.value.trim().toLowerCase();
      const found = cities.filter((c) => !q || c.name.toLowerCase().includes(q) || c.name_ar.includes(q));
      list.replaceChildren(...found.map((c) => {
        const b = button(`choice${c.name === snap.settings.city ? ' selected' : ''}`, ar() ? c.name_ar : c.name, async () => {
          await save({ city: c.name, lat: c.lat, lon: c.lon, zone: c.zone });
          closeDialog();
        });
        if (c.name === snap.settings.city) b.insertAdjacentHTML('beforeend', CHECK);
        return b;
      }));
    };
    search.addEventListener('input', () => { term = search.value; fill(); });
    fill();

    const coords = el('div', 'coords');
    const field = (text, value) => { const l = el('label', '', text); const i = document.createElement('input'); i.type = 'text'; i.dir = 'ltr'; i.inputMode = 'decimal'; i.value = value; l.append(i); return [l, i]; };
    const [latLabel, lat] = field(tr('خط العرض', 'Latitude'), snap.settings.city === 'custom' ? snap.settings.lat : '');
    const [lonLabel, lon] = field(tr('خط الطول', 'Longitude'), snap.settings.city === 'custom' ? snap.settings.lon : '');
    coords.append(latLabel, lonLabel, button('action', tr('حفظ', 'Save'), async () => {
      const la = Number(lat.value), lo = Number(lon.value);
      if (lat.value.trim() === '' || lon.value.trim() === '' || !Number.isFinite(la) || !Number.isFinite(lo) || Math.abs(la) > 90 || Math.abs(lo) > 180) return;
      const zone = await invoke('system_zone');
      await save({ city: 'custom', lat: la, lon: lo, zone });
      closeDialog();
    }));
    d.append(search, list, coords, soundFooter());
    if (document.activeElement === document.body) search.focus({ preventScroll: true });
  });
}

let current = 'home';

// Switches pages with a short rise, and slides the sidebar's pill to the new item.
function go(name) {
  current = name;
  document.body.classList.remove('reading');
  for (const id of ['home', 'quran', 'khatmah', 'adhkar', 'tasbeeh', 'hadith', 'saved', 'calendar', 'settings']) $(id).hidden = id !== name;
  for (const b of $('nav').querySelectorAll('.nav-item')) b.classList.toggle('active', b.dataset.page === (name === 'khatmah' ? 'quran' : name));
  const page = $(name);
  page.classList.remove('enter');
  void page.offsetWidth;
  page.classList.add('enter');
  $('mini').hidden = name === 'home';
  if (name === 'settings') renderSettings();
  else if (name === 'home') fitAyah();
  else Pages[name]?.show?.();
  if ($('onboarding').hidden) EmranSky.look(name === 'quran' ? Pages.quran.scene() : name);
}

function stepDay(delta) { offset += delta; refresh(); }

$('mini').addEventListener('click', () => go('home'));
$('ayah').addEventListener('click', openAyah);
$('back-next').addEventListener('click', () => { pickedKey = null; offset = 0; refresh(); });
$('place').addEventListener('click', openLocation);
$('dates').addEventListener('click', () => go('calendar'));
$('bell').addEventListener('click', () => invoke('toggle_bell', { prayer: $('bell').dataset.key }));
$('stop-home').addEventListener('click', () => invoke('stop_adhan'));
$('prev-day').addEventListener('click', () => stepDay(-1));
$('next-day').addEventListener('click', () => stepDay(1));
$('day-title').addEventListener('click', () => { offset = 0; refresh(); });
$('overlay').addEventListener('click', (e) => { if (e.target === $('overlay')) closeDialog(); });
window.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('overlay').hidden) closeDialog(); });
window.addEventListener('resize', () => { EmranSky.redraw(); fitAyah(); });

