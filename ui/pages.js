// The app's rooms. Each builds its own DOM on first open.
const Store = {
  get: (key) => invoke('store_get', { key }),
  set: (key, value) => invoke('store_set', { key, value }),
};

const Saved = (() => {
  let items = null;
  const load = async () => { items = (await Store.get('saved')) ?? []; return items; };
  const has = (id) => items?.some((i) => i.id === id);
  async function toggle(item) {
    if (!items) await load();
    items = has(item.id) ? items.filter((i) => i.id !== item.id) : [item, ...items];
    await Store.set('saved', items);
  }
  return { load, has, toggle, all: () => items ?? [] };
})();

const arabicDigits = (n) => String(n).replace(/\d/g, (d) => '٠١٢٣٤٥٦٧٨٩'[d]);
const json = (path) => fetch(path).then((r) => r.json());

function saveButton(item, onChange) {
  const b = el('button', `save${Saved.has(item.id) ? ' on' : ''}`); b.type = 'button';
  b.innerHTML = ICON(Saved.has(item.id) ? 'i-saved' : 'i-saved-line');
  b.setAttribute('aria-label', tr('حفظ', 'Save'));
  b.addEventListener('click', async (e) => { e.stopPropagation(); await Saved.toggle(item); const n = saveButton(item, onChange); b.replaceWith(n); onChange?.(); });
  return b;
}

const JUZ = [[1, 1], [2, 142], [2, 253], [3, 93], [4, 24], [4, 148], [5, 82], [6, 111], [7, 88], [8, 41], [9, 93], [11, 6], [12, 53], [15, 1], [17, 1], [18, 75], [21, 1], [23, 1], [25, 21], [27, 56], [29, 46], [33, 31], [36, 28], [39, 32], [41, 47], [46, 1], [51, 31], [58, 1], [67, 1], [78, 1]];

const Pages = {
  // ------------------------------------------------------------------ Qur'an
  quran: (() => {
    let data = null, surah = 1, built = false, tab = 'surah', term = '', panelAyah = null, pack = null, size = 30;
    const root = () => $('quran');

    async function build() {
      built = true;
      data = await json('data/quran.json');
      await Saved.load();
      size = (await Store.get('quranSize')) ?? 30;
      const last = (await Store.get('lastRead')) ?? { s: 1, a: 1 };
      root().innerHTML = '<div class="split"><aside class="glass pane list-pane"><div id="q-tabs" class="segmented"></div><input id="q-search" type="text"><div id="q-list" class="list"></div></aside><section class="reader"><header class="reader-head"><div class="reader-title"><h1 id="q-name"></h1><span id="q-meta" class="soft"></span></div><div class="reader-tools"><button id="q-minus" class="tool" type="button">A−</button><button id="q-plus" class="tool" type="button">A+</button></div></header><div id="q-page" class="glass mushaf"></div></section><aside id="q-panel" class="glass pane side-panel" hidden></aside></div>';
      $('q-search').addEventListener('input', (e) => { term = e.target.value; list(); });
      $('q-minus').addEventListener('click', () => zoom(-2));
      $('q-plus').addEventListener('click', () => zoom(2));
      labels();
      await open(last.s, last.a, true);
    }

    function zoom(d) { size = Math.min(52, Math.max(22, size + d)); Store.set('quranSize', size); $('q-page').style.setProperty('--qs', `${size}px`); }

    function labels() {
      $('q-search').placeholder = tr('بحث', 'Search');
      const tabs = $('q-tabs');
      tabs.replaceChildren(button(tab === 'surah' ? 'on' : '', tr('السور', 'Surahs'), () => { tab = 'surah'; labels(); list(); }), button(tab === 'juz' ? 'on' : '', tr('الأجزاء', 'Juz'), () => { tab = 'juz'; labels(); list(); }));
      list();
    }

    function list() {
      const box = $('q-list');
      if (tab === 'juz') {
        box.replaceChildren(...JUZ.map(([s, a], i) => button('choice', `${tr('الجزء', 'Juz')} ${i + 1}`, () => open(s, a))));
        return;
      }
      const q = term.trim().toLowerCase();
      const found = data.filter((c) => !q || c.name.includes(q) || c.transliteration.toLowerCase().includes(q) || String(c.id) === q);
      box.replaceChildren(...found.map((c) => {
        const b = el('button', `surah-row${c.id === surah ? ' active' : ''}`); b.type = 'button';
        b.append(el('span', 'num', String(c.id)), el('span', 'surah-name', ar() ? c.name : c.transliteration), el('span', 'soft', `${c.total_verses}`));
        b.addEventListener('click', () => open(c.id, 1));
        return b;
      }));
    }

    async function open(id, ayah = 1, keepPanel = false) {
      if (!built) { await build(); if (id === surah && ayah === 1) return; }
      if (!data) return;
      surah = id;
      const c = data[id - 1];
      pack = await json(`data/ayah/${id}.json`);
      $('q-name').textContent = ar() ? `سورة ${c.name}` : c.transliteration;
      $('q-meta').textContent = ar() ? `${c.type === 'meccan' ? 'مكية' : 'مدنية'} · ${c.total_verses} آية` : `${c.type === 'meccan' ? 'Meccan' : 'Medinan'} · ${c.total_verses} ayat`;
      const page = $('q-page');
      page.style.setProperty('--qs', `${size}px`);
      page.replaceChildren();
      if (id !== 1 && id !== 9) { const b = el('div', 'quran bismillah', 'بِسۡمِ ٱللَّهِ ٱلرَّحۡمَٰنِ ٱلرَّحِيمِ'); b.dir = 'rtl'; page.append(b); }
      if (ar()) {
        const flow = el('p', 'quran flow'); flow.dir = 'rtl'; flow.lang = 'ar';
        for (const v of c.verses) {
          const span = el('span', 'verse', `${v.text} ۝${arabicDigits(v.id)} `);
          span.dataset.a = v.id;
          span.addEventListener('click', () => showAyah(v.id));
          flow.append(span);
        }
        page.append(flow);
      } else {
        for (const v of c.verses) {
          const block = el('div', 'verse-block'); block.dataset.a = v.id;
          const text = el('p', 'quran'); text.dir = 'rtl'; text.lang = 'ar'; text.textContent = `${v.text} ۝${arabicDigits(v.id)}`;
          block.append(text, el('p', 'translation', pack.tr?.[v.id - 1] ?? ''));
          block.addEventListener('click', () => showAyah(v.id));
          page.append(block);
        }
      }
      list();
      if (!keepPanel) closePanel();
      Store.set('lastRead', { s: id, a: ayah });
      const target = page.querySelector(`[data-a="${ayah}"]`);
      if (target && ayah > 1) { target.classList.add('flash'); target.scrollIntoView({ block: 'center' }); } else page.scrollTop = 0;
    }

    function closePanel() { panelAyah = null; $('q-panel').hidden = true; root().querySelectorAll('.verse.active').forEach((v) => v.classList.remove('active')); }

    function showAyah(a) {
      panelAyah = a;
      Store.set('lastRead', { s: surah, a });
      root().querySelectorAll('.verse.active').forEach((v) => v.classList.remove('active'));
      root().querySelector(`.verse[data-a="${a}"]`)?.classList.add('active');
      const c = data[surah - 1], p = $('q-panel');
      p.hidden = false;
      p.replaceChildren();
      const id = `ayah:${surah}:${a}`;
      const head = el('div', 'panel-head');
      head.append(el('h3', '', ar() ? `${c.name} : ${a}` : `${c.transliteration} ${surah}:${a}`), saveButton({ id, type: 'ayah', s: surah, a, text: c.verses[a - 1].text }), button('icon-button', '', closePanel));
      head.lastChild.innerHTML = ICON('i-x');
      const body = el('div', 'reading');
      const verse = el('div', 'quran', c.verses[a - 1].text); verse.dir = 'rtl'; verse.lang = 'ar';
      body.append(verse);
      if (!ar() && pack.tr?.[a - 1]) body.append(el('p', '', pack.tr[a - 1]));
      const tafsir = (ar() ? pack.ar : pack.en)?.[a - 1];
      if (tafsir) body.append(el('h4', '', tr('التفسير', 'Explanation')), el('p', '', tafsir));
      p.append(head, body);
    }

    return { show: () => { if (!built) build(); }, open, refresh: () => { if (built && data) { labels(); open(surah, 1, true); } } };
  })(),

  // ------------------------------------------------------------------ Adhkar
  adhkar: (() => {
    let data = null, folder = null, term = '';
    const counts = {};

    async function build() {
      data = await json('data/adhkar.json');
      await Saved.load();
      $('adhkar').innerHTML = '<div class="split two"><aside class="glass pane list-pane"><input id="a-search" type="text"><div id="a-list" class="list"></div></aside><section id="a-page" class="reader"></section></div>';
      $('a-search').addEventListener('input', (e) => { term = e.target.value; list(); });
      list();
      openFolder('morning');
    }

    function title(x) { return ar() ? x.titleAr : x.titleEn; }

    function list() {
      if (!data) return;
      $('a-search').placeholder = tr('بحث', 'Search');
      const q = term.trim().toLowerCase();
      const match = (f) => !q || f.titleAr.includes(q) || f.titleEn.toLowerCase().includes(q);
      const box = $('a-list');
      box.replaceChildren();
      const add = (f) => { const b = button(`choice${folder?.id === f.id ? ' selected' : ''}`, title(f), () => openFolder(f.id)); box.append(b); };
      data.folders.filter((f) => !f.category && match(f)).forEach(add);
      for (const c of data.categories) {
        const fs = data.folders.filter((f) => f.category === c.id && match(f));
        if (!fs.length) continue;
        box.append(el('div', 'list-group', title(c)));
        fs.forEach(add);
      }
    }

    function openFolder(id) {
      if (!data) { build().then(() => openFolder(id)); return; }
      folder = data.folders.find((f) => f.id === id) ?? data.folders[0];
      list();
      const page = $('a-page');
      page.replaceChildren();
      const head = el('header', 'reader-head');
      const t = el('div', 'reader-title'); t.append(el('h1', '', title(folder)));
      const sub = ar() ? folder.subtitleAr : folder.subtitleEn;
      if (sub) t.append(el('span', 'soft', sub));
      head.append(t);
      const scroller = el('div', 'cards');
      folder.items.forEach((item, i) => {
        const key = `${folder.id}:${item.id ?? i}`;
        const reps = item.reps ?? 1;
        const card = el('article', 'glass dhikr-card');
        card.style.setProperty('--i', Math.min(i, 8));
        const text = el('p', 'quran', item.textAr); text.dir = 'rtl'; text.lang = 'ar';
        card.append(text);
        if (!ar() && item.textEn) card.append(el('p', 'translation', item.textEn));
        const virtue = ar() ? item.virtueAr : item.virtue;
        if (virtue) card.append(el('p', 'virtue', virtue));
        const foot = el('div', 'dhikr-foot');
        const source = ar() ? item.sourceAr : item.source;
        foot.append(el('span', 'soft source', source ?? ''), saveButton({ id: `dhikr:${key}`, type: 'dhikr', folder: folder.id, title: title(folder), text: item.textAr }));
        const counter = el('button', 'counter'); counter.type = 'button';
        const draw = () => {
          const left = counts[key] ?? reps;
          counter.textContent = left === 0 ? '' : String(left);
          if (left === 0) counter.innerHTML = ICON('i-check');
          card.classList.toggle('done', left === 0);
        };
        counter.addEventListener('click', () => {
          const left = counts[key] ?? reps;
          counts[key] = left === 0 ? reps : left - 1;
          counter.classList.remove('bump'); void counter.offsetWidth; counter.classList.add('bump');
          draw();
        });
        draw();
        foot.append(counter);
        card.append(foot);
        scroller.append(card);
      });
      page.append(head, scroller);
    }

    return { show: () => { if (!data) build(); }, openFolder, refresh: () => { if (data && folder) openFolder(folder.id); } };
  })(),

  // ------------------------------------------------------------------ Tasbeeh
  tasbeeh: (() => {
    const PRESETS = [['سُبْحَانَ ٱللَّٰهِ', 'Subhanallah', '#64B5F6'], ['ٱلْحَمْدُ لِلَّٰهِ', 'Alhamdulillah', '#81C784'], ['لَا إِلَٰهَ إِلَّا ٱللَّٰهُ', 'La ilaha illallah', '#BA68C8'], ['ٱللَّٰهُ أَكْبَرُ', 'Allahu Akbar', '#FFB74D']];
    const TARGET = 33;
    let state = null;

    async function load() { state = (await Store.get('tasbeeh')) ?? { selected: 0, counts: [0, 0, 0, 0] }; }
    const persist = () => Store.set('tasbeeh', state);

    function count() {
      const i = state.selected;
      state.counts[i] += 1;
      persist();
      paint(true);
    }

    function paint(bump) {
      const i = state.selected, [arabic, latin, colour] = PRESETS[i], n = state.counts[i], ring = $('t-ring');
      if (!ring) return;
      const within = n % TARGET === 0 && n > 0 ? TARGET : n % TARGET;
      ring.style.strokeDashoffset = String(100 - (within / TARGET) * 100);
      ring.style.stroke = colour;
      $('t-count').textContent = String(n);
      $('t-phrase').textContent = ar() ? arabic : latin;
      $('t-phrase').classList.toggle('quran', ar());
      $('t-target').textContent = `⁦${within} / ${TARGET}⁩`;
      if (bump) { const b = $('t-button'); b.classList.remove('bump'); void b.offsetWidth; b.classList.add('bump'); }
      const box = $('t-list');
      box.replaceChildren(...PRESETS.map(([a, l, c], k) => {
        const b = el('button', `tasbeeh-row${k === i ? ' active' : ''}`); b.type = 'button';
        const dot = el('span', 'swatch'); dot.style.background = c;
        const name = el('span', ar() ? 'quran' : '', ar() ? a : l);
        const num = el('span', 'soft', String(state.counts[k])); num.dir = 'ltr';
        b.append(dot, name, num);
        b.addEventListener('click', () => { state.selected = k; persist(); paint(); });
        return b;
      }));
    }

    async function build() {
      await load();
      $('tasbeeh').innerHTML = `<div class="tasbeeh-layout"><section class="tasbeeh-main"><button id="t-button" class="tap" type="button"><svg viewBox="0 0 120 120" class="ring"><circle cx="60" cy="60" r="54" pathLength="100" class="ring-bg"/><circle id="t-ring" cx="60" cy="60" r="54" pathLength="100" class="ring-fg"/></svg><span class="tap-inner"><span id="t-count" class="tap-count" dir="ltr"></span><span id="t-target" class="soft"></span></span></button><div id="t-phrase" class="phrase"></div></section><aside class="glass pane tasbeeh-side"><div id="t-list" class="list"></div><button id="t-reset" class="action" type="button"></button></aside></div>`;
      $('t-button').addEventListener('click', count);
      $('t-reset').addEventListener('click', () => { state.counts[state.selected] = 0; persist(); paint(); });
      refresh();
    }

    function refresh() {
      if (!state || !$('t-reset')) return;
      $('t-reset').textContent = tr('تصفير', 'Reset');
      paint();
    }

    window.addEventListener('keydown', (e) => {
      if (current === 'tasbeeh' && e.code === 'Space' && $('overlay').hidden && e.target.tagName !== 'INPUT') { e.preventDefault(); count(); }
    });

    return { show: () => { if (!state) build(); }, refresh };
  })(),

  // ------------------------------------------------------------------ Hadith
  hadith: (() => {
    let books = null, book = null, chapters = [], chapter = null;
    const t = (x) => (ar() ? x.title_ar || x.title_en : x.title_en || x.title_ar);

    async function build() {
      books = await invoke('hadith_books');
      await Saved.load();
      $('hadith').innerHTML = '<div class="split two"><aside class="glass pane list-pane"><div id="h-list" class="list"></div></aside><section id="h-page" class="reader"></section></div>';
      await openBook('bukhari');
    }

    function listBooks() {
      const box = $('h-list');
      box.replaceChildren(el('div', 'list-group', tr('الكتب', 'Books')), ...books.map((b) => button(`choice${book?.id === b.id ? ' selected' : ''}`, t(b), () => openBook(b.id))));
      box.append(el('div', 'list-group', tr('الأبواب', 'Chapters')), ...chapters.map((c) => button(`choice small${chapter?.id === c.id ? ' selected' : ''}`, t(c) || `${c.id}`, () => openChapter(c))));
    }

    async function openBook(id, chapterId) {
      if (!books) await build();
      book = books.find((b) => b.id === id);
      chapters = await invoke('hadith_chapters', { book: id });
      await openChapter(chapters.find((c) => c.id === chapterId) ?? chapters[0]);
    }

    async function openChapter(c, number) {
      chapter = c;
      listBooks();
      const list = await invoke('hadith_chapter', { book: book.id, chapter: c.id });
      const page = $('h-page');
      const head = el('header', 'reader-head');
      const title = el('div', 'reader-title'); title.append(el('h1', '', t(c)), el('span', 'soft', t(book)));
      head.append(title);
      const scroller = el('div', 'cards');
      for (const h of list) {
        const card = el('article', 'glass dhikr-card'); card.dataset.n = h.number;
        if (h.arabic) { const a = el('p', 'hadith-text', h.arabic); a.dir = 'rtl'; a.lang = 'ar'; if (ar() || !h.text) card.append(a); else card.append(a); }
        if (!ar() && h.text) card.append(el('p', 'translation', h.narrator ? `${h.narrator} ${h.text}` : h.text));
        const foot = el('div', 'dhikr-foot');
        const grade = h.grade ? ` · ${h.grade}` : '';
        foot.append(el('span', 'soft source', `${t(book)} ${h.number}${grade}`), saveButton({ id: `hadith:${book.id}:${c.id}:${h.number}`, type: 'hadith', book: book.id, chapter: c.id, n: h.number, title: t(book), text: h.arabic || h.text }));
        card.append(foot);
        scroller.append(card);
      }
      page.replaceChildren(head, scroller);
      if (number) scroller.querySelector(`[data-n="${number}"]`)?.scrollIntoView({ block: 'center' });
      else scroller.scrollTop = 0;
    }

    return { show: () => { if (!books) build(); }, openBook: async (id, ch, number) => { if (!books) await build(); book = books.find((b) => b.id === id); chapters = await invoke('hadith_chapters', { book: id }); await openChapter(chapters.find((c) => c.id === ch), number); }, refresh: () => { if (books && chapter) openChapter(chapter); } };
  })(),

  // ------------------------------------------------------------------ Saved
  saved: (() => {
    let filter = 'all';
    async function draw() {
      await Saved.load();
      const page = $('saved');
      const head = el('header', 'page-head'); head.append(el('h1', '', tr('المحفوظات', 'Saved')));
      const tabs = el('div', 'segmented narrow');
      for (const [key, text] of [['all', tr('الكل', 'All')], ['ayah', tr('الآيات', 'Ayat')], ['hadith', tr('الأحاديث', 'Hadith')], ['dhikr', tr('الأذكار', 'Adhkar')]]) tabs.append(button(filter === key ? 'on' : '', text, () => { filter = key; draw(); }));
      const items = Saved.all().filter((i) => filter === 'all' || i.type === filter);
      const list = el('div', 'cards');
      if (!items.length) list.append(el('div', 'empty soft', tr('لا شيء محفوظ بعد', 'Nothing saved yet')));
      for (const item of items) {
        const card = el('button', 'glass saved-card'); card.type = 'button';
        const text = el('span', 'quran saved-text', item.text); text.dir = 'rtl'; text.lang = 'ar';
        const source = item.type === 'ayah' ? `${tr('سورة', 'Surah')} ${item.s} : ${item.a}` : item.type === 'hadith' ? `${item.title} ${item.n}` : item.title;
        card.append(text, el('span', 'soft source', source));
        card.addEventListener('click', () => {
          if (item.type === 'ayah') { go('quran'); Pages.quran.open(item.s, item.a); }
          else if (item.type === 'hadith') { go('hadith'); Pages.hadith.openBook(item.book, item.chapter, item.n); }
          else { go('adhkar'); Pages.adhkar.openFolder(item.folder); }
        });
        list.append(card);
      }
      page.replaceChildren(head, tabs, list);
    }
    return { show: draw, refresh: () => { if (current === 'saved') draw(); } };
  })(),

  // ------------------------------------------------------------------ Calendar
  calendar: (() => {
    let year = null, month = null;
    const NAMES = { new_year: ['رأس السنة الهجرية', 'Islamic New Year'], ashura: ['يوم عاشوراء', 'Ashura'], ramadan: ['بداية رمضان', 'Start of Ramadan'], eid_fitr: ['عيد الفطر', 'Eid al-Fitr'], arafah: ['يوم عرفة', 'Day of Arafah'], eid_adha: ['عيد الأضحى', 'Eid al-Adha'] };
    const DAYS = { ar: ['السبت', 'الأحد', 'الإثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة'], en: ['Sat', 'Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri'] };

    async function draw() {
      if (year === null) { year = snap.today.hijri_year; month = snap.today.hijri_month; }
      const data = await invoke('hijri_month', { year, month });
      if (!data) return;
      year = data.year; month = data.month;
      const occasions = await invoke('occasions');
      const page = $('calendar');
      const head = el('header', 'page-head'); head.append(el('h1', '', tr('التقويم', 'Calendar')));
      const layout = el('div', 'calendar-layout');
      const grid = el('section', 'glass cal');
      const top = el('div', 'day-head');
      const prev = button('arrow', '', () => { month -= 1; draw(); }); prev.innerHTML = '<svg class="icon arrow-start"><use href="#i-back"/></svg>';
      const next = button('arrow', '', () => { month += 1; draw(); }); next.innerHTML = '<svg class="icon arrow-end"><use href="#i-back"/></svg>';
      top.append(prev, el('div', 'cal-title', `${HIJRI[lang()][month - 1]} ${year}`), next);
      const cells = el('div', 'cal-grid');
      DAYS[lang()].forEach((d) => cells.append(el('div', 'cal-week soft', d)));
      for (let i = 0; i < data.lead; i++) cells.append(el('div'));
      for (const d of data.days) {
        const c = el('div', `cal-day${d.today ? ' today' : ''}`);
        c.append(el('span', 'h', String(d.hijri)), el('span', 'g soft', `${d.day}/${d.month}`));
        cells.append(c);
      }
      grid.append(top, cells);
      const side = el('aside', 'cal-side');
      const ramadan = occasions.find((o) => o.key === 'ramadan');
      if (ramadan) {
        const card = el('div', 'glass ramadan');
        card.append(el('span', 'soft', tr('باقي لرمضان', 'Until Ramadan')), el('b', '', String(ramadan.days_left)), el('span', 'soft', tr('يوم', 'days')));
        side.append(card);
      }
      const list = el('div', 'glass occasions');
      for (const o of occasions.filter((x) => x.key !== 'ramadan').slice(0, 4)) {
        const r = el('div', 'occasion');
        const t = el('span', ''); t.append(el('b', '', NAMES[o.key][ar() ? 0 : 1]), el('span', 'soft', `${o.day} ${MONTHS[lang()][o.month - 1]} ${o.year}`));
        const left = el('span', 'soft', o.days_left === 0 ? tr('اليوم', 'Today') : `${o.days_left} ${tr('يوم', 'days')}`);
        r.append(t, left);
        list.append(r);
      }
      side.append(list);
      layout.append(grid, side);
      page.replaceChildren(head, layout);
    }
    return { show: draw, refresh: () => { if (current === 'calendar') draw(); } };
  })(),
};
