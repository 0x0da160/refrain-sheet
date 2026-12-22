// SPDX-License-Identifier: MIT
//! Numbers as JavaScript writes them.
//!
//! The app keeps a cell as text and shows a number as `String(value)`, so a
//! number read from an `.xlsx` file, or written into one, has to be spelled
//! exactly as JavaScript spells it: the shortest digits that read back as the
//! same number, with an exponent from 1e21 up and below 1e-6.

use std::fmt::Write;

/// A buffer long enough for any `f64` in exponent form.
struct Digits {
    bytes: [u8; 40],
    len: usize,
}

impl Write for Digits {
    fn write_str(&mut self, s: &str) -> std::fmt::Result {
        let end = self.len + s.len();
        self.bytes.get_mut(self.len..end).ok_or(std::fmt::Error)?.copy_from_slice(s.as_bytes());
        self.len = end;
        Ok(())
    }
}

/// The significant digits of a finite `value`, without its sign, and how many
/// of them stand before the decimal point (negative: zeros after the point).
fn shortest(value: f64, digits: &mut [u8; 20]) -> (usize, i32) {
    let mut text = Digits { bytes: [0; 40], len: 0 };
    write!(text, "{:e}", value.abs()).expect("an f64 fits");
    let text = &text.bytes[..text.len];
    let e = text.iter().position(|&b| b == b'e').unwrap_or(text.len());
    let mut count = 0;
    for &b in &text[..e] {
        if b != b'.' {
            digits[count] = b;
            count += 1;
        }
    }
    let exponent = &text[(e + 1).min(text.len())..];
    let (negative, exponent) = match exponent.split_first() {
        Some((b'-', rest)) => (true, rest),
        _ => (false, exponent),
    };
    let size = exponent.iter().fold(0i32, |n, &b| n * 10 + i32::from(b - b'0'));
    let point = if negative { 1 - size } else { size + 1 };
    if let Some(even) = even_neighbour(value.abs(), count as i32 - point) {
        // As many digits as before: the two differ by one in the last.
        let mut n = even;
        for digit in digits[..count].iter_mut().rev() {
            *digit = b'0' + (n % 10) as u8;
            n /= 10;
        }
    }
    (count, point)
}

/// When `value` is exactly in the middle of two numbers of `decimals`
/// decimals (negative: that many zeros before the point), the even one of
/// them, without its point. JavaScript spells that one, and Rust the greater.
fn even_neighbour(value: f64, decimals: i32) -> Option<u64> {
    let bits = value.to_bits();
    let exponent = (bits >> 52) as i32;
    let fraction = bits & ((1 << 52) - 1);
    // value = mantissa * 2^power, with an odd mantissa.
    let (mantissa, power) = if exponent == 0 { (fraction, -1074) } else { (fraction | 1 << 52, exponent - 1075) };
    let zeros = mantissa.trailing_zeros();
    let (mantissa, power) = (mantissa >> zeros, power + zeros as i32);
    if -power != decimals + 1 {
        return None;
    }
    // Twice the value, counted in its last decimal: an odd number in the middle.
    let fives = 5u64.checked_pow(decimals.unsigned_abs())?;
    let twice = if decimals >= 0 {
        mantissa.checked_mul(fives)?
    } else if mantissa % fives == 0 {
        mantissa / fives
    } else {
        return None;
    };
    let lower = twice / 2;
    let even = lower + lower % 2;
    // Below a power of two numbers are closer together, and the lower one may be another number's.
    (format!("{even}e{}", -decimals).parse() == Ok(value)).then_some(even)
}

/// Write `value` as JavaScript's `String(value)` spells it.
pub fn write_number(value: f64, out: &mut Vec<u8>) {
    if !value.is_finite() {
        let name: &[u8] = if value.is_nan() { b"NaN" } else if value > 0.0 { b"Infinity" } else { b"-Infinity" };
        out.extend_from_slice(name);
        return;
    }
    if value == 0.0 {
        out.push(b'0');
        return;
    }
    if value < 0.0 {
        out.push(b'-');
    }
    if value.fract() == 0.0 && value.abs() < 1e15 {
        write_integer(value.abs() as u64, out);
        return;
    }
    let mut digits = [0; 20];
    let (count, point) = shortest(value, &mut digits);
    let digits = &digits[..count];
    let zeros = |out: &mut Vec<u8>, n: i32| out.resize(out.len() + n as usize, b'0');
    if point > 21 || point <= -6 {
        out.push(digits[0]);
        if count > 1 {
            out.push(b'.');
            out.extend_from_slice(&digits[1..]);
        }
        out.extend_from_slice(if point > 0 { b"e+" } else { b"e-" });
        write_integer(u64::from((point - 1).unsigned_abs()), out);
    } else if point <= 0 {
        out.extend_from_slice(b"0.");
        zeros(out, -point);
        out.extend_from_slice(digits);
    } else if point as usize >= count {
        out.extend_from_slice(digits);
        zeros(out, point - count as i32);
    } else {
        out.extend_from_slice(&digits[..point as usize]);
        out.push(b'.');
        out.extend_from_slice(&digits[point as usize..]);
    }
}

/// Write `n` in decimal.
pub fn write_integer(mut n: u64, out: &mut Vec<u8>) {
    let mut digits = [0u8; 20];
    let mut at = digits.len();
    loop {
        at -= 1;
        digits[at] = b'0' + (n % 10) as u8;
        n /= 10;
        if n == 0 {
            break;
        }
    }
    out.extend_from_slice(&digits[at..]);
}

/// The value of `text` when `String(value)` spells it exactly as it stands,
/// decided from its digits alone: at most 15 of them (every such decimal is a
/// different `f64`), no zero that could be left out, and no exponent.
pub fn canonical(text: &[u8]) -> Option<f64> {
    /// Powers of ten an `f64` holds exactly, so dividing by one rounds once.
    const POWERS: [f64; 22] = [
        1e0, 1e1, 1e2, 1e3, 1e4, 1e5, 1e6, 1e7, 1e8, 1e9, 1e10, 1e11, 1e12, 1e13, 1e14, 1e15, 1e16, 1e17, 1e18, 1e19,
        1e20, 1e21,
    ];
    let (negative, digits) = match text.split_first() {
        Some((b'-', rest)) => (true, rest),
        _ => (false, text),
    };
    if digits.is_empty() || digits.len() > 21 {
        return None;
    }
    let mut mantissa = 0u64;
    let mut significant = 0;
    let mut point = None;
    for (i, &b) in digits.iter().enumerate() {
        match b {
            b'0'..=b'9' => {
                mantissa = mantissa * 10 + u64::from(b - b'0');
                significant += usize::from(mantissa != 0);
                if significant > 15 {
                    return None;
                }
            }
            b'.' if point.is_none() && i > 0 => point = Some(i),
            _ => return None,
        }
    }
    let whole = point.unwrap_or(digits.len());
    if whole > 1 && digits[0] == b'0' {
        return None;
    }
    let Some(point) = point else {
        return if negative && mantissa == 0 { None } else { Some(sign(mantissa as f64, negative)) };
    };
    let decimals = digits.len() - point - 1;
    // Below 1e-6 the number is written with an exponent.
    if digits[digits.len() - 1] == b'0' || decimals == 0 || decimals - significant.min(decimals) > 5 {
        return None;
    }
    Some(sign(mantissa as f64 / POWERS[decimals], negative))
}

fn sign(value: f64, negative: bool) -> f64 {
    if negative { -value } else { value }
}

/// The value of a decimal literal (`-12.5`, `1E-7`, `.5`), or None for any
/// other text, even one JavaScript would read as a number (` 5`, `0x10`).
pub fn parse_decimal(text: &[u8]) -> Option<f64> {
    let mut rest = text.strip_prefix(b"-").unwrap_or(text);
    let digits = |rest: &mut &[u8]| {
        let count = rest.iter().take_while(|b| b.is_ascii_digit()).count();
        *rest = &rest[count..];
        count
    };
    let mut count = digits(&mut rest);
    if let Some(after) = rest.strip_prefix(b".") {
        rest = after;
        count += digits(&mut rest);
    }
    if count == 0 {
        return None;
    }
    if let Some((b'e' | b'E', after)) = rest.split_first() {
        rest = after.strip_prefix(b"-").or(after.strip_prefix(b"+")).unwrap_or(after);
        if digits(&mut rest) == 0 {
            return None;
        }
    }
    if !rest.is_empty() {
        return None;
    }
    let value: f64 = std::str::from_utf8(text).ok()?.parse().ok()?;
    value.is_finite().then_some(value)
}

/// Write `value` as the app keeps a number it read from a file: as
/// JavaScript spells it, without rounding noise past the 15 digits a
/// spreadsheet keeps (`numberInput` in `cell-input.ts` is the same rule).
pub fn write_input(value: f64, out: &mut Vec<u8>) {
    let start = out.len();
    write_number(value, out);
    let exact = out.len() - start;
    if exact < 17 || !may_be_noise(&out[start..]) {
        return;
    }
    let mut text = Digits { bytes: [0; 40], len: 0 };
    write!(text, "{value:.14e}").expect("an f64 fits");
    let rounded: f64 = std::str::from_utf8(&text.bytes[..text.len]).ok().and_then(|t| t.parse().ok()).unwrap_or(value);
    let mut short = Vec::with_capacity(32);
    write_number(rounded, &mut short);
    if short.len() + 5 <= exact {
        out.truncate(start);
        out.extend_from_slice(&short);
    }
}

/// Whether rounding to 15 digits could leave clearly fewer of them: they have
/// to end in two zeros, so the last two are both 0 or both 9 before that.
fn may_be_noise(text: &[u8]) -> bool {
    let mut digits = text.iter().filter(|b| b.is_ascii_digit()).skip_while(|&&b| b == b'0').skip(13);
    matches!((digits.next(), digits.next()), (Some(b'0'), Some(b'0')) | (Some(b'9'), Some(b'9')))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn number(value: f64) -> String {
        let mut out = Vec::new();
        write_number(value, &mut out);
        String::from_utf8(out).unwrap()
    }

    fn input(value: f64) -> String {
        let mut out = Vec::new();
        write_input(value, &mut out);
        String::from_utf8(out).unwrap()
    }

    #[test]
    fn spells_numbers_as_javascript_does() {
        for (value, text) in [
            (0.0, "0"),
            (-0.0, "0"),
            (1.0, "1"),
            (-12.5, "-12.5"),
            (0.1, "0.1"),
            (0.000001, "0.000001"),
            (0.0000012345, "0.0000012345"),
            (1e-7, "1e-7"),
            (-1.25e-9, "-1.25e-9"),
            (999999999999999.0, "999999999999999"),
            (1e15, "1000000000000000"),
            (123456789012345680.0, "123456789012345680"),
            (1e20, "100000000000000000000"),
            (1e21, "1e+21"),
            (1.5e300, "1.5e+300"),
            (5e-324, "5e-324"),
            (f64::MAX, "1.7976931348623157e+308"),
            (0.30000000000000004, "0.30000000000000004"),
            (100.5, "100.5"),
            // In the middle of two of the shortest spellings: the even one.
            (1456981156952679.25, "1456981156952679.2"),
            (1456981156952679.75, "1456981156952679.8"),
            (-2084216997027397.25, "-2084216997027397.2"),
            (1125899906842624.25, "1125899906842624.2"),
            (5e-324, "5e-324"),
            (9007199254740993e1, "90071992547409940"),
        ] {
            assert_eq!(number(value), text);
        }
    }

    #[test]
    fn knows_a_number_that_is_already_spelled_that_way() {
        for text in ["0", "1", "-1", "10", "0.5", "-0.25", "123456789012345", "0.000001", "12345.6789", "100.01"] {
            let value = canonical(text.as_bytes()).unwrap_or_else(|| panic!("{text}"));
            assert_eq!(value, text.parse::<f64>().unwrap());
            assert_eq!(number(value), text);
        }
        for text in
            ["", "-", "-0", "00", "01", "1.0", "1.", ".5", "1e5", "+1", " 1", "0.0", "0.0000001", "1234567890123456"]
        {
            assert_eq!(canonical(text.as_bytes()), None, "{text}");
        }
    }

    #[test]
    fn reads_decimal_literals_only() {
        for (text, value) in [("5", 5.0), ("-1.5E-3", -0.0015), (".5", 0.5), ("5.", 5.0), ("1e+3", 1000.0)] {
            assert_eq!(parse_decimal(text.as_bytes()), Some(value));
        }
        for text in ["", "-", ".", "+5", "0x10", "1e", "1e+", "1 ", "NaN", "inf", "1e999", "1_0", "--1"] {
            assert_eq!(parse_decimal(text.as_bytes()), None, "{text}");
        }
    }

    #[test]
    fn drops_rounding_noise_only() {
        assert_eq!(input(0.1 + 0.2), "0.3");
        assert_eq!(input(1.1 * 3.0), "3.3");
        assert_eq!(input(99.99999999999999), "100");
        assert_eq!(input(1008677237194.0032), "1008677237194");
        assert_eq!(input(-1899258967458.9963), "-1899258967459");
        assert_eq!(input(1.0 / 3.0), "0.3333333333333333");
        assert_eq!(input(123456789012345680.0), "123456789012345680");
        assert_eq!(input(255.0690257394217), "255.0690257394217");
    }
}
