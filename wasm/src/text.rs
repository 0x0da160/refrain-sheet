// SPDX-License-Identifier: MIT
//! Text as an `.xlsx` file holds it, and what the app takes a text for. The
//! rules are those of `xml.ts`, `sizes.ts` and `cell-input.ts`, which write
//! and measure the same cells where WebAssembly cannot run.

use crate::number::parse_decimal;

/// Bytes that are not written as they are: controls, the marks of XML, an
/// underscore (which can start an escape) and the first byte of U+FFFE.
const SPECIAL: [bool; 256] = special();

const fn special() -> [bool; 256] {
    let mut table = [false; 256];
    let mut b = 0;
    while b < 0x20 {
        table[b] = b != b'\t' as usize && b != b'\n' as usize;
        b += 1;
    }
    let marks = b"&<>\"_\xEF";
    let mut i = 0;
    while i < marks.len() {
        table[marks[i] as usize] = true;
        i += 1;
    }
    table
}

/// Write `text` for the content of an element. With `controls`, a control
/// character is named (`_x000B_`), and text that looks like such a name is
/// kept from being read as one; otherwise controls, which XML forbids, go.
pub fn escape(text: &[u8], controls: bool, out: &mut Vec<u8>) {
    let mut from = 0;
    while let Some(at) = text[from..].iter().position(|&b| SPECIAL[b as usize]) {
        let at = from + at;
        out.extend_from_slice(&text[from..at]);
        from = at + 1;
        match text[at] {
            b'&' => out.extend_from_slice(b"&amp;"),
            b'<' => out.extend_from_slice(b"&lt;"),
            b'>' => out.extend_from_slice(b"&gt;"),
            b'"' => out.extend_from_slice(b"&quot;"),
            b'\r' => out.extend_from_slice(b"&#13;"),
            b'_' if controls && names_a_character(&text[at..]) => out.extend_from_slice(b"_x005F_"),
            b'_' => out.push(b'_'),
            0xEF if matches!(text[at..], [_, 0xBF, 0xBE | 0xBF, ..]) => from = at + 3, // U+FFFE and U+FFFF
            0xEF => out.push(0xEF),
            control if controls => {
                let digit = |n: u8| b"0123456789ABCDEF"[usize::from(n)];
                out.extend_from_slice(&[b'_', b'x', b'0', b'0', digit(control >> 4), digit(control & 15), b'_']);
            }
            _ => {}
        }
    }
    out.extend_from_slice(&text[from..]);
}

/// `_x000B_`, in either case.
fn names_a_character(text: &[u8]) -> bool {
    text.len() >= 7 && text[1] == b'x' && text[2..6].iter().all(u8::is_ascii_hexdigit) && text[6] == b'_'
}

/// What JavaScript takes for white space (`\s`, `trim`).
fn is_space(c: char) -> bool {
    c == '\u{FEFF}' || (c.is_whitespace() && c != '\u{85}')
}

/// Whether a reader could drop some of the white space of `text` unless told to keep it.
pub fn keeps_space(text: &str) -> bool {
    let b = text.as_bytes();
    b.iter().zip(b.iter().skip(1).chain(b"x")).any(|(&a, &b)| matches!((a, b), (b'\t' | b'\n', _) | (b' ', b' ')))
        || text.starts_with(is_space)
        || text.ends_with(is_space)
}

/// The number the app takes `text` for: white space around it does not
/// count, and the rest is any numeric literal of JavaScript.
pub fn number_of(text: &str) -> Option<f64> {
    let first = *text.as_bytes().first()?;
    if first > b'9' && first < 0x80 {
        return None;
    }
    let trimmed = text.trim_matches(is_space);
    let b = trimmed.as_bytes();
    match b {
        [b'0', b'x' | b'X', digits @ ..] => whole(digits, 4),
        [b'0', b'o' | b'O', digits @ ..] => whole(digits, 3),
        [b'0', b'b' | b'B', digits @ ..] => whole(digits, 1),
        [b'+', b'-', ..] => None,
        [b'+', rest @ ..] => parse_decimal(rest),
        _ => parse_decimal(b),
    }
}

/// A whole number written in digits of `bits` bits.
fn whole(digits: &[u8], bits: u32) -> Option<f64> {
    let mut top = 0u128;
    let mut dropped = 0i32;
    if digits.is_empty() {
        return None;
    }
    for &b in digits {
        let digit = (b as char).to_digit(1 << bits)?;
        if top >> 120 == 0 {
            top = top << bits | u128::from(digit);
        } else {
            // Far past what counts: only whether anything is there can still turn the rounding.
            top |= u128::from(digit != 0);
            dropped += bits as i32;
        }
    }
    let value = top as f64 * 2f64.powi(dropped);
    value.is_finite().then_some(value)
}

/// The length of `text` in the units JavaScript counts.
pub fn utf16_len(text: &str) -> u32 {
    if text.is_ascii() { text.len() as u32 } else { text.chars().map(|c| c.len_utf16() as u32).sum() }
}

/// The width of `text` in half-width characters: East Asian wide and
/// full-width forms, and emoji, count twice.
pub fn half_widths(text: &str) -> u32 {
    if text.is_ascii() {
        return text.len() as u32;
    }
    let wide = |c: char| {
        matches!(c as u32,
            0x1100..=0x115F | 0x2E80..=0x303E | 0x3041..=0xA4CF | 0xA960..=0xA97F | 0xAC00..=0xD7A3 | 0xF900..=0xFAFF
            | 0xFE30..=0xFE6F | 0xFF00..=0xFF60 | 0xFFE0..=0xFFE6 | 0x1F000..=0x1FBFF | 0x20000..=0x2FFFF)
    };
    text.chars().map(|c| 1 + u32::from(wide(c))).sum()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn escaped(text: &str, controls: bool) -> String {
        let mut out = Vec::new();
        escape(text.as_bytes(), controls, &mut out);
        String::from_utf8(out).unwrap()
    }

    #[test]
    fn escapes_what_xml_and_the_format_would_read_otherwise() {
        assert_eq!(escaped("a & b <c> \"d\"\r\n\t", true), "a &amp; b &lt;c&gt; &quot;d&quot;&#13;\n\t");
        assert_eq!(escaped("\u{b}\u{1f}", true), "_x000B__x001F_");
        assert_eq!(escaped("\u{b}\u{1f}x", false), "x");
        assert_eq!(escaped("_x000b_ _x00_ _", true), "_x005F_x000b_ _x00_ _");
        assert_eq!(escaped("_x000B_", false), "_x000B_");
        assert_eq!(escaped("\u{FFFE}a\u{FFFF}\u{FF01}りんご\u{FEFF}", true), "a\u{FF01}りんご\u{FEFF}");
    }

    #[test]
    fn keeps_space_a_reader_would_drop() {
        for text in [" a", "a ", "a\tb", "a\nb", "a  b", "\u{3000}a", "a\u{FEFF}", "\r"] {
            assert!(keeps_space(text), "{text:?}");
        }
        for text in ["", "a", "a b c", "a\rb", "a\u{3000}b", "\u{85}"] {
            assert!(!keeps_space(text), "{text:?}");
        }
    }

    #[test]
    fn takes_the_numbers_javascript_takes() {
        for (text, value) in [
            ("5", 5.0),
            (" 5 ", 5.0),
            ("\u{3000}-1.5e3\n", -1500.0),
            ("+7", 7.0),
            (".5", 0.5),
            ("5.", 5.0),
            ("0x1F", 31.0),
            ("0B101", 5.0),
            ("0o17", 15.0),
            ("007", 7.0),
            ("0x1FFFFFFFFFFFFF8", 144115188075855870.0),
            ("0x20000000000001000000000000000000000000001", 2.9230032746618065e48),
        ] {
            assert_eq!(number_of(text), Some(value), "{text:?}");
        }
        for text in ["", " ", "a", "1,000", "1 2", "+-1", "-0x1", "0x", "0b2", "1e999", "Infinity", "٣", "1_0", "\u{85}1"]
        {
            assert_eq!(number_of(text), None, "{text:?}");
        }
    }

    #[test]
    fn measures_text() {
        assert_eq!((half_widths("abc"), half_widths("りんご"), half_widths("é")), (3, 6, 1));
        assert_eq!((half_widths("😀"), utf16_len("😀りa")), (2, 4));
    }
}
