//! Direct port of the Android app's `tajweed/Tajweed.kt`. Rules are decided by the written text alone.

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Rule {
    Madd,
    Ghunnah,
    Ikhfa,
    IdghamGhunnah,
    IdghamPlain,
    Iqlab,
    Idhar,
    IkhfaShafawi,
    IdghamShafawi,
    Qalqalah,
}

impl Rule {
    pub fn colour(self, dark: bool) -> &'static str {
        match (self, dark) {
            (Rule::Madd, false) => "#C62828",
            (Rule::Madd, true) => "#EF9A9A",
            (Rule::Ghunnah, false) => "#2E7D32",
            (Rule::Ghunnah, true) => "#A5D6A7",
            (Rule::Ikhfa, false) => "#6A1B9A",
            (Rule::Ikhfa, true) => "#CE93D8",
            (Rule::IdghamGhunnah, false) => "#EF6C00",
            (Rule::IdghamGhunnah, true) => "#FFCC80",
            (Rule::IdghamPlain, false) => "#8D6E63",
            (Rule::IdghamPlain, true) => "#BCAAA4",
            (Rule::Iqlab, false) => "#AD1457",
            (Rule::Iqlab, true) => "#F48FB1",
            (Rule::Idhar, false) => "#0277BD",
            (Rule::Idhar, true) => "#81D4FA",
            (Rule::IkhfaShafawi, false) => "#7B1FA2",
            (Rule::IkhfaShafawi, true) => "#E1BEE7",
            (Rule::IdghamShafawi, false) => "#00838F",
            (Rule::IdghamShafawi, true) => "#80DEEA",
            (Rule::Qalqalah, false) => "#1565C0",
            (Rule::Qalqalah, true) => "#90CAF9",
        }
    }
}

const SHADDA: char = '\u{0651}';
const MADDAH: char = '\u{0653}';
const SMALL_HIGH_MEEM: char = '\u{06E2}';
const NOON: char = 'ن';
const MEEM: char = 'م';
const BAA: char = 'ب';

fn is_sukun(c: char) -> bool {
    c == '\u{0652}' || c == '\u{06E1}'
}
fn is_tanween(c: char) -> bool {
    matches!(c, '\u{064B}' | '\u{064C}' | '\u{064D}')
}
fn is_haraka(c: char) -> bool {
    matches!(c, '\u{064E}' | '\u{064F}' | '\u{0650}')
}
fn is_mark(c: char) -> bool {
    ('\u{064B}'..='\u{065F}').contains(&c) || c == '\u{0670}' || ('\u{06D6}'..='\u{06ED}').contains(&c)
}
fn is_letter(c: char) -> bool {
    (('\u{0621}'..='\u{064A}').contains(&c) || c == '\u{0671}') && !is_mark(c)
}
fn is_madd_letter(c: char) -> bool {
    matches!(c, 'ا' | 'و' | 'ي' | 'ى' | '\u{0670}')
}
fn is_idhar(c: char) -> bool {
    matches!(c, 'ء' | 'أ' | 'ؤ' | 'إ' | 'ئ' | 'ه' | 'ع' | 'ح' | 'غ' | 'خ')
}
fn is_arabic_letter(c: char) -> bool {
    ('\u{0621}'..='\u{064A}').contains(&c) || c == '\u{0671}' || c == '\u{0670}'
}

struct Unit {
    letter: char,
    start: usize,
    end: usize,
    marks: Vec<char>,
}

impl Unit {
    fn has(&self, c: char) -> bool {
        self.marks.contains(&c)
    }
    fn shadda(&self) -> bool {
        self.has(SHADDA)
    }
    fn tanween(&self) -> bool {
        self.marks.iter().any(|&c| is_tanween(c))
    }
    fn vowel(&self) -> bool {
        self.marks.iter().any(|&c| is_haraka(c))
    }
    fn sakin(&self) -> bool {
        self.marks.iter().any(|&c| is_sukun(c)) || (!self.vowel() && !self.tanween() && !self.shadda())
    }
}

/// Every tajweed span in `text` as `(start, end, rule)` character indexes.
pub fn annotate(text: &[char]) -> Vec<(usize, usize, Rule)> {
    let mut units = Vec::new();
    let mut i = 0;
    while i < text.len() {
        if !is_letter(text[i]) {
            i += 1;
            continue;
        }
        let start = i;
        let mut j = i + 1;
        let mut marks = Vec::new();
        while j < text.len() && is_mark(text[j]) {
            marks.push(text[j]);
            j += 1;
        }
        units.push(Unit { letter: text[start], start, end: j, marks });
        i = j;
    }
    let mut spans = Vec::new();
    for (index, u) in units.iter().enumerate() {
        let next = units.get(index + 1);
        let rule = if u.has(SMALL_HIGH_MEEM) {
            Some(Rule::Iqlab)
        } else if u.shadda() && (u.letter == NOON || u.letter == MEEM) {
            Some(Rule::Ghunnah)
        } else {
            let noon_like = (u.letter == NOON && u.sakin() && !u.shadda()) || u.tanween();
            let by_noon = next.filter(|_| noon_like).and_then(|n| match n.letter {
                BAA => Some(Rule::Iqlab),
                c if is_idhar(c) => Some(Rule::Idhar),
                'ي' | 'ن' | 'م' | 'و' => Some(Rule::IdghamGhunnah),
                'ل' | 'ر' => Some(Rule::IdghamPlain),
                c if is_arabic_letter(c) => Some(Rule::Ikhfa),
                _ => None,
            });
            let by_meem = next.filter(|_| u.letter == MEEM && u.sakin() && !u.shadda()).and_then(|n| match n.letter {
                BAA => Some(Rule::IkhfaShafawi),
                MEEM => Some(Rule::IdghamShafawi),
                _ => None,
            });
            by_noon.or(by_meem).or_else(|| {
                if u.has(MADDAH) || (is_madd_letter(u.letter) && next.is_some_and(|n| n.has(MADDAH))) {
                    Some(Rule::Madd)
                } else if matches!(u.letter, 'ق' | 'ط' | 'ب' | 'ج' | 'د') && u.sakin() && !u.vowel() {
                    Some(Rule::Qalqalah)
                } else {
                    None
                }
            })
        };
        if let Some(rule) = rule {
            spans.push((u.start, u.end, rule));
        }
    }
    spans
}
