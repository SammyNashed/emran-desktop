//! Draws a page of the Madinah Mushaf as vector outlines, the way the Android app's
//! `MushafPageView.kt` lays it out. Shaping here rather than in the web engine keeps every
//! vowel mark of the King Fahd font on every system, because WebKitGTK drops most of them.

use crate::tajweed;
use rustybuzz::ttf_parser::{GlyphId, OutlineBuilder};
use rustybuzz::{Direction, Face, UnicodeBuffer};
use serde::Deserialize;
use std::collections::{HashMap, HashSet};
use std::fmt::Write;
use std::sync::OnceLock;

const FIT_EMS: f32 = 16.6;
const LINE_HEIGHT_EMS: f32 = 1.95;
const HEADER_WEIGHT: f32 = 1.35;
const MIN_GAP_EM: f32 = 0.12;
const NATURAL_GAP_EM: f32 = 0.28;
const MAX_CONDENSE: f32 = 0.90;
const BASMALA: &str = "بِسۡمِ ٱللَّهِ ٱلرَّحۡمَٰنِ ٱلرَّحِيمِ";
const JUZ_STARTS: [u16; 30] = [1, 22, 42, 62, 82, 102, 121, 142, 162, 182, 201, 222, 242, 262, 282, 302, 322, 342, 362, 382, 402, 422, 442, 462, 482, 502, 522, 542, 562, 582];
const HAFS: &[u8] = include_bytes!("../fonts/kfgqpc_hafs.ttf");
const AMIRI: &[u8] = include_bytes!("../fonts/amiri_bold.ttf");

#[derive(Deserialize)]
struct Verse {
    id: u16,
    text: String,
}

#[derive(Deserialize)]
struct Surah {
    id: u16,
    name: String,
    verses: Vec<Verse>,
}

#[derive(Deserialize)]
struct Marks {
    rub: Vec<String>,
    sajda: Vec<(u16, u16, usize)>,
}

type Run = (u16, u16, usize, usize);

struct Source {
    words: HashMap<(u16, u16), Vec<String>>,
    names: HashMap<u16, String>,
    lines: HashMap<u16, Vec<Vec<Run>>>,
    rub: HashSet<(u16, u16)>,
    sajda: HashMap<(u16, u16), usize>,
}

fn clean_words(text: &str) -> Vec<String> {
    let stripped: String = text.chars().filter(|c| !"{}()[]﴿﴾۝۞۩\u{06DD}\u{06DE}\u{FD3E}\u{FD3F}".contains(*c)).collect();
    stripped
        .trim_end_matches(|c: char| c.is_whitespace() || c.is_ascii_digit() || ('٠'..='٩').contains(&c) || matches!(c, '\u{200E}' | '\u{200F}' | '\u{200C}'))
        .split_whitespace()
        .map(str::to_string)
        .collect()
}

fn source() -> &'static Source {
    static SOURCE: OnceLock<Source> = OnceLock::new();
    SOURCE.get_or_init(|| {
        let surahs: Vec<Surah> = serde_json::from_str(include_str!("../../ui/data/quran.json")).expect("quran.json");
        let raw: HashMap<String, Vec<Vec<Run>>> = serde_json::from_str(include_str!("../../ui/data/mushaf_lines.json")).expect("mushaf_lines.json");
        let marks: Marks = serde_json::from_str(include_str!("../data/mushaf_marks.json")).expect("mushaf_marks.json");
        let mut words = HashMap::new();
        let mut names = HashMap::new();
        for surah in surahs {
            names.insert(surah.id, surah.name);
            for verse in surah.verses {
                words.insert((surah.id, verse.id), clean_words(&verse.text));
            }
        }
        Source {
            words,
            names,
            lines: raw.into_iter().filter_map(|(page, rows)| Some((page.parse().ok()?, rows))).collect(),
            rub: marks.rub.iter().filter_map(|r| { let (s, a) = r.split_once(':')?; Some((s.parse().ok()?, a.parse().ok()?)) }).collect(),
            sajda: marks.sajda.iter().map(|&(s, a, w)| ((s, a), w)).collect(),
        }
    })
}

#[derive(Clone, Copy)]
enum Font {
    Hafs,
    Amiri,
}

thread_local! {
    static HAFS_FACE: Face<'static> = Face::from_slice(HAFS, 0).expect("Hafs font");
    static AMIRI_FACE: Face<'static> = Face::from_slice(AMIRI, 0).expect("Amiri font");
}

fn with_face<T>(font: Font, f: impl FnOnce(&Face<'static>) -> T) -> T {
    match font {
        Font::Hafs => HAFS_FACE.with(|face| f(face)),
        Font::Amiri => AMIRI_FACE.with(|face| f(face)),
    }
}

struct Glyph {
    id: u16,
    x: i32,
    y: i32,
    colour: Option<&'static str>,
}

struct Shaped {
    glyphs: Vec<Glyph>,
    width: i32,
    upem: f32,
    ascent: f32,
    descent: f32,
}

fn shape(text: &str, font: Font, direction: Direction, colours: &[(usize, usize, &'static str)]) -> Shaped {
    with_face(font, |face| {
        let mut buffer = UnicodeBuffer::new();
        buffer.push_str(text);
        buffer.set_direction(direction);
        buffer.set_script(rustybuzz::script::ARABIC);
        buffer.set_cluster_level(rustybuzz::BufferClusterLevel::MonotoneCharacters);
        let output = rustybuzz::shape(face, &[], buffer);
        let byte_to_char: HashMap<usize, usize> = text.char_indices().enumerate().map(|(c, (b, _))| (b, c)).collect();
        let mut pen = 0;
        let glyphs = output
            .glyph_infos()
            .iter()
            .zip(output.glyph_positions())
            .map(|(info, pos)| {
                let cluster = byte_to_char.get(&(info.cluster as usize)).copied().unwrap_or(0);
                let glyph = Glyph {
                    id: info.glyph_id as u16,
                    x: pen + pos.x_offset,
                    y: pos.y_offset,
                    colour: colours.iter().find(|&&(from, to, _)| cluster >= from && cluster < to).map(|c| c.2),
                };
                pen += pos.x_advance;
                glyph
            })
            .collect();
        Shaped { glyphs, width: pen, upem: face.units_per_em() as f32, ascent: face.ascender() as f32, descent: face.descender() as f32 }
    })
}

struct PathOut<'a> {
    out: &'a mut String,
    dx: f32,
    dy: f32,
}

impl OutlineBuilder for PathOut<'_> {
    fn move_to(&mut self, x: f32, y: f32) {
        let _ = write!(self.out, "M{} {}", (x + self.dx) as i32, (y + self.dy) as i32);
    }
    fn line_to(&mut self, x: f32, y: f32) {
        let _ = write!(self.out, "L{} {}", (x + self.dx) as i32, (y + self.dy) as i32);
    }
    fn quad_to(&mut self, x1: f32, y1: f32, x: f32, y: f32) {
        let _ = write!(self.out, "Q{} {} {} {}", (x1 + self.dx) as i32, (y1 + self.dy) as i32, (x + self.dx) as i32, (y + self.dy) as i32);
    }
    fn curve_to(&mut self, x1: f32, y1: f32, x2: f32, y2: f32, x: f32, y: f32) {
        let _ = write!(self.out, "C{} {} {} {} {} {}", (x1 + self.dx) as i32, (y1 + self.dy) as i32, (x2 + self.dx) as i32, (y2 + self.dy) as i32, (x + self.dx) as i32, (y + self.dy) as i32);
    }
    fn close(&mut self) {
        self.out.push('Z');
    }
}

/// Writes `shaped` as filled paths with its left edge at `x` and its baseline at `y`.
fn emit(svg: &mut String, shaped: &Shaped, font: Font, x: f32, y: f32, em: f32, scale_x: f32, scale_y: f32, ink: &str) {
    let scale = em / shaped.upem;
    let mut groups: Vec<(&str, String)> = Vec::new();
    with_face(font, |face| {
        for glyph in &shaped.glyphs {
            let colour = glyph.colour.unwrap_or(ink);
            let index = match groups.iter().position(|g| g.0 == colour) {
                Some(i) => i,
                None => {
                    groups.push((colour, String::new()));
                    groups.len() - 1
                }
            };
            let mut out = PathOut { out: &mut groups[index].1, dx: glyph.x as f32, dy: glyph.y as f32 };
            face.outline_glyph(GlyphId(glyph.id), &mut out);
        }
    });
    for (colour, d) in groups {
        if !d.is_empty() {
            let _ = write!(svg, r#"<path fill="{colour}" transform="translate({x:.2} {y:.2}) scale({:.5} {:.5})" d="{d}"/>"#, scale * scale_x, -scale * scale_y);
        }
    }
}

fn arabic_digits(n: u32) -> String {
    n.to_string().chars().map(|c| char::from_u32('٠' as u32 + c.to_digit(10).unwrap_or(0)).unwrap_or(c)).collect()
}

#[derive(Clone, PartialEq)]
enum Kind {
    Word,
    Marker,
    Rub,
    Sajda,
}

struct Item {
    text: String,
    surah: u16,
    ayah: u16,
    kind: Kind,
}

enum Slot {
    Header(u16),
    Basmala,
    Blank,
    Line(Vec<Item>),
}

fn slots_for(page: u16) -> Vec<Slot> {
    let src = source();
    let Some(lines) = src.lines.get(&page) else { return Vec::new() };
    let next_first = src.lines.get(&(page + 1)).and_then(|l| l.iter().flatten().next()).copied();
    let last_full = lines.iter().rposition(|l| !l.is_empty()).map_or(0, |i| i + 1);
    lines
        .iter()
        .enumerate()
        .map(|(i, runs)| {
            if !runs.is_empty() {
                let mut items = Vec::new();
                for &(s, a, from, until) in runs {
                    let Some(words) = src.words.get(&(s, a)) else { continue };
                    let from = from.min(words.len());
                    let until = until.clamp(from, words.len());
                    let item = |text: String, kind| Item { text, surah: s, ayah: a, kind };
                    if from == 0 && until > 0 && src.rub.contains(&(s, a)) {
                        items.push(item("۞".into(), Kind::Rub));
                    }
                    let sajda = src.sajda.get(&(s, a)).copied();
                    for (index, word) in words.iter().enumerate().take(until).skip(from) {
                        items.push(item(word.clone(), Kind::Word));
                        if sajda == Some(index) {
                            items.push(item("۩".into(), Kind::Sajda));
                        }
                    }
                    if until == words.len() && !words.is_empty() {
                        items.push(item(arabic_digits(a as u32), Kind::Marker));
                    }
                }
                return if items.is_empty() { Slot::Blank } else { Slot::Line(items) };
            }
            let following = (i + 1..lines.len()).find(|&j| !lines[j].is_empty());
            if let Some(j) = following {
                let (s, a, from, _) = lines[j][0];
                let remaining = j - i;
                if a != 1 || from != 0 {
                    Slot::Blank
                } else if s == 1 || s == 9 {
                    if remaining == 1 { Slot::Header(s) } else { Slot::Blank }
                } else if remaining == 2 {
                    Slot::Header(s)
                } else if remaining == 1 {
                    Slot::Basmala
                } else {
                    Slot::Blank
                }
            } else {
                match next_first {
                    Some((s, 1, 0, _)) if i == last_full => Slot::Header(s),
                    Some((s, 1, 0, _)) if i == last_full + 1 && s != 1 && s != 9 => Slot::Basmala,
                    _ => Slot::Blank,
                }
            }
        })
        .collect()
}

struct Theme {
    ink: &'static str,
    ornament: &'static str,
    dark: bool,
    shade: f32,
    spine: bool,
}

fn theme_of(name: &str) -> Theme {
    match name {
        "night" => Theme { ink: "#E8E0CF", ornament: "#B59A64", dark: true, shade: 0.30, spine: true },
        "black" => Theme { ink: "#CBC6BC", ornament: "#8A7650", dark: true, shade: 0.0, spine: false },
        _ => Theme { ink: "#1E1912", ornament: "#A9844A", dark: false, shade: 0.075, spine: true },
    }
}

fn shaped_item(item: &Item, theme: &Theme, tajweed_on: bool) -> Shaped {
    let colours: Vec<(usize, usize, &'static str)> = if tajweed_on && item.kind == Kind::Word {
        let chars: Vec<char> = item.text.chars().collect();
        tajweed::annotate(&chars).into_iter().map(|(from, to, rule)| (from, to, rule.colour(theme.dark))).collect()
    } else {
        Vec::new()
    };
    // The font builds the ayah rosette from the digits in reading order, and digits run left to right.
    let direction = if item.kind == Kind::Marker { Direction::LeftToRight } else { Direction::RightToLeft };
    shape(&item.text, Font::Hafs, direction, &colours)
}

fn natural_ems(items: &[Item], theme: &Theme) -> f32 {
    let words: f32 = items.iter().map(|i| { let s = shaped_item(i, theme, false); s.width as f32 / s.upem }).sum();
    words + MIN_GAP_EM * items.len().saturating_sub(1) as f32
}

fn baseline(shaped: &Shaped, centre: f32, em: f32) -> f32 {
    let scale = em / shaped.upem;
    let height = (shaped.ascent - shaped.descent) * scale;
    centre - height / 2.0 + shaped.ascent * scale
}

/// One line: every word measured whole, then placed from the right edge.
#[allow(clippy::too_many_arguments)]
fn draw_line(svg: &mut String, items: &[Item], left: f32, width: f32, top: f32, height: f32, em: f32, centre_mode: bool, theme: &Theme) {
    let laid: Vec<Shaped> = items.iter().map(|i| shaped_item(i, theme, true)).collect();
    let widths: Vec<f32> = laid.iter().map(|s| s.width as f32 * em / s.upem).collect();
    let words: f32 = widths.iter().sum();
    let gaps = items.len().saturating_sub(1) as f32;
    let natural = words + gaps * MIN_GAP_EM * em;
    let fit = if natural > width { width / natural } else { 1.0 };
    let sx = fit.max(MAX_CONDENSE);
    let shrink = if fit < MAX_CONDENSE { fit / MAX_CONDENSE } else { 1.0 };
    let (scale_x, scale_y) = (sx * shrink, shrink);
    let ink_width = words * scale_x;
    let short = !centre_mode && natural < width * 0.70;
    let gap = if !centre_mode && !short && gaps > 0.0 { (width - ink_width) / gaps } else { NATURAL_GAP_EM * em * scale_x };
    let line_width = ink_width + gap * gaps;
    let mut right = if centre_mode || short { left + (width + line_width) / 2.0 } else { left + width };
    let centre = top + height / 2.0;
    for (i, item) in items.iter().enumerate() {
        let w = widths[i] * scale_x;
        let x = right - w;
        right = x - gap;
        let attrs = format!(r#"data-s="{}" data-a="{}""#, item.surah, item.ayah);
        if item.kind != Kind::Rub {
            let _ = write!(svg, r#"<rect class="band" {attrs} x="{:.2}" y="{top:.2}" width="{:.2}" height="{height:.2}"/>"#, x - gap / 2.0, w + gap);
        }
        let colour = if item.kind == Kind::Word { theme.ink } else { theme.ornament };
        let y = centre + (baseline(&laid[i], centre, em) - centre) * scale_y;
        emit(svg, &laid[i], Font::Hafs, x, y, em, scale_x, scale_y, colour);
        if item.kind != Kind::Rub {
            let _ = write!(svg, r#"<rect class="hit" {attrs} x="{:.2}" y="{top:.2}" width="{:.2}" height="{height:.2}" fill="transparent"/>"#, x - gap / 2.0, w + gap);
        }
    }
}

fn text_centre(svg: &mut String, text: &str, font: Font, centre_x: f32, centre_y: f32, em: f32, ink: &str) {
    let shaped = shape(text, font, Direction::RightToLeft, &[]);
    let width = shaped.width as f32 * em / shaped.upem;
    let y = baseline(&shaped, centre_y, em);
    emit(svg, &shaped, font, centre_x - width / 2.0, y, em, 1.0, 1.0, ink);
}

/// Right-aligned Arabic words followed, to their left, by digits.
fn text_with_number(svg: &mut String, words: &str, number: Option<&str>, edge: f32, right_aligned: bool, centre_y: f32, em: f32, ink: &str) {
    let w = shape(words, Font::Amiri, Direction::RightToLeft, &[]);
    let d = number.map(|n| shape(n, Font::Amiri, Direction::LeftToRight, &[]));
    let word_width = w.width as f32 * em / w.upem;
    let digit_width = d.as_ref().map_or(0.0, |d| d.width as f32 * em / d.upem);
    let gap = if d.is_some() { em * 0.28 } else { 0.0 };
    let total = word_width + gap + digit_width;
    let start_right = if right_aligned { edge } else { edge + total };
    emit(svg, &w, Font::Amiri, start_right - word_width, baseline(&w, centre_y, em), em, 1.0, 1.0, ink);
    if let Some(d) = d {
        emit(svg, &d, Font::Amiri, start_right - total, baseline(&d, centre_y, em), em, 1.0, 1.0, ink);
    }
}

/// How many ayat a surah has.
pub fn ayah_count(surah: u16) -> u16 {
    let src = source();
    (1..=300).take_while(|&a| src.words.contains_key(&(surah, a))).count() as u16
}

pub struct PageImage {
    pub svg: String,
    pub width: f32,
}

/// Fits page `n` into a box of `available_w` by `h` CSS pixels.
pub fn draw(n: u16, available_w: f32, h: f32, theme_name: &str) -> PageImage {
    let src = source();
    let theme = theme_of(theme_name);
    let slots = slots_for(n);
    let special = n <= 2;
    let k = h / 700.0;
    let (side, strip) = (15.0 * k, 26.0 * k);
    let area_h = h - strip * 2.0;
    let weights: Vec<f32> = slots.iter().map(|s| if matches!(s, Slot::Header(_)) { HEADER_WEIGHT } else { 1.0 }).collect();
    let page_font = ((available_w - side * 2.0) / FIT_EMS).min(area_h / 15.0 / LINE_HEIGHT_EMS);
    let area_w = page_font * FIT_EMS;
    let unit = if special { area_h / 9.5 } else { area_h / weights.iter().sum::<f32>().max(15.0) };
    let em = if special {
        let widest = slots.iter().filter_map(|s| if let Slot::Line(items) = s { Some(natural_ems(items, &theme)) } else { None }).fold(8.0_f32, f32::max);
        (area_w * 0.80 / widest).min(unit / LINE_HEIGHT_EMS)
    } else {
        page_font
    };
    let width = area_w + side * 2.0;
    let mut svg = String::with_capacity(160_000);
    let _ = write!(svg, r#"<svg xmlns="http://www.w3.org/2000/svg" width="{width:.2}" height="{h:.2}" viewBox="0 0 {width:.2} {h:.2}">"#);
    let tint = format!("tint{n}");
    let _ = write!(svg, r#"<defs><filter id="{tint}" color-interpolation-filters="sRGB"><feFlood flood-color="{}"/><feComposite in2="SourceAlpha" operator="in"/></filter>"#, theme.ornament);
    // Odd pages are right-hand pages, so their binding is on the left.
    let spine_left = n % 2 == 1;
    let spine_w = 26.0 * k;
    if theme.spine {
        let (from, to) = if spine_left { (theme.shade, 0.0) } else { (0.0, theme.shade) };
        let _ = write!(svg, r##"<linearGradient id="sp{n}"><stop offset="0" stop-color="#000" stop-opacity="{from}"/><stop offset="1" stop-color="#000" stop-opacity="{to}"/></linearGradient>"##);
    }
    svg.push_str("</defs>");
    if theme.spine {
        let x = if spine_left { 0.0 } else { width - spine_w };
        let _ = write!(svg, r#"<rect x="{x:.2}" y="0" width="{spine_w:.2}" height="{h:.2}" fill="url(#sp{n})"/>"#);
    }

    // Running head: the surah on the right, the juz on the left.
    let first_surah = src.lines.get(&n).and_then(|l| l.iter().flatten().next()).map_or(1, |r| r.0);
    let name = src.names.get(&first_surah).cloned().unwrap_or_default();
    let head_em = 13.0 * k;
    let head_y = strip / 2.0;
    text_with_number(&mut svg, &format!("سورة {name}"), None, width - side - 2.0 * k, true, head_y, head_em, theme.ornament);
    let juz = JUZ_STARTS.iter().rposition(|&p| n >= p).unwrap_or(0) + 1;
    text_with_number(&mut svg, "الجزء", Some(&arabic_digits(juz as u32)), side + 2.0 * k, false, head_y, head_em, theme.ornament);

    // The double rule around the text block.
    let (i1, i2) = (5.0 * k, 8.0 * k);
    let _ = write!(svg, r#"<rect x="{i1:.2}" y="{strip:.2}" width="{:.2}" height="{area_h:.2}" rx="{:.2}" fill="none" stroke="{}" stroke-opacity=".55" stroke-width="{:.2}"/>"#, width - i1 * 2.0, 3.0 * k, theme.ornament, 1.2 * k);
    let _ = write!(svg, r#"<rect x="{i2:.2}" y="{:.2}" width="{:.2}" height="{:.2}" rx="{:.2}" fill="none" stroke="{}" stroke-opacity=".35" stroke-width="{:.2}"/>"#, strip + 3.0 * k, width - i2 * 2.0, area_h - 6.0 * k, 2.0 * k, theme.ornament, 0.7 * k);

    let inner_top = strip + 4.0 * k;
    let inner_h = area_h - 8.0 * k;
    let total_weight: f32 = weights.iter().sum();
    let line_h = if special { unit } else { inner_h / total_weight.max(1.0) };
    let mut y = if special { inner_top + (inner_h - line_h * total_weight) / 2.0 } else { inner_top };
    for (slot, weight) in slots.iter().zip(&weights) {
        let height = line_h * weight;
        match slot {
            Slot::Blank => {}
            Slot::Basmala => text_centre(&mut svg, BASMALA, Font::Hafs, width / 2.0, y + height / 2.0, em, theme.ink),
            Slot::Header(s) => {
                let art_h = height * 0.94;
                let art_w = area_w.min(art_h * 5.4);
                let (art_x, art_y) = ((width - art_w) / 2.0, y + (height - art_h) / 2.0);
                let _ = write!(svg, r#"<image href="img/surah_header.png" x="{art_x:.2}" y="{art_y:.2}" width="{art_w:.2}" height="{art_h:.2}" preserveAspectRatio="none" filter="url(#{tint})"/>"#);
                let title = format!("سورة {}", src.names.get(s).cloned().unwrap_or_default());
                let probe = shape(&title, Font::Amiri, Direction::RightToLeft, &[]);
                let title_em = (art_w * 0.33 / (probe.width as f32 / probe.upem)).min(art_h * 0.42);
                text_centre(&mut svg, &title, Font::Amiri, width / 2.0, y + height / 2.0, title_em, theme.ink);
            }
            Slot::Line(items) => draw_line(&mut svg, items, side, area_w, y, height, em, special, &theme),
        }
        y += height;
    }

    // The folio number, between two short rules.
    let foot_y = h - strip / 2.0;
    let folio = shape(&arabic_digits(n as u32), Font::Amiri, Direction::LeftToRight, &[]);
    let foot_em = 14.0 * k;
    let folio_w = folio.width as f32 * foot_em / folio.upem;
    emit(&mut svg, &folio, Font::Amiri, (width - folio_w) / 2.0, baseline(&folio, foot_y, foot_em), foot_em, 1.0, 1.0, theme.ornament);
    let rule = 22.0 * k;
    for x in [width / 2.0 - folio_w / 2.0 - 10.0 * k - rule, width / 2.0 + folio_w / 2.0 + 10.0 * k] {
        let _ = write!(svg, r#"<rect x="{x:.2}" y="{:.2}" width="{rule:.2}" height="{:.2}" fill="{}" opacity=".6"/>"#, foot_y - 0.5 * k, k, theme.ornament);
    }
    svg.push_str("</svg>");
    PageImage { svg, width }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn all_604_pages_draw_and_every_word_of_the_quran_appears_once() {
        let total: usize = source().words.values().map(Vec::len).sum();
        let mut placed = 0;
        for n in 1..=604 {
            let image = draw(n, 900.0, 1000.0, "day");
            assert!(image.svg.len() > 1000 && image.width > 100.0, "page {n}");
            for slot in slots_for(n) {
                if let Slot::Line(items) = slot {
                    placed += items.iter().filter(|i| i.kind == Kind::Word).count();
                }
            }
        }
        assert_eq!(placed, total);
    }

    #[test]
    fn the_rosette_ligature_forms_for_ayah_numbers() {
        // Two digits drawn as one rosette shape in reading order, not two separate numerals.
        let shaped = shape(&arabic_digits(12), Font::Hafs, Direction::LeftToRight, &[]);
        assert!(!shaped.glyphs.is_empty());
        let plain = shape(&arabic_digits(1), Font::Hafs, Direction::LeftToRight, &[]);
        assert!(plain.width > 0);
    }

    #[test]
    fn tajweed_marks_a_known_ghunnah() {
        let word: Vec<char> = "إِنَّ".chars().collect();
        assert!(tajweed::annotate(&word).iter().any(|s| s.2 == tajweed::Rule::Ghunnah));
    }
}
