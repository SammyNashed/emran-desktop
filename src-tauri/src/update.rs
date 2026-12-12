//! "A new version is out", like the phone's `UpdateWatch`: every 12 hours (and a minute after start) it asks GitHub
//! for the latest Emran Desktop release; when that is newer than this build, one quiet notification says so, once per
//! version. Nothing is downloaded or installed: Settings > Updates links to the release page. Switch: `update_notice`.

use serde::Serialize;
use std::sync::Mutex;

pub const RELEASES: &str = "https://github.com/SammyNashed/emran-desktop/releases/latest";
const API: &str = "https://api.github.com/repos/SammyNashed/emran-desktop/releases/latest";

#[derive(Serialize, Clone, Default)]
pub struct Status { pub current: String, pub latest: Option<String>, pub checked: bool }

pub struct Watch { pub status: Mutex<Status> }

fn parts(v: &str) -> Vec<u64> { v.trim_start_matches('v').split('.').map(|p| p.trim().parse().unwrap_or(0)).collect() }

pub fn newer(latest: &str, current: &str) -> bool {
    let (a, b) = (parts(latest), parts(current));
    for i in 0..a.len().max(b.len()) {
        let (x, y) = (a.get(i).copied().unwrap_or(0), b.get(i).copied().unwrap_or(0));
        if x != y { return x > y; }
    }
    false
}

/// The latest release's version ("1.2.0"), or None when GitHub can't be reached.
pub fn latest() -> Option<String> {
    let mut r = ureq::get(API).header("User-Agent", "Emran-Desktop").header("Accept", "application/vnd.github+json").call().ok()?;
    let v: serde_json::Value = serde_json::from_str(&r.body_mut().read_to_string().ok()?).ok()?;
    let tag = v["tag_name"].as_str()?.trim_start_matches('v').to_string();
    if tag.is_empty() { None } else { Some(tag) }
}

#[cfg(test)]
mod tests {
    use super::newer;
    #[test]
    fn compares_versions() {
        assert!(newer("1.1.0", "1.0.0"));
        assert!(newer("v1.10.0", "1.9.3"));
        assert!(!newer("1.0.0", "1.0.0"));
        assert!(!newer("0.9", "1.0.0"));
    }
}
