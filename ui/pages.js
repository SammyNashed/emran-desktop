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
    // While a repeat is on, say so plainly, as the phone does, so a jump back never looks like a glitch.
    const rp = $('player-repeat');
    rp.innerHTML = ICON(state.repeat === 1 ? 'i-repeat-one' : 'i-repeat');
    rp.classList.toggle('on', state.repeat > 0);
    rp.title = tr('التكرار', 'Repeat');
    $('player-queue').title = tr('قائمة التلاوة', 'Queue');
    if (state.repeat === 2 || (state.repeat === 1 && state.whole)) $('player-sub').textContent += tr(' · تُكرَّر السورة كلها', ' · The whole surah repeats');
    else if (state.repeat === 1) $('player-sub').textContent += state.ayah === 0 ? tr(' · تُكرَّر البسملة', ' · The Bismillah repeats') : tr(` · تُكرَّر الآية ${state.ayah}`, ` · Ayah ${state.ayah} repeats`);
  }
  listen('recite', (e) => { state = e.payload; emit(); if (dialogUpdate && document.querySelector('#dialog .queue-row')) dialogUpdate(); });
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
    repeatDialog() {
      showDialog((d) => {
        d.append(el('h3', '', tr('التكرار', 'Repeat')));
        const l = el('div', 'list');
        [[0, tr('بلا تكرار', 'Off'), tr('تمضي التلاوة إلى آخرها', 'Plays straight through')],
         [1, tr('تكرار الآية', 'Repeat the ayah'), tr('تُعاد الآية نفسها، للحفظ', 'The same ayah again and again, for memorising')],
         [2, tr('تكرار السورة', 'Repeat the surah'), tr('تُعاد السورة من أولها حين تنتهي', 'The surah starts over when it ends')]].forEach(([mode, title, sub]) => {
          const on = (state?.repeat ?? 0) === mode;
          const r = el('button', 'choice tafsir-row' + (on ? ' selected' : '')); r.type = 'button';
          const t = el('span', 'tafsir-name'); t.append(el('span', '', title), el('small', 'soft', sub)); r.append(t);
          if (on) r.insertAdjacentHTML('beforeend', ICON('i-check'));
          r.addEventListener('click', () => { invoke('recite_repeat', { mode }); closeDialog(); });
          l.append(r);
        });
        const foot = el('div', 'footer'); foot.append(button('action', tr('إغلاق', 'Close'), closeDialog));
        d.append(l, foot);
      });
    },
    queueDialog() {
      showDialog(async (d) => {
        const st = state; if (!st) { closeDialog(); return; }
        const all = await reciters(true), r = all.find((x) => x.id === st.reciter);
        const queue = st.queue ?? [];
        const choices = (r?.installed ?? []).filter((s) => !queue.includes(s));
        const nm = (s) => Pages.quran.surahName(s);
        d.replaceChildren(el('h3', '', tr('قائمة التلاوة', 'Queue')));
        const l = el('div', 'list');
        for (const s of queue) {
          const cur = s === st.surah;
          const row = el('div', 'choice tafsir-row queue-row' + (cur ? ' selected' : ''));
          const n = el('span', 'queue-n'); if (cur) n.innerHTML = ICON('i-play'); else n.textContent = String(s);
          row.append(n, el('span', 'tafsir-name', ar() ? `سورة ${nm(s)}` : nm(s)));
          if (queue.length > 1) { const x = button('icon-button', '', (ev) => { ev.stopPropagation(); invoke('recite_remove', { surah: s }); }); x.innerHTML = ICON('i-x'); x.title = tr('إزالة', 'Remove'); row.append(x); }
          row.addEventListener('click', () => invoke('recite_jump', { surah: s }));
          l.append(row);
        }
        if (choices.length) {
          l.append(el('div', 'soft small tafsir-more', tr('أضف من سورك المنزّلة', 'Add from your downloads')));
          for (const s of choices) {
            const row = el('button', 'choice tafsir-row queue-row'); row.type = 'button';
            const n = el('span', 'queue-n'); n.innerHTML = ICON('i-add');
            row.append(n, el('span', 'tafsir-name', ar() ? `سورة ${nm(s)}` : nm(s)));
            row.addEventListener('click', () => invoke('recite_enqueue', { reciter: st.reciter, surah: s }));
            l.append(row);
          }
        } else {
          l.append(el('p', 'soft small', tr('لإضافة سور أخرى نزّلها أولًا من زر «استماع» في المصحف.', 'To add more surahs, download them first from Listen in the reader.')));
        }
        const foot = el('div', 'footer'); foot.append(button('action', tr('إغلاق', 'Close'), closeDialog));
        d.append(l, foot);
      });
    },
  };
})();

// Tafsir editions, like the phone's TafsirLibrary: Al-Mukhtasar is built in (data/ayah), the others are
// downloaded on request or added from a .emtafsir file. The choice is remembered per app language.
const Tafsir = (() => {
  const BUILT = [
    { id: 'mukhtasar-ar', lang: 'ar', ar: 'المختصر في تفسير القرآن الكريم', en: 'Al-Mukhtasar', bytes: 0, builtIn: true },
    { id: 'mukhtasar-en', lang: 'en', ar: 'المختصر (إنجليزي)', en: 'Al-Mukhtasar (English)', bytes: 0, builtIn: true },
  ];
  let list = null, busy = null, progress = null;
  listen('tafsir-progress', (e) => { progress = e.payload; if (dialogUpdate) dialogUpdate(); });
  const name = (e) => (ar() ? e.ar : e.en);
  const mb = (b) => `${(b / 1e6).toFixed(1)} ${tr('ميغابايت', 'MB')}`;
  async function refresh() { list = await invoke('tafsir_list'); return list; }
  async function editions() {
    const l = list ?? (await refresh());
    const all = BUILT.concat(l.installed.map((e) => ({ ...e, builtIn: false })));
    return all.filter((e) => e.lang === lang()).concat(all.filter((e) => e.lang !== lang()));
  }
  async function selected() {
    const want = await Store.get(`tafsir_${lang()}`);
    const all = await editions();
    return all.find((e) => e.id === want) ?? all.find((e) => e.id === `mukhtasar-${lang()}`);
  }
  // { text, group } for the chosen edition, or null. `info` is the built-in data/ayah file for that surah.
  async function text(info, s, a) {
    const e = await selected();
    if (e.builtIn) {
      const t = (e.id === 'mukhtasar-ar' ? info.ar : info.en)?.[a - 1];
      const g = info.g?.[a] ?? info.g?.[String(a)];
      return t ? { text: t, group: g ? [g[0], g[1]] : null, edition: e } : null;
    }
    const r = await invoke('tafsir_get', { id: e.id, surah: s, ayah: a });
    return r ? { text: r.text, group: r.group, edition: e } : null;
  }
  function source(e) {
    if (e.id === 'mukhtasar-ar') return 'المختصر في تفسير القرآن الكريم، مركز تفسير للدراسات القرآنية';
    if (e.id === 'mukhtasar-en') return 'Al-Mukhtasar in Interpreting the Noble Quran (Tafsir Center for Quranic Studies), via QuranEnc.com';
    return name(e);
  }
  // "Tafsir: Al-Mukhtasar ▾" — opens the list; onChange re-draws whoever shows the text.
  function chip(current, onChange) {
    const b = button('tafsir-chip', '', () => pick(onChange));
    b.append(el('span', '', `${tr('التفسير: ', 'Tafsir: ')}${name(current)}`));
    b.insertAdjacentHTML('beforeend', '<svg class="icon down"><use href="#i-chevron"/></svg>');
    return b;
  }
  function pick(onChange) {
    let confirm = null, error = null;
    const file = document.createElement('input');
    file.type = 'file'; file.accept = '.emtafsir,.zip';
    file.addEventListener('change', async () => {
      const f = file.files?.[0]; if (!f) return;
      busy = 'import'; error = null; dialogUpdate?.();
      try {
        const data = Array.from(new Uint8Array(await f.arrayBuffer()));
        const added = await invoke('tafsir_import', { data });
        await refresh(); await Store.set(`tafsir_${added.lang}`, added.id); onChange();
      } catch (_) { error = tr('هذا الملف ليس تفسيرًا صالحًا', 'That file is not a valid tafsir pack'); }
      busy = null; dialogUpdate?.();
    });
    showDialog(async (d) => {
      if (confirm) {
        d.append(el('h3', '', tr(`حذف ${confirm.ar}؟`, `Delete ${confirm.en}?`)),
          el('div', 'soft', tr(`يُحرَّر ${(confirm.bytes / 1e6).toFixed(1)} ميغابايت. يمكنك تنزيله مجددًا في أي وقت.`, `Frees ${(confirm.bytes / 1e6).toFixed(1)} MB. You can download it again any time.`)));
        const foot = el('div', 'footer');
        foot.append(button('action primary', tr('احذف', 'Delete'), async () => { await invoke('tafsir_delete', { id: confirm.id }); confirm = null; await refresh(); onChange(); dialogUpdate?.(); }),
          button('action', tr('إلغاء', 'Cancel'), () => { confirm = null; dialogUpdate?.(); }));
        d.append(foot); return;
      }
      const all = await editions(), cur = await selected();
      d.replaceChildren();
      d.append(el('h3', '', tr('اختر التفسير', 'Choose a tafsir')));
      const l = el('div', 'list');
      for (const e of all) {
        const r = el('div', 'choice tafsir-row' + (e.id === cur.id ? ' selected' : ''));
        const t = el('span', 'tafsir-name'); t.append(el('span', '', name(e)), el('small', 'soft', (e.lang === 'ar' ? tr('عربي', 'Arabic') : tr('إنجليزي', 'English')) + (!e.builtIn && e.bytes ? ` · ${mb(e.bytes)}` : '')));
        r.append(t);
        if (e.id === cur.id) r.insertAdjacentHTML('beforeend', ICON('i-check'));
        if (!e.builtIn) { const del = button('icon-button', '', (ev) => { ev.stopPropagation(); confirm = e; dialogUpdate?.(); }); del.innerHTML = ICON('i-trash'); del.title = tr('حذف', 'Delete'); r.append(del); }
        r.addEventListener('click', async () => { await Store.set(`tafsir_${lang()}`, e.id); closeDialog(); onChange(); });
        l.append(r);
      }
      const more = (list ?? (await refresh())).packs;
      if (more.length) {
        l.append(el('div', 'soft small tafsir-more', tr('تفاسير للتنزيل', 'More tafsirs to download')));
        for (const p of more) {
          const r = el('button', 'choice tafsir-row download'); r.type = 'button';
          const t = el('span', 'tafsir-name'); t.append(el('span', '', name(p)), el('small', 'soft', mb(p.bytes)));
          const going = busy === p.id;
          r.append(t, el('b', 'accent', going ? `${Math.round(((progress?.id === p.id ? progress.done : 0) / p.bytes) * 100)}%` : tr('تنزيل', 'Download')));
          r.disabled = !!busy;
          r.addEventListener('click', async () => {
            busy = p.id; progress = null; error = null; dialogUpdate?.();
            try { await invoke('tafsir_download', { id: p.id }); await refresh(); await Store.set(`tafsir_${lang()}`, p.id); onChange(); }
            catch (_) { error = tr('تعذّر التنزيل. تحقّق من الاتصال وحاول مجددًا.', 'Couldn’t download. Check your connection and try again.'); }
            busy = null; dialogUpdate?.();
          });
          l.append(r);
        }
      }
      d.append(l);
      if (error) d.append(el('div', 'tafsir-error', error));
      const add = button('action', busy === 'import' ? tr('جارٍ الإضافة…', 'Adding…') : tr('إضافة تفسير من ملف', 'Add a tafsir from a file'), () => file.click());
      add.disabled = !!busy;
      const foot = el('div', 'footer'); foot.append(add, button('action', tr('إغلاق', 'Close'), closeDialog));
      d.append(foot);
    });
  }
  return { text, chip, source };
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

    // ---- The Qur'an home, as on the phone: the surah you stopped in stands over the valley, then the ways in, then every
    // surah on the ground. Scrolling down tilts the camera until only a strip of hills is left.
    const scene = () => { const p = root().querySelector('.q-page'); return p && (p.scrollTop > 90 || term.trim()) ? 'inner' : 'quran'; };
    const ayahs = (n) => (!ar() ? `${n} ayahs` : n % 100 >= 3 && n % 100 <= 10 ? `${n} آيات` : `${n} آية`);
    async function home() {
      await load();
      built = true;
      const page0 = el('div', 'q-page');
      const target = last && data[last.s - 1] ? last : { s: 1, a: 1 };
      const c = data[target.s - 1];
      const read = last ? pageOf(last.s, last.a) : 0;

      const hero = el('section', 'q-hero');
      const start = button('primary-pill', last ? tr('تابع القراءة', 'Continue reading') : tr('ابدأ القراءة', 'Start reading'), () => open(target.s, target.a));
      hero.append(el('h1', '', surahName(c)), el('p', '', last ? tr(`الصفحة ${read} من 604`, `Page ${read} of 604`) : meta(c)), start);

      const ways = el('div', 'q-ways');
      const way = (icon, label, act) => { const b = el('button', 'way'); b.type = 'button'; b.innerHTML = ICON(icon); b.append(el('span', '', label)); b.addEventListener('click', act); ways.append(b); };
      way('i-headphones', tr('استمع', 'Listen'), async () => { await open(target.s, target.a); showListen(); });
      way('i-wave', tr('القرّاء', 'Reciters'), () => reciterDialog());
      way('i-saved-line', tr('المحفوظات', 'Saved'), () => go('saved'));
      way('i-flower', tr('الختمة', 'Khatmah'), () => Pages.khatmah.open());
      const extra = el('div', 'q-extra');
      if (read) {
        // My khatmah as 30 small segments, one per juz, filled as far as the muṣḥaf has been read.
        const k = el('button', 'q-khatmah'); k.type = 'button';
        const bar = el('span', 'q-juz');
        for (let j = 0; j < 30; j++) { const from = pageOf(...JUZ[j]), to = j < 29 ? pageOf(...JUZ[j + 1]) : 605; const f = el('i'); f.style.setProperty('--f', Math.max(0, Math.min(1, (read - from + 1) / (to - from)))); bar.append(f); }
        k.append(bar, el('span', 'soft', tr(`ختمتي: ${read} من 604 صفحة`, `My khatmah: ${read} of 604 pages`)));
        k.addEventListener('click', () => Pages.khatmah.open('mine'));
        extra.append(k);
      }
      if (marks.length) {
        const chips = el('div', 'chips');
        for (const m of marks) { const ch = data[m.s - 1]; const b = el('button', 'mark-chip'); b.type = 'button'; b.innerHTML = ICON('i-saved'); b.append(el('span', '', ar() ? `${ch.name} ${m.a}` : `${ch.transliteration} ${m.s}:${m.a}`)); b.addEventListener('click', () => open(m.s, m.a)); chips.append(b); }
        extra.append(chips);
      }

      const field = el('label', 'q-field'); field.innerHTML = ICON('i-search');
      const search = document.createElement('input');
      search.type = 'text'; search.placeholder = tr('سورة، أو آية، أو 2:255', 'Surah, ayah or 2:255'); search.value = term;
      const clear = button('icon-button', '', (e) => { e.preventDefault(); search.value = ''; search.dispatchEvent(new Event('input')); search.focus(); }); clear.innerHTML = ICON('i-x'); clear.setAttribute('aria-label', tr('مسح', 'Clear'));
      field.append(search, clear);

      const by = el('div', 'q-by');
      const kinds = [['surah', tr('السور', 'Surahs')], ['juz', tr('الأجزاء', 'Juz')]].map(([id, label]) => { const b = button('', label, () => { tab = id; fill(); }); b.dataset.id = id; by.append(b); return b; });
      const list = el('div', 'q-grid');

      const hit = (s, a) => { const b = el('button', 'q-hit'); b.type = 'button'; const t = el('span', 'quran', data[s - 1].verses[a - 1].text); t.dir = 'rtl'; b.append(t, el('span', 'soft', ar() ? `${data[s - 1].name} ${a}` : `${data[s - 1].transliteration} ${s}:${a}`)); b.addEventListener('click', () => open(s, a)); return b; };
      const row = (n, name, fact, click, arabic) => { const b = el('button', 'line'); b.type = 'button'; b.append(el('span', 'line-n', String(n)), el('span', `line-name${arabic ? ' quran' : ''}`, name), el('span', 'soft', fact)); b.addEventListener('click', click); return b; };
      function fill() {
        const q = search.value.trim();
        const searching = !!q;
        for (const part of [hero, ways, extra, by]) part.hidden = searching;
        clear.hidden = !searching;
        for (const b of kinds) b.classList.toggle('on', b.dataset.id === tab);
        list.replaceChildren();
        if (current === 'quran') EmranSky.look(scene());
        const surahRow = (ch) => row(ch.id, surahName(ch), ayahs(ch.total_verses), () => open(ch.id, 1), ar());
        if (!searching) {
          if (tab === 'juz') JUZ.forEach(([s, a], i) => { const ch = data[s - 1]; list.append(row(i + 1, `${tr('الجزء', 'Juz')} ${i + 1}`, ar() ? `${ch.name} ${a}` : `${ch.transliteration} ${s}:${a}`, () => open(s, a))); });
          else data.forEach((ch) => list.append(surahRow(ch)));
          return;
        }
        const ref = q.match(/^(\d{1,3})\s*[:：/.\s]\s*(\d{1,3})$/);
        if (ref && data[+ref[1] - 1]?.verses[+ref[2] - 1]) { list.append(hit(+ref[1], +ref[2])); return; }
        const f = fold(q), plain = q.toLowerCase().replace(/-/g, ' '), hits = [];
        if (f.length >= 2 && /[\u0600-\u06ff]/.test(f)) for (const ch of data) { for (const v of ch.verses) if (hits.length < 80 && fold(v.text).includes(f)) hits.push([ch.id, v.id]); }
        const named = data.filter((ch) => String(ch.id) === q || fold(ch.name).includes(f) || ch.transliteration.toLowerCase().replace(/-/g, ' ').includes(plain));
        named.slice(0, hits.length ? 6 : 114).forEach((ch) => list.append(surahRow(ch)));
        hits.forEach(([s, a]) => list.append(hit(s, a)));
        if (!named.length && !hits.length) list.append(el('div', 'empty soft', tr('لا توجد سورة ولا آية بهذه الكلمات.', 'No surah or ayah has these words. Try typing them in Arabic.')));
      }
      search.addEventListener('input', () => { term = search.value; fill(); page0.scrollTop = 0; });
      page0.addEventListener('scroll', () => { if (current === 'quran') EmranSky.look(scene()); }, { passive: true });
      page0.append(hero, ways, extra, field, by, list);
      root().replaceChildren(page0);
      fill();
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
      const back = el('button', 'm-tool'); back.type = 'button'; back.innerHTML = '<svg class="icon back-arrow"><use href="#i-arrow"/></svg>'; back.setAttribute('aria-label', tr('رجوع', 'Back')); back.addEventListener('click', () => { closePanel(); document.body.classList.remove('reading'); home(); });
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
      const t = await Tafsir.text(info, s, a);
      const box = el('div', 'tafsir-box');
      box.append(el('h4', '', tr('التفسير', 'Explanation')));
      const redraw = () => { if (panel && panel.s === s && panel.a === a) showAyah(s, a); };
      const current = t?.edition ?? (await Tafsir.text({ ar: [''], en: [''] }, s, a))?.edition;
      if (t) {
        box.append(Tafsir.chip(t.edition, redraw));
        if (t.group && t.group[0] !== t.group[1]) box.append(el('div', 'soft small', ar() ? `تفسير الآيات ${t.group[0]}–${t.group[1]} معًا` : `Explains ayat ${t.group[0]}–${t.group[1]} together`));
        box.append(el('p', '', t.text), el('div', 'soft small tafsir-source', Tafsir.source(t.edition)));
      } else {
        box.append(Tafsir.chip(current ?? { ar: 'المختصر', en: 'Al-Mukhtasar' }, redraw), el('p', 'soft', tr('لا يوجد تفسير لهذه الآية في هذا التفسير.', 'This tafsir has nothing for this ayah.')));
      }
      body.append(box);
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

    return { scene, surahName: (n) => (data ? (ar() ? data[n - 1].name : data[n - 1].transliteration) : String(n)), show: () => { if (!built) home(); else if (!root().querySelector('.m-book')) home(); else document.body.classList.add('reading'); }, open, pageInfo: async (s, a) => { await load(); const p = pageOf(s, a); return { page: p, juz: juzOf(s, a), name: data[s - 1].name, en: data[s - 1].transliteration }; }, removeMark: async (s) => { await load(); marks = marks.filter((m) => m.s !== s); await Store.set('marks', marks); }, refresh: () => { if (built) { if (root().querySelector('.m-book')) { reader(); drawBook(); } else home(); } } };
  })(),

  // ------------------------------------------------------------------ Adhkar
  adhkar: (() => {
    let data = null, view = { kind: 'grid' };
    const root = () => $('adhkar');
    const t = (x) => (ar() ? x.titleAr : x.titleEn);
    const countLabel = (n) => (!ar() ? `${n} adhkar` : n === 1 ? 'ذكر واحد' : n === 2 ? 'ذكران' : n <= 10 ? `${n} أذكار` : `${n} ذكرًا`);
    const chapters = (n) => (!ar() ? (n === 1 ? '1 chapter' : `${n} chapters`) : n === 1 ? 'باب واحد' : n === 2 ? 'بابان' : n % 100 >= 3 && n % 100 <= 10 ? `${n} أبواب` : `${n} بابًا`);
    const iconFor = (name) => ({ WbSunny: 'i-sun', Brightness5: 'i-sun', NightsStay: 'i-moon', Bedtime: 'i-moon', Mosque: 'i-mosque', Praying: 'i-praying', Home: 'i-home', Shield: 'i-shield', Favorite: 'i-heart', Cloud: 'i-cloud', Restaurant: 'i-food', Groups: 'i-group', Flight: 'i-plane' }[name] ?? 'i-book');

    async function load() {
      if (data) return;
      data = await json('data/adhkar.json');
      await Saved.load();
    }

    function head(title, sub, back) {
      const h = el('header', 'page-head row-head');
      if (back) { const b = el('button', 'm-tool glassy'); b.type = 'button'; b.innerHTML = '<svg class="icon back-arrow"><use href="#i-arrow"/></svg>'; b.addEventListener('click', back); h.append(b); }
      const box = el('div', ''); box.append(el('h1', '', title)); if (sub) box.append(el('span', 'soft', sub));
      h.append(box);
      return h;
    }

    // A folder as one line on the ground: its icon, its name, how many it holds.
    function tile(icon, title, sub, click) {
      const b = el('button', 'line'); b.type = 'button';
      b.innerHTML = ICON(icon);
      b.append(el('span', 'line-name', title), el('span', 'soft', sub));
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
        label.append(el('div', 'group-label', tr('حصن المسلم', 'Hisn al-Muslim')), el('span', 'soft', ar() ? `${hisn.length} بابًا في ${data.categories.length} أقسام.` : `${hisn.length} chapters in ${data.categories.length} themes.`));
        grid.append(label);
        data.categories.forEach((c) => grid.append(tile(iconFor(c.icon), t(c), chapters(hisn.filter((f) => f.category === c.id).length), () => { view = { kind: 'category', id: c.id }; draw(); })));
        r.append(head(tr('الأذكار', 'Adhkar')), grid);
      } else if (view.kind === 'category') {
        const c = data.categories.find((x) => x.id === view.id);
        const grid = el('div', 'a-grid');
        data.folders.filter((f) => f.category === c.id).forEach((f) => grid.append(tile(iconFor(c.icon), t(f), countLabel(f.items.length), () => openFolder(f.id))));
        r.append(head(t(c), chapters(data.folders.filter((f) => f.category === c.id).length), () => { view = { kind: 'grid' }; draw(); }), grid);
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
    const FRIDAY = ['ٱللَّٰهُمَّ صَلِّ عَلَىٰ سَيِّدِنَا مُحَمَّدٍ', 'Salawat upon the Prophet ﷺ', '#66BB6A'];
    const BEADS = 33, TARGET = 33, FRIDAY_TARGET = 1000;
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
      const c = $('t-count'); c.classList.remove('bump'); void c.offsetWidth; c.classList.add('bump');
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

    // This round of 33 as a string of beads: the counted ones lit, the last one a little larger as it lands.
    function drawBeads() {
      const canvas = $('beads');
      if (!canvas) return;
      const ratio = window.devicePixelRatio || 1, W = canvas.clientWidth, H = canvas.clientHeight;
      if (canvas.width !== Math.round(W * ratio) || canvas.height !== Math.round(H * ratio)) { canvas.width = Math.round(W * ratio); canvas.height = Math.round(H * ratio); }
      const g = canvas.getContext('2d'), n = now(), step = W / BEADS, r = Math.min(step * 0.3, H * 0.15);
      const on = n.count > 0 && n.count % BEADS === 0 ? BEADS : n.count % BEADS;
      g.setTransform(ratio, 0, 0, ratio, 0, 0); g.clearRect(0, 0, W, H);
      const lamp = getComputedStyle(document.documentElement).getPropertyValue('--lamp').trim();
      for (let i = 0; i < BEADS; i++) {
        const x = (i + 0.5) * step;
        g.fillStyle = i < on ? lamp : 'rgb(255 255 255 / .22)';
        g.beginPath(); g.arc(ar() ? W - x : x, H / 2, r * (i === on - 1 ? 1 + 0.8 * pop : 1), 0, 7); g.fill();
      }
    }

    const wordsIn = (e, text) => { e.textContent = text; e.classList.toggle('quran', /[\u0600-\u06ff]/.test(text)); };
    function paint() {
      if (!$('t-count')) return;
      const n = now();
      wordsIn($('t-name-text'), ar() ? n.arabic : (n.latin || n.arabic));
      $('t-count').textContent = String(n.count);
      $('t-count').classList.toggle('long', n.count > 999);
      $('t-of').textContent = n.count >= n.target ? tr(`أتممت ${n.target}`, `${n.target} done`) : tr(`من ${n.target}`, `of ${n.target}`);
      $('t-round').textContent = tr(`الجولة ${Math.floor(n.count / BEADS) + 1}`, `Round ${Math.floor(n.count / BEADS) + 1}`);
      $('t-sound').querySelector('use').setAttribute('href', s.muted ? '#i-sound-off' : '#i-sound');
      $('t-sound-label').textContent = s.muted ? tr('بلا صوت', 'Sound off') : tr('الصوت', 'Sound on');
      drawBeads();
    }

    // Your tasbeehs: the four classics, your own, and on Fridays the salawat.
    function listDialog() {
      showDialog((d) => {
        d.append(el('h3', '', tr('التسبيح', 'Tasbeeh')));
        const list = el('div', 'list');
        const row = (colour, label, count, target, active, pick) => {
          const b = el('button', `t-row${active ? ' on' : ''}`); b.type = 'button'; b.style.setProperty('--c', colour);
          const name = el('span', 't-row-name'); wordsIn(name, label); name.dir = 'auto';
          b.append(el('i'), name, el('span', 'soft', `⁦${count} / ${target}⁩`));
          b.addEventListener('click', () => { pick(); persist(); closeDialog(); paint(); });
          list.append(b);
        };
        if (isFriday()) row(FRIDAY[2], tr('الصلاة على النبي ﷺ', 'Friday: salawat upon the Prophet ﷺ'), s.friday, FRIDAY_TARGET, s.selected === 999, () => { s.selected = 999; });
        PRESETS.forEach((p, i) => row(p[2], ar() ? p[0] : p[1], s.presets[i], TARGET, s.selected === 0 && s.phrase === i, () => { s.selected = 0; s.phrase = i; }));
        s.custom.forEach((c, i) => row(c.colour, ar() ? c.arabic || c.latin : c.latin || c.arabic, c.count, c.target, s.selected === i + 1, () => { s.selected = i + 1; }));
        const add = el('button', 't-row'); add.type = 'button'; add.innerHTML = ICON('i-add'); add.append(el('span', 't-row-name', tr('ذكر جديد', 'New tasbeeh')));
        add.addEventListener('click', () => { closeDialog(); addDialog(); });
        list.append(add);
        const foot = el('div', 'footer'); foot.append(button('action', tr('إغلاق', 'Close'), closeDialog));
        d.append(list, foot);
      });
    }

    function addDialog() {
      let colour = COLOURS[4];
      showDialog((d) => {
        d.append(el('h3', '', tr('ذكر جديد', 'New tasbeeh')));
        const field = (ph) => { const i = document.createElement('input'); i.type = 'text'; i.placeholder = ph; return i; };
        const arabic = field(tr('نص الذكر', 'The dhikr')), latin = field(tr('الترجمة (اختياري)', 'Translation (optional)')), target = field(tr('عدد المرات', 'How many times')); target.dir = 'ltr'; target.value = '100'; target.inputMode = 'numeric';
        const pick = el('div', 'swatches');
        COLOURS.forEach((c) => { const b = el('button', `swatch-b${c === colour ? ' on' : ''}`); b.type = 'button'; b.style.background = c; b.addEventListener('click', () => { colour = c; pick.querySelectorAll('.swatch-b').forEach((x) => x.classList.remove('on')); b.classList.add('on'); }); pick.append(b); });
        const foot = el('div', 'footer');
        foot.append(button('action primary', tr('إنشاء', 'Create'), () => {
          if (!arabic.value.trim()) return;
          s.custom.push({ arabic: arabic.value.trim(), latin: latin.value.trim(), colour, target: Math.max(1, Number(target.value) || 33), count: 0 });
          s.selected = s.custom.length; persist(); closeDialog(); paint();
        }), button('action', tr('إلغاء', 'Cancel'), closeDialog));
        d.append(arabic, latin, target, el('div', 'soft', tr('اختر لوناً للعداد', 'Choose a colour')), pick, foot);
      });
    }

    async function build() {
      await load();
      const act = (id, icon) => `<button id="${id}" class="way" type="button"><svg class="icon"><use href="#${icon}"/></svg><span id="${id}-label"></span></button>`;
      $('tasbeeh').innerHTML = `<div class="t-page">
          <button id="t-name" class="t-name" type="button"><span id="t-name-text"></span><svg class="icon down"><use href="#i-chevron"/></svg></button>
          <div id="t-count" class="t-count" dir="ltr"></div><div id="t-of" class="t-of"></div>
          <div class="t-ground"><span id="t-round" class="soft"></span><canvas id="beads"></canvas><div class="q-ways">${act('t-sound', 'i-sound')}${act('t-reset', 'i-reset')}${act('t-next', 'i-skip-next')}</div></div>
        </div>`;
      // Click anywhere to count, as on the phone.
      $('tasbeeh').firstElementChild.addEventListener('click', (e) => { if (!e.target.closest('button')) tap(); });
      $('t-name').addEventListener('click', listDialog);
      $('t-reset').addEventListener('click', reset);
      $('t-sound').addEventListener('click', () => { s.muted = !s.muted; Click.muted = s.muted; persist(); paint(); });
      $('t-next').addEventListener('click', () => { const [idx, ph] = nextOne(); s.selected = idx; if (idx === 0) s.phrase = ph; persist(); paint(); });
      refresh();
    }

    function refresh() {
      if (!s || !$('t-count')) return;
      $('t-name').setAttribute('aria-label', tr('اختر ذكراً', 'Choose a dhikr'));
      $('t-reset-label').textContent = tr('من جديد', 'Reset');
      $('t-next-label').textContent = tr('التالي', 'Next');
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
    const back = (to) => { const b = el('button', 'm-tool glassy'); b.type = 'button'; b.innerHTML = '<svg class="icon back-arrow"><use href="#i-arrow"/></svg>'; b.setAttribute('aria-label', tr('رجوع', 'Back')); b.addEventListener('click', to); return b; };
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

    const PREFIX = 'Sahih selection from ';
    const grade = (h) => (h.grade === 'albani' ? tr('صحيح · الألباني', 'Sahih · Al-Albani') : '');
    const short = (b) => (ar() ? b.title_ar : b.title_en.replace(PREFIX, ''));
    function chip(icon, label, click) { const b = el('button', 'line'); b.type = 'button'; b.innerHTML = ICON(icon); b.append(el('span', 'line-name', label)); b.addEventListener('click', click); return b; }

    async function library() {
      const last = await Store.get('hadithLast');
      const lastBook = last && books.find((b) => b.id === last.book);
      const grid = el('div', 'h-grid');
      for (const b of books) {
        const card = el('button', 'line two'); card.type = 'button';
        const names = el('span', 'line-names');
        names.append(el('span', `line-name${ar() ? ' quran' : ''}`, short(b)), el('span', 'soft', !ar() && b.title_en.startsWith(PREFIX) ? `Sahih selection, ${count(b.hadiths)}` : count(b.hadiths)));
        card.append(names);
        card.addEventListener('click', () => { view = { kind: 'book', id: b.id }; draw(); });
        grid.append(card);
      }
      const chips = el('div', 'h-chips');
      chips.append(chip('i-search', tr('ابحث، أو اكتب رقم الحديث', 'Search, or type a hadith number'), () => { view = { kind: 'search' }; draw(); }));
      if (lastBook) chips.append(chip('i-play', `${tr('تابع القراءة · ', 'Continue · ')}${short(lastBook)}`, () => { view = { kind: 'chapter', id: last.book, chapter: last.chapter }; draw(); }));
      chips.append(chip('i-saved', tr('المحفوظات', 'Saved'), () => go('saved')));
      const note = el('p', 'soft h-note', tr('الأحاديث الصحيحة فقط: البخاري ومسلم، ومن السنن ما صحّحه الألباني ولم يضعّفه أحد من العلماء المذكورين في مصادرنا. بعض الأحاديث بلا رقم حتى نتأكد منه.', 'Sahih hadith only: Bukhari and Muslim, and from the Sunan what Al-Albani graded sahih and no scholar listed in our sources graded weak. Some hadith show no number until we can confirm it.'));
      const body = el('div', 'scroll'); body.append(chips, note, el('div', 'group-label', tr('جاهزة للقراءة', 'Ready to read')), grid);
      root().replaceChildren(head(tr('الأحاديث', 'Hadith')), body);
    }

    async function book() {
      const b = books.find((x) => x.id === view.id);
      const chapters = await invoke('hadith_chapters', { book: view.id });
      const grid = el('div', 'h-chapters');
      chapters.forEach((c, i) => {
        const r = el('button', 'line'); r.type = 'button';
        r.append(el('span', 'line-n', String(i + 1)), el('span', `line-name${ar() ? ' quran' : ''}`, t(c) || `${c.id}`), el('span', 'soft', String(c.count)));
        r.addEventListener('click', () => { view = { kind: 'chapter', id: view.id, chapter: c.id }; draw(); });
        grid.append(r);
      });
      root().replaceChildren(head(short(b), `${!ar() && b.title_en.startsWith(PREFIX) ? 'Sahih selection · ' : ''}${count(b.hadiths)}`, () => { view = { kind: 'library' }; draw(); }), grid);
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
        top.append(el('b', 'h-ref', h.reference ? `#${h.reference}` : ''), el('span', 'soft', grade(h)), saveButton({ id: `hadith:${b.id}:${c.id}:${h.number}`, type: 'hadith', book: b.id, chapter: c.id, n: h.number, ref: h.reference, title: t(b), text: h.arabic || h.text }));
        card.append(top);
        if (ar() || !h.text) { const a = el('p', 'quran h-arabic', h.arabic); a.dir = 'rtl'; a.lang = 'ar'; card.append(a); }
        if (!ar() && h.text) { if (h.narrator) card.append(el('p', 'soft h-narrator', h.narrator)); card.append(el('p', 'h-english', h.text)); }
        card.append(el('p', 'soft h-source', [short(b), h.reference, grade(h)].filter(Boolean).join(' · ')));
        cards.append(card);
      });
      root().replaceChildren(head(t(c), short(b), () => { view = { kind: 'book', id: view.id }; draw(); }), cards);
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
      const section = (text) => list.append(el('div', 'group-label', text));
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
  // ------------------------------------------------------------------ Khatmah (the phone's GroupKhatmahScreens)
  // A juz belongs to whoever took it first until they let it go (the Rust side enforces it; this only shows it).
  khatmah: (() => {
    const OPENING = ['الٓمٓ', 'سَيَقُولُ', 'تِلْكَ ٱلرُّسُلُ', 'لَن تَنَالُوا', 'وَٱلْمُحْصَنَـٰتُ', 'لَا يُحِبُّ ٱللَّهُ', 'وَإِذَا سَمِعُوا', 'وَلَوْ أَنَّنَا', 'قَالَ ٱلْمَلَأُ', 'وَٱعْلَمُوا', 'يَعْتَذِرُونَ', 'وَمَا مِن دَآبَّةٍ', 'وَمَآ أُبَرِّئُ', 'رُبَمَا', 'سُبْحَـٰنَ ٱلَّذِىٓ', 'قَالَ أَلَمْ', 'ٱقْتَرَبَ', 'قَدْ أَفْلَحَ', 'وَقَالَ ٱلَّذِينَ', 'أَمَّنْ خَلَقَ', 'ٱتْلُ مَآ أُوحِىَ', 'وَمَن يَقْنُتْ', 'وَمَا لِىَ', 'فَمَنْ أَظْلَمُ', 'إِلَيْهِ يُرَدُّ', 'حمٓ', 'قَالَ فَمَا خَطْبُكُم', 'قَدْ سَمِعَ ٱللَّهُ', 'تَبَـٰرَكَ ٱلَّذِى', 'عَمَّ'];
    let view = { kind: 'list' }, g = null, tab = 'juz', sel = 1, banner = null, bannerTimer = 0, syncTimer = 0, copied = false, statsMine = true;
    const root = () => $('khatmah');
    const mascot = (a, size, ring) => { const i = el('img', 'mascot' + (ring ? ' ring' : '')); i.src = `img/mascot/${((a % 12) + 12) % 12}.webp`; i.alt = ''; i.style.width = i.style.height = `calc(var(--u) * ${size})`; return i; };
    const members = (n) => (!ar() ? (n === 1 ? '1 member' : `${n} members`) : n === 1 ? 'عضو واحد' : n === 2 ? 'عضوان' : n <= 10 ? `${n} أعضاء` : `${n} عضواً`);
    const whenLabel = (at) => { const d = new Date(at); const t = new Date(); return d.toDateString() === t.toDateString() ? tr('اليوم', 'Today') : d.toLocaleDateString(ar() ? 'ar' : 'en', { day: 'numeric', month: 'short' }); };
    const holder = (j) => g.juz[j - 1];
    const memberOf = (id) => g.members.find((m) => m.id === id);
    const nameOf = (id) => memberOf(id)?.name ?? tr('عضو غادر المجموعة', 'a member who left');
    const active = () => g.members.filter((m) => m.active);
    const done = () => g.juz.filter((j) => j.state === 'Done').length;
    const reading = () => g.juz.filter((j) => j.state === 'Reading').length;

    function say(text) {
      banner = text; clearTimeout(bannerTimer);
      bannerTimer = setTimeout(() => { banner = null; root().querySelector('.k-banner')?.classList.remove('show'); }, 4200);
      const b = root().querySelector('.k-banner'); if (b) { b.textContent = text; b.classList.add('show'); }
    }

    function head(title, sub, actions) {
      const h = el('header', 'page-head row-head');
      const b = el('button', 'm-tool glassy'); b.type = 'button'; b.innerHTML = '<svg class="icon back-arrow"><use href="#i-arrow"/></svg>';
      b.addEventListener('click', () => { if (view.kind === 'group' && tab !== 'juz') { tab = 'juz'; draw(); } else back(); });
      const box = el('div', ''); box.append(el('h1', '', title)); if (sub) box.append(el('span', 'soft', sub));
      h.append(b, box); if (actions) h.append(actions);
      return h;
    }
    function back() { if (view.kind === 'list') go('quran'); else { view = { kind: 'list' }; stopSync(); draw(); } }

    // ---------------------------------------------------------------- list
    async function drawList() {
      const o = await invoke('khatmah_overview');
      const page = el('div', 'k-page');
      page.append(head(tr('الختمة', 'Khatmah'), tr('اختموا القرآن معًا، جزءًا جزءًا', "Read the Qur'an together, juz by juz")));
      const body = el('div', 'k-body');
      const mine = el('div', 'glass k-panel');
      mine.append(actionRow('i-book', tr('ختمتي', 'My khatmah'), '', () => { view = { kind: 'mine' }; draw(); }));
      body.append(mine);
      if (o.groups.length) {
        body.append(el('div', 'list-group', tr('مجموعاتك', 'Your groups')));
        const p = el('div', 'glass k-panel');
        o.groups.forEach((x) => p.append(actionRow('i-group', x.name, `${x.done}/30 · ${members(x.members)}`, () => openGroup(x.id))));
        body.append(p);
      } else {
        const intro = el('div', 'k-intro');
        const c = el('div', 'k-cluster'); [1, 6, 7].forEach((a) => c.append(mascot(a, 34)));
        intro.append(c, el('p', 'soft', tr('أنشئ مجموعة وأرسل الدعوة لأصدقائك، وليأخذ كلٌّ منكم جزءًا. ترون من يقرأ ماذا، ومتى يكتمل القرآن كله.', 'Make a group, send the invite to your friends, and take a juz each. You see who is reading what, and when the whole Qur’an is finished.')));
        body.append(intro);
      }
      const acts = el('div', 'glass k-panel');
      acts.append(actionRow('i-add', tr('إنشاء مجموعة', 'Create a group'), '', () => profileDialog(false, o)), actionRow('i-group-add', tr('الانضمام بكود', 'Join with a code'), '', () => profileDialog(true, o)));
      body.append(acts);
      page.append(body);
      root().replaceChildren(page);
    }
    function actionRow(icon, title, value, onClick) {
      const r = el('button', 'k-action'); r.type = 'button';
      r.innerHTML = ICON(icon); r.append(el('span', 'k-action-title', title));
      if (value) r.append(el('span', 'soft', value));
      r.addEventListener('click', onClick);
      return r;
    }

    function profileDialog(join, o) {
      let first = '', name = o.name ?? '', avatar = o.avatar ?? 1, error = null;
      showDialog((d) => {
        d.append(el('h3', '', join ? tr('الانضمام لمجموعة', 'Join a group') : tr('إنشاء مجموعة', 'Create a group')));
        const f1 = document.createElement('input'); f1.type = 'text'; f1.placeholder = join ? tr('كود الدعوة', 'Invite code') : tr('اسم المجموعة', 'Group name'); f1.value = first;
        f1.addEventListener('input', () => { first = f1.value; });
        const row1 = el('div', 'k-field'); row1.append(f1);
        if (join) { const p = button('icon-button', '', async () => { try { first = (await navigator.clipboard.readText()).trim(); f1.value = first; } catch (_) {} }); p.innerHTML = ICON('i-paste'); p.title = tr('لصق', 'Paste'); row1.append(p); }
        const f2 = document.createElement('input'); f2.type = 'text'; f2.placeholder = tr('اسمك', 'Your name'); f2.value = name; f2.addEventListener('input', () => { name = f2.value; });
        const pick = el('div', 'k-mascots');
        for (let i = 0; i < 12; i++) { const b = button('k-mascot' + (i === avatar ? ' on' : ''), '', () => { avatar = i; dialogUpdate(); }); b.append(mascot(i, 42)); pick.append(b); }
        d.append(row1, f2, el('div', 'soft small', tr('صورتك', 'Your avatar')), pick);
        if (error) d.append(el('div', 'tafsir-error', error));
        const foot = el('div', 'footer');
        foot.append(button('action primary', join ? tr('انضمام', 'Join') : tr('إنشاء', 'Create'), async () => {
          if (!first.trim()) { error = join ? tr('الصق كود الدعوة', 'Paste the invite code') : tr('اكتب اسمًا للمجموعة', 'Give the group a name'); dialogUpdate(); return; }
          if (!name.trim()) { error = tr('اكتب اسمك', 'Write your name'); dialogUpdate(); return; }
          try {
            const id = join ? await invoke('khatmah_join', { invite: first.trim(), myName: name.trim(), avatar }) : await invoke('khatmah_create', { name: first.trim(), myName: name.trim(), avatar });
            closeDialog(); openGroup(id);
          } catch (_) { error = tr('الكود غير صالح أو ناقص', 'That code is damaged or cut off'); dialogUpdate(); }
        }), button('action', tr('إلغاء', 'Cancel'), closeDialog));
        d.append(foot);
        setTimeout(() => (first ? f2 : f1).focus(), 0);
      });
    }

    // ---------------------------------------------------------------- one group
    async function openGroup(id) {
      view = { kind: 'group', id }; tab = 'juz'; copied = false;
      g = await invoke('khatmah_group', { id });
      if (!g) { view = { kind: 'list' }; draw(); return; }
      const mineReading = g.juz.find((j) => j.state === 'Reading' && j.by === g.me);
      sel = mineReading?.n ?? g.juz.find((j) => j.state === 'None')?.n ?? 1;
      draw(); startSync();
    }
    function stopSync() { clearTimeout(syncTimer); syncTimer = 0; }
    // Live while the group is open: now and every 20 s (the phone's rhythm), and right after I change a juz.
    function startSync() {
      stopSync();
      const tick = async () => {
        if (view.kind !== 'group' || current !== 'khatmah') return;
        const id = view.id, r = await invoke('khatmah_sync', { id });
        if (view.kind !== 'group' || view.id !== id) return;
        if (r?.ended) { say(tr('أنهى صاحب المجموعة الختمة للجميع', 'The creator ended this group for everyone')); view = { kind: 'list' }; draw(); return; }
        if (r?.changed) { g = await invoke('khatmah_group', { id }); draw(); if (r.news.length) say(r.news.length === 1 ? r.news[0] : r.news[0] + tr(' وغيره', ' and more')); }
        syncTimer = setTimeout(tick, 20000);
      };
      tick();
    }
    async function change(list) {
      const refused = await invoke('khatmah_mark', { id: g.id, changes: list });
      g = await invoke('khatmah_group', { id: g.id }); copied = false;
      if (refused.length) say(tr(`الجزء ${refused[0]} محجوز`, `Juz ${refused[0]} is already taken`));
      return refused.length === 0;
    }
    function celebrate(j) {
      const complete = done() === 30;
      showDialog((d) => {
        d.append(el('h3', '', complete ? tr('تمّت الختمة', 'The khatmah is complete') : tr(`أتممتَ الجزء ${j}`, `Juz ${j} finished`)),
          el('div', 'soft', complete ? tr('ختمتم القرآن كله معًا. تقبّل الله منكم جميعًا.', 'Your group finished the whole Qur’an. May Allah accept it from all of you.') : tr('تقبّل الله منك.', 'May Allah accept it from you.')));
        const foot = el('div', 'footer'); foot.append(button('action primary', tr('تم', 'Done'), closeDialog)); d.append(foot);
      });
    }

    function drawGroup() {
      const page = el('div', 'k-page k-group');
      const shell = el('div', 'k-tab k-' + tab);
      if (tab === 'juz') juzTab(shell); else if (tab === 'friends') friendsTab(shell); else statsTab(shell);
      const dock = el('nav', 'glass k-dock');
      [['juz', 'i-grid', tr('الأجزاء', 'Juz')], ['friends', 'i-group', tr('الأصدقاء', 'Friends')], ['stats', 'i-chart', tr('الإحصائيات', 'Stats')]].forEach(([k, icon, label]) => {
        const b = button('k-dock-item' + (k === tab ? ' on' : ''), '', () => { tab = k; draw(); });
        b.innerHTML = ICON(icon); b.append(el('span', '', label)); dock.append(b);
      });
      const ban = el('div', 'glass k-banner' + (banner ? ' show' : ''), banner ?? '');
      page.append(shell, dock, ban);
      root().replaceChildren(page);
      if (tab === 'juz') placeShelf(false);
    }

    function juzTab(shell) {
      const plus = g.me ? (() => { const b = button('m-tool glassy', '', markDialog); b.innerHTML = ICON('i-add'); b.title = tr('حجز الأجزاء وتعليمها', 'Take or mark juz'); return b; })() : null;
      shell.append(head(g.name, `${members(active().length)} · ${tr(`أُتمّ ${done()} من 30`, `${done()} of 30 finished`)}`, plus));
      const hero = el('div', 'k-hero'); hero.dataset.juz = sel; heroFill(hero); shell.append(hero);
      const shelf = el('div', 'k-shelf'); const row = el('div', 'k-shelf-row');
      for (let j = 1; j <= 30; j++) row.append(spine(j));
      shelf.append(row); shell.append(shelf);
      let raf = 0;
      shelf.addEventListener('scroll', () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(() => placeShelf(true)); }, { passive: true });
      shelf.addEventListener('wheel', (e) => { if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) { e.preventDefault(); shelf.scrollBy({ left: (ar() ? -1 : 1) * e.deltaY, behavior: 'smooth' }); } }, { passive: false });
    }
    function heroFill(hero) {
      const j = sel, h = holder(j), mine = h.by && h.by === g.me, isReading = h.state === 'Reading';
      hero.replaceChildren();
      hero.append(el('div', 'k-hero-label soft', tr(`الجزء ${j}`, `JUZ ${j}`)));
      const w = el('div', 'k-hero-word quran', OPENING[j - 1]); w.dir = 'rtl'; hero.append(w);
      const line = el('div', 'k-hero-who');
      if (h.by && !mine) line.append(mascot(memberOf(h.by)?.avatar ?? 0, 26));
      line.append(el('span', 'soft', !h.by ? tr('متاح. إن أخذته صار لك حتى تتخلّى عنه.', 'Free. Take it and it is yours until you let it go.') : mine && isReading ? tr('أنت تقرأ هذا الجزء', 'You are reading this juz') : mine ? tr('أتممتَ هذا الجزء', 'You finished this juz') : isReading ? tr(`${nameOf(h.by)} يقرؤه`, `${nameOf(h.by)} is reading it`) : tr(`${nameOf(h.by)} أتمّه`, `${nameOf(h.by)} finished it`)));
      hero.append(line);
      const acts = el('div', 'k-hero-actions');
      if (g.me && !h.by) acts.append(button('action primary', tr('سأقرأ هذا الجزء', 'I will read this juz'), async () => { if (await change([[j, 'reading']])) draw(); }));
      if (mine && isReading) acts.append(button('action primary', tr('أتممته', 'I finished it'), async () => { if (await change([[j, 'done']])) { draw(); celebrate(j); } }));
      const two = el('div', 'k-hero-two');
      two.append(button('action', tr('افتحه في المصحف', 'Open in muṣḥaf'), () => openJuz(j)));
      if (mine) two.append(button('action', tr('تخلَّ عنه', 'Let it go'), async () => { await change([[j, 'none']]); draw(); }));
      acts.append(two); hero.append(acts);
    }
    function spine(j) {
      const h = holder(j), mine = h.by && h.by === g.me, isReading = h.state === 'Reading';
      const cls = !h.by ? 'free' : mine && isReading ? 'mine-reading' : mine ? 'mine-done' : isReading ? 'other-reading' : 'other-done';
      const b = el('button', 'k-spine ' + cls); b.type = 'button'; b.dataset.juz = j;
      const top = el('span', 'k-spine-top');
      if (mine) top.innerHTML = ICON(isReading ? 'i-book' : 'i-check'); else if (h.by) top.append(mascot(memberOf(h.by)?.avatar ?? 0, 26));
      // The opening words, written down the spine: the whole line turned on its side, as on the phone.
      const word = el('span', 'k-spine-word'); const w = el('span', 'quran', OPENING[j - 1]); w.dir = 'rtl'; word.append(w);
      b.append(top, el('span', 'k-band'), word, el('span', 'k-band'), el('span', 'k-spine-n', String(j)));
      b.addEventListener('click', () => { sel = j; centre(j, true); });
      return b;
    }
    function centre(j, smooth) {
      const shelf = root().querySelector('.k-shelf'), s = shelf?.querySelector(`[data-juz="${j}"]`); if (!s) return;
      // By screen positions, so it works the same in Arabic (right-to-left scrolling) and English.
      const r = s.getBoundingClientRect(), sr = shelf.getBoundingClientRect();
      shelf.scrollBy({ left: r.left + r.width / 2 - (sr.left + sr.width / 2), behavior: smooth ? 'smooth' : 'auto' });
    }
    // The volume nearest the middle rises and glows, its neighbours lift a little (the phone's smoothstep lift).
    function placeShelf(fromScroll) {
      const shelf = root().querySelector('.k-shelf'); if (!shelf) return;
      if (!fromScroll) { centre(sel, false); }
      const mid = shelf.getBoundingClientRect().left + shelf.clientWidth / 2;
      let best = sel, bestD = 1e9;
      shelf.querySelectorAll('.k-spine').forEach((s) => {
        const r = s.getBoundingClientRect(), c = r.left + r.width / 2;
        const d = Math.abs(c - mid) / (r.width + 10);
        const f = Math.max(0, Math.min(1, 1 - d / 2.4)), e = f * f * (3 - 2 * f);
        s.style.transform = `translateY(${-e * 30}px) scale(${1 + 0.2 * e}, ${1 + 0.28 * e})`;
        s.style.opacity = String(0.55 + 0.45 * e);
        s.style.zIndex = String(Math.round(e * 10));
        if (Math.abs(c - mid) < bestD) { bestD = Math.abs(c - mid); best = Number(s.dataset.juz); }
      });
      if (fromScroll && best !== sel) {
        const up = best > sel; sel = best;
        const hero = root().querySelector('.k-hero'); if (!hero) return;
        hero.classList.remove('up', 'down'); void hero.offsetWidth; hero.classList.add(up ? 'up' : 'down');
        heroFill(hero);
      }
    }
    function openJuz(j) { const [s, a] = JUZ[j - 1]; go('quran'); Pages.quran.open(s, a); }

    function markDialog() {
      const free = g.juz.filter((j) => !j.by).map((j) => j.n);
      const mineReading = g.juz.filter((j) => j.by === g.me && j.state === 'Reading').map((j) => j.n);
      const take = new Set(), finish = new Set();
      showDialog((d) => {
        d.append(el('h3', '', tr('حجز الأجزاء وتعليمها', 'Take or mark juz')));
        const chips = (list, set) => { const c = el('div', 'k-chips'); list.forEach((n) => c.append(button('k-chip' + (set.has(n) ? ' on' : ''), String(n), () => { set.has(n) ? set.delete(n) : set.add(n); dialogUpdate(); }))); return c; };
        if (mineReading.length) d.append(el('div', 'soft small', tr('أتممتُ', 'I finished')), chips(mineReading, finish));
        d.append(el('div', 'soft small', tr('سأقرأ (الأجزاء المتاحة)', 'I will read (free juz)')));
        d.append(free.length ? chips(free, take) : el('p', '', tr('كل الأجزاء محجوزة.', 'Every juz is taken.')));
        const foot = el('div', 'footer');
        foot.append(button('action primary', tr('حفظ', 'Save'), async () => {
          closeDialog();
          const ok = await change([...[...take].map((n) => [n, 'reading']), ...[...finish].map((n) => [n, 'done'])]);
          draw();
          if (ok && take.size) say(tr('حُجزت أجزاؤك', 'Your juz are kept for you'));
          if (finish.size) celebrate(Math.max(...finish));
        }), button('action', tr('إلغاء', 'Cancel'), closeDialog));
        d.append(foot);
      });
    }

    function friendsTab(shell) {
      shell.append(head(tr('الأصدقاء', 'Friends'), g.name));
      const body = el('div', 'k-body');
      const inv = el('div', 'glass k-card');
      const top = el('div', 'k-row');
      const cl = el('div', 'k-cluster'); const avs = active().map((m) => m.avatar); (avs.length < 3 ? avs.concat([1, 6, 7].slice(0, 3 - avs.length)) : avs).slice(0, 3).forEach((a) => cl.append(mascot(a, 40)));
      const t = el('div', 'k-grow'); t.append(el('b', 'k-title', tr('ادعُ أصدقاءك', 'Invite friends')), el('span', 'soft', copied ? tr('تم نسخ الدعوة، أرسلها لهم', 'Invite copied, send it to them') : tr('ينضمّون بها ويأخذون من الأجزاء المتاحة', 'They join with it and take juz from the free ones')));
      top.append(cl, t); inv.append(top);
      const copy = async (withWords) => {
        const code = await invoke('khatmah_invite', { id: g.id }); if (!code) return;
        const text = withWords ? (ar() ? `انضم إلى ختمتنا «${g.name}» في تطبيق عمران. الصق هذا الكود في القرآن ← الختمة ← الانضمام بكود:\n${code}` : `Join our khatmah “${g.name}” in Emran. Paste this in Quran > Khatmah > Join with a code:\n${code}`) : code;
        try { await navigator.clipboard.writeText(text); copied = true; draw(); } catch (_) {}
      };
      inv.append(button('action primary', tr('نسخ رسالة الدعوة', 'Copy the invite message'), () => copy(true)), button('action', copied ? tr('تم النسخ', 'Copied') : tr('نسخ الكود فقط', 'Copy the code only'), () => copy(false)));
      body.append(inv);
      // Recent finishes: one line per friend per day, newest first.
      const groups = {};
      g.juz.filter((j) => j.state === 'Done').forEach((j) => { const k = `${j.by}|${new Date(j.at).toDateString()}`; (groups[k] ??= []).push(j); });
      const news = Object.values(groups).map((list) => { const by = list[0].by, js = list.map((x) => x.n).sort((a, b) => a - b).join(ar() ? '، ' : ', '); return { m: memberOf(by), at: Math.max(...list.map((x) => x.at)), text: ar() ? (list.length === 1 ? `${nameOf(by)} أتمّ الجزء ${js}` : `${nameOf(by)} أتمّ الأجزاء ${js}`) : `${nameOf(by)} finished juz ${js}` }; }).sort((a, b) => b.at - a.at).slice(0, 3);
      if (news.length) {
        body.append(el('div', 'list-group', tr('آخر الأخبار', 'Latest')));
        const c = el('div', 'glass k-card');
        news.forEach((n) => { const r = el('div', 'k-row k-news'); if (n.m) r.append(mascot(n.m.avatar, 30)); r.append(el('span', 'k-grow', n.text), el('span', 'soft small', whenLabel(n.at))); c.append(r); });
        body.append(c);
      }
      body.append(el('div', 'list-group', tr(`الترتيب (${active().length})`, `Leaderboard (${active().length})`)));
      const board = el('div', 'glass k-panel');
      active().slice().sort((a, b) => b.done - a.done || a.name.localeCompare(b.name)).forEach((m, rank) => {
        const r = el('div', 'k-leader');
        r.append(el('span', 'k-medal m' + Math.min(rank, 3), String(rank + 1)), mascot(m.avatar, 44, m.id === g.me));
        const t = el('div', 'k-grow'); t.append(el('b', '', m.id === g.me ? tr(`${m.name} (أنت)`, `${m.name} (you)`) : m.name), el('span', 'soft small', m.reading.length ? tr(`يقرأ الجزء ${m.reading.join('، ')}`, `Reading juz ${m.reading.join(', ')}`) : tr('لا يقرأ جزءاً الآن', 'Not reading now')));
        const n = el('div', 'k-count'); n.append(el('b', '', String(m.done)), el('span', 'soft small', tr('أتمّ', 'finished')));
        r.append(t, n); board.append(r);
      });
      body.append(board);
      const leaveRow = el('div', 'k-leave');
      leaveRow.append(button('action', tr('مغادرة المجموعة', 'Leave this group'), () => confirmDialog(tr(`مغادرة «${g.name}»؟`, `Leave “${g.name}”?`), tr('تغادر نهائيًا. الأجزاء التي تقرؤها تعود للمجموعة، والأجزاء التي أتممتها تبقى مكتملة.', 'You leave for good. The juz you are reading go back to the group; the juz you finished stay finished.'), tr('مغادرة', 'Leave'), async () => { try { await invoke('khatmah_leave', { id: g.id }); back(); } catch (_) { say(tr('لا يوجد اتصال. حاول مرة أخرى', 'No connection. Try again')); } })));
      if (g.owner) leaveRow.append(button('action', tr('إنهاء للجميع', 'End for everyone'), () => confirmDialog(tr(`إنهاء «${g.name}» للجميع؟`, `End “${g.name}” for everyone?`), tr('تُحذف المجموعة وتقدّم الجميع، ولا يمكن التراجع.', 'The group and everyone’s progress are deleted, for everyone. This cannot be undone.'), tr('إنهاء للجميع', 'End for everyone'), async () => { try { await invoke('khatmah_end', { id: g.id }); back(); } catch (_) { say(tr('تعذّر الإنهاء. تأكّد من الاتصال', 'Couldn’t end it. Check the connection')); } })));
      body.append(leaveRow);
      shell.append(body);
    }
    function confirmDialog(title, sub, yes, onYes) {
      showDialog((d) => { d.append(el('h3', '', title), el('div', 'soft', sub)); const f = el('div', 'footer'); f.append(button('action primary', yes, () => { closeDialog(); onYes(); }), button('action', tr('إلغاء', 'Cancel'), closeDialog)); d.append(f); });
    }

    function ringSvg(doneN, total, size) {
      const r = 42, c = 2 * Math.PI * r, f = (doneN / Math.max(1, total)) * c;
      const w = el('div', 'k-ring'); w.style.width = w.style.height = `calc(var(--u) * ${size})`;
      w.innerHTML = `<svg viewBox="0 0 100 100"><circle cx="50" cy="50" r="${r}" class="k-ring-b"/><circle cx="50" cy="50" r="${r}" class="k-ring-f" stroke-dasharray="${f} ${c}"/></svg><b>${doneN}</b>`;
      return w;
    }
    function statsTab(shell) {
      shell.append(head(tr('الإحصائيات', 'Statistics'), g.name));
      const body = el('div', 'k-body');
      if (g.me) {
        const seg = el('div', 'k-seg');
        [['you', tr('أنت', 'You')], ['group', tr('المجموعة', 'Group')]].forEach(([k, l]) => seg.append(button((k === 'you') === statsMine ? 'on' : '', l, () => { statsMine = k === 'you'; draw(); })));
        body.append(seg);
      }
      const who = statsMine && g.me ? g.me : null;
      const dn = who ? (memberOf(who)?.done ?? 0) : done(), rd = who ? (memberOf(who)?.reading.length ?? 0) : reading();
      const c1 = el('div', 'glass k-card k-row');
      const t = el('div', ''); t.append(el('span', 'soft', who ? tr('تقدّمك', 'Your progress') : tr('تقدّم المجموعة', 'Group progress')), el('b', 'k-big', `⁦${dn} / 30⁩`), el('span', 'soft small', tr(`${rd} قيد القراءة الآن`, `${rd} reading now`)));
      c1.append(ringSvg(dn, 30, 84), t); body.append(c1);
      // Completion trend: cumulative finished juz per day, last 7 days.
      const days = [...Array(7)].map((_, i) => { const d = new Date(); d.setHours(23, 59, 59, 999); d.setDate(d.getDate() - (6 - i)); return d; });
      const doneAt = g.juz.filter((j) => j.state === 'Done' && (!who || j.by === who)).map((j) => j.at);
      const vals = days.map((d) => doneAt.filter((a) => a <= d.getTime()).length), top = Math.max(4, ...vals);
      const pts = vals.map((v, i) => [ar() ? 300 - i * 50 : i * 50, 80 - (v / top) * 76]);
      const c2 = el('div', 'glass k-card');
      c2.append(el('b', 'k-title', tr('مسار الإتمام', 'Completion trend')), el('span', 'soft small', tr('الأجزاء المُتمّة خلال آخر ٧ أيام', 'Finished juz over the last 7 days')));
      const chart = el('div', 'k-chart');
      chart.innerHTML = `<svg viewBox="-6 -6 312 92" preserveAspectRatio="none"><path class="k-grid" d="M0 0H300M0 40H300M0 80H300"/><path class="k-area" d="M${pts[0][0]} 80 ${pts.map((p) => `L${p[0]} ${p[1]}`).join(' ')} L${pts[6][0]} 80Z"/><path class="k-line" d="${pts.map((p, i) => `${i ? 'L' : 'M'}${p[0]} ${p[1]}`).join(' ')}"/>${pts.map((p) => `<path class="k-pt" d="M${p[0]} ${p[1]}h0"/>`).join('')}</svg>`;
      const labels = el('div', 'k-chart-labels'); days.filter((_, i) => i % 2 === 0).forEach((d) => labels.append(el('span', 'soft small', d.toLocaleDateString(ar() ? 'ar' : 'en', { day: 'numeric', month: 'short' }))));
      c2.append(chart, labels); body.append(c2);
      const c3 = el('div', 'glass k-card k-row');
      const free = 30 - done() - reading(), parts = [[done(), 1], [reading(), 0.45], [free, 0.14]];
      let start = 0; const r = 40, circ = 2 * Math.PI * r;
      const donut = el('div', 'k-ring'); donut.style.width = donut.style.height = 'calc(var(--u) * 84)';
      donut.innerHTML = `<svg viewBox="0 0 100 100" style="transform:rotate(-90deg)">${parts.map(([n, a]) => { const len = (n / 30) * circ; const s = `<circle cx="50" cy="50" r="${r}" fill="none" stroke="rgb(255 255 255 / ${a})" stroke-width="14" stroke-dasharray="${len} ${circ}" stroke-dashoffset="${-start}"/>`; start += len; return s; }).join('')}</svg>`;
      const legend = el('div', 'k-legend');
      legend.append(el('b', 'k-title', tr('حسب الحالة', 'By status')));
      [[1, tr('أُتمّ', 'Finished'), done()], [0.45, tr('قيد القراءة', 'Reading'), reading()], [0.2, tr('متاح', 'Free'), free]].forEach(([a, l, n]) => { const row = el('div', 'k-legend-row'); const dot = el('span', 'k-dot'); dot.style.background = `rgb(255 255 255 / ${a})`; row.append(dot, el('span', 'soft', l), el('b', '', String(n))); legend.append(row); });
      c3.append(donut, legend); body.append(c3);
      shell.append(body);
    }

    // ---------------------------------------------------------------- my own khatmah, from how far I read in the muṣḥaf
    async function drawMine() {
      const last = await Store.get('lastRead');
      const starts = await Promise.all(JUZ.map(([s, a]) => Pages.quran.pageInfo(s, a).then((p) => p.page)));
      const at = last ? (await Pages.quran.pageInfo(last.s, last.a)).page : 0;
      const prog = starts.map((p, i) => { const end = (starts[i + 1] ?? 605) - 1; return Math.max(0, Math.min(1, (at - p + 1) / (end - p + 1))); });
      const dn = prog.filter((x) => x >= 0.999).length, rd = prog.filter((x) => x > 0 && x < 0.999).length;
      const page = el('div', 'k-page');
      page.append(head(tr('ختمتي', 'My khatmah'), tr('قراءتك أنت في المصحف، جزءًا جزءًا', 'Your own reading of the muṣḥaf, juz by juz')));
      const body = el('div', 'k-body');
      const c = el('div', 'glass k-card k-row'); const t = el('div', ''); t.append(el('span', 'soft', tr('تقدّمك', 'Your progress')), el('b', 'k-big', `⁦${dn} / 30⁩`), el('span', 'soft small', tr(`${rd} قيد القراءة`, `${rd} in progress`)));
      c.append(ringSvg(dn, 30, 84), t); body.append(c);
      body.append(el('div', 'list-group', tr('الأجزاء الثلاثون', 'The 30 juz')));
      const grid = el('div', 'k-mine-grid');
      prog.forEach((p, i) => {
        const full = p >= 0.999, started = p > 0;
        const card = el('button', 'k-mine' + (full ? ' full' : started ? ' started' : '')); card.type = 'button';
        card.append(el('span', 'soft small', String(i + 1)));
        const w = el('span', 'quran k-mine-word', OPENING[i]); w.dir = 'rtl'; card.append(w);
        card.append(el('span', 'soft small', full ? tr('مكتمل', 'Finished') : started ? `${Math.round(p * 100)}%` : tr('لم يبدأ', 'Not started')));
        if (started && !full) { const bar = el('span', 'k-mine-bar'); bar.style.width = `${p * 100}%`; card.append(bar); }
        card.addEventListener('click', () => openJuz(i + 1));
        grid.append(card);
      });
      body.append(grid, el('p', 'soft small k-center', tr('اضغط على جزء لتفتحه في المصحف.', 'Tap a juz to open it in the muṣḥaf.')));
      page.append(body);
      root().replaceChildren(page);
    }

    function draw() { if (view.kind === 'group') drawGroup(); else if (view.kind === 'mine') drawMine(); else drawList(); }
    listen('khatmah-changed', async (e) => { if (current !== 'khatmah') return; if (view.kind === 'group' && view.id === e.payload) { g = await invoke('khatmah_group', { id: view.id }); if (g) draw(); } else if (view.kind === 'list') draw(); });
    return { show: () => { draw(); if (view.kind === 'group') startSync(); }, refresh: () => draw(), open: (kind = 'list') => { view = { kind }; go('khatmah'); } };
  })(),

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

      const today = el('section', 'cal-today');
      const tl = el('div', 'cal-today-text');
      tl.append(el('b', '', WEEKDAYS[lang()][t.weekday - 1]), el('span', '', hijriLead ? hijriMonth : gregYear), el('span', 'soft', hijriLead ? gregLong : hijriLong));
      today.append(el('span', 'cal-big', String(hijriLead ? t.hijri_day : t.day)), tl);

      const coming = el('section', 'cal-coming');
      const row = (title, foot, big, unit) => { const r = el('div', 'ramadan-row'); const left = el('div', ''); left.append(el('b', '', title), el('span', 'soft', foot)); const right = el('div', 'ramadan-num'); right.append(el('b', '', big), el('span', 'soft', unit)); r.append(left, right); return r; };
      const eid = occasions.find((o) => o.key === 'eid_fitr');
      if (t.hijri_month === 9) coming.append(row(tr('أنت في شهر رمضان', 'You are in Ramadan'), `${tr('باقي للعيد ', 'Eid in ')}${eid?.days_left ?? ''}${tr(' يوم', ' days')}`, String(t.hijri_day), tr('من رمضان', 'of Ramadan')));
      else { const r = occasions.find((o) => o.key === 'ramadan'); coming.append(row(tr('باقي لرمضان', 'Until Ramadan'), `${WEEKDAYS[lang()][r.weekday - 1]} ${r.day} ${MONTHS[lang()][r.month - 1]} ${r.year}`, String(r.days_left), tr('يوم', 'days'))); }
      for (const o of occasions.filter((x) => x.key !== 'ramadan' && !(t.hijri_month === 9 && x.key === 'eid_fitr')).slice(0, 2)) {
        const r = el('div', 'occasion'); r.append(el('b', '', NAMES[o.key][ar() ? 0 : 1]), el('span', 'soft', o.days_left === 0 ? tr('اليوم', 'Today') : `${tr('بعد ', 'in ')}${o.days_left}${tr(' يوم', ' days')}`));
        coming.append(r);
      }

      const grid = el('section', 'cal');
      const top = el('div', 'cal-head');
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
