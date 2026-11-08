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

// Recitation: what is playing, downloads in flight, and the bar that follows you between pages.
const Recite = (() => {
  let state = null, list = null, progress = null, words = null;
  const listeners = new Set();
  const fmtMB = (b) => `${(b / 1048576).toFixed(b < 10485760 ? 1 : 0)} ${tr('م.ب', 'MB')}`;
  async function reciters(force) { if (!list || force) list = await invoke('reciters'); return list; }
  function chosen() { return list?.find((r) => r.id === snap.settings.reciter) ?? list?.[0]; }
  async function wordsOf(s) {
    if (!words) { const q = await json('data/quran.json'); words = q.map((c) => c.verses.reduce((n, v) => n + v.text.split(' ').length, 0)); }
    return words[s - 1];
  }
  function emit() { listeners.forEach((f) => f()); bar(); }
  function bar() {
    const b = $('player');
    const show = state && !state.preview;
    b.hidden = !show;
    if (!show) return;
    const name = Pages.quran.surahName(state.surah);
    $('player-title').textContent = state.whole ? tr(`سورة ${name} · السورة كاملة`, `${name} · The whole surah`) : state.ayah === 0 ? tr(`سورة ${name} · البسملة`, `${name} · Bismillah`) : tr(`سورة ${name} · الآية ${state.ayah}`, `${name} · Ayah ${state.ayah}`);
    $('player-sub').textContent = (() => { const r = list?.find((x) => x.id === state.reciter); return r ? (ar() ? r.ar : r.en) : ''; })();
    $('player-toggle').innerHTML = ICON(state.playing ? 'i-pause' : 'i-play');
    for (const id of ['player-prev', 'player-next']) $(id).hidden = state.whole;
  }
  listen('recite', (e) => { state = e.payload; emit(); });
  listen('audio-progress', (e) => { progress = e.payload; emit(); });
  window.addEventListener('DOMContentLoaded', () => {});
  return {
    get state() { return state; }, get progress() { return progress; },
    reciters, chosen, wordsOf, fmtMB, bar,
    on(f) { listeners.add(f); return () => listeners.delete(f); },
    async download(s) {
      const r = chosen();
      progress = { reciter: r.id, surah: s, done: 0, total: 1 }; emit();
      try { await invoke('audio_download', { reciter: r.id, surah: s }); progress = null; await reciters(true); emit(); return true; }
      catch (err) { progress = { ...progress, error: String(err) }; emit(); return false; }
    },
    cancel() { invoke('audio_cancel'); },
    play(s, a) { return invoke('recite_play', { reciter: chosen().id, surah: s, ayah: a }); },
    control(action) { invoke('recite_control', { action }); },
  };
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
      const listenCard = el('button', 'glass q-link'); listenCard.type = 'button'; listenCard.innerHTML = ICON('i-headphones'); listenCard.append(el('span', '', tr('استمع إلى التلاوة', 'Listen to a recitation')));
      listenCard.addEventListener('click', async () => { await open(target.s, target.a); showListen(); });
      const pair = el('div', 'q-pair');
      const saved = el('button', 'glass q-link'); saved.type = 'button'; saved.innerHTML = ICON('i-saved-line'); saved.append(el('span', '', tr('المحفوظات', 'Saved')));
      saved.addEventListener('click', () => go('saved'));
      const recitersCard = el('button', 'glass q-link'); recitersCard.type = 'button'; recitersCard.innerHTML = ICON('i-wave'); recitersCard.append(el('span', '', tr('القرّاء', 'Reciters')));
      recitersCard.addEventListener('click', () => reciterDialog());
      pair.append(saved, recitersCard);
      side.append(search, card, listenCard, pair);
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

    // Rust draws each page as outlines, so the King Fahd font keeps every mark on every system.
    let drawing = 0;
    async function drawBook(flashS, flashA) {
      const book = root().querySelector('.m-book');
      if (!book) return;
      const token = ++drawing;
      const odd = page % 2 ? page : page - 1;
      const numbers = odd + 1 <= 604 ? [odd, odd + 1] : [odd];
      const gap = 18, W = book.clientWidth, H = book.clientHeight;
      const images = await Promise.all(numbers.map((n) => invoke('mushaf_page', { page: n, width: (W - gap) / 2, height: H, theme })));
      if (token !== drawing) return;
      book.replaceChildren(...images.map((image) => { const d = el('div', 'm-page'); d.innerHTML = image.svg; return d; }));
      const onSpread = [...(lines[odd] ?? []), ...(lines[odd + 1] ?? [])].flat();
      const shown = onSpread.find((run) => run[0] === last?.s) ?? onSpread[0];
      const title = root().querySelector('.m-title span');
      if (shown && title) title.textContent = ar() ? data[shown[0] - 1].name : data[shown[0] - 1].transliteration;
      if (panel) markBands(panel.s, panel.a, 'on');
      if (flashS) markBands(flashS, flashA, 'focus');
      const st = Recite.state;
      if (st && !st.preview && !st.whole && st.ayah) markBands(st.surah, st.ayah, 'play');
    }

    function markBands(s, a, cls) {
      root().querySelectorAll(`.band.${cls}`).forEach((r) => r.classList.remove(cls));
      if (s) root().querySelectorAll(`.band[data-s="${s}"][data-a="${a}"]`).forEach((r) => r.classList.add(cls));
    }

    function setPage(n) { page = Math.max(1, Math.min(603, n)); closePanel(); drawBook(); const first = lines[page]?.flat()[0]; if (first) save(first[0], first[1]); }
    function save(s, a) { last = { s, a }; Store.set('lastRead', last); }

    function reader() {
      const r = root();
      document.body.classList.add('reading');
      r.replaceChildren();
      const shell = el('div', `m-shell theme-${theme}`);
      const top = el('header', 'm-bar');
      const back = el('button', 'm-tool'); back.type = 'button'; back.innerHTML = '<svg class="icon back-arrow"><use href="#i-back"/></svg>'; back.setAttribute('aria-label', tr('رجوع', 'Back')); back.addEventListener('click', () => { closePanel(); document.body.classList.remove('reading'); home(); });
      const title = el('button', 'm-title'); title.type = 'button'; title.innerHTML = '<span></span><svg class="icon caret" viewBox="0 0 24 24"><path fill="currentColor" d="M7 10l5 5 5-5z"/></svg>'; title.addEventListener('click', surahPicker);
      const tools = el('div', 'm-tools');
      const listenB = el('button', 'm-tool'); listenB.type = 'button'; listenB.innerHTML = ICON('i-headphones'); listenB.setAttribute('aria-label', tr('استماع', 'Listen')); listenB.addEventListener('click', () => showListen());
      const display = el('button', 'm-tool'); display.type = 'button'; display.innerHTML = ICON('i-tune'); display.setAttribute('aria-label', tr('العرض', 'Display')); display.addEventListener('click', displayDialog);
      const mark = el('button', 'm-tool'); mark.type = 'button'; mark.innerHTML = ICON('i-saved-line'); mark.setAttribute('aria-label', tr('علامة', 'Bookmark')); mark.addEventListener('click', markDialog);
      tools.append(listenB, display, mark);
      top.append(back, title, tools);
      const stage = el('div', 'm-stage');
      const odd = () => (page % 2 ? page : page - 1);
      const prev = el('button', 'm-arrow'); prev.type = 'button'; prev.innerHTML = '<svg class="icon"><use href="#i-back"/></svg>'; prev.setAttribute('aria-label', tr('الصفحة السابقة', 'Previous page')); prev.addEventListener('click', () => setPage(odd() - 2));
      const next = el('button', 'm-arrow flip-x'); next.type = 'button'; next.innerHTML = '<svg class="icon"><use href="#i-back"/></svg>'; next.setAttribute('aria-label', tr('الصفحة التالية', 'Next page')); next.addEventListener('click', () => setPage(odd() + 2));
      const book = el('div', 'm-book');
      book.addEventListener('click', (e) => { const hit = e.target.closest('.hit'); if (hit) { e.stopPropagation(); showAyah(+hit.dataset.s, +hit.dataset.a); } else closePanel(); });
      book.addEventListener('mouseover', (e) => { const hit = e.target.closest('.hit'); if (hit) markBands(hit.dataset.s, hit.dataset.a, 'hover'); });
      book.addEventListener('mouseleave', () => markBands(null, null, 'hover'));
      let wheelAt = 0;
      book.addEventListener('wheel', (e) => { const t = Date.now(); if (t - wheelAt < 320 || Math.abs(e.deltaY) < 1) return; wheelAt = t; setPage(odd() + (e.deltaY > 0 ? 2 : -2)); }, { passive: true });
      stage.append(prev, book, next);
      const side = el('aside', 'glass pane side-panel m-panel');
      side.hidden = true;
      shell.append(top, stage, side);
      r.append(shell);
    }

    const TAJWEED = [['#C62828', '#EF9A9A', 'المد', 'Madd'], ['#2E7D32', '#A5D6A7', 'الغنة', 'Ghunnah'], ['#6A1B9A', '#CE93D8', 'الإخفاء', 'Ikhfāʼ'], ['#EF6C00', '#FFCC80', 'إدغام بغنة', 'Idghām with ghunnah'], ['#8D6E63', '#BCAAA4', 'إدغام بغير غنة', 'Idghām without ghunnah'], ['#AD1457', '#F48FB1', 'الإقلاب', 'Iqlāb'], ['#0277BD', '#81D4FA', 'الإظهار', 'Iẓhār'], ['#7B1FA2', '#E1BEE7', 'إخفاء شفوي', 'Ikhfāʼ shafawī'], ['#00838F', '#80DEEA', 'إدغام شفوي', 'Idghām shafawī'], ['#1565C0', '#90CAF9', 'القلقلة', 'Qalqalah']];

    function displayDialog() {
      showDialog((d) => {
        d.append(el('h3', '', tr('العرض', 'Display')));
        const seg = el('div', 'segmented');
        for (const key of Object.keys(THEMES)) seg.append(button(key === theme ? 'on' : '', THEMES[key][ar() ? 0 : 1], () => { theme = key; Store.set('quranTheme', key); const s = root().querySelector('.m-shell'); s.className = `m-shell theme-${theme}`; drawBook(); dialogUpdate(); }));
        d.append(seg, el('h4', 'soft', tr('ألوان التجويد', 'Tajweed colours')));
        const key_ = el('div', 'tajweed-key');
        TAJWEED.forEach(([light, dark, a, e]) => { const r = el('div', 'key-row'); const c = el('span', 'key-dot'); c.style.background = theme === 'day' ? light : dark; r.append(c, el('span', '', ar() ? a : e)); key_.append(r); });
        d.append(key_, soundFooter());
      });
    }

    function spreadSurah() {
      const odd = page % 2 ? page : page - 1;
      const runs = [...(lines[odd] ?? []), ...(lines[odd + 1] ?? [])].flat();
      return (runs.find((run) => run[0] === last?.s) ?? runs[0] ?? [1, 1])[0];
    }

    function firstAyahOnSpread(s) {
      const odd = page % 2 ? page : page - 1;
      const run = [...(lines[odd] ?? []), ...(lines[odd + 1] ?? [])].flat().find((r) => r[0] === s);
      return run ? run[1] : 1;
    }

    // The listen panel: who recites, and either play or download this surah.
    let unlisten = null;
    async function showListen() {
      await Recite.reciters();
      panel = null;
      markBands(null, null, 'on');
      const p = root().querySelector('.m-panel');
      p.hidden = false;
      unlisten?.();
      const draw = async () => {
        if (p.hidden) { unlisten?.(); return; }
        const s = spreadSurah(), c = data[s - 1], r = Recite.chosen();
        const head = el('div', 'panel-head');
        const x = button('icon-button', '', () => { p.hidden = true; unlisten?.(); }); x.innerHTML = ICON('i-x');
        head.append(el('h3', '', tr('استماع', 'Listen')), x);
        const who = el('button', 'listen-who'); who.type = 'button';
        const t = el('span', 'listen-who-text'); t.append(el('span', 'soft', tr('القارئ', 'Reciter')), el('b', '', ar() ? r.ar : r.en));
        who.append(t); who.insertAdjacentHTML('beforeend', '<svg class="icon chevron"><use href="#i-chevron"/></svg>');
        who.addEventListener('click', () => reciterDialog(draw));
        const body = el('div', 'listen-body');
        body.append(el('div', 'listen-surah quran', `سورة ${c.name}`));
        const installed = r.installed.includes(s);
        const pr = Recite.progress;
        const st = Recite.state;
        if (installed) {
          const from = firstAyahOnSpread(s);
          body.append(button('action primary big', tr('استماع من هذه الصفحة', 'Play from this page'), () => Recite.play(s, from)));
          if (from > 1) body.append(button('action big', tr('من بداية السورة', 'From the start of the surah'), () => Recite.play(s, 1)));
          if (r.whole) body.append(el('p', 'soft small', tr('هذا القارئ مسجَّل سورةً كاملة، فلا تُعلَّم الآيات أثناء التلاوة.', 'This reciter is recorded a whole surah at a time, so ayat are not marked while it plays.')));
        } else if (pr && pr.reciter === r.id && pr.surah === s && !pr.error) {
          const bar = el('div', 'progress'); const fill = el('span', ''); fill.style.width = `${(pr.done / Math.max(1, pr.total)) * 100}%`; bar.append(fill);
          body.append(el('p', 'soft', tr('جارٍ تنزيل السورة…', 'Downloading the surah…')), bar, button('action big', tr('إلغاء', 'Cancel'), () => Recite.cancel()));
        } else {
          const size = (await Recite.wordsOf(s)) * r.bytes_per_word;
          if (pr && pr.error && pr.surah === s) body.append(el('p', 'soft small', pr.error === 'cancelled' ? tr('أُلغي التنزيل.', 'Download cancelled.') : tr('تعذّر التنزيل. تحقّق من الاتصال وحاول مجددًا.', "Couldn't download. Check the connection and try again.")));
          body.append(el('p', 'soft', tr('تُنزَّل السورة مرة واحدة وتبقى على جهازك، فتُسمع بعدها دون إنترنت.', 'The surah downloads once and stays on your computer, so it plays offline after that.')));
          body.append(button('action primary big', `${tr('تنزيل السورة', 'Download the surah')} · \u2066${Recite.fmtMB(size)}\u2069`, () => Recite.download(s)));
        }
        p.replaceChildren(head, who, body);
      };
      unlisten = Recite.on(draw);
      draw();
    }

    async function reciterDialog(after) {
      const list = await Recite.reciters(true);
      showDialog((d) => {
        d.append(el('h3', '', tr('القرّاء', 'Reciters')));
        const box = el('div', 'list');
        for (const r of list) {
          const line = button(`choice${r.id === snap.settings.reciter ? ' selected' : ''}`, '', async () => { await save({ reciter: r.id }); dialogUpdate(); after?.(); });
          const t = el('span', 'reciter-text'); t.append(el('span', '', ar() ? r.ar : r.en), el('span', 'soft small', r.installed.length ? tr(`${r.installed.length} سورة على جهازك · ${Recite.fmtMB(r.bytes)}`, `${r.installed.length} surahs on this computer · ${Recite.fmtMB(r.bytes)}`) : tr('لا شيء منزّل', 'Nothing downloaded')));
          const play = el('span', 'listen'); play.innerHTML = ICON('i-play'); play.setAttribute('role', 'button'); play.setAttribute('aria-label', tr('استماع', 'Listen'));
          play.addEventListener('click', (e) => { e.stopPropagation(); invoke('recite_preview', { reciter: r.id }); });
          line.append(t, play);
          if (r.installed.length) {
            const del = el('span', 'listen'); del.innerHTML = ICON('i-trash'); del.setAttribute('role', 'button'); del.setAttribute('aria-label', tr('حذف', 'Delete'));
            del.addEventListener('click', async (e) => { e.stopPropagation(); await invoke('audio_remove', { reciter: r.id }); await Recite.reciters(true); reciterDialog(after); });
            line.append(del);
          }
          box.append(line);
        }
        const foot = el('div', 'footer'); foot.append(button('action', tr('تم', 'Done'), () => { Recite.control('stop'); closeDialog(); after?.(); }));
        d.append(box, foot);
      });
    }

    // Follow the ayah being recited: mark it, and turn the page when it moves on.
    Recite.on(() => {
      const st = Recite.state;
      if (!st || st.preview || !lines || current !== 'quran' || !root().querySelector('.m-book')) { if (!st) markBands(null, null, 'play'); return; }
      if (st.whole || st.ayah === 0) { markBands(null, null, 'play'); return; }
      const target = pageOf(st.surah, st.ayah);
      const odd = page % 2 ? page : page - 1;
      if (target !== odd && target !== odd + 1) { page = target; drawBook().then(() => markBands(st.surah, st.ayah, 'play')); }
      else markBands(st.surah, st.ayah, 'play');
    });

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

    function closePanel() { panel = null; const p = root().querySelector('.m-panel'); if (p) p.hidden = true; markBands(null, null, 'on'); }

    async function showAyah(s, a) {
      panel = { s, a };
      save(s, a);
      markBands(s, a, 'on');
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

    let resizeTimer = 0;
    window.addEventListener('resize', () => { if (current === 'quran' && root().querySelector('.m-book')) { clearTimeout(resizeTimer); resizeTimer = setTimeout(() => drawBook(), 120); } });
    window.addEventListener('keydown', (e) => {
      if (current !== 'quran' || !root().querySelector('.m-book') || !$('overlay').hidden || e.target.tagName === 'INPUT') return;
      const odd = page % 2 ? page : page - 1;
      const forward = ar() ? 'ArrowLeft' : 'ArrowRight', backward = ar() ? 'ArrowRight' : 'ArrowLeft';
      if (e.key === forward) setPage(odd + 2); else if (e.key === backward) setPage(odd - 2); else if (e.key === 'Escape') closePanel();
    });

    return { surahName: (n) => (data ? (ar() ? data[n - 1].name : data[n - 1].transliteration) : String(n)), show: () => { if (!built) home(); else if (!root().querySelector('.m-book')) home(); else document.body.classList.add('reading'); }, open, pageInfo: async (s, a) => { await load(); const p = pageOf(s, a); return { page: p, juz: juzOf(s, a), name: data[s - 1].name, en: data[s - 1].transliteration }; }, removeMark: async (s) => { await load(); marks = marks.filter((m) => m.s !== s); await Store.set('marks', marks); }, refresh: () => { if (built) { if (root().querySelector('.m-book')) { reader(); drawBook(); } else home(); } } };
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
    let books = null, view = { kind: 'library' }, term = '', searchTimer = 0;
    const root = () => $('hadith');
    const t = (x) => (ar() ? x.title_ar || x.title_en : x.title_en || x.title_ar);
    const count = (n) => (ar() ? `${n} حديث` : `${n.toLocaleString('en-US')} hadith`);
    const back = (to) => { const b = el('button', 'm-tool glassy'); b.type = 'button'; b.innerHTML = '<svg class="icon back-arrow"><use href="#i-back"/></svg>'; b.setAttribute('aria-label', tr('رجوع', 'Back')); b.addEventListener('click', to); return b; };
    const head = (title, sub, to) => { const h = el('header', 'page-head row-head'); if (to) h.append(back(to)); const box = el('div', ''); box.append(el('h1', '', title)); if (sub) box.append(el('span', 'soft', sub)); h.append(box); return h; };
    const enter = () => { root().classList.remove('enter'); void root().offsetWidth; root().classList.add('enter'); };

    async function draw() {
      if (!books) { books = await invoke('hadith_books'); await Saved.load(); }
      if (view.kind === 'library') await library();
      else if (view.kind === 'book') await book();
      else if (view.kind === 'chapter') await chapter();
      else searchPage();
      enter();
    }

    function chip(icon, label, click) { const b = el('button', 'glass h-chip'); b.type = 'button'; b.innerHTML = ICON(icon); b.append(el('span', '', label)); b.addEventListener('click', click); return b; }

    async function library() {
      const last = await Store.get('hadithLast');
      const lastBook = last && books.find((b) => b.id === last.book);
      const grid = el('div', 'h-grid');
      for (const b of books) {
        const card = el('button', 'glass h-book'); card.type = 'button';
        card.innerHTML = ICON('i-book');
        card.append(el('b', ar() ? 'quran' : '', t(b)), el('span', 'soft', count(b.hadiths)));
        card.addEventListener('click', () => { view = { kind: 'book', id: b.id }; draw(); });
        grid.append(card);
      }
      const chips = el('div', 'h-chips');
      chips.append(chip('i-search', tr('ابحث، أو اكتب رقم الحديث', 'Search, or type a hadith number'), () => { view = { kind: 'search' }; draw(); }));
      if (lastBook) chips.append(chip('i-play', `${tr('تابع القراءة · ', 'Continue · ')}${t(lastBook)}`, () => { view = { kind: 'chapter', id: last.book, chapter: last.chapter }; draw(); }));
      chips.append(chip('i-saved', tr('المحفوظات', 'Saved'), () => go('saved')));
      const note = el('p', 'soft h-note', tr('الأحاديث الصحيحة فقط: البخاري ومسلم، ومن السنن ما صحّحه الألباني ولم يضعّفه أحد من العلماء المذكورين في مصادرنا. بعض الأحاديث بلا رقم حتى نتأكد منه.', 'Authentic hadith only: al-Bukhari and Muslim, and from the Sunan what al-Albani graded authentic and no scholar in our sources weakened. Some hadith have no number until we can confirm one.'));
      root().replaceChildren(head(tr('الأحاديث', 'Hadith')), chips, note, el('div', 'a-section-label', tr('جاهزة للقراءة', 'READY TO READ')), grid);
    }

    async function book() {
      const b = books.find((x) => x.id === view.id);
      const chapters = await invoke('hadith_chapters', { book: view.id });
      const grid = el('div', 'h-chapters');
      chapters.forEach((c, i) => {
        const r = el('button', 'glass q-row'); r.type = 'button';
        r.style.setProperty('--i', Math.min(i, 8));
        const names = el('span', 'q-names'); names.append(el('b', '', t(c) || `${c.id}`), el('span', 'soft', count(c.count)));
        r.append(el('span', 'q-num', String(i + 1)), names);
        r.addEventListener('click', () => { view = { kind: 'chapter', id: view.id, chapter: c.id }; draw(); });
        grid.append(r);
      });
      root().replaceChildren(head(t(b), count(b.hadiths), () => { view = { kind: 'library' }; draw(); }), grid);
    }

    async function chapter() {
      const b = books.find((x) => x.id === view.id);
      const chapters = await invoke('hadith_chapters', { book: view.id });
      const c = chapters.find((x) => x.id === view.chapter) ?? chapters[0];
      Store.set('hadithLast', { book: view.id, chapter: c.id });
      const list = await invoke('hadith_chapter', { book: view.id, chapter: c.id });
      const cards = el('div', 'cards');
      list.forEach((h, i) => {
        const card = el('article', 'glass h-card'); card.dataset.n = h.number; card.style.setProperty('--i', Math.min(i, 8));
        const top = el('div', 'h-card-top');
        top.append(el('b', 'h-ref', `#${h.reference || h.number}`), el('span', 'soft', h.grade), saveButton({ id: `hadith:${b.id}:${c.id}:${h.number}`, type: 'hadith', book: b.id, chapter: c.id, n: h.number, ref: h.reference, title: t(b), text: h.arabic || h.text }));
        card.append(top);
        if (ar() || !h.text) { const a = el('p', 'quran h-arabic', h.arabic); a.dir = 'rtl'; a.lang = 'ar'; card.append(a); }
        if (!ar() && h.text) { if (h.narrator) card.append(el('p', 'soft h-narrator', h.narrator)); card.append(el('p', 'h-english', h.text)); }
        card.append(el('p', 'soft h-source', `${t(b)} · ${t(c)}`));
        cards.append(card);
      });
      root().replaceChildren(head(t(c), t(b), () => { view = { kind: 'book', id: view.id }; draw(); }), cards);
      if (view.focus) { const hit = cards.querySelector(`[data-n="${view.focus}"]`); hit?.scrollIntoView({ block: 'center' }); hit?.classList.add('flash'); view.focus = null; }
    }

    function searchPage() {
      const input = document.createElement('input');
      input.type = 'text'; input.className = 'glass q-search'; input.placeholder = tr('بحث', 'Search'); input.value = term;
      const status = el('p', 'soft h-note', '');
      const results = el('div', 'cards');
      const run = async () => {
        const q = input.value.trim();
        term = q;
        if (q.length < 2 && !/^\d+$/.test(q)) { results.replaceChildren(); status.textContent = q ? tr('اكتب حرفين على الأقل', 'Type at least two letters.') : ''; return; }
        status.textContent = tr('جارٍ البحث…', 'Searching…');
        const hits = await invoke('hadith_search', { query: q });
        if (term !== q) return;
        status.textContent = hits.length ? '' : tr('لا نتائج في الأحاديث', 'No results in hadith.');
        results.replaceChildren(...hits.map((h) => {
          const card = el('button', 'glass h-result'); card.type = 'button';
          card.append(el('b', '', `${ar() ? h.book_ar : h.book_en} · #${h.reference || h.number}`));
          const body = el('span', ar() ? 'quran' : '', ar() ? h.arabic : (h.text || h.arabic));
          body.dir = ar() ? 'rtl' : 'auto';
          card.append(body);
          card.addEventListener('click', () => { view = { kind: 'chapter', id: h.book, chapter: h.chapter, focus: h.number }; draw(); });
          return card;
        }));
      };
      input.addEventListener('input', () => { clearTimeout(searchTimer); searchTimer = setTimeout(run, 260); });
      root().replaceChildren(head(tr('بحث', 'Search'), null, () => { view = { kind: 'library' }; draw(); }), input, status, results);
      input.focus({ preventScroll: true });
      if (term) run();
    }

    return { show: () => draw(), openBook: async (id, chapterId, number) => { view = { kind: 'chapter', id, chapter: chapterId, focus: number }; await draw(); }, refresh: () => { if (books && current === 'hadith') draw(); } };
  })(),

  // ------------------------------------------------------------------ Saved
  saved: (() => {
    let tab = 'quran';
    const removeButton = (click) => { const b = el('button', 'save on'); b.type = 'button'; b.innerHTML = ICON('i-saved'); b.setAttribute('aria-label', tr('إزالة', 'Remove')); b.addEventListener('click', (e) => { e.stopPropagation(); click(); }); return b; };

    async function draw() {
      await Saved.load();
      const page = $('saved');
      const seg = el('div', 'segmented narrow');
      seg.append(button(tab === 'quran' ? 'on' : '', tr('القرآن', "Qur'an"), () => { tab = 'quran'; draw(); }), button(tab === 'other' ? 'on' : '', tr('الأذكار والأحاديث', 'Adhkar & Hadith'), () => { tab = 'other'; draw(); }));
      const list = el('div', 'cards');
      const section = (text) => list.append(el('div', 'a-section-label', text));
      const open = (item) => {
        if (item.type === 'ayah') { go('quran'); Pages.quran.open(item.s, item.a); }
        else if (item.type === 'hadith') { go('hadith'); Pages.hadith.openBook(item.book, item.chapter, item.n); }
        else { go('adhkar'); Pages.adhkar.openFolder(item.folder); }
      };
      const card = (item, source) => {
        const c = el('div', 'glass saved-card'); c.setAttribute('role', 'button'); c.tabIndex = 0;
        const body = el('div', 'saved-body');
        const text = el('span', 'quran saved-text', item.text); text.dir = 'rtl'; text.lang = 'ar';
        body.append(text, el('span', 'soft source', source));
        c.append(body, removeButton(async () => { await Saved.toggle(item); draw(); }));
        c.addEventListener('click', () => open(item));
        return c;
      };
      if (tab === 'quran') {
        const marks = (await Store.get('marks')) ?? [];
        const ayat = Saved.all().filter((i) => i.type === 'ayah');
        if (!marks.length && !ayat.length) list.append(el('div', 'empty soft', tr('لا علامات بعد. في المصحف، اضغط على أي آية أو على رمز العلامة في الأعلى.', 'No bookmarks yet. In the Mushaf, click any ayah or the bookmark at the top.')));
        if (marks.length) {
          section(tr('حيث توقفت', 'Where you stopped'));
          for (const m of marks) {
            const info = await Pages.quran.pageInfo(m.s, m.a);
            const r = el('div', 'glass saved-card'); r.setAttribute('role', 'button'); r.tabIndex = 0;
            const body = el('div', 'saved-body');
            body.append(el('b', 'saved-title', ar() ? `سورة ${info.name} · الآية ${m.a}` : `${info.en} · Ayah ${m.a}`), el('span', 'soft source', ar() ? `الصفحة ${info.page} · الجزء ${info.juz}` : `Page ${info.page} · Juz ${info.juz}`));
            r.append(body, removeButton(async () => { await Pages.quran.removeMark(m.s); draw(); }));
            r.addEventListener('click', () => open({ type: 'ayah', s: m.s, a: m.a }));
            list.append(r);
          }
        }
        if (ayat.length) {
          section(tr('الآيات', 'Ayat'));
          for (const item of ayat) { const info = await Pages.quran.pageInfo(item.s, item.a); list.append(card(item, ar() ? `سورة ${info.name} · الآية ${item.a}` : `${info.en} ${item.s}:${item.a}`)); }
        }
      } else {
        const dhikr = Saved.all().filter((i) => i.type === 'dhikr'), hadith = Saved.all().filter((i) => i.type === 'hadith');
        if (!dhikr.length && !hadith.length) list.append(el('div', 'empty soft', tr('لا محفوظات بعد. اضغط رمز العلامة على أي ذكر أو حديث.', 'Nothing saved yet. Click the bookmark on any dhikr or hadith.')));
        if (dhikr.length) { section(tr('الأذكار', 'Adhkar')); dhikr.forEach((i) => list.append(card(i, i.title))); }
        if (hadith.length) { section(tr('الأحاديث', 'Hadith')); hadith.forEach((i) => list.append(card(i, i.ref ? `${i.title} · #${i.ref}` : i.title))); }
      }
      const head = el('header', 'page-head'); head.append(el('h1', '', tr('المحفوظات', 'Saved')));
      page.replaceChildren(head, seg, list);
      page.classList.remove('enter'); void page.offsetWidth; page.classList.add('enter');
    }
    return { show: draw, refresh: () => { if (current === 'saved') draw(); } };
  })(),

  // ------------------------------------------------------------------ Calendar
  calendar: (() => {
    let year = null, month = null, hijriLead = null;
    const NAMES = { new_year: ['رأس السنة الهجرية', 'Islamic New Year'], ashura: ['يوم عاشوراء', 'Ashura'], ramadan: ['بداية رمضان', 'Start of Ramadan'], eid_fitr: ['عيد الفطر', 'Eid al-Fitr'], arafah: ['يوم عرفة', 'Day of Arafah'], eid_adha: ['عيد الأضحى', 'Eid al-Adha'] };
    const WEEK = { ar: ['سبت', 'أحد', 'اثنين', 'ثلاثاء', 'أربعاء', 'خميس', 'جمعة'], en: ['Sat', 'Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri'] };

    async function draw() {
      if (hijriLead === null) hijriLead = (await Store.get('calendarHijri')) === true;
      const t = snap.today;
      if (year === null) { year = t.hijri_year; month = t.hijri_month; }
      const data = await invoke('hijri_month', { year, month });
      if (!data) return;
      year = data.year; month = data.month;
      const occasions = await invoke('occasions');
      const gregYear = `${MONTHS[lang()][t.month - 1]} ${t.year}`;
      const hijriLong = `${t.hijri_day} ${HIJRI[lang()][t.hijri_month - 1]} ${t.hijri_year}`;
      const hijriMonth = `${HIJRI[lang()][t.hijri_month - 1]} ${t.hijri_year}`;
      const gregLong = `${t.day} ${gregYear}`;

      const head = el('header', 'page-head row-head');
      const box = el('div', ''); box.append(el('h1', '', tr('التقويم', 'Calendar')), el('span', 'soft', tr('أم القرى · قد يختلف يوماً', 'Umm al-Qura · ±1 day')));
      const sw = el('div', 'segmented cal-switch');
      sw.append(button(hijriLead ? '' : 'on', tr('ميلادي', 'Greg.'), () => { hijriLead = false; Store.set('calendarHijri', false); draw(); }), button(hijriLead ? 'on' : '', tr('هجري', 'Hijri'), () => { hijriLead = true; Store.set('calendarHijri', true); draw(); }));
      head.append(box, sw);

      const today = el('section', 'glass cal-today');
      const tl = el('div', 'cal-today-text');
      tl.append(el('b', '', WEEKDAYS[lang()][t.weekday - 1]), el('span', '', hijriLead ? hijriMonth : gregYear), el('span', 'soft', hijriLead ? gregLong : hijriLong));
      today.append(el('span', 'cal-big', String(hijriLead ? t.hijri_day : t.day)), tl);

      const coming = el('section', 'glass cal-coming');
      const row = (title, foot, big, unit) => { const r = el('div', 'ramadan-row'); const left = el('div', ''); left.append(el('b', '', title), el('span', 'soft', foot)); const right = el('div', 'ramadan-num'); right.append(el('b', '', big), el('span', 'soft', unit)); r.append(left, right); return r; };
      const eid = occasions.find((o) => o.key === 'eid_fitr');
      if (t.hijri_month === 9) coming.append(row(tr('أنت في شهر رمضان', 'You are in Ramadan'), `${tr('باقي للعيد ', 'Eid in ')}${eid?.days_left ?? ''}${tr(' يوم', ' days')}`, String(t.hijri_day), tr('من رمضان', 'of Ramadan')));
      else { const r = occasions.find((o) => o.key === 'ramadan'); coming.append(row(tr('باقي لرمضان', 'Until Ramadan'), `${WEEKDAYS[lang()][r.weekday - 1]} ${r.day} ${MONTHS[lang()][r.month - 1]} ${r.year}`, String(r.days_left), tr('يوم', 'days'))); }
      for (const o of occasions.filter((x) => x.key !== 'ramadan' && !(t.hijri_month === 9 && x.key === 'eid_fitr')).slice(0, 2)) {
        const r = el('div', 'occasion'); r.append(el('b', '', NAMES[o.key][ar() ? 0 : 1]), el('span', 'soft', o.days_left === 0 ? tr('اليوم', 'Today') : `${tr('بعد ', 'In ')}${o.days_left}${tr(' يوم', ' days')}`));
        coming.append(r);
      }

      const grid = el('section', 'glass cal');
      const top = el('div', 'day-head');
      const prev = button('arrow', '', () => { month -= 1; draw(); }); prev.innerHTML = '<svg class="icon arrow-start"><use href="#i-back"/></svg>'; prev.setAttribute('aria-label', tr('الشهر السابق', 'Previous month'));
      const next = button('arrow', '', () => { month += 1; draw(); }); next.innerHTML = '<svg class="icon arrow-end"><use href="#i-back"/></svg>'; next.setAttribute('aria-label', tr('الشهر التالي', 'Next month'));
      const months = [...new Set(data.days.map((d) => d.month))];
      const range = `${MONTHS[lang()][months[0] - 1]}${months[1] ? ` – ${MONTHS[lang()][months[months.length - 1] - 1]}` : ''}`;
      const titleBox = el('div', 'cal-title'); titleBox.append(el('b', '', `${HIJRI[lang()][month - 1]} ${year}`), el('span', 'soft', range));
      top.append(prev, titleBox, next);
      const cells = el('div', 'cal-grid');
      WEEK[lang()].forEach((d, i) => cells.append(el('div', `cal-week${i === 6 ? ' friday-col' : ' soft'}`, d)));
      for (let i = 0; i < data.lead; i++) cells.append(el('div'));
      for (const d of data.days) {
        const c = el('div', `cal-day${d.today ? ' today' : ''}`);
        c.append(el('span', 'h', String(d.hijri)), el('span', 'g soft', String(d.day)));
        cells.append(c);
      }
      grid.append(top, cells);

      const side = el('aside', 'cal-side'); side.append(today, coming);
      const layout = el('div', 'calendar-layout'); layout.append(side, grid);
      const page = $('calendar');
      page.replaceChildren(head, layout);
      page.classList.remove('enter'); void page.offsetWidth; page.classList.add('enter');
    }
    return { show: draw, refresh: () => { if (current === 'calendar') draw(); } };
  })(),
};
