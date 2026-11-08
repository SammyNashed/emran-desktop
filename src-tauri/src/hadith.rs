//! Reads the Android app's compact hadith packs (EHP2), so the books are the same files and stay offline.

use flate2::read::DeflateDecoder;
use serde::Serialize;
use std::io::Read;

struct Book {
    id: &'static str,
    title_ar: &'static str,
    title_en: &'static str,
    bytes: &'static [u8],
}

macro_rules! book {
    ($id:literal, $ar:literal, $en:literal) => {
        Book { id: $id, title_ar: $ar, title_en: $en, bytes: include_bytes!(concat!("../hadith/", $id, ".hdp")) }
    };
}

const BOOKS: [Book; 6] = [
    book!("bukhari", "صحيح البخاري", "Sahih al-Bukhari"),
    book!("muslim", "صحيح مسلم", "Sahih Muslim"),
    book!("abudawud", "مختارات صحيحة من سنن أبي داود", "Sahih selection from Sunan Abi Dawud"),
    book!("tirmidhi", "مختارات صحيحة من جامع الترمذي", "Sahih selection from Jami' at-Tirmidhi"),
    book!("nasai", "مختارات صحيحة من سنن النسائي", "Sahih selection from Sunan an-Nasa'i"),
    book!("ibnmajah", "مختارات صحيحة من سنن ابن ماجه", "Sahih selection from Sunan Ibn Majah"),
];

#[derive(Serialize)]
pub struct BookInfo {
    id: &'static str,
    title_ar: &'static str,
    title_en: &'static str,
    hadiths: u32,
    chapters: usize,
}

#[derive(Serialize, Clone)]
pub struct Chapter {
    id: u16,
    count: u16,
    first: u32,
    last: u32,
    title_ar: String,
    title_en: String,
    #[serde(skip)]
    offset: usize,
    #[serde(skip)]
    compressed: usize,
    #[serde(skip)]
    raw: usize,
}

#[derive(Serialize)]
pub struct Hadith {
    number: u32,
    arabic: String,
    narrator: String,
    text: String,
    reference: String,
    grade: String,
}

struct Reader<'a> {
    data: &'a [u8],
    at: usize,
}

impl Reader<'_> {
    fn take(&mut self, n: usize) -> &[u8] {
        let slice = &self.data[self.at..self.at + n];
        self.at += n;
        slice
    }
    fn u16(&mut self) -> u16 {
        let b = self.take(2);
        u16::from_be_bytes([b[0], b[1]])
    }
    fn u32(&mut self) -> u32 {
        let b = self.take(4);
        u32::from_be_bytes([b[0], b[1], b[2], b[3]])
    }
    fn utf(&mut self) -> String {
        let n = self.u16() as usize;
        String::from_utf8_lossy(self.take(n)).into_owned()
    }
    fn varint(&mut self) -> u32 {
        let (mut value, mut shift) = (0u32, 0);
        loop {
            let byte = self.take(1)[0];
            value |= ((byte & 0x7F) as u32) << shift;
            shift += 7;
            if byte & 0x80 == 0 {
                return value;
            }
        }
    }
    fn string(&mut self) -> String {
        let n = self.varint() as usize;
        String::from_utf8_lossy(self.take(n)).into_owned()
    }
}

fn header(book: &Book) -> (u32, Vec<Chapter>) {
    let mut r = Reader { data: book.bytes, at: 0 };
    assert_eq!(r.take(4), b"EHP2", "{} is not a hadith pack", book.id);
    let count = r.u16();
    let total = r.u32();
    let _header_length = r.u32();
    let chapters = (0..count)
        .map(|_| Chapter {
            id: r.u16(),
            count: r.u16(),
            first: r.u32(),
            last: r.u32(),
            offset: r.u32() as usize,
            compressed: r.u32() as usize,
            raw: r.u32() as usize,
            title_ar: r.utf(),
            title_en: r.utf(),
        })
        .collect();
    (total, chapters)
}

fn find(book: &str) -> Option<&'static Book> {
    BOOKS.iter().find(|b| b.id == book)
}

pub fn books() -> Vec<BookInfo> {
    BOOKS
        .iter()
        .map(|b| {
            let (hadiths, chapters) = header(b);
            BookInfo { id: b.id, title_ar: b.title_ar, title_en: b.title_en, hadiths, chapters: chapters.len() }
        })
        .collect()
}

pub fn chapters(book: &str) -> Vec<Chapter> {
    find(book).map(|b| header(b).1).unwrap_or_default()
}

pub fn load(book: &str, chapter: u16) -> Vec<Hadith> {
    let Some(pack) = find(book) else { return Vec::new() };
    let (_, list) = header(pack);
    let Some(c) = list.into_iter().find(|c| c.id == chapter) else { return Vec::new() };
    let mut raw = Vec::with_capacity(c.raw);
    if DeflateDecoder::new(&pack.bytes[c.offset..c.offset + c.compressed]).read_to_end(&mut raw).is_err() {
        return Vec::new();
    }
    let mut r = Reader { data: &raw, at: 0 };
    let n = c.count as usize;
    let numbers: Vec<u32> = (0..n).map(|_| r.varint()).collect();
    let mut column = |_: &str| -> Vec<String> { (0..n).map(|_| r.string()).collect() };
    let (arabic, narrator, text, reference, grade) = (column("ar"), column("narrator"), column("text"), column("ref"), column("grade"));
    (0..n)
        .map(|i| Hadith {
            number: numbers[i],
            arabic: arabic[i].clone(),
            narrator: narrator[i].clone(),
            text: text[i].clone(),
            reference: reference[i].clone(),
            grade: grade[i].clone(),
        })
        .collect()
}

#[derive(Serialize)]
pub struct Hit {
    book: &'static str,
    chapter: u16,
    number: u32,
    reference: String,
    book_ar: &'static str,
    book_en: &'static str,
    arabic: String,
    text: String,
}

/// Ignores tashkeel and letter forms, so a search finds words however they are spelled.
fn fold(text: &str) -> String {
    text.chars()
        .filter(|c| !('\u{064B}'..='\u{065F}').contains(c) && *c != '\u{0670}' && !('\u{06D6}'..='\u{06ED}').contains(c))
        .map(|c| match c {
            'أ' | 'إ' | 'آ' | 'ٱ' => 'ا',
            'ى' => 'ي',
            'ة' => 'ه',
            other => other.to_lowercase().next().unwrap_or(other),
        })
        .collect()
}

/// A plain number finds that hadith in every book; anything else searches the text.
pub fn search(query: &str) -> Vec<Hit> {
    const LIMIT: usize = 80;
    let query = query.trim();
    let number: Option<u32> = query.parse().ok();
    let needle = fold(query);
    let mut hits = Vec::new();
    if number.is_none() && needle.chars().count() < 2 {
        return hits;
    }
    for book in &BOOKS {
        for chapter in header(book).1 {
            for h in load(book.id, chapter.id) {
                let found = match number {
                    Some(n) => h.reference.trim() == n.to_string(),
                    None => fold(&h.arabic).contains(&needle) || fold(&h.text).contains(&needle),
                };
                if found {
                    hits.push(Hit { book: book.id, chapter: chapter.id, number: h.number, reference: h.reference.clone(), book_ar: book.title_ar, book_en: book.title_en, arabic: h.arabic, text: h.text });
                    if hits.len() >= LIMIT {
                        return hits;
                    }
                }
            }
        }
    }
    hits
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn search_finds_by_number_and_by_words_without_tashkeel() {
        assert!(search("1").iter().any(|h| h.book == "bukhari" && h.reference == "1"));
        assert!(!search("إنما الأعمال بالنيات").is_empty());
    }

    #[test]
    fn every_chapter_of_every_book_decodes_with_the_manifest_totals() {
        for (book, chapter_total, hadith_total) in [("bukhari", 97, 7580), ("muslim", 56, 7428), ("abudawud", 43, 2957), ("tirmidhi", 49, 2222), ("nasai", 51, 4228), ("ibnmajah", 38, 2454)] {
            let list = chapters(book);
            assert_eq!(list.len(), chapter_total, "{book}");
            let mut seen = 0;
            for chapter in &list {
                let hadiths = load(book, chapter.id);
                assert_eq!(hadiths.len(), chapter.count as usize, "{book} chapter {}", chapter.id);
                assert!(hadiths.iter().all(|h| !h.arabic.is_empty() || !h.text.is_empty()), "{book} chapter {}", chapter.id);
                seen += hadiths.len();
            }
            assert_eq!(seen, hadith_total, "{book}");
        }
    }
}
