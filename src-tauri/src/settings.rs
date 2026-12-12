//! Saved preferences. Defaults match the Android app: Aleppo, Muslim World League, Shafi'i Asr.

use emran_core::prayer::{self, Adjustments, AsrSchool, HighLatitudeRule, Method, Options};
use serde::{Deserialize, Serialize};
use std::{fs, io, path::Path};

pub const VOICES: [&str; 3] = ["ahmad_alnafees", "mishary_alafasy", "saad_alghamdi"];
pub const DEFAULT_LOUDNESS: u32 = 45;
const MAX_OFFSET: i32 = 120;
const MAX_IQAMA: i32 = 90;

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Offsets {
    pub fajr: i32,
    pub sunrise: i32,
    pub dhuhr: i32,
    pub asr: i32,
    pub maghrib: i32,
    pub isha: i32,
}

/// The bell on Home, one per prayer. Off means no notification and no adhan for that prayer.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Bells {
    pub fajr: bool,
    pub sunrise: bool,
    pub dhuhr: bool,
    pub asr: bool,
    pub maghrib: bool,
    pub isha: bool,
}

impl Default for Bells {
    fn default() -> Self {
        Bells { fajr: true, sunrise: true, dhuhr: true, asr: true, maghrib: true, isha: true }
    }
}

/// Minutes between the adhan and the iqama. These are the phone's starting points; mosques differ.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct IqamaMinutes {
    pub fajr: i32,
    pub dhuhr: i32,
    pub asr: i32,
    pub maghrib: i32,
    pub isha: i32,
}

impl Default for IqamaMinutes {
    fn default() -> Self {
        IqamaMinutes { fajr: 25, dhuhr: 20, asr: 20, maghrib: 5, isha: 20 }
    }
}

/// Days are a bitmask, Monday = bit 0; minutes after midnight; an end before the start runs past midnight.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Quiet {
    pub days: u8,
    pub start: u16,
    pub end: u16,
}

impl Quiet {
    /// The phone's AdhanPolicy.isQuietNow.
    pub fn covers(&self, weekday_monday_zero: u8, minute: u16) -> bool {
        let today = weekday_monday_zero;
        let yesterday = (today + 6) % 7;
        let on = |d: u8| (self.days >> d) & 1 == 1;
        if self.start <= self.end {
            on(today) && minute >= self.start && minute < self.end
        } else {
            (on(today) && minute >= self.start) || (on(yesterday) && minute < self.end)
        }
    }
}

pub const LEAD_CHOICES: [u32; 6] = [0, 5, 10, 15, 20, 30];

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Settings {
    pub lang: String,
    /// A preset's English name, or "custom" for typed coordinates.
    pub city: String,
    pub lat: f64,
    pub lon: f64,
    pub zone: String,
    pub method: String,
    pub school: String,
    pub high_lat: String,
    pub offsets: Offsets,
    pub bells: Bells,
    pub iqama: IqamaMinutes,
    pub voice: String,
    pub full: bool,
    /// Empty for the adhan, or the voice whose "الصلاة خير من النوم" plays at Fajr.
    pub fajr_sound: String,
    pub loudness: u32,
    pub muted: bool,
    pub clock24: bool,
    pub autostart: bool,
    pub onboarded: bool,
    pub quiet: Option<Quiet>,
    /// Minutes before each adhan for the quiet countdown notification; 0 is off.
    pub countdown: u32,
    pub reciter: String,
    /// One quiet notification when a new version of Emran Desktop is out (the phone's Settings > Updates switch).
    pub update_notice: bool,
}

impl Default for Settings {
    fn default() -> Self {
        Settings {
            lang: "ar".into(),
            city: "Aleppo, Syria".into(),
            lat: prayer::DEFAULT_LATITUDE,
            lon: prayer::DEFAULT_LONGITUDE,
            zone: prayer::DEFAULT_ZONE_ID.into(),
            method: "MWL".into(),
            school: "SHAFII".into(),
            high_lat: "AUTOMATIC".into(),
            offsets: Offsets::default(),
            bells: Bells::default(),
            iqama: IqamaMinutes::default(),
            voice: VOICES[0].into(),
            full: false,
            fajr_sound: String::new(),
            loudness: DEFAULT_LOUDNESS,
            muted: false,
            clock24: true,
            autostart: false,
            onboarded: false,
            quiet: None,
            countdown: 15,
            reciter: "alafasy".into(),
            update_notice: true,
        }
    }
}

impl Settings {
    pub fn load(path: &Path) -> Settings {
        fs::read_to_string(path).ok().and_then(|text| serde_json::from_str::<Settings>(&text).ok()).unwrap_or_default().sanitized()
    }

    /// Writes to a temporary file first, so a crash mid-write cannot lose the settings.
    pub fn save(&self, path: &Path) -> io::Result<()> {
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent)?;
        }
        let temporary = path.with_extension("json.tmp");
        fs::write(&temporary, serde_json::to_vec_pretty(self)?)?;
        fs::rename(temporary, path)
    }

    /// Replaces anything out of range, so a hand-edited file can never break the times.
    pub fn sanitized(mut self) -> Settings {
        let defaults = Settings::default();
        if self.lang != "en" {
            self.lang = defaults.lang.clone();
        }
        if !self.lat.is_finite() || !self.lon.is_finite() || self.lat.abs() > 90.0 || self.lon.abs() > 180.0 {
            self.city = defaults.city.clone();
            self.lat = defaults.lat;
            self.lon = defaults.lon;
            self.zone = defaults.zone.clone();
        }
        if jiff::tz::TimeZone::get(&self.zone).is_err() {
            self.zone = system_zone();
        }
        if Method::from_key(&self.method).is_none_or(|m| m == Method::Custom) {
            self.method = defaults.method.clone();
        }
        if AsrSchool::from_key(&self.school).is_none() {
            self.school = defaults.school.clone();
        }
        if HighLatitudeRule::from_key(&self.high_lat).is_none() {
            self.high_lat = defaults.high_lat.clone();
        }
        for value in [
            &mut self.offsets.fajr,
            &mut self.offsets.sunrise,
            &mut self.offsets.dhuhr,
            &mut self.offsets.asr,
            &mut self.offsets.maghrib,
            &mut self.offsets.isha,
        ] {
            *value = (*value).clamp(-MAX_OFFSET, MAX_OFFSET);
        }
        for value in [&mut self.iqama.fajr, &mut self.iqama.dhuhr, &mut self.iqama.asr, &mut self.iqama.maghrib, &mut self.iqama.isha] {
            *value = (*value).clamp(0, MAX_IQAMA);
        }
        if !VOICES.contains(&self.voice.as_str()) {
            self.voice = defaults.voice.clone();
        }
        if self.fajr_sound != "mishary_alafasy" {
            self.fajr_sound.clear();
        }
        self.loudness = self.loudness.clamp(20, 100);
        if !LEAD_CHOICES.contains(&self.countdown) {
            self.countdown = defaults.countdown;
        }
        if let Some(q) = self.quiet.as_mut() {
            q.days &= 0x7F;
            q.start = q.start.min(1439);
            q.end = q.end.min(1439);
        }
        if crate::recite::find(&self.reciter).is_none() {
            self.reciter = defaults.reciter.clone();
        }
        self
    }

    pub fn options(&self) -> Options {
        Options {
            latitude: self.lat,
            longitude: self.lon,
            zone: prayer::safe_zone(Some(&self.zone)),
            method: Method::from_key(&self.method).unwrap_or(Method::Mwl),
            school: AsrSchool::from_key(&self.school).unwrap_or(AsrSchool::Shafii),
            high_latitude_rule: HighLatitudeRule::from_key(&self.high_lat).unwrap_or(HighLatitudeRule::Automatic),
            adjustments: Adjustments {
                fajr: self.offsets.fajr,
                sunrise: self.offsets.sunrise,
                dhuhr: self.offsets.dhuhr,
                asr: self.offsets.asr,
                maghrib: self.offsets.maghrib,
                isha: self.offsets.isha,
            },
            custom: None,
            use_ramadan_isha_interval: false,
        }
    }

    pub fn is_arabic(&self) -> bool {
        self.lang != "en"
    }
}

/// The computer's own IANA zone, used when coordinates are typed by hand.
#[cfg(test)]
mod tests {
    use super::Quiet;

    #[test]
    fn quiet_windows_follow_the_phone() {
        let q = Quiet { days: 0b0011111, start: 8 * 60, end: 14 * 60 };
        assert!(q.covers(0, 9 * 60));
        assert!(!q.covers(5, 9 * 60));
        assert!(!q.covers(0, 14 * 60));
        let night = Quiet { days: 1 << 4, start: 22 * 60, end: 6 * 60 };
        assert!(night.covers(4, 23 * 60));
        assert!(night.covers(5, 5 * 60));
        assert!(!night.covers(4, 5 * 60));
    }
}

pub fn system_zone() -> String {
    jiff::tz::TimeZone::system().iana_name().unwrap_or("UTC").to_string()
}
