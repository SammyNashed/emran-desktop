//! Desktop notifications with Emran's look: the new icon, and for a prayer the valley as it is at that hour.
//!
//! The Tauri plugin has no way to attach a picture, so this talks to notify-rust (what the plugin uses) directly.
//! The pictures in `art/` are painted by `tools/art/render.sh` from the same `ui/valley.js` the window uses.

use std::path::PathBuf;

use emran_core::prayer::Prayer;
use tauri::{AppHandle, Manager};

const ICON: &[u8] = include_bytes!("../icons/128x128.png");

/// Square on Linux (servers show it as the icon), a wide strip inside the toast on Windows.
macro_rules! picture {
    ($name:literal) => {
        if cfg!(windows) { &include_bytes!(concat!("../art/wide-", $name, ".jpg"))[..] } else { &include_bytes!(concat!("../art/square-", $name, ".jpg"))[..] }
    };
}

fn art(prayer: Prayer) -> (&'static str, &'static [u8]) {
    match prayer {
        Prayer::Fajr => ("fajr", picture!("fajr")),
        Prayer::Sunrise => ("sunrise", picture!("sunrise")),
        Prayer::Dhuhr => ("dhuhr", picture!("dhuhr")),
        Prayer::Asr => ("asr", picture!("asr")),
        Prayer::Maghrib => ("maghrib", picture!("maghrib")),
        Prayer::Isha => ("isha", picture!("isha")),
    }
}

/// Notification servers read pictures from disk. Written once per version, and again if someone cleared the cache.
fn on_disk(app: &AppHandle, name: &str, bytes: &[u8]) -> Option<PathBuf> {
    let dir = app.path().app_cache_dir().ok()?.join("art").join(app.package_info().version.to_string());
    let path = dir.join(name);
    if std::fs::metadata(&path).map(|m| m.len()).ok() != Some(bytes.len() as u64) {
        std::fs::create_dir_all(&dir).ok()?;
        std::fs::write(&path, bytes).ok()?;
    }
    Some(path)
}

/// Shows one notification. A missing picture never stops it: the words matter most. True when the system took it.
pub fn show(app: &AppHandle, title: &str, body: &str, prayer: Option<Prayer>) -> bool {
    let mut n = notify_rust::Notification::new();
    n.summary(title).body(body).appname("Emran");
    #[cfg(target_os = "linux")]
    match on_disk(app, "emran.png", ICON) {
        Some(path) => { n.icon(&path.to_string_lossy()); }
        None => { n.auto_icon(); }
    }
    #[cfg(not(target_os = "linux"))]
    let _ = ICON;
    if let Some((name, bytes)) = prayer.map(art) {
        if let Some(path) = on_disk(app, &format!("{name}.jpg"), bytes) {
            n.image_path(&path.to_string_lossy());
        }
    }
    // Windows shows the name and icon of the installed app; a build run from target/ has none registered.
    #[cfg(windows)]
    {
        let dir = std::env::current_exe().ok().and_then(|e| e.parent().map(|d| d.to_path_buf())).unwrap_or_default();
        if !(dir.ends_with("target/debug") || dir.ends_with("target/release")) {
            n.app_id(&app.config().identifier);
        }
    }
    match n.show() {
        Ok(handle) => {
            keep(handle);
            true
        }
        Err(error) => {
            eprintln!("notification failed: {error}");
            false
        }
    }
}

/// GNOME closes a notification when the connection that sent it goes away, so the last few are kept open.
#[cfg(target_os = "linux")]
fn keep(handle: notify_rust::NotificationHandle) {
    use std::{collections::VecDeque, sync::Mutex};
    static SHOWN: Mutex<VecDeque<notify_rust::NotificationHandle>> = Mutex::new(VecDeque::new());
    let mut shown = SHOWN.lock().unwrap();
    shown.push_back(handle);
    if shown.len() > 6 {
        shown.pop_front();
    }
}

#[cfg(not(target_os = "linux"))]
fn keep<T>(_handle: T) {}
