//! The desktop shell: scheduling, tray, adhan and the bridge to the web UI.

mod audio;
mod hadith;
mod khatmah;
mod mushaf;
mod recite;
mod tafsir;
mod update;
mod settings;
mod tajweed;

use audio::Audio;
use emran_core::cities::CITIES;
use emran_core::hijri;
use emran_core::prayer::{calculate_times, next_event, NextEvent, Options, Prayer, PrayerTimes, SEQUENCE};
use jiff::civil::{Date, DateTime, Weekday};
use jiff::{Timestamp, ToSpan};
use serde::Serialize;
use settings::Settings;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Duration;
use tauri::menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIcon, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager, PhysicalPosition, State, WebviewUrl, WebviewWindowBuilder, WindowEvent, Wry};
use tauri_plugin_autostart::{MacosLauncher, ManagerExt};
use tauri_plugin_notification::NotificationExt;

/// How late an adhan may still play, for example just after the laptop wakes up. Past this it is
/// skipped rather than blasting out an hour after the prayer.
const LATE_LIMIT_SECONDS: i64 = 120;
const HIDDEN_FLAG: &str = "--hidden";

struct Tray {
    icon: TrayIcon<Wry>,
    info: MenuItem<Wry>,
    open: MenuItem<Wry>,
    stop: MenuItem<Wry>,
    mute: CheckMenuItem<Wry>,
    quit: MenuItem<Wry>,
}

struct Shared {
    settings: Mutex<Settings>,
    path: PathBuf,
    store: Mutex<serde_json::Map<String, serde_json::Value>>,
    store_path: PathBuf,
    audio: Audio,
    next_sound: AtomicU64,
    /// The sound playing now, if any.
    playing: Mutex<Option<u64>>,
    /// Set when the settings change, so a new city's earlier prayer does not fire at once.
    rearm: AtomicBool,
    tray: Mutex<Option<Tray>>,
    card_title: Mutex<String>,
    reciting: OnceLock<recite::Reciting>,
    download_cancel: Arc<AtomicBool>,
}

fn prayer_name(prayer: Prayer, arabic: bool, day: Date) -> &'static str {
    match (prayer, arabic) {
        (Prayer::Fajr, true) => "الفجر",
        (Prayer::Fajr, false) => "Fajr",
        (Prayer::Sunrise, true) => "الشروق",
        (Prayer::Sunrise, false) => "Sunrise",
        (Prayer::Dhuhr, true) if day.weekday() == Weekday::Friday => "الجمعة",
        (Prayer::Dhuhr, false) if day.weekday() == Weekday::Friday => "Jumu'ah",
        (Prayer::Dhuhr, true) => "الظهر",
        (Prayer::Dhuhr, false) => "Dhuhr",
        (Prayer::Asr, true) => "العصر",
        (Prayer::Asr, false) => "Asr",
        (Prayer::Maghrib, true) => "المغرب",
        (Prayer::Maghrib, false) => "Maghrib",
        (Prayer::Isha, true) => "العشاء",
        (Prayer::Isha, false) => "Isha",
    }
}

fn short_city(settings: &Settings) -> String {
    let arabic = settings.is_arabic();
    if settings.city == "custom" {
        return if arabic { "موقعك".to_string() } else { "your location".to_string() };
    }
    CITIES
        .iter()
        .find(|c| c.name == settings.city)
        .map(|c| if arabic { c.name_ar } else { c.name })
        .unwrap_or(settings.city.as_str())
        .split(['،', ','])
        .next()
        .unwrap_or_default()
        .trim()
        .to_string()
}

fn clock(t: DateTime, clock24: bool, arabic: bool) -> String {
    if clock24 {
        return format!("{:02}:{:02}", t.hour(), t.minute());
    }
    let hour = if t.hour() % 12 == 0 { 12 } else { t.hour() % 12 };
    let suffix = match (t.hour() < 12, arabic) {
        (true, true) => "ص",
        (false, true) => "م",
        (true, false) => "AM",
        (false, false) => "PM",
    };
    format!("{hour}:{:02} {suffix}", t.minute())
}

#[derive(Serialize)]
struct TimeRow {
    key: &'static str,
    clock: String,
    epoch_ms: i64,
    iqama_clock: Option<String>,
    iqama_ms: Option<i64>,
}

#[derive(Serialize)]
struct DayInfo {
    offset: i32,
    year: i16,
    month: i8,
    day: i8,
    /// 1 is Monday, 7 is Sunday.
    weekday: i8,
    hijri_year: Option<i32>,
    hijri_month: Option<u8>,
    hijri_day: Option<u8>,
    estimated: bool,
    times: Vec<TimeRow>,
}

#[derive(Serialize)]
struct NextInfo {
    key: &'static str,
    clock: String,
    epoch_ms: i64,
    weekday: i8,
    iqama_clock: Option<String>,
}

#[derive(Serialize)]
struct Snapshot {
    settings: Settings,
    next: NextInfo,
    today: DayInfo,
    shown: DayInfo,
    tomorrow_fajr_ms: i64,
    playing: bool,
}

/// When the iqama is, or None for sunrise and for Friday's Dhuhr, which follows the khutba instead.
fn iqama_at(settings: &Settings, prayer: Prayer, adhan: DateTime) -> Option<DateTime> {
    let minutes = match prayer {
        Prayer::Fajr => settings.iqama.fajr,
        Prayer::Sunrise => return None,
        Prayer::Dhuhr if adhan.date().weekday() == Weekday::Friday => return None,
        Prayer::Dhuhr => settings.iqama.dhuhr,
        Prayer::Asr => settings.iqama.asr,
        Prayer::Maghrib => settings.iqama.maghrib,
        Prayer::Isha => settings.iqama.isha,
    };
    adhan.checked_add((minutes as i64).minutes()).ok()
}

fn bell_on(settings: &Settings, prayer: Prayer) -> bool {
    match prayer {
        Prayer::Fajr => settings.bells.fajr,
        Prayer::Sunrise => settings.bells.sunrise,
        Prayer::Dhuhr => settings.bells.dhuhr,
        Prayer::Asr => settings.bells.asr,
        Prayer::Maghrib => settings.bells.maghrib,
        Prayer::Isha => settings.bells.isha,
    }
}

fn day_info(offset: i32, times: &PrayerTimes, settings: &Settings) -> DayInfo {
    let arabic = settings.is_arabic();
    let hijri = hijri::from_gregorian(times.date);
    DayInfo {
        offset,
        year: times.date.year(),
        month: times.date.month(),
        day: times.date.day(),
        weekday: times.date.weekday().to_monday_one_offset(),
        hijri_year: hijri.map(|h| h.year),
        hijri_month: hijri.map(|h| h.month),
        hijri_day: hijri.map(|h| h.day),
        estimated: !times.has_true_sunrise_and_sunset || !times.twilight_is_astronomical,
        times: SEQUENCE
            .iter()
            .map(|&p| {
                let iqama = iqama_at(settings, p, times.time_of(p));
                TimeRow {
                    key: p.key(),
                    clock: clock(times.time_of(p), settings.clock24, arabic),
                    epoch_ms: times.instant_of(p).as_millisecond(),
                    iqama_clock: iqama.map(|t| clock(t, settings.clock24, arabic)),
                    iqama_ms: iqama.and_then(|t| times.zone.to_zoned(t).ok()).map(|z| z.timestamp().as_millisecond()),
                }
            })
            .collect(),
    }
}

fn today_in_zone(options: &Options) -> Date {
    options.zone.to_datetime(Timestamp::now()).date()
}

fn add_days(date: Date, days: i32) -> Date {
    date.checked_add(days.days()).unwrap_or(date)
}

fn snapshot(shared: &Shared, offset: i32) -> Snapshot {
    let settings = shared.settings.lock().unwrap().clone();
    let options = settings.options();
    let now = Timestamp::now();
    let today_date = today_in_zone(&options);
    let today = calculate_times(today_date, &options);
    let shown = calculate_times(add_days(today_date, offset), &options);
    let tomorrow = calculate_times(add_days(today_date, 1), &options);
    let next = next_event(now, &options);
    Snapshot {
        next: NextInfo {
            key: next.prayer.key(),
            clock: clock(next.at, settings.clock24, settings.is_arabic()),
            epoch_ms: next.instant.as_millisecond(),
            weekday: next.at.date().weekday().to_monday_one_offset(),
            iqama_clock: iqama_at(&settings, next.prayer, next.at).map(|t| clock(t, settings.clock24, settings.is_arabic())),
        },
        today: day_info(0, &today, &settings),
        shown: day_info(offset, &shown, &settings),
        tomorrow_fajr_ms: tomorrow.instant_of(Prayer::Fajr).as_millisecond(),
        playing: shared.playing.lock().unwrap().is_some(),
        settings,
    }
}

fn notify_ui(app: &AppHandle) {
    let _ = app.emit("changed", ());
}

fn tray_line(settings: &Settings, next: &NextEvent, now: Timestamp) -> String {
    let arabic = settings.is_arabic();
    let seconds = next.instant.as_second() - now.as_second();
    // Rounded up, so it never reads 00:00 while the prayer is still ahead.
    let minutes = (seconds + 59) / 60;
    let (hours, minutes) = (minutes / 60, minutes % 60);
    let name = prayer_name(next.prayer, arabic, next.at.date());
    let at = clock(next.at, settings.clock24, arabic);
    if arabic {
        format!("{name} {at} · باقي \u{2066}{hours:02}:{minutes:02}\u{2069}")
    } else {
        format!("{name} {at} · in {hours:02}:{minutes:02}")
    }
}

fn refresh_tray_labels(shared: &Shared) {
    let settings = shared.settings.lock().unwrap().clone();
    let playing = shared.playing.lock().unwrap().is_some();
    if let Some(tray) = shared.tray.lock().unwrap().as_ref() {
        let arabic = settings.is_arabic();
        let _ = tray.open.set_text(if arabic { "فتح عِمران" } else { "Open Emran" });
        let _ = tray.stop.set_text(if arabic { "إيقاف الأذان" } else { "Stop Adhan" });
        let _ = tray.stop.set_enabled(playing);
        let _ = tray.mute.set_text(if arabic { "كتم الأذان" } else { "Mute adhan" });
        let _ = tray.mute.set_checked(settings.muted);
        let _ = tray.quit.set_text(if arabic { "خروج" } else { "Quit" });
    }
}

fn close_card(app: &AppHandle) {
    if let Some(card) = app.get_webview_window("adhan") {
        let _ = card.destroy();
    }
}

fn stop_sound(app: &AppHandle) {
    let shared = app.state::<Shared>();
    shared.audio.stop();
    *shared.playing.lock().unwrap() = None;
    close_card(app);
    refresh_tray_labels(&shared);
    notify_ui(app);
}

fn sound_finished(app: &AppHandle, id: u64) {
    let shared = app.state::<Shared>();
    let mut playing = shared.playing.lock().unwrap();
    if *playing != Some(id) {
        return;
    }
    *playing = None;
    drop(playing);
    close_card(app);
    refresh_tray_labels(&shared);
    notify_ui(app);
}

fn start_sound(app: &AppHandle, prayer_key: &str) {
    let shared = app.state::<Shared>();
    let settings = shared.settings.lock().unwrap().clone();
    let asset = audio::choose(prayer_key, &settings.voice, settings.full, &settings.fajr_sound);
    let id = shared.next_sound.fetch_add(1, Ordering::Relaxed);
    *shared.playing.lock().unwrap() = Some(id);
    shared.audio.play(id, asset, audio::gain_for(settings.loudness));
    refresh_tray_labels(&shared);
    notify_ui(app);
}

/// A small always-on-top card that does not take focus, because desktop notifications can't hold a Stop button.
fn show_card(app: &AppHandle, title: String) {
    *app.state::<Shared>().card_title.lock().unwrap() = title;
    close_card(app);
    const WIDTH: f64 = 460.0;
    const HEIGHT: f64 = 196.0;
    const MARGIN: f64 = 24.0;
    let built = WebviewWindowBuilder::new(app, "adhan", WebviewUrl::App("adhan.html".into()))
        .title("عِمران")
        .inner_size(WIDTH, HEIGHT)
        .resizable(false)
        .decorations(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .focused(false)
        .build();
    let card = match built {
        Ok(card) => card,
        Err(error) => {
            eprintln!("stop card could not open: {error}");
            return;
        }
    };
    if let Ok(Some(monitor)) = app.primary_monitor() {
        let scale = monitor.scale_factor();
        let size = monitor.size();
        let origin = monitor.position();
        let x = origin.x as f64 + size.width as f64 - (WIDTH + MARGIN) * scale;
        let y = origin.y as f64 + size.height as f64 - (HEIGHT + MARGIN * 2.0) * scale;
        let _ = card.set_position(PhysicalPosition::new(x as i32, y as i32));
    }
}

fn fire_adhan(app: &AppHandle, prayer: Prayer, day: Date) {
    let settings = app.state::<Shared>().settings.lock().unwrap().clone();
    if !bell_on(&settings, prayer) {
        return;
    }
    let arabic = settings.is_arabic();
    let name = prayer_name(prayer, arabic, day);
    let city = short_city(&settings);
    let (title, body) = match (prayer, arabic) {
        (Prayer::Sunrise, true) => ("شروق الشمس - انتهاء وقت الفجر".to_string(), format!("لقد حان وقت شروق الشمس في {city} وانتهى وقت صلاة الفجر.")),
        (Prayer::Sunrise, false) => ("Sunrise - Fajr Ended".to_string(), format!("Sunrise time in {city}. Fajr prayer has ended.")),
        (_, true) => (format!("صلاة {name}"), format!("حان الآن وقت صلاة {name} في {city}")),
        (_, false) => (format!("{name} Prayer"), format!("It is now time for {name} prayer in {city}")),
    };
    if let Err(error) = app.notification().builder().title(&title).body(&body).show() {
        eprintln!("notification failed: {error}");
    }
    // Quiet hours: the notification still comes, the adhan stays silent (the phone vibrates instead).
    let local = settings.options().zone.to_datetime(Timestamp::now());
    let quiet = settings.quiet.as_ref().is_some_and(|q| q.covers(local.date().weekday().to_monday_zero_offset() as u8, local.hour() as u16 * 60 + local.minute() as u16));
    // Sunrise is a reminder that Fajr's time is over, never an adhan.
    if !settings.muted && !quiet && prayer != Prayer::Sunrise {
        if let Some(r) = app.state::<Shared>().reciting.get() {
            r.control("pause");
        }
        start_sound(app, prayer.key());
        show_card(app, title);
    }
}

/// The phone's quiet "Asr in 15 min" notice, once per adhan (never Sunrise).
fn countdown(app: &AppHandle, settings: &Settings, options: &Options, now: Timestamp, announced: &mut i64) {
    if settings.countdown == 0 {
        return;
    }
    let mut event = next_event(now, options);
    if event.prayer == Prayer::Sunrise {
        event = next_event(event.instant, options);
    }
    let left = event.instant.as_second() - now.as_second();
    if left > settings.countdown as i64 * 60 || left <= 0 || *announced == event.instant.as_second() || !bell_on(settings, event.prayer) {
        return;
    }
    *announced = event.instant.as_second();
    let arabic = settings.is_arabic();
    let name = prayer_name(event.prayer, arabic, event.at.date());
    let minutes = (left + 59) / 60;
    let at = clock(event.at, settings.clock24, arabic);
    let (title, body) = if arabic {
        let span = match minutes {
            1 => "دقيقة".to_string(),
            2 => "دقيقتين".to_string(),
            3..=10 => format!("{minutes} دقائق"),
            _ => format!("{minutes} دقيقة"),
        };
        (format!("{name} بعد {span}"), format!("الأذان الساعة {at}"))
    } else {
        (format!("{name} in {minutes} min"), format!("Adhan at {at}"))
    };
    let _ = app.notification().builder().title(&title).body(&body).show();
}

/// Checks the wall clock twice a second instead of sleeping until the prayer, so it stays right
/// after suspend, a clock change or a new city.
fn run_scheduler(app: AppHandle) {
    let mut cursor = Timestamp::now();
    let mut last_line = String::new();
    let mut last_day: Option<Date> = None;
    let mut last_next = 0i64;
    let mut announced = 0i64;
    loop {
        std::thread::sleep(Duration::from_millis(500));
        let shared = app.state::<Shared>();
        let settings = shared.settings.lock().unwrap().clone();
        let options = settings.options();
        let now = Timestamp::now();

        let clock_went_back = cursor.as_second() - now.as_second() > 5;
        if shared.rearm.swap(false, Ordering::SeqCst) || clock_went_back {
            cursor = now;
        }
        loop {
            let event = next_event(cursor, &options);
            if event.instant > now {
                break;
            }
            cursor = event.instant;
            if now.as_second() - event.instant.as_second() <= LATE_LIMIT_SECONDS {
                fire_adhan(&app, event.prayer, event.at.date());
            }
        }

        let next = next_event(now, &options);
        countdown(&app, &settings, &options, now, &mut announced);
        let day = options.zone.to_datetime(now).date();
        if last_day != Some(day) || last_next != next.instant.as_second() {
            last_day = Some(day);
            last_next = next.instant.as_second();
            notify_ui(&app);
        }
        let line = tray_line(&settings, &next, now);
        if line != last_line {
            if let Some(tray) = shared.tray.lock().unwrap().as_ref() {
                let _ = tray.info.set_text(&line);
                let _ = tray.icon.set_tooltip(Some(line.clone()));
            }
            last_line = line;
        }
    }
}

fn store_settings(app: &AppHandle, settings: Settings) {
    let shared = app.state::<Shared>();
    if let Err(error) = settings.save(&shared.path) {
        eprintln!("settings could not be saved: {error}");
    }
    *shared.settings.lock().unwrap() = settings;
    shared.rearm.store(true, Ordering::SeqCst);
    refresh_tray_labels(&shared);
    notify_ui(app);
}

fn set_muted(app: &AppHandle, muted: bool) {
    let mut settings = app.state::<Shared>().settings.lock().unwrap().clone();
    settings.muted = muted;
    store_settings(app, settings);
    if muted {
        stop_sound(app);
    }
}

fn show_main(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

#[tauri::command]
fn get_snapshot(shared: State<Shared>, offset: i32) -> Snapshot {
    snapshot(&shared, offset.clamp(-365, 365))
}

#[derive(Serialize)]
struct CityRow {
    name: &'static str,
    name_ar: &'static str,
    lat: f64,
    lon: f64,
    zone: &'static str,
}

#[tauri::command]
fn get_cities() -> Vec<CityRow> {
    CITIES.iter().map(|c| CityRow { name: c.name, name_ar: c.name_ar, lat: c.lat, lon: c.lon, zone: c.zone }).collect()
}

#[tauri::command]
fn system_zone() -> String {
    settings::system_zone()
}

/// Autostart has its own command, because it must change the operating system first.
#[tauri::command]
fn update_settings(app: AppHandle, shared: State<Shared>, new: Settings) {
    let autostart = shared.settings.lock().unwrap().autostart;
    store_settings(&app, Settings { autostart, ..new }.sanitized());
}

#[tauri::command]
fn set_autostart(app: AppHandle, shared: State<Shared>, on: bool) -> bool {
    let launcher = app.autolaunch();
    let result = if on { launcher.enable() } else { launcher.disable() };
    if let Err(error) = result {
        eprintln!("autostart change failed: {error}");
    }
    let actual = launcher.is_enabled().unwrap_or(false);
    let mut settings = shared.settings.lock().unwrap().clone();
    settings.autostart = actual;
    store_settings(&app, settings);
    actual
}

#[tauri::command]
fn toggle_mute(app: AppHandle, shared: State<Shared>) {
    let muted = shared.settings.lock().unwrap().muted;
    set_muted(&app, !muted);
}

#[tauri::command]
fn toggle_bell(app: AppHandle, shared: State<Shared>, prayer: String) {
    let mut settings = shared.settings.lock().unwrap().clone();
    let bell = match prayer.as_str() {
        "Fajr" => &mut settings.bells.fajr,
        "Sunrise" => &mut settings.bells.sunrise,
        "Dhuhr" => &mut settings.bells.dhuhr,
        "Asr" => &mut settings.bells.asr,
        "Maghrib" => &mut settings.bells.maghrib,
        "Isha" => &mut settings.bells.isha,
        _ => return,
    };
    *bell = !*bell;
    store_settings(&app, settings);
}

#[tauri::command]
fn preview_adhan(app: AppHandle, prayer: String) {
    let key = if prayer == "Fajr" { "Fajr" } else { "Maghrib" };
    start_sound(&app, key);
}

#[tauri::command]
fn stop_adhan(app: AppHandle) {
    stop_sound(&app);
}

/// Small saved things from the pages: bookmarks, the last ayah read, tasbeeh counts.
#[tauri::command]
fn store_get(shared: State<Shared>, key: String) -> serde_json::Value {
    shared.store.lock().unwrap().get(&key).cloned().unwrap_or(serde_json::Value::Null)
}

#[tauri::command]
fn store_set(shared: State<Shared>, key: String, value: serde_json::Value) {
    let mut store = shared.store.lock().unwrap();
    store.insert(key, value);
    let temporary = shared.store_path.with_extension("json.tmp");
    let written = serde_json::to_vec(&*store).ok().and_then(|bytes| std::fs::write(&temporary, bytes).ok());
    if written.is_some() {
        let _ = std::fs::rename(&temporary, &shared.store_path);
    }
}

#[derive(Serialize)]
struct MushafPage {
    svg: String,
    width: f32,
}

#[tauri::command]
async fn mushaf_page(page: u16, width: f32, height: f32, theme: String) -> MushafPage {
    let image = mushaf::draw(page.clamp(1, 604), width.max(100.0), height.max(100.0), &theme);
    MushafPage { svg: image.svg, width: image.width }
}

#[derive(Serialize)]
struct ReciterInfo {
    id: &'static str,
    ar: &'static str,
    en: &'static str,
    whole: bool,
    bytes_per_word: u32,
    installed: Vec<u16>,
    bytes: u64,
}

fn reciting(shared: &Shared) -> &recite::Reciting {
    shared.reciting.get().expect("recitation started in setup")
}

#[tauri::command]
fn reciters(shared: State<Shared>) -> Vec<ReciterInfo> {
    let store = reciting(&shared).store();
    recite::RECITERS
        .iter()
        .map(|r| ReciterInfo { id: r.id, ar: r.ar, en: r.en, whole: r.whole_surah(), bytes_per_word: r.bytes_per_word, installed: store.installed_surahs(r.id), bytes: store.bytes(r.id) })
        .collect()
}

#[derive(Serialize, Clone)]
struct Progress {
    reciter: String,
    surah: u16,
    done: usize,
    total: usize,
}

/// The only network call in the app, and only when the user presses download.
#[tauri::command]
async fn audio_download(app: AppHandle, reciter: String, surah: u16) -> Result<(), String> {
    let r = recite::find(&reciter).ok_or("unknown reciter")?;
    let surah = surah.clamp(1, 114);
    let shared = app.state::<Shared>();
    let cancel = shared.download_cancel.clone();
    cancel.store(false, Ordering::SeqCst);
    let ayat = mushaf::ayah_count(surah);
    let handle = app.clone();
    let id = reciter.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let shared = handle.state::<Shared>();
        reciting(&shared).store().download(r, surah, ayat, &cancel, |done, total| {
            let _ = handle.emit("audio-progress", Progress { reciter: id.clone(), surah, done, total });
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
fn audio_cancel(shared: State<Shared>) {
    shared.download_cancel.store(true, Ordering::SeqCst);
}

#[tauri::command]
fn audio_remove(shared: State<Shared>, reciter: String) -> Result<(), String> {
    reciting(&shared).control("stop");
    reciting(&shared).store().remove(&reciter).map_err(|e| e.to_string())
}

#[tauri::command]
fn recite_play(shared: State<Shared>, reciter: String, surah: u16, ayah: u16) -> Result<(), String> {
    let r = recite::find(&reciter).ok_or("unknown reciter")?;
    let surah = surah.clamp(1, 114);
    shared.audio.stop();
    reciting(&shared).play(r, surah, ayah, mushaf::ayah_count(surah))
}

#[tauri::command]
fn recite_enqueue(shared: State<Shared>, reciter: String, surah: u16) -> Result<(), String> {
    let r = recite::find(&reciter).ok_or("unknown reciter")?;
    let surah = surah.clamp(1, 114);
    reciting(&shared).enqueue(r, surah, mushaf::ayah_count(surah))
}

#[tauri::command]
fn recite_repeat(shared: State<Shared>, mode: u8) { reciting(&shared).set_repeat(mode); }

#[tauri::command]
fn recite_jump(shared: State<Shared>, surah: u16) { reciting(&shared).jump(surah); }

#[tauri::command]
fn recite_remove(shared: State<Shared>, surah: u16) { reciting(&shared).remove(surah); }

#[tauri::command]
fn recite_preview(shared: State<Shared>, reciter: String) {
    if let Some(r) = recite::find(&reciter) {
        reciting(&shared).preview(r);
    }
}

#[tauri::command]
fn recite_control(shared: State<Shared>, action: String) {
    reciting(&shared).control(&action);
}

#[derive(Serialize)]
struct TafsirPackRow { id: &'static str, ar: &'static str, en: &'static str, bytes: u64 }

#[derive(Serialize)]
struct TafsirList { installed: Vec<tafsir::Edition>, packs: Vec<TafsirPackRow> }

#[tauri::command]
fn tafsir_list(lib: State<tafsir::Library>) -> TafsirList {
    let installed = lib.installed();
    let packs = tafsir::PACKS.iter().filter(|p| !installed.iter().any(|e| e.id == p.id))
        .map(|p| TafsirPackRow { id: p.id, ar: p.ar, en: p.en, bytes: p.bytes }).collect();
    TafsirList { installed, packs }
}

#[tauri::command]
fn tafsir_get(lib: State<tafsir::Library>, id: String, surah: u16, ayah: u16) -> Option<tafsir::Text> {
    lib.get(&id, surah.clamp(1, 114), ayah.max(1))
}

#[derive(Clone, Serialize)]
struct TafsirProgress { id: String, done: u64, total: u64 }

#[tauri::command]
async fn tafsir_download(app: AppHandle, id: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let lib = app.state::<tafsir::Library>();
        lib.download(&id, |done, total| { let _ = app.emit("tafsir-progress", TafsirProgress { id: id.clone(), done, total }); })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn tafsir_import(app: AppHandle, data: Vec<u8>) -> Result<tafsir::Edition, String> {
    tauri::async_runtime::spawn_blocking(move || app.state::<tafsir::Library>().import(&data)).await.map_err(|e| e.to_string())?
}

#[tauri::command]
fn tafsir_delete(lib: State<tafsir::Library>, id: String) -> Result<(), String> {
    lib.delete(&id)
}

/// Every 12 hours (first a minute after start): is a newer Emran Desktop out? Tell once per version.
fn watch_updates(app: AppHandle) {
    std::thread::sleep(Duration::from_secs(60));
    loop {
        if let Some(latest) = update::latest() {
            let watch = app.state::<update::Watch>();
            let current = { let mut s = watch.status.lock().unwrap(); s.latest = Some(latest.clone()); s.checked = true; s.current.clone() };
            let _ = app.emit("update-status", watch.status.lock().unwrap().clone());
            let shared = app.state::<Shared>();
            let on = shared.settings.lock().unwrap().update_notice;
            let told = shared.store.lock().unwrap().get("update_told").and_then(|v| v.as_str().map(str::to_string));
            if on && update::newer(&latest, &current) && told.as_deref() != Some(latest.as_str()) {
                let ar = shared.settings.lock().unwrap().lang != "en";
                let (title, body) = if ar {
                    (format!("إصدار جديد من عِمران: {latest}"), "افتح الإعدادات ← التحديثات".to_string())
                } else {
                    (format!("Emran {latest} is out"), "Settings > Updates".to_string())
                };
                if app.notification().builder().title(&title).body(&body).show().is_ok() {
                    let mut store = shared.store.lock().unwrap();
                    store.insert("update_told".into(), serde_json::Value::String(latest.clone()));
                    let _ = std::fs::write(&shared.store_path, serde_json::to_string(&*store).unwrap_or_default());
                }
            }
        }
        std::thread::sleep(Duration::from_secs(12 * 3600));
    }
}

#[tauri::command]
fn update_status(watch: State<update::Watch>) -> update::Status { watch.status.lock().unwrap().clone() }

/// Opens the release page in the system browser (the only address this can open).
#[tauri::command]
fn open_releases() {
    #[cfg(target_os = "windows")]
    let _ = std::process::Command::new("cmd").args(["/C", "start", "", update::RELEASES]).spawn();
    #[cfg(not(target_os = "windows"))]
    let _ = std::process::Command::new("xdg-open").arg(update::RELEASES).spawn();
}

fn now_ms() -> i64 { Timestamp::now().as_millisecond() }
fn app_ar(app: &AppHandle) -> bool { app.state::<Shared>().settings.lock().unwrap().lang != "en" }

#[derive(Serialize)]
struct KhatmahRow { id: String, name: String, done: usize, members: usize }
#[derive(Serialize)]
struct KhatmahOverview { groups: Vec<KhatmahRow>, name: String, avatar: u8 }

#[tauri::command]
fn khatmah_overview(store: State<khatmah::Store>) -> KhatmahOverview {
    let (name, avatar) = store.profile();
    let groups = store.groups().into_iter().map(|(g, _)| KhatmahRow { id: g.id.clone(), name: g.name.clone(), done: g.done_count(), members: g.active().len() }).collect();
    KhatmahOverview { groups, name, avatar }
}

#[derive(Serialize)]
struct JuzView { n: u8, state: khatmah::JuzState, by: Option<String>, at: i64 }
#[derive(Serialize)]
struct MemberView { id: String, name: String, avatar: u8, done: usize, reading: Vec<u8>, active: bool }
#[derive(Serialize)]
struct GroupView { id: String, name: String, me: Option<String>, owner: bool, members: Vec<MemberView>, juz: Vec<JuzView> }

fn group_view(g: &khatmah::Group, me: Option<String>, owner: bool) -> GroupView {
    let names = g.display_names();
    let members = g.members.values().map(|m| MemberView {
        id: m.id.clone(), name: names.get(&m.id).cloned().unwrap_or_else(|| m.name.clone()), avatar: m.avatar,
        done: g.done_by(&m.id), reading: g.reading_by(&m.id), active: !g.left.contains(&m.id),
    }).collect();
    let juz = (1..=khatmah::JUZ).map(|n| { let h = g.holder(n); JuzView { n, state: h.as_ref().map(|h| h.state).unwrap_or(khatmah::JuzState::None), by: h.as_ref().map(|h| h.by.clone()), at: h.map(|h| h.at).unwrap_or(0) } }).collect();
    GroupView { id: g.id.clone(), name: g.name.clone(), me, owner, members, juz }
}

#[tauri::command]
fn khatmah_group(store: State<khatmah::Store>, id: String) -> Option<GroupView> {
    store.load(&id).map(|(g, me, owner)| group_view(&g, me, owner))
}

/// The creator's first upload happens right away (the relay makes the first writer the owner).
fn sync_soon(app: &AppHandle, id: String) {
    let app = app.clone();
    std::thread::spawn(move || { let _ = app.state::<khatmah::Store>().sync(&id, now_ms()); let _ = app.emit("khatmah-changed", id); });
}

#[tauri::command]
fn khatmah_create(app: AppHandle, store: State<khatmah::Store>, name: String, my_name: String, avatar: u8) -> String {
    let g = store.create(&name, &my_name, avatar);
    sync_soon(&app, g.id.clone());
    g.id
}

#[tauri::command]
fn khatmah_join(app: AppHandle, store: State<khatmah::Store>, invite: String, my_name: String, avatar: u8) -> Result<String, String> {
    let g = store.join(&invite, &my_name, avatar, now_ms())?;
    sync_soon(&app, g.id.clone());
    Ok(g.id)
}

/// Several changes as me: [(juz, "reading"|"done"|"none")]. Returns the juz that were refused (someone else's).
#[tauri::command]
fn khatmah_mark(app: AppHandle, store: State<khatmah::Store>, id: String, changes: Vec<(u8, String)>) -> Vec<u8> {
    let mut refused = Vec::new();
    for (juz, s) in changes {
        let state = match s.as_str() { "reading" => khatmah::JuzState::Reading, "done" => khatmah::JuzState::Done, _ => khatmah::JuzState::None };
        if store.mark(&id, juz, state, now_ms()).is_err() { refused.push(juz); }
    }
    sync_soon(&app, id);
    refused
}

#[tauri::command]
fn khatmah_invite(store: State<khatmah::Store>, id: String) -> Option<String> { store.invite(&id) }

#[derive(Serialize)]
struct SyncResult { changed: bool, ended: bool, news: Vec<String> }

#[tauri::command]
async fn khatmah_sync(app: AppHandle, id: String) -> Option<SyncResult> {
    tauri::async_runtime::spawn_blocking(move || {
        let ar = app_ar(&app);
        let c = app.state::<khatmah::Store>().sync(&id, now_ms())?;
        Some(SyncResult { changed: c.after != c.before, ended: c.ended, news: if c.ended { vec![] } else { khatmah::news(&c.before, &c.after, c.me.as_deref(), ar) } })
    }).await.ok().flatten()
}

#[tauri::command]
async fn khatmah_leave(app: AppHandle, id: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || app.state::<khatmah::Store>().leave(&id)).await.map_err(|e| e.to_string())?
}

#[tauri::command]
async fn khatmah_end(app: AppHandle, id: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || app.state::<khatmah::Store>().end(&id)).await.map_err(|e| e.to_string())?
}

/// Every 15 minutes while any group exists: sync each and post friends' news, as the phone's worker does.
fn khatmah_background(app: AppHandle) {
    std::thread::sleep(Duration::from_secs(90));
    loop {
        let store = app.state::<khatmah::Store>();
        for (g, _) in store.groups() {
            let Some(c) = store.sync(&g.id, now_ms()) else { continue };
            let ar = app_ar(&app);
            let lines = if c.ended { vec![if ar { "أنهى صاحب المجموعة الختمة للجميع".to_string() } else { "The creator ended this group for everyone".to_string() }] } else { khatmah::news(&c.before, &c.after, c.me.as_deref(), ar) };
            if !lines.is_empty() {
                let _ = app.notification().builder().title(&c.before.name).body(&lines.join("\n")).show();
                let _ = app.emit("khatmah-changed", g.id.clone());
            }
        }
        std::thread::sleep(Duration::from_secs(15 * 60));
    }
}

#[tauri::command]
fn hadith_books() -> Vec<hadith::BookInfo> {
    hadith::books()
}

#[tauri::command]
async fn hadith_search(query: String) -> Vec<hadith::Hit> {
    hadith::search(&query)
}

#[tauri::command]
fn hadith_chapters(book: String) -> Vec<hadith::Chapter> {
    hadith::chapters(&book)
}

#[tauri::command]
fn hadith_chapter(book: String, chapter: u16) -> Vec<hadith::Hadith> {
    hadith::load(&book, chapter)
}

fn from_epoch_day(day: i64) -> Option<Date> {
    Date::constant(1970, 1, 1).checked_add(day.days()).ok()
}

#[derive(Serialize)]
struct MonthDay {
    hijri: u8,
    day: i8,
    month: i8,
    today: bool,
}

#[derive(Serialize)]
struct HijriMonth {
    year: i32,
    month: u8,
    /// How many empty cells come before the first day, in a week that starts on Saturday.
    lead: i8,
    days: Vec<MonthDay>,
}

#[tauri::command]
fn hijri_month(shared: State<Shared>, year: i32, month: u8) -> Option<HijriMonth> {
    let (mut year, mut month) = (year, month);
    if month == 0 {
        year -= 1;
        month = 12;
    } else if month == 13 {
        year += 1;
        month = 1;
    }
    let (start, length) = hijri::month_start(year, month)?;
    let today = today_in_zone(&shared.settings.lock().unwrap().options());
    let first = from_epoch_day(start)?;
    Some(HijriMonth {
        year,
        month,
        lead: (first.weekday().to_monday_one_offset() + 1) % 7,
        days: (0..length as i64)
            .filter_map(|i| from_epoch_day(start + i).map(|d| MonthDay { hijri: i as u8 + 1, day: d.day(), month: d.month(), today: d == today }))
            .collect(),
    })
}

#[derive(Serialize)]
struct Occasion {
    key: &'static str,
    days_left: i64,
    day: i8,
    month: i8,
    year: i16,
    weekday: i8,
}

/// The next time each occasion falls, nearest first.
#[tauri::command]
fn occasions(shared: State<Shared>) -> Vec<Occasion> {
    const LIST: [(&str, u8, u8); 6] = [("new_year", 1, 1), ("ashura", 1, 10), ("ramadan", 9, 1), ("eid_fitr", 10, 1), ("arafah", 12, 9), ("eid_adha", 12, 10)];
    let today = today_in_zone(&shared.settings.lock().unwrap().options());
    let mut found: Vec<Occasion> = LIST
        .iter()
        .filter_map(|&(key, month, day)| {
            (0..400i64).find_map(|offset| {
                let date = add_days(today, offset as i32);
                let h = hijri::from_gregorian(date)?;
                (h.month == month && h.day == day).then(|| Occasion { key, days_left: offset, day: date.day(), month: date.month(), year: date.year(), weekday: date.weekday().to_monday_one_offset() })
            })
        })
        .collect();
    found.sort_by_key(|o| o.days_left);
    found
}

#[derive(Serialize)]
struct CardText {
    title: String,
    stop: &'static str,
    arabic: bool,
}

#[tauri::command]
fn get_card(shared: State<Shared>) -> CardText {
    let arabic = shared.settings.lock().unwrap().is_arabic();
    CardText { title: shared.card_title.lock().unwrap().clone(), stop: if arabic { "إيقاف الأذان" } else { "Stop Adhan" }, arabic }
}

fn build_tray(app: &AppHandle) -> tauri::Result<Tray> {
    let info = MenuItem::with_id(app, "info", "…", false, None::<&str>)?;
    let open = MenuItem::with_id(app, "open", "Open", true, None::<&str>)?;
    let stop = MenuItem::with_id(app, "stop", "Stop", false, None::<&str>)?;
    let mute = CheckMenuItem::with_id(app, "mute", "Mute", true, false, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?;
    let first = PredefinedMenuItem::separator(app)?;
    let second = PredefinedMenuItem::separator(app)?;
    let menu = Menu::with_items(app, &[&info, &first, &open, &stop, &mute, &second, &quit])?;
    let icon = TrayIconBuilder::with_id("emran")
        .icon(app.default_window_icon().cloned().expect("bundled icon"))
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id.as_ref() {
            "open" => show_main(app),
            "stop" => stop_sound(app),
            "mute" => {
                let muted = app.state::<Shared>().settings.lock().unwrap().muted;
                set_muted(app, !muted);
            }
            "quit" => app.exit(0),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = event {
                show_main(tray.app_handle());
            }
        })
        .build(app)?;
    Ok(Tray { icon, info, open, stop, mute, quit })
}

pub fn run() {
    // WebKitGTK's DMABUF renderer leaves the window blank without a GPU-backed display (seen on X11).
    // On Wayland it stays on: it draws with the graphics card and is far smoother.
    #[cfg(target_os = "linux")]
    if std::env::var_os("WEBKIT_DISABLE_DMABUF_RENDERER").is_none() && std::env::var_os("WAYLAND_DISPLAY").is_none() {
        std::env::set_var("WEBKIT_DISABLE_DMABUF_RENDERER", "1");
    }

    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| show_main(app)))
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_autostart::init(MacosLauncher::LaunchAgent, Some(vec![HIDDEN_FLAG])))
        .setup(|app| {
            let handle = app.handle().clone();
            let path = app.path().app_config_dir()?.join("settings.json");
            let mut loaded = Settings::load(&path);
            loaded.autostart = app.autolaunch().is_enabled().unwrap_or(false);
            let finished_handle = handle.clone();
            let audio = Audio::spawn(move |id| sound_finished(&finished_handle, id));
            let store_path = path.with_file_name("store.json");
            let _ = std::fs::create_dir_all(path.parent().unwrap_or(std::path::Path::new(".")));
            let saved = std::fs::read_to_string(&store_path).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default();
            app.manage(Shared {
                settings: Mutex::new(loaded),
                path,
                store: Mutex::new(saved),
                store_path,
                audio,
                next_sound: AtomicU64::new(1),
                playing: Mutex::new(None),
                rearm: AtomicBool::new(false),
                tray: Mutex::new(None),
                card_title: Mutex::new(String::new()),
                reciting: OnceLock::new(),
                download_cancel: Arc::new(AtomicBool::new(false)),
            });
            app.manage(update::Watch { status: std::sync::Mutex::new(update::Status { current: app.package_info().version.to_string(), latest: None, checked: false }) });
            let update_handle = handle.clone();
            std::thread::spawn(move || watch_updates(update_handle));
            app.manage(khatmah::Store::new(app.path().app_data_dir()?.join("khatmah.json")));
            let khatmah_handle = handle.clone();
            std::thread::spawn(move || khatmah_background(khatmah_handle));
            app.manage(tafsir::Library::new(app.path().app_data_dir()?.join("tafsir")));
            let audio_root = app.path().app_data_dir()?.join("audio");
            let recite_handle = handle.clone();
            let reciting = recite::Reciting::spawn(recite::Store::new(audio_root), move |state| {
                let _ = recite_handle.emit("recite", state);
            });
            let _ = app.state::<Shared>().reciting.set(reciting);
            let tray = build_tray(&handle)?;
            let shared = app.state::<Shared>();
            *shared.tray.lock().unwrap() = Some(tray);
            refresh_tray_labels(&shared);
            if !std::env::args().any(|arg| arg == HIDDEN_FLAG) {
                show_main(&handle);
            }
            let scheduler_handle = handle.clone();
            std::thread::spawn(move || run_scheduler(scheduler_handle));
            Ok(())
        })
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                if window.label() == "main" {
                    api.prevent_close();
                    let _ = window.hide();
                } else if window.label() == "adhan" {
                    stop_sound(window.app_handle());
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            get_snapshot,
            get_cities,
            system_zone,
            update_settings,
            set_autostart,
            toggle_mute,
            toggle_bell,
            store_get,
            store_set,
            hadith_books,
            reciters,
            audio_download,
            audio_cancel,
            audio_remove,
            recite_play,
            recite_preview,
            recite_control,
            recite_enqueue,
            recite_repeat,
            recite_jump,
            recite_remove,
            hadith_search,
            mushaf_page,
            hadith_chapters,
            hadith_chapter,
            hijri_month,
            occasions,
            preview_adhan,
            stop_adhan,
            get_card,
            tafsir_list,
            tafsir_get,
            tafsir_download,
            tafsir_import,
            tafsir_delete,
            update_status,
            open_releases,
            khatmah_overview,
            khatmah_group,
            khatmah_create,
            khatmah_join,
            khatmah_mark,
            khatmah_invite,
            khatmah_sync,
            khatmah_leave,
            khatmah_end
        ])
        .run(tauri::generate_context!())
        .expect("error while running Emran");
}
