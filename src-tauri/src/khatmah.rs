//! Group khatmah, ported from the phone (`data/khatmah/`): the same rules, the same share code (`EK1:…~crc`) and the same
//! encrypted relay, so phones and computers can be in one group.
//!
//! Rules: a juz belongs to whoever took it first (earliest `since` among live claims) until they let it go; finishing
//! never frees it. Every member writes only their own claims, copies merge per member per juz (newer change wins).
//! Leaving is permanent: the member leaves the list, their unfinished juz are free again, their finished juz stay.

use aes_gcm::aead::{Aead, KeyInit};
use aes_gcm::{Aes256Gcm, Nonce};
use base64::engine::general_purpose::URL_SAFE_NO_PAD as B64;
use base64::Engine;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::fs;
use std::path::PathBuf;
use std::sync::Mutex;

pub const JUZ: u8 = 30;
pub const AVATARS: u8 = 12;
const ID_LENGTH: usize = 5;
const ID_ALPHABET: &[u8] = b"ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const RELAY: &str = "https://emran-sync.netlify.app/.netlify/functions/g";

#[derive(Clone, Copy, PartialEq, Eq, Debug, Serialize, Deserialize)]
pub enum JuzState { None, Reading, Done }

#[derive(Clone, PartialEq, Eq, Debug)]
pub struct Claim { pub state: JuzState, pub at: i64, pub since: i64 }

#[derive(Clone, PartialEq, Eq, Debug, Serialize)]
pub struct Member { pub id: String, pub name: String, pub avatar: u8 }

#[derive(Clone, PartialEq, Eq, Debug, Serialize)]
pub struct Holder { pub by: String, pub state: JuzState, pub at: i64 }

#[derive(Clone, PartialEq, Eq, Debug)]
pub struct Group {
    pub id: String,
    pub name: String,
    pub members: BTreeMap<String, Member>,
    pub claims: BTreeMap<u8, BTreeMap<String, Claim>>,
    pub left: BTreeSet<String>,
}

fn newer(a: &Claim, b: &Claim) -> Claim {
    if a.at != b.at { return if a.at > b.at { a.clone() } else { b.clone() }; }
    if a.state != b.state { return if rank(a.state) > rank(b.state) { a.clone() } else { b.clone() }; }
    if a.since <= b.since { a.clone() } else { b.clone() }
}

/// The phone's enum ordinal (NONE, READING, DONE): the tie-break prefers further along.
fn rank(s: JuzState) -> u8 { match s { JuzState::None => 0, JuzState::Reading => 1, JuzState::Done => 2 } }

impl Group {
    pub fn new(id: String, name: String) -> Self { Group { id, name, members: BTreeMap::new(), claims: BTreeMap::new(), left: BTreeSet::new() } }

    pub fn active(&self) -> Vec<&Member> { self.members.values().filter(|m| !self.left.contains(&m.id)).collect() }

    pub fn holder(&self, juz: u8) -> Option<Holder> {
        let mine = self.claims.get(&juz)?;
        mine.iter()
            .filter(|(who, c)| c.state != JuzState::None && !(self.left.contains(*who) && c.state == JuzState::Reading))
            .min_by(|a, b| a.1.since.cmp(&b.1.since).then(a.0.cmp(b.0)))
            .map(|(who, c)| Holder { by: who.clone(), state: c.state, at: c.at })
    }

    pub fn state(&self, juz: u8) -> JuzState { self.holder(juz).map(|h| h.state).unwrap_or(JuzState::None) }
    pub fn done_count(&self) -> usize { (1..=JUZ).filter(|&j| self.state(j) == JuzState::Done).count() }
    pub fn done_by(&self, who: &str) -> usize { (1..=JUZ).filter(|&j| self.holder(j).is_some_and(|h| h.by == who && h.state == JuzState::Done)).count() }
    pub fn reading_by(&self, who: &str) -> Vec<u8> { (1..=JUZ).filter(|&j| self.holder(j).is_some_and(|h| h.by == who && h.state == JuzState::Reading)).collect() }

    /// Sets `juz` to `state` for `who`: only a free juz or one they already hold. None when not allowed.
    pub fn mark(&self, juz: u8, state: JuzState, who: &str, now: i64) -> Option<Group> {
        if !(1..=JUZ).contains(&juz) || self.left.contains(who) { return None; }
        let h = self.holder(juz);
        if h.as_ref().is_some_and(|h| h.by != who) { return None; }
        let mine = self.claims.get(&juz).and_then(|m| m.get(who));
        let since = match (&h, mine) { (Some(_), Some(m)) if m.state != JuzState::None => m.since, _ => now };
        if h.is_none() && state == JuzState::None { return Some(self.clone()); }
        Some(self.with_claim(juz, who, Claim { state, at: now, since }))
    }

    fn with_claim(&self, juz: u8, who: &str, c: Claim) -> Group {
        let mut g = self.clone();
        g.claims.entry(juz).or_default().insert(who.to_string(), c);
        g
    }

    /// After a merge: my claims on juz someone else holds (we both took it offline, they were first) are dropped.
    pub fn without_lost_claims(&self, who: &str, now: i64) -> Group {
        let mut g = self.clone();
        for juz in 1..=JUZ {
            let Some(mine) = g.claims.get(&juz).and_then(|m| m.get(who)).cloned() else { continue };
            if mine.state == JuzState::None { continue; }
            if g.holder(juz).is_some_and(|h| h.by != who) { g = g.with_claim(juz, who, Claim { state: JuzState::None, at: now, ..mine }); }
        }
        g
    }

    pub fn with_left(&self, who: &str) -> Group { let mut g = self.clone(); g.left.insert(who.to_string()); g }

    /// Names to show; two members with the same name get " · <id>".
    pub fn display_names(&self) -> HashMap<String, String> {
        let mut counts: HashMap<String, usize> = HashMap::new();
        for m in self.members.values() { *counts.entry(m.name.trim().to_lowercase()).or_default() += 1; }
        self.members.values().map(|m| {
            let clash = counts.get(&m.name.trim().to_lowercase()).copied().unwrap_or(0) > 1;
            (m.id.clone(), if clash { format!("{} · {}", m.name, m.id) } else { m.name.clone() })
        }).collect()
    }

    pub fn merge(&self, other: &Group) -> Group {
        let mut claims = self.claims.clone();
        for (juz, theirs) in &other.claims {
            let mine = claims.entry(*juz).or_default();
            for (who, c) in theirs {
                let v = match mine.get(who) { Some(x) => newer(x, c), None => c.clone() };
                mine.insert(who.clone(), v);
            }
        }
        let mut members = other.members.clone();
        members.extend(self.members.clone());
        Group {
            id: self.id.clone(),
            name: if self.name.trim().is_empty() { other.name.clone() } else { self.name.clone() },
            members,
            claims,
            left: self.left.union(&other.left).cloned().collect(),
        }
    }
}

// ------------------------------------------------------------------ the share code, byte for byte like the phone's

fn enc(s: &str) -> String {
    // java.net.URLEncoder: letters, digits and . - * _ stay; space becomes +; everything else %XX of UTF-8.
    let mut out = String::new();
    for b in s.as_bytes() {
        match *b {
            b'a'..=b'z' | b'A'..=b'Z' | b'0'..=b'9' | b'.' | b'-' | b'*' | b'_' => out.push(*b as char),
            b' ' => out.push('+'),
            x => out.push_str(&format!("%{x:02X}")),
        }
    }
    out
}

fn dec(s: &str) -> Result<String, String> {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        match b[i] {
            b'+' => { out.push(b' '); i += 1; }
            b'%' => {
                let hex = b.get(i + 1..i + 3).ok_or("bad escape")?;
                let h = std::str::from_utf8(hex).map_err(|_| "bad escape")?;
                out.push(u8::from_str_radix(h, 16).map_err(|_| "bad escape")?);
                i += 3;
            }
            x => { out.push(x); i += 1; }
        }
    }
    String::from_utf8(out).map_err(|_| "bad text".to_string())
}

fn crc(s: &str) -> String { format!("{:08x}", crc32fast::hash(s.as_bytes())) }

pub fn encode(g: &Group) -> String {
    let mut records = vec![format!("g|{}|{}", enc(&g.id), enc(&g.name))];
    for m in g.members.values() { records.push(format!("m|{}|{}|{}", enc(&m.id), enc(&m.name), m.avatar)); }
    for who in &g.left { records.push(format!("l|{}", enc(who))); }
    for (juz, by) in &g.claims {
        for (who, c) in by {
            let s = match c.state { JuzState::Done => 1, JuzState::Reading => 2, JuzState::None => 0 };
            records.push(format!("j|{juz}|{s}|{}|{}|{}", c.at, enc(who), c.since));
        }
    }
    let body = records.join("\n");
    format!("EK1:{body}~{}", crc(&body))
}

pub fn decode(code: &str) -> Result<Group, String> {
    let trimmed = code.trim().split('#').next().unwrap_or("").trim();
    let rest = trimmed.strip_prefix("EK1:").ok_or("not a khatmah code")?;
    let cut = rest.rfind('~').ok_or("code is cut off")?;
    let (body, sum) = (&rest[..cut], &rest[cut + 1..]);
    if !sum.eq_ignore_ascii_case(&crc(body)) { return Err("code is damaged".into()); }
    let mut lines = body.split('\n');
    let head: Vec<&str> = lines.next().ok_or("empty code")?.split('|').collect();
    if head.len() != 3 || head[0] != "g" { return Err("code has no group".into()); }
    let mut g = Group::new(dec(head[1])?, dec(head[2])?);
    for line in lines {
        let v: Vec<&str> = line.split('|').collect();
        match v.first().copied() {
            Some("m") if v.len() == 4 => {
                let id = dec(v[1])?;
                let avatar: u8 = v[3].parse().map_err(|_| "bad member")?;
                if id.len() != ID_LENGTH || avatar >= AVATARS { return Err("bad member".into()); }
                g.members.insert(id.clone(), Member { id, name: dec(v[2])?, avatar });
            }
            Some("l") if v.len() == 2 => { g.left.insert(dec(v[1])?); }
            Some("j") if v.len() == 5 || v.len() == 6 => {
                let juz: u8 = v[1].parse().map_err(|_| "bad juz")?;
                if !(1..=JUZ).contains(&juz) { return Err("juz out of range".into()); }
                let state = match v[2] { "1" => JuzState::Done, "2" => JuzState::Reading, _ => JuzState::None };
                let at: i64 = v[3].parse().map_err(|_| "bad time")?;
                let since = if v.len() == 6 { v[5].parse().map_err(|_| "bad time")? } else { at };
                g.claims.entry(juz).or_default().insert(dec(v[4])?, Claim { state, at, since });
            }
            _ => return Err("unknown entry".into()),
        }
    }
    Ok(g)
}

// ------------------------------------------------------------------ relay (the phone's KhatmahSync)

fn random_bytes(n: usize) -> Vec<u8> { let mut b = vec![0u8; n]; getrandom::getrandom(&mut b).expect("random"); b }
pub fn new_key() -> String { B64.encode(random_bytes(24)) }
fn random_id(len: usize) -> String { random_bytes(len).iter().map(|b| ID_ALPHABET[*b as usize % ID_ALPHABET.len()] as char).collect() }

pub fn key_of(invite: &str) -> Option<String> {
    let k = invite.trim().split_once('#')?.1.trim();
    ((20..=64).contains(&k.len()) && k.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')).then(|| k.to_string())
}

fn room_of(key: &str) -> String { B64.encode(Sha256::digest(format!("emran-khatmah-room:{key}").as_bytes()))[..32].to_string() }
fn cipher(key: &str) -> Aes256Gcm { Aes256Gcm::new_from_slice(&Sha256::digest(format!("emran-khatmah-key:{key}").as_bytes())).expect("key") }

fn encrypt(key: &str, text: &str) -> String {
    let iv = random_bytes(12);
    let mut out = iv.clone();
    out.extend(cipher(key).encrypt(Nonce::from_slice(&iv), text.as_bytes()).expect("encrypt"));
    B64.encode(out)
}

fn decrypt(key: &str, data: &str) -> Option<String> {
    let raw = B64.decode(data.trim_end_matches('=')).ok()?;
    if raw.len() < 13 { return None; }
    String::from_utf8(cipher(key).decrypt(Nonce::from_slice(&raw[..12]), &raw[12..]).ok()?).ok()
}

fn http(method: &str, url: &str, body: Option<String>) -> Result<String, String> {
    let agent: ureq::Agent = ureq::Agent::config_builder().timeout_global(Some(std::time::Duration::from_secs(20))).http_status_as_error(false).build().into();
    let mut resp = match (method, body) {
        ("GET", _) => agent.get(url).call(),
        ("PUT", Some(b)) => agent.put(url).header("Content-Type", "application/json").send(b),
        (_, Some(b)) => agent.post(url).header("Content-Type", "application/json").send(b),
        _ => agent.post(url).send_empty(),
    }.map_err(|e| e.to_string())?;
    let code = resp.status().as_u16();
    let text = resp.body_mut().read_to_string().unwrap_or_default();
    if (200..300).contains(&code) { Ok(text) } else { Err(format!("sync {code}")) }
}

// ------------------------------------------------------------------ the store (the phone's KhatmahStore)

#[derive(Serialize, Deserialize, Clone, Default)]
struct Saved { code: String, me: Option<String>, sync: Option<String>, write: Option<String>, up: Option<String>, owner: bool }

#[derive(Serialize, Deserialize, Default)]
struct File { groups: BTreeMap<String, Saved>, name: String, avatar: u8 }

pub struct Store { path: PathBuf, file: Mutex<File> }

/// What a sync did: the group before and after (for news), whether the creator ended it.
pub struct Change { pub before: Group, pub after: Group, pub me: Option<String>, pub ended: bool }

impl Store {
    pub fn new(path: PathBuf) -> Self {
        let file = fs::read_to_string(&path).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or(File { avatar: 1, ..File::default() });
        Store { path, file: Mutex::new(file) }
    }

    fn save(&self, f: &File) {
        let tmp = self.path.with_extension("json.tmp");
        if fs::write(&tmp, serde_json::to_string(f).unwrap_or_default()).is_ok() { let _ = fs::rename(&tmp, &self.path); }
    }

    pub fn profile(&self) -> (String, u8) { let f = self.file.lock().unwrap(); (f.name.clone(), f.avatar) }

    pub fn groups(&self) -> Vec<(Group, Option<String>)> {
        let f = self.file.lock().unwrap();
        f.groups.values().filter_map(|s| decode(&s.code).ok().map(|g| (g, s.me.clone()))).collect()
    }

    pub fn load(&self, id: &str) -> Option<(Group, Option<String>, bool)> {
        let f = self.file.lock().unwrap();
        let s = f.groups.get(id)?;
        Some((decode(&s.code).ok()?, s.me.clone(), s.owner))
    }

    fn put(&self, g: &Group, me: Option<String>, patch: impl FnOnce(&mut Saved)) {
        let mut f = self.file.lock().unwrap();
        let s = f.groups.entry(g.id.clone()).or_default();
        s.code = encode(g);
        if me.is_some() { s.me = me; }
        patch(s);
        self.save(&f);
    }

    fn remember_me(&self, name: &str, avatar: u8) {
        let mut f = self.file.lock().unwrap();
        f.name = name.trim().to_string(); f.avatar = avatar.min(AVATARS - 1);
        self.save(&f);
    }

    pub fn create(&self, name: &str, my_name: &str, avatar: u8) -> Group {
        self.remember_me(my_name, avatar);
        let me = Member { id: random_id(ID_LENGTH), name: my_name.trim().to_string(), avatar: avatar.min(AVATARS - 1) };
        let mut g = Group::new(random_id(8), name.trim().to_string());
        g.members.insert(me.id.clone(), me.clone());
        self.put(&g, Some(me.id), |s| { s.sync = Some(new_key()); s.owner = true; });
        g
    }

    pub fn join(&self, invite: &str, my_name: &str, avatar: u8, now: i64) -> Result<Group, String> {
        let incoming = decode(invite)?;
        self.remember_me(my_name, avatar);
        let existing = self.load(&incoming.id);
        let mut g = existing.as_ref().map(|(e, _, _)| e.merge(&incoming)).unwrap_or(incoming);
        let mut me = existing.and_then(|(_, m, _)| m);
        if me.is_none() {
            let m = Member { id: random_id(ID_LENGTH), name: my_name.trim().to_string(), avatar: avatar.min(AVATARS - 1) };
            me = Some(m.id.clone());
            g.members.insert(m.id.clone(), m);
        }
        if let Some(m) = &me { g = g.without_lost_claims(m, now); }
        let key = key_of(invite);
        self.put(&g, me, |s| { if s.sync.is_none() { s.sync = key; } });
        Ok(g)
    }

    /// As me: take, finish or let go of a juz. Err when it belongs to someone else.
    pub fn mark(&self, id: &str, juz: u8, state: JuzState, now: i64) -> Result<Group, String> {
        let (g, me, _) = self.load(id).ok_or("no such group")?;
        let me = me.ok_or("not a member")?;
        let updated = g.mark(juz, state, &me, now).ok_or("taken")?;
        self.put(&updated, Some(me), |_| {});
        Ok(updated)
    }

    /// The invite for friends: the code plus the sync key after '#'.
    pub fn invite(&self, id: &str) -> Option<String> {
        let f = self.file.lock().unwrap();
        let s = f.groups.get(id)?;
        Some(match &s.sync { Some(k) => format!("{}#{k}", s.code), None => s.code.clone() })
    }

    fn delete(&self, id: &str) { let mut f = self.file.lock().unwrap(); f.groups.remove(id); self.save(&f); }

    fn secrets(&self, id: &str) -> Option<(String, String)> {
        let mut f = self.file.lock().unwrap();
        let s = f.groups.get_mut(id)?;
        let key = s.sync.clone()?;
        let w = s.write.get_or_insert_with(new_key).clone();
        self.save(&f);
        Some((key, w))
    }

    /// Pulls friends' copies, merges, pushes mine when it changed. None without a key or a connection.
    pub fn sync(&self, id: &str, now: i64) -> Option<Change> {
        let (before, me, _) = self.load(id)?;
        let (key, write) = self.secrets(id)?;
        let room = room_of(&key);
        let got: serde_json::Value = serde_json::from_str(&http("GET", &format!("{RELAY}?g={room}"), None).ok()?).ok()?;
        if got["ended"].as_bool() == Some(true) {
            self.delete(id);
            return Some(Change { after: before.clone(), before, me, ended: true });
        }
        let mut merged = before.clone();
        let mut left = Vec::new();
        if let Some(m) = got["m"].as_object() {
            for (mid, v) in m {
                let Some(plain) = v["d"].as_str().and_then(|d| decrypt(&key, d)) else { continue };
                if plain.starts_with("LEFT|") { left.push(mid.clone()); continue; }
                if let Ok(theirs) = decode(&plain) { if theirs.id == merged.id { merged = merged.merge(&theirs); } }
            }
        }
        for mid in left { merged = merged.with_left(&mid); }
        if let Some(m) = &me { merged = merged.without_lost_claims(m, now); }
        if merged != before { self.put(&merged, None, |_| {}); }
        if let Some(m) = &me {
            let mine = encode(&merged);
            let last = self.file.lock().unwrap().groups.get(id).and_then(|s| s.up.clone());
            if last.as_deref() != Some(mine.as_str()) {
                let body = serde_json::json!({ "d": encrypt(&key, &mine), "w": write }).to_string();
                if http("PUT", &format!("{RELAY}?g={room}&m={m}"), Some(body)).is_ok() {
                    let mut f = self.file.lock().unwrap();
                    if let Some(s) = f.groups.get_mut(id) { s.up = Some(mine); }
                    self.save(&f);
                }
            }
        }
        Some(Change { before, after: merged, me, ended: false })
    }

    /// Leaves for good: my copy on the relay becomes a "left" marker. Err when offline.
    pub fn leave(&self, id: &str) -> Result<(), String> {
        let Some((_, Some(me), _)) = self.load(id) else { self.delete(id); return Ok(()) };
        if let Some((key, write)) = self.secrets(id) {
            let body = serde_json::json!({ "d": encrypt(&key, &format!("LEFT|{me}")), "w": write }).to_string();
            http("PUT", &format!("{RELAY}?g={}&m={me}", room_of(&key)), Some(body))?;
        }
        self.delete(id);
        Ok(())
    }

    /// Creator only: ends the group for everyone.
    pub fn end(&self, id: &str) -> Result<(), String> {
        let (_, me, _) = self.load(id).ok_or("no such group")?;
        let me = me.ok_or("not a member")?;
        let (key, write) = self.secrets(id).ok_or("no sync")?;
        let body = serde_json::json!({ "m": me, "w": write }).to_string();
        http("POST", &format!("{RELAY}?g={}&op=end", room_of(&key)), Some(body))?;
        self.delete(id);
        Ok(())
    }
}

/// "Ahmad finished juz 1, 2" / "Ahmad took juz 5": what friends did in `after` that is new since `before`.
pub fn news(before: &Group, after: &Group, me: Option<&str>, ar: bool) -> Vec<String> {
    let names = after.display_names();
    let who = |id: &str| names.get(id).cloned().unwrap_or_else(|| if ar { "صديق".into() } else { "A friend".into() });
    let sep = if ar { "، " } else { ", " };
    let mut finished: BTreeMap<String, Vec<u8>> = BTreeMap::new();
    let mut took: BTreeMap<String, Vec<u8>> = BTreeMap::new();
    for j in 1..=JUZ {
        let Some(h) = after.holder(j) else { continue };
        if Some(h.by.as_str()) == me { continue; }
        if h.state == JuzState::Done && before.state(j) != JuzState::Done { finished.entry(h.by.clone()).or_default().push(j); }
        if h.state == JuzState::Reading && before.holder(j).map(|b| b.by) != Some(h.by.clone()) { took.entry(h.by.clone()).or_default().push(j); }
    }
    let list = |v: &Vec<u8>| v.iter().map(|j| j.to_string()).collect::<Vec<_>>().join(sep);
    let mut lines = Vec::new();
    for (by, v) in &finished {
        lines.push(if ar { if v.len() == 1 { format!("{} أتمّ الجزء {}", who(by), list(v)) } else { format!("{} أتمّ الأجزاء {}", who(by), list(v)) } } else { format!("{} finished juz {}", who(by), list(v)) });
    }
    for (by, v) in &took {
        lines.push(if ar { if v.len() == 1 { format!("{} حجز الجزء {}", who(by), list(v)) } else { format!("{} حجز الأجزاء {}", who(by), list(v)) } } else { format!("{} took juz {}", who(by), list(v)) });
    }
    if after.done_count() == JUZ as usize && before.done_count() != JUZ as usize { lines.push(if ar { "تمّت الختمة".into() } else { "The khatmah is complete".into() }); }
    lines
}

#[cfg(test)]
mod tests {
    use super::*;

    fn g() -> Group {
        let mut g = Group::new("ABCDEFGH".into(), "Quran Buddies".into());
        g.members.insert("AAAAA".into(), Member { id: "AAAAA".into(), name: "Sammy".into(), avatar: 1 });
        g.members.insert("BBBBB".into(), Member { id: "BBBBB".into(), name: "أحمد | x".into(), avatar: 6 });
        g
    }

    #[test]
    fn first_taker_keeps_the_juz() {
        let a = g().mark(5, JuzState::Reading, "AAAAA", 100).unwrap();
        assert!(a.mark(5, JuzState::Reading, "BBBBB", 200).is_none());
        let b = g().mark(5, JuzState::Reading, "BBBBB", 50).unwrap();
        let m = a.merge(&b);
        assert_eq!(m.holder(5).unwrap().by, "BBBBB");
        let m = m.without_lost_claims("AAAAA", 300);
        assert_eq!(m.claims[&5]["AAAAA"].state, JuzState::None);
    }

    #[test]
    fn leaver_frees_reading_keeps_done() {
        let x = g().mark(1, JuzState::Reading, "BBBBB", 1).unwrap().mark(2, JuzState::Done, "BBBBB", 2).unwrap().with_left("BBBBB");
        assert!(x.holder(1).is_none());
        assert_eq!(x.state(2), JuzState::Done);
    }

    #[test]
    fn code_round_trips_and_matches_the_phone() {
        let x = g().mark(19, JuzState::Reading, "AAAAA", 1_700_000_000_000).unwrap();
        let code = encode(&x);
        assert!(code.starts_with("EK1:g|ABCDEFGH|Quran+Buddies\n"));
        assert!(code.contains("m|BBBBB|%D8%A3%D8%AD%D9%85%D8%AF+%7C+x|6"));
        assert_eq!(decode(&code).unwrap(), x);
        assert!(decode(&code.replace("Buddies", "Budies")).is_err());
        assert_eq!(decode(&format!("{code}#k")).unwrap(), x);
    }

    #[test]
    fn crypto_round_trips() {
        let k = new_key();
        assert_eq!(decrypt(&k, &encrypt(&k, "EK1:hello")).as_deref(), Some("EK1:hello"));
        assert_eq!(room_of(&k).len(), 32);
    }
}

#[cfg(test)]
mod live {
    //! Against the real relay with the phone-side tool: `cargo test --lib khatmah::live -- --ignored --test-threads 1`
    //! with KHATMAH_LIVE_DIR set; step 1 writes the invite, step 2 expects the fake friend's juz.
    use super::*;
    fn dir() -> PathBuf { PathBuf::from(std::env::var("KHATMAH_LIVE_DIR").expect("KHATMAH_LIVE_DIR")) }

    #[test] #[ignore]
    fn step1_create() {
        let s = Store::new(dir().join("store.json"));
        let g = s.create("Desk test", "Desk", 3);
        s.mark(&g.id, 1, JuzState::Reading, 1_000).unwrap();
        assert!(s.sync(&g.id, 2_000).is_some(), "first upload");
        fs::write(dir().join("invite.txt"), s.invite(&g.id).unwrap()).unwrap();
    }

    #[test] #[ignore]
    fn step2_see_friend() {
        let s = Store::new(dir().join("store.json"));
        let (g, _) = s.groups().pop().unwrap();
        let c = s.sync(&g.id, 3_000).expect("sync");
        let names: Vec<_> = c.after.active().iter().map(|m| m.name.clone()).collect();
        println!("members {names:?} juz7 {:?} news {:?}", c.after.holder(7), news(&c.before, &c.after, c.me.as_deref(), false));
        assert!(names.contains(&"Phone".to_string()));
        assert_eq!(c.after.state(7), JuzState::Done);
        assert_eq!(c.after.holder(1).unwrap().by, c.me.unwrap());
    }

    #[test] #[ignore]
    fn step3_end() {
        let s = Store::new(dir().join("store.json"));
        let (g, _) = s.groups().pop().unwrap();
        s.end(&g.id).unwrap();
    }
}
