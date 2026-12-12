//! Quran recitation: the phone's reciters, downloaded one surah at a time only when the user asks,
//! then played offline ayah by ayah so the reader can follow along on the page.

use crate::audio::OpusSource;
use rodio::{Decoder, DeviceSinkBuilder, MixerDeviceSink, Player, Source};
use serde::Serialize;
use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::mpsc::{self, RecvTimeoutError, Sender};
use std::sync::Arc;
use std::thread;
use std::time::Duration;

pub struct Reciter {
    pub id: &'static str,
    pub ar: &'static str,
    pub en: &'static str,
    folder: &'static str,
    pub bytes_per_word: u32,
    whole: Option<&'static str>,
    preview: &'static [u8],
}

macro_rules! reciter {
    ($id:literal, $ar:literal, $en:literal, $folder:literal, $bpw:literal) => {
        Reciter { id: $id, ar: $ar, en: $en, folder: $folder, bytes_per_word: $bpw, whole: None, preview: include_bytes!(concat!("../reciters/", $id, ".ogg")) }
    };
}

/// Same voices, sources and order as the phone's `data/audio/Reciters.kt`.
pub const RECITERS: [Reciter; 11] = [
    reciter!("alafasy", "مشاري العفاسي", "Mishary Alafasy", "Alafasy_128kbps", 21391),
    reciter!("muaiqly", "ماهر المعيقلي", "Maher Al-Muaiqly", "MaherAlMuaiqly128kbps", 13353),
    reciter!("dosari", "ياسر الدوسري", "Yasser Al-Dosari", "Yasser_Ad-Dussary_128kbps", 18180),
    reciter!("juhany", "عبد الله عواد الجهني", "Abdullah Awad Al-Juhany", "Abdullaah_3awwaad_Al-Juhaynee_128kbps", 14424),
    reciter!("shatri", "أبو بكر الشاطري", "Abu Bakr Al-Shatri", "Abu_Bakr_Ash-Shaatree_128kbps", 18354),
    reciter!("qatami", "ناصر القطامي", "Nasser Al-Qatami", "Nasser_Alqatami_128kbps", 14742),
    reciter!("ghamdi", "سعد الغامدي", "Saad Al-Ghamdi", "Ghamadi_40kbps", 5687),
    reciter!("husary", "محمود خليل الحصري", "Mahmoud Khalil Al-Husary", "Husary_128kbps", 32113),
    reciter!("abdulbasit", "عبد الباسط عبد الصمد", "Abdul Basit Abdus Samad", "Abdul_Basit_Murattal_64kbps", 11626),
    reciter!("minshawi", "محمد صدّيق المنشاوي", "Muhammad Siddiq Al-Minshawi", "Minshawy_Murattal_128kbps", 19796),
    Reciter {
        id: "islam_sobhi",
        ar: "إسلام صبحي",
        en: "Islam Sobhi",
        folder: "",
        bytes_per_word: 21030,
        whole: Some("https://cdn.mp3quran.net/audio/islam-sobhi/r1/"),
        preview: include_bytes!("../reciters/islam_sobhi.ogg"),
    },
];

/// Surahs mp3quran never recorded for Islam Sobhi, fetched from way2quran instead.
const SOBHI_ELSEWHERE: [u16; 5] = [37, 39, 40, 45, 65];

pub fn find(id: &str) -> Option<&'static Reciter> {
    RECITERS.iter().find(|r| r.id == id)
}

impl Reciter {
    pub fn whole_surah(&self) -> bool {
        self.whole.is_some()
    }

    fn ayah_url(&self, surah: u16, ayah: u16) -> String {
        format!("https://everyayah.com/data/{}/{surah:03}{ayah:03}.mp3", self.folder)
    }

    fn surah_url(&self, surah: u16) -> String {
        if SOBHI_ELSEWHERE.contains(&surah) {
            format!("https://media.way2quran.com/islam-sobhi/hafs-an-asim/{surah:03}.mp3")
        } else {
            format!("{}{surah:03}.mp3", self.whole.unwrap_or_default())
        }
    }
}

pub struct Store {
    root: PathBuf,
}

impl Store {
    pub fn new(root: PathBuf) -> Store {
        Store { root }
    }

    fn reciter_dir(&self, r: &str) -> PathBuf {
        self.root.join(r)
    }

    fn surah_dir(&self, r: &str, surah: u16) -> PathBuf {
        self.reciter_dir(r).join(format!("{surah:03}"))
    }

    pub fn installed(&self, r: &str, surah: u16) -> bool {
        self.surah_dir(r, surah).is_dir()
    }

    pub fn installed_surahs(&self, r: &str) -> Vec<u16> {
        (1..=114).filter(|&s| self.installed(r, s)).collect()
    }

    pub fn bytes(&self, r: &str) -> u64 {
        fn walk(p: &Path) -> u64 {
            fs::read_dir(p).map(|d| d.flatten().map(|e| { let p = e.path(); if p.is_dir() { walk(&p) } else { e.metadata().map(|m| m.len()).unwrap_or(0) } }).sum()).unwrap_or(0)
        }
        walk(&self.reciter_dir(r))
    }

    pub fn remove(&self, r: &str) -> io::Result<()> {
        match fs::remove_dir_all(self.reciter_dir(r)) {
            Err(e) if e.kind() != io::ErrorKind::NotFound => Err(e),
            _ => Ok(()),
        }
    }

    /// Downloads a whole surah into a `.part` folder and only then moves it into place, so a
    /// dropped connection never leaves half a surah looking complete. Files already fetched stay.
    pub fn download(&self, r: &Reciter, surah: u16, ayat: u16, cancel: &AtomicBool, progress: impl Fn(usize, usize) + Sync) -> Result<(), String> {
        if self.installed(r.id, surah) {
            return Ok(());
        }
        let part = self.reciter_dir(r.id).join(format!("{surah:03}.part"));
        fs::create_dir_all(&part).map_err(|e| e.to_string())?;
        if r.whole_surah() {
            progress(0, 1);
            fetch(&r.surah_url(surah), &part.join("surah.mp3"), cancel)?;
            progress(1, 1);
        } else {
            let bismillah = self.reciter_dir(r.id).join("bismillah.mp3");
            if !bismillah.exists() {
                fetch(&r.ayah_url(1, 1), &bismillah, cancel)?;
            }
            let total = ayat as usize;
            let next = AtomicUsize::new(1);
            let done = AtomicUsize::new(0);
            let failure = std::sync::Mutex::new(None::<String>);
            thread::scope(|scope| {
                for _ in 0..4 {
                    scope.spawn(|| loop {
                        let a = next.fetch_add(1, Ordering::SeqCst);
                        if a > total || cancel.load(Ordering::SeqCst) || failure.lock().unwrap().is_some() {
                            return;
                        }
                        let file = part.join(format!("{a:03}.mp3"));
                        if !file.exists() {
                            if let Err(e) = fetch(&r.ayah_url(surah, a as u16), &file, cancel) {
                                *failure.lock().unwrap() = Some(e);
                                return;
                            }
                        }
                        progress(done.fetch_add(1, Ordering::SeqCst) + 1, total);
                    });
                }
            });
            if let Some(e) = failure.into_inner().unwrap() {
                return Err(e);
            }
        }
        if cancel.load(Ordering::SeqCst) {
            return Err("cancelled".into());
        }
        fs::rename(&part, self.surah_dir(r.id, surah)).map_err(|e| e.to_string())
    }

    fn items(&self, r: &Reciter, surah: u16, from: u16, ayat: u16) -> Vec<Item> {
        let dir = self.surah_dir(r.id, surah);
        if r.whole_surah() {
            return vec![Item { surah, ayah: 0, sound: Sound::File(dir.join("surah.mp3")) }];
        }
        let mut items = Vec::new();
        if from <= 1 && surah != 1 && surah != 9 {
            items.push(Item { surah, ayah: 0, sound: Sound::File(self.reciter_dir(r.id).join("bismillah.mp3")) });
        }
        items.extend((from.max(1)..=ayat).map(|a| Item { surah, ayah: a, sound: Sound::File(dir.join(format!("{a:03}.mp3"))) }));
        items
    }
}

fn fetch(url: &str, to: &Path, cancel: &AtomicBool) -> Result<(), String> {
    if cancel.load(Ordering::SeqCst) {
        return Err("cancelled".into());
    }
    let response = ureq::get(url).header("User-Agent", "Emran-Desktop").call().map_err(|e| e.to_string())?;
    let temporary = to.with_extension("tmp");
    let mut file = fs::File::create(&temporary).map_err(|e| e.to_string())?;
    io::copy(&mut response.into_body().into_reader(), &mut file).map_err(|e| e.to_string())?;
    fs::rename(&temporary, to).map_err(|e| e.to_string())
}

enum Sound {
    File(PathBuf),
    Preview(&'static [u8]),
}

struct Item {
    surah: u16,
    /// 0 is the basmala, or the whole surah for whole-surah reciters.
    ayah: u16,
    sound: Sound,
}

#[derive(Serialize, Clone, PartialEq, Debug)]
pub struct State {
    pub reciter: String,
    pub surah: u16,
    pub ayah: u16,
    pub playing: bool,
    pub preview: bool,
    pub whole: bool,
    /// 0 off, 1 the ayah again and again, 2 the surah again and again (the phone's `QuranAudio.Repeat`).
    pub repeat: u8,
    /// The surahs in the queue, in order.
    pub queue: Vec<u16>,
}

enum Command {
    Play { reciter: String, whole: bool, items: Vec<Item>, preview: bool },
    Pause,
    Resume,
    Next,
    Previous,
    Stop,
    Repeat(u8),
    Enqueue { reciter: String, items: Vec<Item> },
    Jump(u16),
    Remove(u16),
}

#[derive(Clone)]
pub struct Reciting {
    commands: Sender<Command>,
    store: Arc<Store>,
}

struct Queue {
    reciter: String,
    whole: bool,
    preview: bool,
    items: Vec<Item>,
    index: usize,
    player: Player,
    _sink: MixerDeviceSink,
}

fn append(player: &Player, item: &Item) -> Result<(), String> {
    match &item.sound {
        Sound::File(path) => {
            let file = fs::File::open(path).map_err(|e| e.to_string())?;
            player.append(Decoder::try_from(file).map_err(|e| e.to_string())?.fade_in(Duration::from_millis(30)));
        }
        Sound::Preview(bytes) => player.append(OpusSource::new(bytes)?),
    }
    Ok(())
}

impl Reciting {
    /// `changed` runs whenever what is playing changes, with None once it stops.
    pub fn spawn(store: Store, changed: impl Fn(Option<State>) + Send + 'static) -> Reciting {
        let (commands, inbox) = mpsc::channel::<Command>();
        thread::spawn(move || {
            let mut queue: Option<Queue> = None;
            let mut last: Option<State> = None;
            let mut repeat: u8 = 0;
            loop {
                let command = match inbox.recv_timeout(Duration::from_millis(150)) {
                    Ok(c) => Some(c),
                    Err(RecvTimeoutError::Timeout) => None,
                    Err(RecvTimeoutError::Disconnected) => return,
                };
                let restart = |q: &mut Queue, index: usize| -> bool {
                    q.player.clear();
                    q.index = index;
                    let ok = q.items.get(index).is_some_and(|item| append(&q.player, item).is_ok());
                    q.player.play();
                    ok
                };
                match command {
                    Some(Command::Play { reciter, whole, items, preview }) => {
                        queue = None;
                        if let Ok(mut sink) = DeviceSinkBuilder::open_default_sink() {
                            sink.log_on_drop(false);
                            let player = Player::connect_new(sink.mixer());
                            let mut q = Queue { reciter, whole, preview, items, index: 0, player, _sink: sink };
                            if restart(&mut q, 0) {
                                queue = Some(q);
                            }
                        }
                    }
                    Some(Command::Pause) => if let Some(q) = &queue { q.player.pause() },
                    Some(Command::Resume) => if let Some(q) = &queue { q.player.play() },
                    Some(Command::Stop) => queue = None,
                    Some(Command::Next) => if let Some(q) = queue.as_mut() {
                        let i = q.index + 1;
                        if i >= q.items.len() || !restart(q, i) { queue = None; }
                    },
                    Some(Command::Previous) => if let Some(q) = queue.as_mut() {
                        let i = q.index.saturating_sub(1);
                        restart(q, i);
                    },
                    Some(Command::Repeat(mode)) => repeat = mode.min(2),
                    Some(Command::Enqueue { reciter, items }) => {
                        if let Some(q) = queue.as_mut().filter(|q| q.reciter == reciter && !q.preview) {
                            let s = items.first().map(|i| i.surah);
                            if !q.items.iter().any(|i| Some(i.surah) == s) { q.items.extend(items); }
                        }
                    }
                    Some(Command::Jump(surah)) => if let Some(q) = queue.as_mut() {
                        if let Some(i) = q.items.iter().position(|i| i.surah == surah) { restart(q, i); }
                    },
                    Some(Command::Remove(surah)) => if let Some(q) = queue.as_mut() {
                        let (cur_surah, cur_ayah) = (q.items[q.index].surah, q.items[q.index].ayah);
                        let mut surahs: Vec<u16> = q.items.iter().map(|i| i.surah).collect();
                        surahs.dedup();
                        if surahs.len() <= 1 { queue = None; } else {
                            let first = q.items.iter().position(|i| i.surah == surah).unwrap_or(0);
                            q.items.retain(|i| i.surah != surah);
                            if cur_surah == surah {
                                // The surah playing was removed: carry on with whatever came after it.
                                let i = first.min(q.items.len() - 1);
                                restart(q, i);
                            } else {
                                // Something else went: the same ayah keeps playing, only its place moved.
                                q.index = q.items.iter().position(|i| i.surah == cur_surah && i.ayah == cur_ayah).unwrap_or(0);
                            }
                        }
                    },
                    None => {}
                }
                // The current ayah ended: again (repeat), on to the next, or finish.
                if let Some(q) = queue.as_mut() {
                    if !q.player.is_paused() && q.player.empty() {
                        let surah = q.items[q.index].surah;
                        let i = if repeat == 1 && !q.preview {
                            q.index
                        } else if repeat == 2 && !q.preview && q.items.get(q.index + 1).map(|n| n.surah) != Some(surah) {
                            q.items.iter().position(|i| i.surah == surah).unwrap_or(0)
                        } else {
                            q.index + 1
                        };
                        if i >= q.items.len() || !restart(q, i) {
                            queue = None;
                        }
                    }
                }
                let now = queue.as_ref().map(|q| {
                    let item = &q.items[q.index];
                    let mut surahs: Vec<u16> = q.items.iter().map(|i| i.surah).collect();
                    surahs.dedup();
                    State { reciter: q.reciter.clone(), surah: item.surah, ayah: item.ayah, playing: !q.player.is_paused(), preview: q.preview, whole: q.whole, repeat, queue: if q.preview { vec![] } else { surahs } }
                });
                if now != last {
                    changed(now.clone());
                    last = now;
                }
            }
        });
        Reciting { commands, store: Arc::new(store) }
    }

    pub fn store(&self) -> &Store {
        &self.store
    }

    pub fn play(&self, r: &Reciter, surah: u16, from: u16, ayat: u16) -> Result<(), String> {
        if !self.store.installed(r.id, surah) {
            return Err("not downloaded".into());
        }
        let items = self.store.items(r, surah, from, ayat);
        self.commands.send(Command::Play { reciter: r.id.into(), whole: r.whole_surah(), items, preview: false }).map_err(|e| e.to_string())
    }

    /// Adds a downloaded surah to the end of the queue (same reciter only, as on the phone).
    pub fn enqueue(&self, r: &Reciter, surah: u16, ayat: u16) -> Result<(), String> {
        if !self.store.installed(r.id, surah) {
            return Err("not downloaded".into());
        }
        let items = self.store.items(r, surah, 1, ayat);
        self.commands.send(Command::Enqueue { reciter: r.id.into(), items }).map_err(|e| e.to_string())
    }

    pub fn set_repeat(&self, mode: u8) { let _ = self.commands.send(Command::Repeat(mode)); }
    pub fn jump(&self, surah: u16) { let _ = self.commands.send(Command::Jump(surah)); }
    pub fn remove(&self, surah: u16) { let _ = self.commands.send(Command::Remove(surah)); }

    pub fn preview(&self, r: &Reciter) {
        let items = vec![Item { surah: 1, ayah: 2, sound: Sound::Preview(r.preview) }];
        let _ = self.commands.send(Command::Play { reciter: r.id.into(), whole: true, items, preview: true });
    }

    pub fn control(&self, action: &str) {
        let command = match action {
            "pause" => Command::Pause,
            "resume" => Command::Resume,
            "next" => Command::Next,
            "previous" => Command::Previous,
            _ => Command::Stop,
        };
        let _ = self.commands.send(command);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_preview_decodes() {
        for r in &RECITERS {
            let source = OpusSource::new(r.preview).unwrap_or_else(|e| panic!("{}: {e}", r.id));
            assert!(source.count() > 48_000, "{} preview too short", r.id);
        }
    }

    #[test]
    fn urls_match_the_phone() {
        assert_eq!(find("alafasy").unwrap().ayah_url(2, 255), "https://everyayah.com/data/Alafasy_128kbps/002255.mp3");
        assert_eq!(find("islam_sobhi").unwrap().surah_url(18), "https://cdn.mp3quran.net/audio/islam-sobhi/r1/018.mp3");
        assert_eq!(find("islam_sobhi").unwrap().surah_url(65), "https://media.way2quran.com/islam-sobhi/hafs-an-asim/065.mp3");
    }
}
