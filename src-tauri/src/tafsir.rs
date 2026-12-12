//! Extra tafsir editions, like the phone's `TafsirLibrary` + `Packs`: Al-Mukhtasar (Arabic and English) is built in
//! and read by the UI from `data/ayah/`; the others are downloaded on request from the same pack host the phone
//! uses, or added from a `.emtafsir` file. Each edition lives in `<app data>/tafsir/<id>/` as `meta.json` plus
//! `<surah>.json` ({"t": [text per ayah], "g": {"ayah": [first, last]}}). Only those names are ever unpacked, so a
//! hostile zip cannot write anywhere else.

use serde::Serialize;
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::fs;
use std::io::{self, Read};
use std::path::PathBuf;
use std::sync::Mutex;

const BASE: &str = "https://sammynashed.github.io/emran-packs/v1/";

/// The phone's downloadable tafsirs (`PackCatalog.kt`): folder id, pack, file, bytes, sha256, Arabic and English names.
pub struct Pack { pub id: &'static str, pack: &'static str, file: &'static str, pub bytes: u64, sha256: &'static str, pub ar: &'static str, pub en: &'static str }

pub const PACKS: &[Pack] = &[
    Pack { id: "muyassar", pack: "tafsir-muyassar", file: "muyassar.zip", bytes: 685_974, sha256: "2236dc2f9e85ab0d8f7bf2caf46167f0b3a1d1f18c2b54dee4a3274d67835c22", ar: "التفسير الميسر", en: "Tafsir Al-Muyassar" },
    Pack { id: "saadi", pack: "tafsir-saadi", file: "saadi.zip", bytes: 1_739_468, sha256: "a110d459951cd2ccf7b7e97bb952acd8916b8ee763c43a753c50ea902a897e5a", ar: "تفسير السعدي", en: "Tafsir As-Sa'di" },
    Pack { id: "jalalayn-ar", pack: "tafsir-jalalayn-ar", file: "jalalayn-ar.zip", bytes: 770_647, sha256: "53e20e3d922f66841f4ef11fd00df08dc4bdc265daddc783fddbbd83937c3dbc", ar: "تفسير الجلالين", en: "Tafsir Al-Jalalayn" },
];

#[derive(Serialize, Clone)]
pub struct Edition { pub id: String, pub lang: String, pub ar: String, pub en: String, pub bytes: u64 }

#[derive(Serialize)]
pub struct Text { pub text: String, pub group: Option<(u16, u16)> }

pub struct Library { dir: PathBuf, cache: Mutex<HashMap<String, serde_json::Value>> }

fn json_name(n: &str) -> bool {
    n == "meta.json" || (n.ends_with(".json") && n.len() <= 8 && n[..n.len() - 5].chars().all(|c| c.is_ascii_digit()) && n.len() > 5)
}

fn clean_id(raw: &str) -> String {
    raw.to_lowercase().chars().filter(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || *c == '-').collect()
}

impl Library {
    pub fn new(dir: PathBuf) -> Self { Library { dir, cache: Mutex::new(HashMap::new()) } }

    /// The editions the user added or downloaded (the built-in Al-Mukhtasar is not listed here).
    pub fn installed(&self) -> Vec<Edition> {
        let mut out = Vec::new();
        let Ok(rd) = fs::read_dir(&self.dir) else { return out };
        let mut dirs: Vec<PathBuf> = rd.flatten().map(|e| e.path()).filter(|p| p.is_dir()).collect();
        dirs.sort();
        for d in dirs {
            let name = d.file_name().and_then(|n| n.to_str()).unwrap_or("");
            if name.starts_with('.') || !d.join("114.json").is_file() { continue; }
            let Ok(meta) = fs::read_to_string(d.join("meta.json")) else { continue };
            let Ok(m) = serde_json::from_str::<serde_json::Value>(&meta) else { continue };
            let bytes = fs::read_dir(&d).map(|r| r.flatten().filter_map(|e| e.metadata().ok()).map(|m| m.len()).sum()).unwrap_or(0);
            out.push(Edition {
                id: name.to_string(),
                lang: m["lang"].as_str().unwrap_or("ar").to_string(),
                ar: m["nameAr"].as_str().unwrap_or(name).to_string(),
                en: m["nameEn"].as_str().unwrap_or(name).to_string(),
                bytes,
            });
        }
        out
    }

    pub fn get(&self, id: &str, surah: u16, ayah: u16) -> Option<Text> {
        let id = clean_id(id);
        let key = format!("{id}/{surah}");
        let mut cache = self.cache.lock().unwrap();
        if !cache.contains_key(&key) {
            if cache.len() > 8 { cache.clear(); }
            let raw = fs::read_to_string(self.dir.join(&id).join(format!("{surah}.json"))).ok()?;
            cache.insert(key.clone(), serde_json::from_str(&raw).ok()?);
        }
        let o = cache.get(&key)?;
        let t = o["t"].as_array()?;
        let group = o["g"][ayah.to_string()].as_array().and_then(|g| Some((g.first()?.as_u64()? as u16, g.get(1)?.as_u64()? as u16)));
        let mut text = t.get(ayah as usize - 1).and_then(|v| v.as_str()).unwrap_or("").to_string();
        if text.trim().is_empty() {
            if let Some((first, _)) = group { text = t.get(first as usize - 1).and_then(|v| v.as_str()).unwrap_or("").to_string(); }
        }
        if text.trim().is_empty() { None } else { Some(Text { text, group }) }
    }

    pub fn delete(&self, id: &str) -> Result<(), String> {
        let id = clean_id(id);
        if id.is_empty() { return Err("no id".into()); }
        self.cache.lock().unwrap().clear();
        match fs::remove_dir_all(self.dir.join(id)) { Err(e) if e.kind() != io::ErrorKind::NotFound => Err(e.to_string()), _ => Ok(()) }
    }

    /// Downloads one of [PACKS], checks it against the catalog's sha256, and unpacks it.
    pub fn download(&self, id: &str, progress: impl Fn(u64, u64)) -> Result<(), String> {
        let p = PACKS.iter().find(|p| p.id == id).ok_or("unknown tafsir")?;
        let url = format!("{BASE}{}/{}", p.pack, p.file);
        let response = ureq::get(&url).header("User-Agent", "Emran-Desktop").call().map_err(|e| e.to_string())?;
        let mut reader = response.into_body().into_reader();
        let mut data = Vec::with_capacity(p.bytes as usize);
        let mut buf = [0u8; 64 * 1024];
        loop {
            let n = reader.read(&mut buf).map_err(|e| e.to_string())?;
            if n == 0 { break; }
            data.extend_from_slice(&buf[..n]);
            progress(data.len() as u64, p.bytes);
        }
        let hash: String = Sha256::digest(&data).iter().map(|b| format!("{b:02x}")).collect();
        if hash != p.sha256 { return Err("the file did not match what was expected".into()); }
        self.unpack(&data, Some(p.id)).map(|_| ())
    }

    /// Adds a `.emtafsir` file the user picked. Returns the new edition.
    pub fn import(&self, data: &[u8]) -> Result<Edition, String> {
        let id = self.unpack(data, None)?;
        self.installed().into_iter().find(|e| e.id == id).ok_or_else(|| "not a tafsir file".into())
    }

    fn unpack(&self, data: &[u8], fixed_id: Option<&str>) -> Result<String, String> {
        let mut zip = zip::ZipArchive::new(io::Cursor::new(data)).map_err(|_| "not a tafsir file".to_string())?;
        fs::create_dir_all(&self.dir).map_err(|e| e.to_string())?;
        let tmp = self.dir.join(format!(".incoming-{}", std::process::id()));
        let _ = fs::remove_dir_all(&tmp);
        fs::create_dir_all(&tmp).map_err(|e| e.to_string())?;
        let result = (|| {
            let mut budget: u64 = 400 * 1024 * 1024;
            for i in 0..zip.len() {
                let mut entry = zip.by_index(i).map_err(|e| e.to_string())?;
                if entry.is_dir() { continue; }
                let name = entry.name().rsplit('/').next().unwrap_or("").to_string();
                if !json_name(&name) { continue; }
                let mut bytes = Vec::new();
                (&mut entry).take(budget + 1).read_to_end(&mut bytes).map_err(|e| e.to_string())?;
                budget = budget.checked_sub(bytes.len() as u64).ok_or("the file is too big")?;
                fs::write(tmp.join(&name), bytes).map_err(|e| e.to_string())?;
            }
            let meta: serde_json::Value = serde_json::from_str(&fs::read_to_string(tmp.join("meta.json")).map_err(|_| "not a tafsir file")?).map_err(|_| "not a tafsir file")?;
            for s in [1, 114] {
                let v: serde_json::Value = serde_json::from_str(&fs::read_to_string(tmp.join(format!("{s}.json"))).map_err(|_| "the tafsir file is incomplete")?).map_err(|_| "the tafsir file is incomplete")?;
                if !v["t"].is_array() { return Err("the tafsir file is incomplete".to_string()); }
            }
            let id = fixed_id.map(str::to_string).unwrap_or_else(|| clean_id(meta["id"].as_str().unwrap_or("")));
            if id.is_empty() || id.starts_with("mukhtasar") { return Err("not a tafsir file".to_string()); }
            let target = self.dir.join(&id);
            let _ = fs::remove_dir_all(&target);
            fs::rename(&tmp, &target).map_err(|e| e.to_string())?;
            Ok(id)
        })();
        let _ = fs::remove_dir_all(&tmp);
        self.cache.lock().unwrap().clear();
        result
    }
}


#[cfg(test)]
mod live {
    /// `cargo test --lib tafsir::live -- --ignored`: downloads As-Sa'di (1.7 MB) from the real pack host.
    #[test] #[ignore]
    fn download_and_read() {
        let dir = std::env::temp_dir().join(format!("emran-tafsir-{}", std::process::id()));
        let lib = super::Library::new(dir.clone());
        lib.download("saadi", |_, _| {}).unwrap();
        let e = lib.installed();
        assert_eq!(e.len(), 1, "{:?}", e.iter().map(|x| &x.id).collect::<Vec<_>>());
        let t = lib.get("saadi", 2, 255).unwrap();
        println!("{} | {} | {:?}", e[0].ar, &t.text.chars().take(60).collect::<String>(), t.group);
        lib.delete("saadi").unwrap();
        assert!(lib.installed().is_empty());
        let _ = std::fs::remove_dir_all(dir);
    }
}
