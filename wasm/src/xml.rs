// SPDX-License-Identifier: MIT
//! The XML of an `.xlsx` part, tag by tag, over bytes that may stop anywhere.
//!
//! This reads the plain XML spreadsheet applications write, and nothing else:
//! whatever it does not know for certain is [`Stop::Odd`], and the caller
//! leaves it to the full scanner in `src/core/interchange/xlsx/xml.ts`. Names
//! are compared without their namespace prefix, as that scanner does.

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Stop {
    /// The bytes end before the element does.
    More,
    /// Something this reader leaves to the full one.
    Odd,
}

pub struct Tag {
    /// The offsets of the name, without its prefix.
    name: (usize, usize),
    /// Where the attributes start.
    attrs: usize,
    /// `</a>`.
    pub closing: bool,
    /// `<a/>`.
    pub empty: bool,
    /// The offset after `>`.
    pub end: usize,
}

impl Tag {
    pub fn name<'a>(&self, b: &'a [u8]) -> &'a [u8] {
        &b[self.name.0..self.name.1]
    }

    pub fn attrs<'a>(&self, b: &'a [u8]) -> Attrs<'a> {
        Attrs { b: &b[..self.end], at: self.attrs }
    }
}

pub fn is_space(b: u8) -> bool {
    matches!(b, b' ' | b'\t' | b'\r' | b'\n')
}

/// The offset of `needle` at or after `from`.
pub fn find(b: &[u8], from: usize, needle: u8) -> Result<usize, Stop> {
    b[from..].iter().position(|&x| x == needle).map(|i| from + i).ok_or(Stop::More)
}

fn at(b: &[u8], i: usize) -> Result<u8, Stop> {
    b.get(i).copied().ok_or(Stop::More)
}

/// The tag whose `<` is at `open`.
pub fn read_tag(b: &[u8], open: usize) -> Result<Tag, Stop> {
    let closing = at(b, open + 1)? == b'/';
    let mut i = open + 1 + usize::from(closing);
    let mut name = i;
    loop {
        match at(b, i)? {
            b'>' | b'/' => break,
            c if is_space(c) => break,
            b':' => name = i + 1,
            b'<' | b'=' | b'"' | b'\'' | b'&' => return Err(Stop::Odd),
            _ => {}
        }
        i += 1;
    }
    if name == i {
        return Err(Stop::Odd);
    }
    let mut tag = Tag { name: (name, i), attrs: i, closing, empty: false, end: 0 };
    loop {
        match at(b, i)? {
            b'>' => {
                tag.end = i + 1;
                return Ok(tag);
            }
            b'/' if !closing => {
                if at(b, i + 1)? != b'>' {
                    return Err(Stop::Odd);
                }
                tag.empty = true;
                i += 1;
            }
            c if is_space(c) => i += 1,
            _ if closing => return Err(Stop::Odd),
            _ => i = read_attr(b, i)?.next,
        }
    }
}

pub struct Attr<'a> {
    /// The name as written, its prefix included.
    pub name: &'a [u8],
    /// The value as written, its entities not replaced.
    pub value: &'a [u8],
    next: usize,
}

/// `name="value"` at `start`, exactly so.
fn read_attr(b: &[u8], start: usize) -> Result<Attr<'_>, Stop> {
    let mut i = start;
    loop {
        match at(b, i)? {
            b'=' if i > start => break,
            b'=' | b'>' | b'<' | b'/' | b'"' | b'\'' => return Err(Stop::Odd),
            c if is_space(c) => return Err(Stop::Odd),
            _ => i += 1,
        }
    }
    let quote = at(b, i + 1)?;
    if quote != b'"' && quote != b'\'' {
        return Err(Stop::Odd);
    }
    let end = find(b, i + 2, quote)?;
    Ok(Attr { name: &b[start..i], value: &b[i + 2..end], next: end + 1 })
}

/// The attributes of a tag that [`read_tag`] has read whole.
pub struct Attrs<'a> {
    b: &'a [u8],
    at: usize,
}

impl<'a> Iterator for Attrs<'a> {
    type Item = Attr<'a>;

    fn next(&mut self) -> Option<Attr<'a>> {
        while self.b.get(self.at).copied().is_some_and(is_space) {
            self.at += 1;
        }
        let attr = read_attr(self.b, self.at).ok()?;
        self.at = attr.next;
        Some(attr)
    }
}

/// The offset after the comment, processing instruction or CDATA section that starts at `open`.
fn skip_markup(b: &[u8], open: usize) -> Result<usize, Stop> {
    let until = |from: usize, end: &[u8]| {
        b.get(from..)
            .and_then(|rest| rest.windows(end.len()).position(|w| w == end))
            .map(|i| from + i + end.len())
            .ok_or(Stop::More)
    };
    if at(b, open + 1)? == b'?' {
        return until(open + 2, b"?>");
    }
    let rest = &b[open + 2..];
    if rest.starts_with(b"--") {
        until(open + 4, b"-->")
    } else if rest.starts_with(b"[CDATA[") {
        until(open + 9, b"]]>")
    } else if b"--".starts_with(rest) || b"[CDATA[".starts_with(rest) {
        Err(Stop::More)
    } else {
        Err(Stop::Odd) // a document type
    }
}

/// The next tag at or after `from`: the offset of its `<`, and the tag.
pub fn next_tag(b: &[u8], from: usize) -> Result<(usize, Tag), Stop> {
    let mut i = from;
    loop {
        let open = if b.get(i) == Some(&b'<') { i } else { find(b, i, b'<')? };
        match at(b, open + 1)? {
            b'!' | b'?' => i = skip_markup(b, open)?,
            _ => return Ok((open, read_tag(b, open)?)),
        }
    }
}

/// Nesting deeper than any part of the format.
const MAX_DEPTH: usize = 256;

/// The offset after the element whose opening tag is `tag`. Every tag inside has to be closed by its own name.
pub fn element_end(b: &[u8], tag: &Tag) -> Result<usize, Stop> {
    if tag.empty {
        return Ok(tag.end);
    }
    let mut open = vec![tag.name];
    let mut i = tag.end;
    loop {
        let (_, next) = next_tag(b, i)?;
        i = next.end;
        if next.closing {
            let (from, to) = open.pop().ok_or(Stop::Odd)?;
            if b[from..to] != *next.name(b) {
                return Err(Stop::Odd);
            }
            if open.is_empty() {
                return Ok(i);
            }
        } else if !next.empty {
            if open.len() >= MAX_DEPTH {
                return Err(Stop::Odd);
            }
            open.push(next.name);
        }
    }
}

/// The text of the element whose opening tag is `tag`, when that is all it holds, and the offset after its closing tag.
pub fn element_text<'a>(b: &'a [u8], tag: &Tag) -> Result<(&'a [u8], usize), Stop> {
    if tag.empty {
        return Ok((&[], tag.end));
    }
    let open = find(b, tag.end, b'<')?;
    if at(b, open + 1)? != b'/' {
        return Err(Stop::Odd);
    }
    let name = tag.name(b);
    let after = open + 2 + name.len();
    if b.get(open + 2..after) == Some(name) && b.get(after) == Some(&b'>') {
        return Ok((&b[tag.end..open], after + 1));
    }
    let close = read_tag(b, open)?;
    if close.name(b) != tag.name(b) {
        return Err(Stop::Odd);
    }
    Ok((&b[tag.end..open], close.end))
}

/// The value of an attribute, or of a list of digits: a whole number of up to nine digits.
pub fn whole_number(text: &[u8]) -> Option<u32> {
    (1..=9)
        .contains(&text.len())
        .then(|| text.iter().try_fold(0u32, |n, b| b.is_ascii_digit().then(|| n * 10 + u32::from(b - b'0'))))
        .flatten()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tag(src: &str) -> Result<Tag, Stop> {
        read_tag(src.as_bytes(), 0)
    }

    #[test]
    fn reads_tags_and_attributes() {
        let src = b"<x:c r=\"A1\" x:s='3'\n t=\"a>b\" >rest";
        let tag = read_tag(src, 0).unwrap();
        assert_eq!(tag.name(src), b"c");
        assert!(!tag.closing && !tag.empty);
        assert_eq!(&src[tag.end..], b"rest");
        let attrs: Vec<_> = tag.attrs(src).map(|a| (a.name, a.value)).collect();
        assert_eq!(attrs, [(&b"r"[..], &b"A1"[..]), (b"x:s", b"3"), (b"t", b"a>b")]);
        assert!(super::read_tag(b"<v/>", 0).unwrap().empty);
        assert!(super::read_tag(b"</v >", 0).unwrap().closing);
    }

    #[test]
    fn asks_for_more_at_every_cut() {
        let src = "<c r=\"A1\" s=\"3\"/>";
        for cut in 1..src.len() {
            assert_eq!(tag(&src[..cut]).err(), Some(Stop::More), "{}", &src[..cut]);
        }
        let src = b"<c><!-- > --><![CDATA[</c>]]><f>1</f><?a b?></c>";
        for cut in 3..src.len() {
            let open = read_tag(src, 0).unwrap();
            assert_eq!(element_end(&src[..cut], &open), Err(Stop::More));
        }
        assert_eq!(element_end(src, &read_tag(src, 0).unwrap()), Ok(src.len()));
    }

    #[test]
    fn leaves_what_is_not_plain_xml() {
        for src in ["<c r=A1>", "<c r>", "<c r = \"1\">", "<>", "<c / >", "</c r=\"1\">", "<c =\"1\">", "<c<d>"] {
            assert_eq!(tag(src).err(), Some(Stop::Odd), "{src}");
        }
        let src = b"<a><b></a></b>";
        assert_eq!(element_end(src, &read_tag(src, 0).unwrap()), Err(Stop::Odd));
        assert_eq!(next_tag(b"<!DOCTYPE a><a>", 0).err(), Some(Stop::Odd));
        let deep = [&b"<a>".repeat(300)[..], &b"</a>".repeat(300)].concat();
        assert_eq!(element_end(&deep, &read_tag(&deep, 0).unwrap()), Err(Stop::Odd));
    }

    #[test]
    fn reads_an_elements_text() {
        let read = |src: &'static [u8]| element_text(src, &read_tag(src, 0).unwrap());
        assert_eq!(read(b"<v>12</v>"), Ok((&b"12"[..], 9)));
        assert_eq!(read(b"<v/>"), Ok((&b""[..], 4)));
        assert_eq!(read(b"<v>1<!-- --></v>"), Err(Stop::Odd));
        assert_eq!(read(b"<v>1</w>"), Err(Stop::Odd));
        assert_eq!(read(b"<v>1</v"), Err(Stop::More));
    }

    #[test]
    fn reads_whole_numbers() {
        assert_eq!(whole_number(b"0"), Some(0));
        assert_eq!(whole_number(b"999999999"), Some(999_999_999));
        for text in [&b""[..], b"1234567890", b"-1", b" 1", b"1.0"] {
            assert_eq!(whole_number(text), None);
        }
    }
}
