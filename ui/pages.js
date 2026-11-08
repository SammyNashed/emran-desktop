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

const Click = { muted: false, audio: new Audio('audio/masbaha.ogg'), play() { if (this.muted) return; try { this.audio.currentTime = 0; this.audio.play().catch(() => {}); } catch (_) {} } };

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
    let data = null, pages = null, lines = null, built = false, tab = 'surah', term = '', page = 1, packs = {}, panel = null, theme = 'day';
    let marks = [], last = null;
    const root = () => $('quran');
    const THEMES = { day: ['نهاري', 'Day'], night: ['ليلي', 'Night'], black: ['أسود', 'Black'] };
    const fold = (t) => t.replace(/[ً-ٰٟۖ-ۭ]/g, '').replace(/[ٱأإآ]/g, 'ا').replace(/ى/g, 'ي').replace(/ۡ/g, '');
    const surahName = (c) => (ar() ? c.name : c.transliteration);
    const meta = (c) => (ar() ? `${c.type === 'meccan' ? 'مكية' : 'مدنية'} • ${c.total_verses} آية` : `${c.type === 'meccan' ? 'Meccan' : 'Medinan'} • ${c.total_verses} Verses`);
    const juzOf = (s, a) => { let j = 1; JUZ.forEach(([x, y], i) => { if (s > x || (s === x && a >= y)) j = i + 1; }); return j; };
    const pageOf = (s, a) => pages[`${s}_${a}`] ?? 1;

    async function load() {
      if (data) return;
      [data, pages, lines] = await Promise.all([json('data/quran.json'), json('data/pages.json'), json('data/mushaf_lines.json')]);
      await Saved.load();
      marks = (await Store.get('marks')) ?? [];
      last = await Store.get('lastRead');
      theme = (await Store.get('quranTheme')) ?? 'day';
    }

    // ---- The Qur'an home: search, carry on reading, your marks, then every surah.
    async function home() {
      await load();
      built = true;
      const el0 = root();
      el0.replaceChildren();
      const head = el('header', 'page-head'); head.append(el('h1', '', tr('القرآن الكريم', "Qur'an")));
      const layout = el('div', 'q-home');
      const side = el('aside', 'q-side');
      const search = document.createElement('input');
      search.type = 'text'; search.className = 'glass q-search'; search.placeholder = tr('بحث', 'Search'); search.value = term;
      const target = last && data[last.s - 1] ? last : { s: 1, a: 1 };
      const c = data[target.s - 1];
      const read = last ? pageOf(last.s, last.a) : 0;
      const card = el('button', 'glass continue'); card.type = 'button';
      card.append((() => { const t = el('span', 'continue-text'); t.append(el('span', 'soft', last ? tr('تابع القراءة', 'Continue reading') : tr('ابدأ القراءة', 'Start reading')), el('b', ar() ? 'quran' : '', ar() ? `سورة ${c.name}` : c.transliteration), el('span', 'soft small', ar() ? `الختمة: ${read} من 604 صفحة` : `Khatmah: ${read} of 604 pages`)); return t; })());
      const ring = el('span', 'ring-play'); ring.innerHTML = `<svg viewBox="0 0 64 64"><circle class="rb" cx="32" cy="32" r="28" pathLength="100"/><circle class="rf" cx="32" cy="32" r="28" pathLength="100" style="stroke-dashoffset:${100 - (read / 604) * 100}"/></svg>${ICON('i-play')}`;
      card.append(ring);
      card.addEventListener('click', () => open(target.s, target.a));
      const saved = el('button', 'glass q-link'); saved.type = 'button'; saved.innerHTML = ICON('i-saved-line'); saved.append(el('span', '', tr('المحفوظات', 'Saved')));
      saved.addEventListener('click', () => go('saved'));
      side.append(search, card, saved);
      if (marks.length) {
        side.append(el('div', 'list-group', tr('علاماتك', 'Your marks')));
        const chips = el('div', 'chips');
        for (const m of marks) { const ch = data[m.s - 1]; const b = el('button', 'mark-chip'); b.type = 'button'; b.innerHTML = ICON('i-saved'); b.append(el('span', '', ar() ? `${ch.name} · ${m.a}` : `${ch.transliteration} ${m.s}:${m.a}`)); b.addEventListener('click', () => open(m.s, m.a)); chips.append(b); }
        side.append(chips);
      }
      const main = el('section', 'q-main');
      const seg = el('div', 'segmented');
      seg.append(button(tab === 'surah' ? 'on' : '', tr('السور', 'Surahs'), () => { tab = 'surah'; home(); }), button(tab === 'juz' ? 'on' : '', tr('الأجزاء', 'Ajzāʾ'), () => { tab = 'juz'; home(); }));
      const list = el('div', 'q-grid');
      const fill = () => {
        const q = search.value.trim();
        const ref = q.match(/^(\d{1,3})\s*[:：]\s*(\d{1,3})$/);
        list.replaceChildren();
        if (ref && data[+ref[1] - 1]?.verses[+ref[2] - 1]) { list.append(hit(+ref[1], +ref[2])); return; }
        if (fold(q).length >= 3) {
          const f = fold(q); const hits = [];
          for (const ch of data) { for (const v of ch.verses) { if (fold(v.text).includes(f)) { hits.push([ch.id, v.id]); if (hits.length >= 40) break; } } if (hits.length >= 40) break; }
          if (!hits.length) list.append(el('div', 'empty soft', tr('لا توجد آية بهذه الكلمات.', 'No ayah has these words.')));
          hits.forEach(([s, a]) => list.append(hit(s, a)));
          return;
        }
        if (tab === 'juz') { JUZ.forEach(([s, a], i) => { const ch = data[s - 1]; list.append(row(i + 1, `${tr('الجزء', 'Juzʾ')} ${i + 1}`, ar() ? `يبدأ من سورة ${ch.name} · الآية ${a}` : `Starts at ${ch.transliteration} ${s}:${a}`, () => open(s, a))); }); return; }
        const needle = q.toLowerCase();
        data.filter((ch) => !needle || ch.name.includes(needle) || ch.transliteration.toLowerCase().includes(needle)).forEach((ch) => list.append(row(ch.id, surahName(ch), meta(ch), () => open(ch.id, 1), ar())));
      };
      const hit = (s, a) => { const b = el('button', 'glass q-hit'); b.type = 'button'; const t = el('span', 'quran', data[s - 1].verses[a - 1].text); t.dir = 'rtl'; b.append(t, el('span', 'soft', ar() ? `سورة ${data[s - 1].name} · الآية ${a}` : `${data[s - 1].transliteration} · ${s}:${a}`)); b.addEventListener('click', () => open(s, a)); return b; };
      const row = (n, name, sub, click, arabic) => { const b = el('button', 'glass q-row'); b.type = 'button'; const nm = el('span', 'q-num', String(n)); const t = el('span', 'q-names'); t.append(el('b', arabic ? 'quran' : '', name), el('span', 'soft', sub)); b.append(nm, t); b.addEventListener('click', click); return b; };
      search.addEventListener('input', () => { term = search.value; fill(); });
      fill();
      main.append(seg, list);
      layout.append(side, main);
      el0.append(head, layout);
      el0.classList.remove('enter'); void el0.offsetWidth; el0.classList.add('enter');
    }

    // ---- The reader: your paper Mushaf as an open book, odd page on the right.
    async function pack(s) { return (packs[s] ??= await json(`data/ayah/${s}.json`)); }

    function pageNode(n, flashS, flashA) {
      const box = el('article', 'm-page');
      const rows = lines[n];
      if (!rows) return box;
      const firstSeg = rows.flat()[0];
      const headRow = el('div', 'm-top');
      headRow.append(el('span', '', firstSeg ? tr(`سورة ${data[firstSeg[0] - 1].name}`, data[firstSeg[0] - 1].transliteration) : ''), el('span', '', firstSeg ? tr(`الجزء ${arabicDigits(juzOf(firstSeg[0], firstSeg[1]))}`, `Juz ${juzOf(firstSeg[0], firstSeg[1])}`) : ''));
      const frame = el('div', 'm-frame');
      const body = el('div', 'm-lines'); body.dir = 'rtl'; body.lang = 'ar';
      let lastSurah = 1;
      rows.forEach((row, i) => {
        if (!row.length) {
          let up = i, emptyIndex = 0;
          while (up > 0 && !rows[up - 1].length) { up -= 1; emptyIndex += 1; }
          const after = rows.slice(i + 1).flat()[0];
          const s = after && after[1] === 1 ? after[0] : Math.min(114, lastSurah + 1);
          if (emptyIndex === 0) {
            const banner = el('div', 'm-banner'); const art = document.createElement('img'); art.src = 'img/surah_header.png'; art.alt = ''; banner.append(art, el('span', '', `سورة ${data[s - 1].name}`));
            body.append(banner);
          } else {
            body.append(el('div', 'm-line m-bism quran', 'بِسۡمِ ٱللَّهِ ٱلرَّحۡمَٰنِ ٱلرَّحِيمِ'));
          }
          return;
        }
        const line = el('div', 'm-line quran');
        for (const [s, a, from, to] of row) {
          lastSurah = s;
          const words = data[s - 1].verses[a - 1].text.split(' ');
          const verse = el('span', `verse${flashS === s && flashA === a ? ' flash' : ''}${panel && panel.s === s && panel.a === a ? ' active' : ''}`, words.slice(from, to).join(' '));
          verse.dataset.s = s; verse.dataset.a = a;
          if (to >= words.length) verse.append(el('span', 'a-mark', `۝${arabicDigits(a)}`));
          verse.addEventListener('click', (e) => { e.stopPropagation(); showAyah(s, a); });
          line.append(verse);
        }
        body.append(line);
      });
      frame.append(body);
      box.append(headRow, frame, el('div', 'm-foot', arabicDigits(n)));
      return box;
    }

    // Takes the largest size at which every line stays inside the page.
    function fitBook() {
      const book = root().querySelector('.m-book');
      if (!book) return;
      for (const p of book.querySelectorAll('.m-page')) {
        const body = p.querySelector('.m-lines');
        if (!body) continue;
        const h = body.clientHeight, w = body.clientWidth;
        const n = body.children.length || 15;
        let size = (h / n) * 0.58;
        body.style.setProperty('--ls', `${h / n}px`);
        const fits = (s) => { body.style.setProperty('--fs', `${s}px`); return [...body.querySelectorAll('.m-line')].every((l) => { l.style.textAlignLast = 'auto'; l.style.width = 'max-content'; const ok = l.scrollWidth <= w + 1; l.style.textAlignLast = ''; l.style.width = ''; return ok; }); };
        while (!fits(size) && size > 10) size -= 0.5;
      }
    }

    function drawBook(flashS, flashA) {
      const odd = page % 2 ? page : page - 1;
      const book = root().querySelector('.m-book');
      book.replaceChildren(pageNode(odd, flashS, flashA), ...(lines[odd + 1] ? [pageNode(odd + 1, flashS, flashA)] : []));
      const first = lines[odd]?.flat()[0];
      const title = root().querySelector('.m-title');
      if (first && title) title.textContent = ar() ? data[first[0] - 1].name : data[first[0] - 1].transliteration;
      fitBook();
    }

    function setPage(n) { page = Math.max(1, Math.min(604, n)); closePanel(); drawBook(); const first = lines[page]?.flat()[0]; if (first) save(first[0], first[1]); }
    function save(s, a) { last = { s, a }; Store.set('lastRead', last); }

    function reader() {
      const r = root();
      r.replaceChildren();
      const shell = el('div', `m-shell theme-${theme}`);
      const top = el('header', 'm-bar');
      const back = el('button', 'm-tool'); back.type = 'button'; back.innerHTML = '<svg class="icon back-arrow"><use href="#i-back"/></svg>'; back.setAttribute('aria-label', tr('رجوع', 'Back')); back.addEventListener('click', () => { closePanel(); home(); });
      const title = button('m-title quran', '', surahPicker);
      const tools = el('div', 'm-tools');
      for (const key of Object.keys(THEMES)) tools.append(button(`m-theme${key === theme ? ' on' : ''}`, THEMES[key][ar() ? 0 : 1], () => { theme = key; Store.set('quranTheme', key); const f = lines[page]?.flat()[0]; reader(); drawBook(); }));
      const mark = el('button', 'm-tool'); mark.type = 'button'; mark.innerHTML = ICON('i-saved-line'); mark.setAttribute('aria-label', tr('علامة', 'Bookmark')); mark.addEventListener('click', markDialog);
      tools.append(mark);
      top.append(back, title, tools);
      const stage = el('div', 'm-stage');
      const prev = el('button', 'm-arrow'); prev.type = 'button'; prev.innerHTML = '<svg class="icon"><use href="#i-back"/></svg>'; prev.addEventListener('click', () => setPage((page % 2 ? page : page - 1) - 2));
      const next = el('button', 'm-arrow flip-x'); next.type = 'button'; next.innerHTML = '<svg class="icon"><use href="#i-back"/></svg>'; next.addEventListener('click', () => setPage((page % 2 ? page : page - 1) + 2));
      const book = el('div', 'm-book');
      book.addEventListener('click', closePanel);
      stage.append(prev, book, next);
      shell.append(top, stage, el('aside', 'glass pane side-panel m-panel'));
      shell.querySelector('.m-panel').hidden = true;
      r.append(shell);
    }

    function surahPicker() {
      showDialog((d) => {
        d.append(el('h3', '', tr('السور', 'Surahs')));
        const list = el('div', 'list');
        data.forEach((c) => list.append(button('choice', `${c.id}. ${surahName(c)}`, () => { closeDialog(); open(c.id, 1); })));
        d.append(list, soundFooter());
      });
    }

    function markDialog() {
      const first = lines[page]?.flat()[0] ?? [1, 1];
      const s = first[0], c = data[s - 1], current = marks.find((m) => m.s === s);
      showDialog((d) => {
        d.append(el('h3', '', tr('وقفت عند أي آية؟', 'Which ayah did you stop at?')));
        d.append(el('div', 'soft', ar() ? `سورة ${c.name} · من 1 إلى ${c.total_verses}` : `${c.transliteration} · 1 to ${c.total_verses}`));
        const input = document.createElement('input');
        input.type = 'text'; input.dir = 'ltr'; input.inputMode = 'numeric'; input.value = current?.a ?? first[1];
        const foot = el('div', 'footer');
        const persist = async () => { await Store.set('marks', marks); closeDialog(); };
        const a = () => Number(input.value);
        const valid = () => Number.isInteger(a()) && a() >= 1 && a() <= c.total_verses;
        foot.append(button('action primary', current ? tr('انقل العلامة', 'Move bookmark') : tr('احفظ العلامة', 'Save bookmark'), () => { if (!valid()) return; marks = [{ s, a: a() }, ...marks.filter((m) => m.s !== s)]; persist(); }));
        if (current) foot.append(button('action', tr('إزالة العلامة', 'Remove bookmark'), () => { marks = marks.filter((m) => m.s !== s); persist(); }));
        foot.append(button('action', tr('إلغاء', 'Cancel'), closeDialog));
        d.append(input, foot);
      });
    }

    async function open(s, a = 1) {
      await load();
      built = true;
      page = pageOf(s, a);
      reader();
      drawBook(a > 1 ? s : null, a > 1 ? a : null);
      save(s, a);
    }

    function closePanel() { panel = null; const p = root().querySelector('.m-panel'); if (p) p.hidden = true; root().querySelectorAll('.verse.active').forEach((v) => v.classList.remove('active')); }

    async function showAyah(s, a) {
      panel = { s, a };
      save(s, a);
      root().querySelectorAll('.verse.active').forEach((v) => v.classList.remove('active'));
      root().querySelectorAll(`.verse[data-s="${s}"][data-a="${a}"]`).forEach((v) => v.classList.add('active'));
      const c = data[s - 1], p = root().querySelector('.m-panel'), info = await pack(s);
      p.hidden = false; p.replaceChildren();
      const head = el('div', 'panel-head');
      const x = button('icon-button', '', closePanel); x.innerHTML = ICON('i-x');
      head.append(el('h3', '', ar() ? `${c.name} : ${a}` : `${c.transliteration} ${s}:${a}`), saveButton({ id: `ayah:${s}:${a}`, type: 'ayah', s, a, text: c.verses[a - 1].text }), x);
      const body = el('div', 'reading');
      const verse = el('div', 'quran', c.verses[a - 1].text); verse.dir = 'rtl'; verse.lang = 'ar';
      body.append(verse);
      if (!ar() && info.tr?.[a - 1]) body.append(el('p', '', info.tr[a - 1]));
      const tafsir = (ar() ? info.ar : info.en)?.[a - 1];
      if (tafsir) body.append(el('h4', '', tr('التفسير', 'Explanation')), el('p', '', tafsir));
      p.append(head, body);
    }

    window.addEventListener('resize', () => { if (current === 'quran') fitBook(); });
    window.addEventListener('keydown', (e) => {
      if (current !== 'quran' || !root().querySelector('.m-book') || !$('overlay').hidden || e.target.tagName === 'INPUT') return;
      const odd = page % 2 ? page : page - 1;
      const forward = ar() ? 'ArrowLeft' : 'ArrowRight', backward = ar() ? 'ArrowRight' : 'ArrowLeft';
      if (e.key === forward) setPage(odd + 2); else if (e.key === backward) setPage(odd - 2); else if (e.key === 'Escape') closePanel();
    });

    return { show: () => { if (!built) home(); }, open, refresh: () => { if (built) { if (root().querySelector('.m-book')) { reader(); drawBook(); } else home(); } } };
  })(),

  // ------------------------------------------------------------------ Adhkar
  adhkar: (() => {
    let data = null, view = { kind: 'grid' };
    const root = () => $('adhkar');
    const t = (x) => (ar() ? x.titleAr : x.titleEn);
    const countLabel = (n) => (!ar() ? `${n} adhkar` : n === 1 ? 'ذكر واحد' : n === 2 ? 'ذكران' : n <= 10 ? `${n} أذكار` : `${n} ذكرًا`);
    const iconFor = (name) => ({ WbSunny: 'i-sun', LightMode: 'i-sun', NightsStay: 'i-moon', DarkMode: 'i-moon', Bedtime: 'i-moon' }[name] ?? 'i-book');

    async function load() {
      if (data) return;
      data = await json('data/adhkar.json');
      await Saved.load();
    }

    function head(title, sub, back) {
      const h = el('header', 'page-head row-head');
      if (back) { const b = el('button', 'm-tool glassy'); b.type = 'button'; b.innerHTML = '<svg class="icon back-arrow"><use href="#i-back"/></svg>'; b.addEventListener('click', back); h.append(b); }
      const box = el('div', ''); box.append(el('h1', '', title)); if (sub) box.append(el('span', 'soft', sub));
      h.append(box);
      return h;
    }

    function tile(icon, title, sub, click) {
      const b = el('button', 'glass a-tile'); b.type = 'button';
      const d = el('span', 'disc'); d.innerHTML = ICON(icon);
      b.append(d, el('b', '', title), el('span', 'soft', sub));
      b.addEventListener('click', click);
      return b;
    }

    function draw() {
      const r = root(); r.replaceChildren();
      if (view.kind === 'grid') {
        const core = data.folders.filter((f) => f.group !== 'hisn');
        const hisn = data.folders.filter((f) => f.group === 'hisn');
        const grid = el('div', 'a-grid');
        core.forEach((f) => grid.append(tile(iconFor(f.icon), t(f), countLabel(f.items.length), () => openFolder(f.id))));
        const label = el('div', 'a-section');
        label.append(el('b', '', tr('حصن المسلم', 'HISN AL-MUSLIM')), el('span', 'soft', ar() ? `${hisn.length} بابًا في ${data.categories.length} أقسام.` : `${hisn.length} chapters in ${data.categories.length} themes.`));
        grid.append(label);
        data.categories.forEach((c) => grid.append(tile(iconFor(c.icon), t(c), countLabel(hisn.filter((f) => f.category === c.id).length), () => { view = { kind: 'category', id: c.id }; draw(); })));
        r.append(head(tr('الأذكار', 'Adhkar')), grid);
      } else if (view.kind === 'category') {
        const c = data.categories.find((x) => x.id === view.id);
        const grid = el('div', 'a-grid');
        data.folders.filter((f) => f.category === c.id).forEach((f) => grid.append(tile(iconFor(f.icon), t(f), countLabel(f.items.length), () => openFolder(f.id))));
        r.append(head(t(c), null, () => { view = { kind: 'grid' }; draw(); }), grid);
      } else if (view.kind === 'folder') {
        const f = data.folders.find((x) => x.id === view.id);
        const list = el('div', 'cards');
        f.items.forEach((item, i) => {
          const card = el('button', 'glass a-item'); card.type = 'button'; card.style.setProperty('--i', Math.min(i, 8));
          const top = el('div', 'a-item-top');
          top.append(el('span', 'a-reps', `${item.reps ?? 1}×`), saveButton({ id: `dhikr:${f.id}:${item.id ?? i}`, type: 'dhikr', folder: f.id, title: t(f), text: item.textAr }));
          const text = el('div', ar() ? 'quran a-text' : 'a-text', ar() ? item.textAr : (item.textEn || item.textAr)); text.dir = ar() ? 'rtl' : 'auto';
          const source = ar() ? item.sourceAr : item.source;
          card.append(top, text, el('div', 'soft source', source ?? ''));
          card.addEventListener('click', () => { view = { kind: 'count', id: f.id, index: i, count: 0 }; draw(); });
          list.append(card);
        });
        const backTo = f.group === 'hisn' ? { kind: 'category', id: f.category } : { kind: 'grid' };
        r.append(head(t(f), countLabel(f.items.length), () => { view = backTo; draw(); }), list);
      } else drawCount();
      r.classList.remove('enter'); void r.offsetWidth; r.classList.add('enter');
    }

    // Counting: the whole card is the button, and it fills from the bottom as you recite.
    function drawCount() {
      const r = root(), f = data.folders.find((x) => x.id === view.id), items = f.items;
      const backToList = () => { view = { kind: 'folder', id: f.id }; draw(); };
      if (view.index >= items.length) {
        const done = el('div', 'a-done');
        const foot = el('div', 'footer');
        foot.append(button('action', tr('من البداية', 'Start again'), () => { view.index = 0; view.count = 0; draw(); }), button('action primary', tr('تم', 'Done'), backToList));
        done.append(el('h1', '', tr('تمّت الأذكار', 'Adhkar complete')), el('p', 'soft', tr('تقبّل الله منك', 'May Allah accept it from you')), foot);
        r.append(done);
        return;
      }
      const item = items[view.index], target = item.reps ?? 1;
      const h = head(t(f), null, backToList);
      h.append(el('span', 'soft a-of', ar() ? `${view.index + 1} من ${items.length}` : `${view.index + 1} of ${items.length}`));
      const card = el('button', 'glass a-card'); card.type = 'button';
      const water = el('span', 'a-water');
      const words = el('span', ar() ? 'quran a-words' : 'a-words', ar() ? item.textAr : (item.textEn || item.textAr)); words.dir = ar() ? 'rtl' : 'auto';
      const num = el('span', 'a-num'); num.append(el('b', '', String(view.count)), el('span', 'soft', ar() ? `من ${target}` : `of ${target}`));
      card.append(water, words, num);
      const paint = () => { water.style.height = `${(view.count / target) * 100}%`; num.firstChild.textContent = String(view.count); };
      card.addEventListener('click', () => {
        Click.play();
        if (view.count + 1 >= target) { view.index += 1; view.count = 0; draw(); return; }
        view.count += 1; paint();
      });
      r.append(h, card);
      paint();
      fitWords(card, words, ar() ? 42 : 30);
    }

    function fitWords(card, words, largest) {
      const unit = parseFloat(getComputedStyle(words).fontSize) / 20 || 1;
      for (let s = largest; s >= 18; s -= 1) { words.style.fontSize = `${s * unit}px`; if (words.scrollHeight <= card.clientHeight - 30 * unit) break; }
    }

    async function openFolder(id) { await load(); view = { kind: 'folder', id }; draw(); }

    window.addEventListener('keydown', (e) => { if (current === 'adhkar' && view.kind === 'count' && e.code === 'Space' && $('overlay').hidden) { e.preventDefault(); root().querySelector('.a-card')?.click(); } });

    return { show: async () => { if (!data) { await load(); draw(); } }, openFolder, refresh: () => { if (data) draw(); } };
  })(),

  // ------------------------------------------------------------------ Tasbeeh (the Masbaha)
  tasbeeh: (() => {
    const PRESETS = [['سُبْحَانَ ٱللَّٰهِ', 'Subhanallah', '#64B5F6'], ['ٱلْحَمْدُ لِلَّٰهِ', 'Alhamdulillah', '#81C784'], ['لَا إِلَٰهَ إِلَّا ٱللَّٰهُ', 'La ilaha illallah', '#BA68C8'], ['ٱللَّٰهُ أَكْبَرُ', 'Allahu Akbar', '#FFB74D']];
    const COLOURS = ['#E57373', '#FFB74D', '#FFF176', '#81C784', '#64B5F6', '#7986CB', '#BA68C8'];
    const FRIDAY = ['ٱللَّٰهُمَّ صَلِّ عَلَىٰ سَيِّدِنَا مُحَمَّدٍ', 'Friday challenge', '#66BB6A'];
    const PEARL = '#E9DCCB', BEADS = 33, TARGET = 33, FRIDAY_TARGET = 1000;
    let s = null, pop = 0, raf = 0;
    const persist = () => Store.set('tasbeeh2', s);
    const isFriday = () => snap.today.weekday === 5;
    const dateKey = () => `${snap.today.year}-${snap.today.month}-${snap.today.day}`;

    async function load() {
      s = (await Store.get('tasbeeh2')) ?? { selected: 0, phrase: 0, presets: [0, 0, 0, 0], custom: [], friday: 0, fridayDate: '', muted: false };
      Click.muted = s.muted;
      if (isFriday() && s.fridayDate !== dateKey()) { s.friday = 0; s.fridayDate = dateKey(); }
      if (!isFriday() && s.selected === 999) s.selected = 0;
    }

    function now() {
      if (s.selected === 999) return { arabic: FRIDAY[0], latin: FRIDAY[1], colour: FRIDAY[2], count: s.friday, target: FRIDAY_TARGET };
      const c = s.custom[s.selected - 1];
      if (s.selected >= 1 && c) return { arabic: c.arabic, latin: c.latin, colour: c.colour, count: c.count, target: c.target };
      const p = PRESETS[s.phrase];
      return { arabic: p[0], latin: p[1], colour: p[2], count: s.presets[s.phrase], target: TARGET };
    }

    function tap() {
      if (s.selected === 999) s.friday += 1;
      else if (s.selected >= 1 && s.custom[s.selected - 1]) s.custom[s.selected - 1].count += 1;
      else s.presets[s.phrase] += 1;
      Click.play();
      persist();
      paint();
      pop = 1; animatePop();
    }

    function reset() {
      if (s.selected === 999) s.friday = 0;
      else if (s.selected >= 1 && s.custom[s.selected - 1]) s.custom[s.selected - 1].count = 0;
      else s.presets[s.phrase] = 0;
      persist(); paint();
    }

    const order = () => [...[0, 1, 2, 3].map((i) => [0, i]), ...s.custom.map((_, i) => [i + 1, 0])];

    function nextOne() {
      const list = order();
      const here = list.findIndex(([idx, ph]) => (idx === 0 ? s.selected === 0 && ph === s.phrase : s.selected === idx));
      return list[(here < 0 ? 0 : here + 1) % list.length];
    }

    function animatePop() {
      cancelAnimationFrame(raf);
      const start = performance.now();
      const step = (t) => { pop = Math.max(0, 1 - (t - start) / 260); drawBeads(); if (pop > 0) raf = requestAnimationFrame(step); };
      raf = requestAnimationFrame(step);
    }

    // The string of 33 beads and its tassel, drawn from the phone's own curve.
    function drawBeads() {
      const canvas = $('beads');
      if (!canvas) return;
      const ratio = window.devicePixelRatio || 1, W = canvas.clientWidth, H = canvas.clientHeight;
      canvas.width = W * ratio; canvas.height = H * ratio;
      const g = canvas.getContext('2d');
      g.scale(ratio, ratio);
      const n = now(), u = Math.min(W / 640, H / 100) * 1.4;
      const counted = n.count > 0 && n.count % BEADS === 0 ? BEADS : n.count % BEADS;
      const margin = 14 * u, tassel = 22 * u, r = 7.5 * u;
      const p0 = [margin + r, H * 0.08], p2 = [W - margin - tassel, H * 0.06], p1 = [(p0[0] + p2[0]) / 2, H * 1.25];
      const at = (t) => { const v = 1 - t; return [v * v * p0[0] + 2 * v * t * p1[0] + t * t * p2[0], v * v * p0[1] + 2 * v * t * p1[1] + t * t * p2[1]]; };
      const ink = getComputedStyle(document.documentElement).getPropertyValue('--ink').trim();
      g.globalAlpha = 0.35; g.strokeStyle = ink; g.lineWidth = 1.5; g.beginPath(); g.moveTo(...p0); g.quadraticCurveTo(...p1, ...p2); g.stroke(); g.globalAlpha = 1;
      for (let i = 0; i < BEADS; i++) {
        const [x, y] = at(i / (BEADS - 1)), on = i < counted, head = i === counted - 1, rad = r * (head ? 1 + 0.35 * pop : 1);
        g.fillStyle = on ? n.colour : PEARL; g.beginPath(); g.arc(x, y, rad, 0, 7); g.fill();
        g.fillStyle = `rgb(255 255 255 / ${on ? 0.4 : 0.7})`; g.beginPath(); g.arc(x - rad * 0.3, y - rad * 0.32, rad * 0.32, 0, 7); g.fill();
      }
      const [kx, ky] = at(1), navy = '#1E3A8A';
      g.fillStyle = navy; g.beginPath(); g.arc(kx + 7 * u, ky + 5 * u, 6.5 * u, 0, 7); g.fill();
      g.beginPath(); g.moveTo(kx + 1.5 * u, ky + 10 * u); g.lineTo(kx + 13 * u, ky + 10 * u); g.lineTo(kx + 17 * u, ky + 56 * u); g.lineTo(kx - 3 * u, ky + 56 * u); g.closePath(); g.fill();
      g.strokeStyle = 'rgb(255 255 255 / .22)';
      for (let j = 0; j < 4; j++) { const x = kx + j * 4.4 * u; g.beginPath(); g.moveTo(x, ky + 20 * u); g.lineTo(x + (j - 1.5) * u, ky + 56 * u); g.stroke(); }
    }

    function paint() {
      if (!$('t-count')) return;
      const n = now();
      const name = ar() ? n.arabic : (n.latin || n.arabic);
      $('t-phrase').textContent = n.arabic;
      $('t-count').replaceChildren(`⁦${n.count}`, el('span', 'soft', ` / ${n.target}`), '⁩');
      $('t-hint').textContent = n.count >= n.target ? tr('أتممتَ العدد ✓', 'Goal reached ✓') : tr('اضغط للتسبيح', 'Tap to count');
      const [idx, ph] = nextOne();
      const nextName = idx === 0 ? PRESETS[ph][ar() ? 0 : 1] : s.custom[idx - 1].arabic || s.custom[idx - 1].latin;
      $('t-next-name').textContent = nextName;
      $('t-sound').classList.toggle('off', s.muted);
      $('t-sound').querySelector('use').setAttribute('href', s.muted ? '#i-bell-off' : '#i-bell');
      $('t-sound-label').textContent = s.muted ? tr('الصوت مغلق', 'Sound off') : tr('الصوت', 'Sound');
      const list = $('t-list');
      const row = (colour, label, count, target, active, click) => {
        const b = el('button', `colour-row${active ? ' active' : ''}`); b.type = 'button';
        b.style.setProperty('--c', colour);
        const name_ = el('span', 'quran', label); name_.dir = 'auto';
        const c = el('span', 'soft', `⁦${count} / ${target}⁩`);
        b.append(name_, c); b.addEventListener('click', click); return b;
      };
      list.replaceChildren(...PRESETS.map((p, i) => row(p[2], ar() ? p[0] : p[1], s.presets[i], TARGET, s.selected === 0 && s.phrase === i, () => { s.selected = 0; s.phrase = i; persist(); paint(); })), ...s.custom.map((c, i) => row(c.colour, c.arabic || c.latin, c.count, c.target, s.selected === i + 1, () => { s.selected = i + 1; persist(); paint(); })));
      const friday = $('t-friday');
      friday.hidden = !isFriday();
      if (isFriday()) { friday.classList.toggle('active', s.selected === 999); $('t-friday-count').textContent = `⁦${s.friday} / ${FRIDAY_TARGET}⁩`; }
      drawBeads();
    }

    function addDialog() {
      let colour = COLOURS[4];
      showDialog((d) => {
        d.append(el('h3', '', tr('ذكر جديد', 'New dhikr')));
        const field = (ph) => { const i = document.createElement('input'); i.type = 'text'; i.placeholder = ph; return i; };
        const arabic = field(tr('نص الذكر', 'The dhikr')), target = field(tr('عدد المرات', 'How many times')); target.dir = 'ltr'; target.value = '100'; target.inputMode = 'numeric';
        const pick = el('div', 'swatches');
        COLOURS.forEach((c) => { const b = el('button', `swatch-b${c === colour ? ' on' : ''}`); b.type = 'button'; b.style.background = c; b.addEventListener('click', () => { colour = c; pick.querySelectorAll('.swatch-b').forEach((x) => x.classList.remove('on')); b.classList.add('on'); }); pick.append(b); });
        const foot = el('div', 'footer');
        foot.append(button('action primary', tr('حفظ', 'Save'), () => {
          if (!arabic.value.trim()) return;
          s.custom.push({ arabic: arabic.value.trim(), latin: '', colour, target: Math.max(1, Number(target.value) || 33), count: 0 });
          s.selected = s.custom.length; persist(); closeDialog(); paint();
        }), button('action', tr('إلغاء', 'Cancel'), closeDialog));
        d.append(arabic, target, el('div', 'soft', tr('اختر لوناً للعداد', 'Choose a colour')), pick, foot);
      });
    }

    async function build() {
      await load();
      $('tasbeeh').innerHTML = `<div class="page-head row-head"><h1 id="t-title"></h1><button id="t-friday" class="glass friday" type="button" hidden><b id="t-friday-title"></b><span id="t-friday-count" class="soft" dir="ltr"></span></button></div>
        <div class="masbaha">
          <section class="m-tap">
            <button id="t-area" class="m-area" type="button"><span id="t-phrase" class="quran"></span><span id="t-count" class="m-count"></span><canvas id="beads"></canvas></button>
            <div class="m-controls">
              <button id="t-sound" class="glass square" type="button"><svg class="icon"><use href="#i-bell"/></svg><span id="t-sound-label"></span></button>
              <button id="t-circle" class="glass circle" type="button"><svg class="icon"><use href="#i-beads"/></svg><span id="t-hint" class="soft"></span></button>
              <button id="t-reset" class="glass square" type="button"><svg class="icon"><use href="#i-reset"/></svg><span id="t-reset-label"></span></button>
            </div>
          </section>
          <aside class="m-side">
            <button id="t-next" class="glass next-bar" type="button"><span class="next-text"><span id="t-next-label" class="soft"></span><b id="t-next-name" class="quran"></b></span><svg class="icon chevron"><use href="#i-chevron"/></svg></button>
            <div class="glass your-list"><div class="your-head"><b id="t-yours"></b><button id="t-add" class="add-round" type="button">+</button></div><div id="t-list" class="list"></div></div>
          </aside>
        </div>`;
      for (const id of ['t-area', 't-circle']) $(id).addEventListener('click', tap);
      $('t-reset').addEventListener('click', reset);
      $('t-sound').addEventListener('click', () => { s.muted = !s.muted; Click.muted = s.muted; persist(); paint(); });
      $('t-next').addEventListener('click', () => { const [idx, ph] = nextOne(); s.selected = idx; if (idx === 0) s.phrase = ph; persist(); paint(); });
      $('t-add').addEventListener('click', addDialog);
      $('t-friday').addEventListener('click', () => { s.selected = 999; persist(); paint(); });
      refresh();
    }

    function refresh() {
      if (!s || !$('t-title')) return;
      $('t-title').textContent = tr('التسبيح', 'Tasbeeh');
      $('t-friday-title').textContent = tr('تحدي الجمعة', 'Friday challenge');
      $('t-reset-label').textContent = tr('إعادة الضبط', 'Reset');
      $('t-next-label').textContent = tr('الذكر التالي', 'Next dhikr');
      $('t-yours').textContent = tr('أذكارك المخصصة', 'Your tasbeehs');
      paint();
    }

    window.addEventListener('resize', () => { if (current === 'tasbeeh') drawBeads(); });
    window.addEventListener('keydown', (e) => { if (current === 'tasbeeh' && e.code === 'Space' && $('overlay').hidden && e.target.tagName !== 'INPUT') { e.preventDefault(); tap(); } });

    return { show: () => { if (!s) build(); else paint(); }, refresh };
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
