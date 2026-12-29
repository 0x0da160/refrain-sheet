// SPDX-License-Identifier: MIT
//! Reads the two parts of an `.xlsx` file that can hold millions of elements:
//! a worksheet's cells and the shared strings.
//!
//! The JavaScript side (`src/core/interchange/xlsx/sheet/scan.ts`) has a full
//! reader of the same parts, and this one is built to give the same result or
//! none. It understands what spreadsheet applications write for ordinary
//! cells. A cell or a string it does not (rich text, an array formula, an ISO
//! date, a numeric character reference) is handed over as the XML it is, for
//! the full reader to read; a part whose structure it does not understand, or
//! that is damaged, is given up ([`Status::Leave`]) and read again there.
//!
//! What it reads comes in chunks: numbers in arrays, and all text of a chunk
//! in two strings, so JavaScript decodes twice per chunk and cuts the cells'
//! texts out of them. ASCII text is kept apart because an engine stores it in
//! half the space.

use crate::number::{canonical, parse_decimal, write_input};
use crate::part::{Fill, Part};
use crate::xml::{element_end, element_text, find, is_space, next_tag, whole_number, Stop, Tag};

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
#[repr(u32)]
pub enum Status {
    /// A chunk is ready, and there may be more.
    Chunk = 0,
    /// Everything before the cells is ready ([`SheetReader::around`]).
    Start = 1,
    /// The part is read to its end, and what follows the cells is ready.
    Done = 2,
    /// This part is one for the full reader.
    Leave = 3,
}

/// A chunk ends after this many cells, rows or strings, or this much XML, whichever comes first.
const CHUNK_ITEMS: usize = 8192;
const CHUNK_BYTES: usize = 1 << 20;
/// A single element longer than this is no cell of a real file.
const MAX_ELEMENT: usize = 1 << 24;
/// The most text around the cells that is gathered here.
const MAX_AROUND: usize = 1 << 26;

/// The grid limits of the format.
const MAX_ROW: u32 = 1_048_575;
const MAX_COL: u32 = 16_383;

/// Set in a text's length when it is in [`Texts::wide`].
const WIDE: u32 = 1 << 31;
/// Set in a string's length when it is the XML of a string rather than its text.
const RAW: u32 = 1 << 30;
/// Text this long is left alone, so the flags above always have room.
const MAX_TEXT: usize = 1 << 24;

/// What a cell of a chunk holds.
#[derive(Clone, Copy)]
#[repr(u32)]
enum Kind {
    /// Nothing but its format.
    Blank = 0,
    /// A number: its value, and its text as the app keeps it.
    Number = 1,
    /// The index of a shared string.
    Shared = 2,
    Text = 3,
    Boolean = 4,
    /// A formula with its leading `=`, and its stored result.
    Formula = 5,
    /// The number of a shared formula written at an earlier cell, and this cell's stored result.
    SharedFormula = 6,
    /// The XML of the whole cell.
    Raw = 7,
}

/// The stored result of a formula.
#[derive(Clone, Copy)]
#[repr(u32)]
enum Stored {
    None = 0,
    Number = 1,
    Text = 2,
    True = 3,
    False = 4,
    Error = 5,
}

/// Set for a formula that is the one above it in its column (that is, the
/// last one before it) filled down: the same text but for its relative rows.
const FILLED: u32 = 1 << 24;
/// A formula longer than this is not compared with the one above it.
const MAX_COMPARED: usize = 1024;
/// A formula longer than this is left to JavaScript, which has a limit of its own.
const MAX_FORMULA: usize = 8000;

/// The text of a chunk, one after the other; a length in UTF-16 units says where each ends.
#[derive(Default)]
struct Texts {
    ascii: Vec<u8>,
    wide: String,
}

impl Texts {
    /// Add `text` as it is.
    fn push(&mut self, text: &[u8]) -> u32 {
        if text.is_ascii() {
            self.ascii.extend_from_slice(text);
            return text.len() as u32;
        }
        // An invalid sequence becomes U+FFFD, as TextDecoder reads it.
        let text = String::from_utf8_lossy(text);
        self.wide.push_str(&text);
        WIDE | text.encode_utf16().count() as u32
    }

    /// Add XML character data with its entities replaced. None when it has something else to replace.
    fn push_data(&mut self, data: &[u8]) -> Option<u32> {
        if data.len() > MAX_TEXT || has_escapes(data) {
            return None;
        }
        if !data.contains(&b'&') {
            return Some(self.push(data));
        }
        let mut text = Vec::with_capacity(data.len());
        unescape(data, &mut text)?;
        Some(self.push(&text))
    }

    fn clear(&mut self) {
        self.ascii.clear();
        self.wide.clear();
    }

    fn take_ascii(&mut self) -> String {
        // `push` puts nothing else here.
        String::from_utf8(std::mem::take(&mut self.ascii)).unwrap_or_default()
    }

    fn len(&self) -> usize {
        self.ascii.len() + self.wide.len()
    }
}

/// `data` with the five named entities replaced, or None when it holds any other `&`.
fn unescape(data: &[u8], out: &mut Vec<u8>) -> Option<()> {
    const ENTITIES: [(&[u8], u8); 5] =
        [(b"&amp;", b'&'), (b"&lt;", b'<'), (b"&gt;", b'>'), (b"&quot;", b'"'), (b"&apos;", b'\'')];
    let mut rest = data;
    while let Some(i) = rest.iter().position(|&b| b == b'&') {
        out.extend_from_slice(&rest[..i]);
        rest = &rest[i..];
        let (entity, ch) = ENTITIES.iter().find(|(entity, _)| rest.starts_with(entity))?;
        out.push(*ch);
        rest = &rest[entity.len()..];
    }
    out.extend_from_slice(rest);
    Some(())
}

/// The last formula of a column, to tell a filled-down one by. Empty for none.
#[derive(Default)]
struct Above {
    row: u32,
    text: Vec<u8>,
}

/// A chunk of a worksheet being filled.
#[derive(Default)]
struct Chunk {
    /// Per row of the chunk: its index, the cells of the chunk before it, and the length of its tag when that says more.
    rows: Vec<u32>,
    /// Per cell: `column | kind << 16 | stored result << 20 | flags`, its format, and two lengths or values.
    cells: Vec<u32>,
    numbers: Vec<f64>,
    texts: Texts,
    /// By column.
    above: Vec<Above>,
    /// The formula being read.
    formula: Vec<u8>,
}

/// The first word of a cell but for its column, and its last two.
type Words = (u32, u32, u32);

const BLANK: Words = ((Kind::Blank as u32) << 16, 0, 0);

impl Chunk {
    /// Add what `content` says and return its words, or None to hand the cell over as it is.
    fn add(&mut self, row: u32, col: u32, kind: &[u8], content: &Content) -> Option<Words> {
        match &content.formula {
            None => self.add_value(kind, content),
            Some(Written::Shared(index)) => {
                let (stored, len) = self.add_stored(kind, content)?;
                Some(((Kind::SharedFormula as u32) << 16 | stored << 20, *index, len))
            }
            Some(Written::Here(text)) => {
                if text.len() > MAX_FORMULA || may_trim(text) || has_escapes(text) {
                    return None;
                }
                self.formula.clear();
                self.formula.push(b'=');
                unescape(text, &mut self.formula)?;
                let len = self.texts.push(&self.formula);
                let (stored, stored_len) = self.add_stored(kind, content)?;
                let filled = self.is_filled(row, col);
                Some(((Kind::Formula as u32) << 16 | stored << 20 | if filled { FILLED } else { 0 }, len, stored_len))
            }
        }
    }

    /// A cell without a formula.
    fn add_value(&mut self, kind: &[u8], content: &Content) -> Option<Words> {
        let word = |kind: Kind| (kind as u32) << 16;
        let text = match (kind, content.value, content.inline) {
            (b"n", None | Some(b""), None) => return Some(BLANK),
            (b"n", Some(value), None) => {
                let len = self.add_number(value)?;
                return Some((word(Kind::Number), len, 0));
            }
            (b"s", Some(value), None) => return Some((word(Kind::Shared), whole_number(value)?, 0)),
            (b"b", Some(value), None) => return Some((word(Kind::Boolean), u32::from(boolean(value)?), 0)),
            (b"str", Some(value), None) | (b"inlineStr", None, Some(value)) => value,
            _ => return None,
        };
        let len = self.texts.push_data(text)?;
        Some(if len == 0 { BLANK } else { (word(Kind::Text), len, 0) })
    }

    /// A number's value and its text as the app keeps it; returns the text's length.
    fn add_number(&mut self, text: &[u8]) -> Option<u32> {
        let ascii = &mut self.texts.ascii;
        let from = ascii.len();
        let value = match canonical(text) {
            Some(value) => {
                ascii.extend_from_slice(text);
                value
            }
            None => {
                let value = parse_decimal(text)?;
                write_input(value, ascii);
                value
            }
        };
        self.numbers.push(value);
        Some((ascii.len() - from) as u32)
    }

    /// The stored result of a formula: its [`Stored`], and the length of its text.
    fn add_stored(&mut self, kind: &[u8], content: &Content) -> Option<(u32, u32)> {
        if content.inline.is_some() {
            return None;
        }
        let (stored, len) = match (kind, content.value) {
            (b"n" | b"b" | b"e" | b"str", None) | (b"n" | b"e", Some(b"")) => (Stored::None, 0),
            (b"n", Some(value)) => {
                self.numbers.push(canonical(value).or_else(|| parse_decimal(value))?);
                (Stored::Number, 0)
            }
            (b"b", Some(value)) => (if boolean(value)? { Stored::True } else { Stored::False }, 0),
            (b"str", Some(value)) => (Stored::Text, self.texts.push_data(value)?),
            (b"e", Some(value)) if !may_trim(value) => (Stored::Error, self.texts.push_data(value)?),
            _ => return None,
        };
        Some((stored as u32, len))
    }

    /// Whether the formula being read is the last one of its column filled down to `row`; it is the last one from now on.
    fn is_filled(&mut self, row: u32, col: u32) -> bool {
        let col = col as usize;
        if self.above.len() <= col {
            self.above.resize_with(col + 1, Above::default);
        }
        let above = &mut self.above[col];
        let filled = above.row < row && filled_down(&above.text, &self.formula, row - above.row);
        above.row = row;
        above.text.clear();
        if self.formula.len() <= MAX_COMPARED {
            above.text.extend_from_slice(&self.formula);
        }
        filled
    }
}

/// `<v>` of a boolean cell.
fn boolean(value: &[u8]) -> Option<bool> {
    match value {
        b"1" | b"true" => Some(true),
        b"0" | b"false" => Some(false),
        _ => None,
    }
}

/// Whether `text` has a carriage return, or what may be a `_x000D_` escape.
fn has_escapes(text: &[u8]) -> bool {
    text.iter().enumerate().any(|(i, &b)| b == b'\r' || (b == b'x' && i > 0 && text[i - 1] == b'_'))
}

/// Whether `below` is the formula `above` copied `by` rows down: the same
/// text, with `by` added to the row of every relative reference. Only what
/// is certainly a reference may differ, so a formula with a name that looks
/// like one, a table reference or an error in it is never taken for a copy.
fn filled_down(above: &[u8], below: &[u8], by: u32) -> bool {
    /// Where in a word the scan is.
    #[derive(Clone, Copy, PartialEq)]
    enum At {
        /// Between words.
        Gap,
        /// After the `$` that may start a reference.
        Dollar,
        /// After one to three letters that may be a column, and their value.
        Column(u32, u32),
        /// In a word that is no relative reference.
        Word,
    }
    if above.is_empty() {
        return false;
    }
    let is_word = |b: Option<&u8>| {
        b.is_some_and(|b| b.is_ascii_alphanumeric() || !b.is_ascii() || matches!(b, b'_' | b'.' | b'\\' | b'?' | b'$'))
    };
    let (mut i, mut j) = (0, 0);
    let mut state = At::Gap;
    let mut quote = None;
    while i < above.len() && j < below.len() {
        let c = above[i];
        if quote.is_none() && c.is_ascii_digit() && below[j].is_ascii_digit() {
            if let At::Column(letters, col) = state {
                let digits = |text: &[u8]| text.iter().take_while(|b| b.is_ascii_digit()).count();
                let (a, b) = (digits(&above[i..]), digits(&below[j..]));
                let next = above.get(i + a);
                if letters <= 3 && col <= MAX_COL + 1 && !is_word(next) && !matches!(next, Some(b'(' | b'!')) {
                    let row = |text: &[u8]| (text[0] != b'0').then(|| whole_number(text)).flatten();
                    match (row(&above[i..i + a]), row(&below[j..j + b])) {
                        (Some(from), Some(to)) if from + by == to && to <= MAX_ROW + 1 => {}
                        _ => return false,
                    }
                    i += a;
                    j += b;
                    state = At::Word;
                    continue;
                }
            }
        }
        if c != below[j] {
            return false;
        }
        match quote {
            Some(end) => {
                if c == end {
                    quote = None;
                    state = At::Gap;
                }
            }
            None => {
                state = match c {
                    b'"' | b'\'' => {
                        quote = Some(c);
                        At::Gap
                    }
                    b'[' | b'{' | b'@' | b'#' => return false,
                    b'$' if state == At::Gap => At::Dollar,
                    c if c.is_ascii_alphabetic() => {
                        let letter = u32::from(c.to_ascii_uppercase() - b'A') + 1;
                        match state {
                            At::Gap | At::Dollar => At::Column(1, letter),
                            At::Column(n, col) if n < 3 => At::Column(n + 1, col * 26 + letter),
                            _ => At::Word,
                        }
                    }
                    _ if is_word(Some(&c)) => At::Word,
                    _ => At::Gap,
                }
            }
        }
        i += 1;
        j += 1;
    }
    i == above.len() && j == below.len()
}

#[derive(Clone, Copy, PartialEq)]
enum Phase {
    Before,
    Cells,
    After,
}

pub struct SheetReader {
    part: Part,
    phase: Phase,
    /// The names of the elements open around the place reached, before the cells.
    open: Vec<Vec<u8>>,
    around: Vec<u8>,
    row: Option<u32>,
    col: Option<u32>,
    chunk: Chunk,
}

const ROW_STRIDE: usize = 3;
const CELL_STRIDE: usize = 4;

impl SheetReader {
    pub fn new(part: Part) -> SheetReader {
        SheetReader {
            part,
            phase: Phase::Before,
            open: Vec::new(),
            around: Vec::new(),
            row: None,
            col: None,
            chunk: Chunk::default(),
        }
    }

    pub fn rows(&self) -> &[u32] {
        &self.chunk.rows
    }

    pub fn cells(&self) -> &[u32] {
        &self.chunk.cells
    }

    pub fn numbers(&self) -> &[f64] {
        &self.chunk.numbers
    }

    pub fn take_ascii(&mut self) -> String {
        self.chunk.texts.take_ascii()
    }

    pub fn take_wide(&mut self) -> String {
        std::mem::take(&mut self.chunk.texts.wide)
    }

    /// The XML before the cells at [`Status::Start`], the XML after them at [`Status::Done`].
    pub fn take_around(&mut self) -> String {
        String::from_utf8_lossy(&std::mem::take(&mut self.around)).into_owned()
    }

    /// Read on to the next chunk. The arrays hold that chunk only.
    pub fn step(&mut self) -> Status {
        self.chunk.rows.clear();
        self.chunk.cells.clear();
        self.chunk.numbers.clear();
        self.chunk.texts.clear();
        let mut taken = 0;
        loop {
            let from = self.part.pos;
            let result = match self.phase {
                Phase::Before => self.before(),
                Phase::Cells => self.cell(),
                Phase::After => self.after(),
            };
            taken += self.part.pos - from;
            match result {
                Ok(Some(status)) => return status,
                Ok(None) => {
                    let Chunk { cells, rows, texts, .. } = &self.chunk;
                    let items = (cells.len() / CELL_STRIDE).max(rows.len() / ROW_STRIDE);
                    if items >= CHUNK_ITEMS || taken.max(texts.len()) >= CHUNK_BYTES {
                        return Status::Chunk;
                    }
                }
                Err(Stop::Odd) => return Status::Leave,
                Err(Stop::More) => {
                    if self.part.bytes().len() - self.part.pos > MAX_ELEMENT {
                        return Status::Leave;
                    }
                    match self.part.fill() {
                        Fill::More => {}
                        Fill::End if self.phase == Phase::After => return Status::Done,
                        _ => return Status::Leave,
                    }
                }
            }
        }
    }

    /// One tag before the cells.
    fn before(&mut self) -> Result<Option<Status>, Stop> {
        let b = self.part.bytes();
        let from = self.part.pos;
        let from = if from == 0 { byte_order_mark(b)? } else { from };
        let (open, tag) = next_tag(b, from)?;
        let name = tag.name(b);
        if tag.closing {
            // The root closing here means there are no cells at all.
            if self.open.pop().as_deref() != Some(name) || self.open.is_empty() {
                return Err(Stop::Odd);
            }
        } else if self.open.len() == 1 && name == b"sheetData" {
            self.around.extend_from_slice(&b[from..open]);
            self.phase = if tag.empty { Phase::After } else { Phase::Cells };
            self.part.pos = tag.end;
            return Ok(Some(Status::Start));
        } else if !tag.empty {
            if self.open.len() >= 256 {
                return Err(Stop::Odd);
            }
            self.open.push(name.to_vec());
        } else if self.open.is_empty() {
            return Err(Stop::Odd);
        }
        self.around.extend_from_slice(&b[from..tag.end]);
        self.part.pos = tag.end;
        if self.around.len() > MAX_AROUND { Err(Stop::Odd) } else { Ok(None) }
    }

    /// Everything after the cells.
    fn after(&mut self) -> Result<Option<Status>, Stop> {
        self.around.extend_from_slice(&self.part.bytes()[self.part.pos..]);
        self.part.pos = self.part.bytes().len();
        Err(if self.around.len() > MAX_AROUND { Stop::Odd } else { Stop::More })
    }

    /// One tag between the cells: a row's, a cell with all that is in it, or another element to skip.
    fn cell(&mut self) -> Result<Option<Status>, Stop> {
        let b = self.part.bytes();
        let (open, tag) = next_tag(b, self.part.pos)?;
        let end = match (tag.name(b), tag.closing) {
            (b"c", false) => return self.read_cell(open, &tag).map(|()| None),
            (b"row", false) => return self.read_row(open, &tag).map(|()| None),
            (b"sheetData", true) => {
                self.phase = Phase::After;
                tag.end
            }
            (_, true) => tag.end,
            (_, false) => element_end(b, &tag)?,
        };
        self.part.pos = end;
        Ok(None)
    }

    fn read_row(&mut self, open: usize, tag: &Tag) -> Result<(), Stop> {
        let b = self.part.bytes();
        let mut row = None;
        let mut says_more = false;
        for attr in tag.attrs(b) {
            match attr.name {
                b"r" if row.is_none() => {
                    row = Some(whole_number(attr.value).ok_or(Stop::Odd)?.checked_sub(1).ok_or(Stop::Odd)?);
                }
                b"ht" | b"customHeight" | b"hidden" | b"customFormat" | b"outlineLevel" | b"collapsed" => {
                    says_more = true;
                }
                b"s" | b"spans" => {}
                name => says_more |= ends_with_name(name, &[b"ht", b"customHeight", b"hidden", b"customFormat", b"s"]),
            }
            if ends_with_name(attr.name, &[b"r"]) {
                return Err(Stop::Odd);
            }
        }
        let row = row.unwrap_or_else(|| self.row.map_or(0, |row| row + 1));
        if row > MAX_ROW {
            return Err(Stop::Odd);
        }
        let raw = if says_more { self.chunk.texts.push(&b[open..tag.end]) } else { 0 };
        self.chunk.rows.extend_from_slice(&[row, (self.chunk.cells.len() / CELL_STRIDE) as u32, raw]);
        self.row = Some(row);
        self.col = None;
        self.part.pos = tag.end;
        Ok(())
    }

    fn read_cell(&mut self, open: usize, tag: &Tag) -> Result<(), Stop> {
        let b = self.part.bytes();
        let row = self.row.ok_or(Stop::Odd)?;
        // The first counts of attributes with one name, which XML does not allow.
        let (mut col, mut format, mut kind) = (None, None, None);
        let mut plain = true;
        for attr in tag.attrs(b) {
            match attr.name {
                b"r" if col.is_none() => col = Some(column_of(attr.value).ok_or(Stop::Odd)?),
                b"s" if format.is_none() => {
                    format = whole_number(attr.value);
                    plain &= format.is_some();
                }
                b"t" if kind.is_none() => kind = Some(attr.value),
                b"vm" => plain = false,
                name if ends_with_name(name, &[b"r"]) => return Err(Stop::Odd),
                name => plain &= !ends_with_name(name, &[b"s", b"t", b"vm"]),
            }
        }
        let col = col.unwrap_or_else(|| self.col.map_or(0, |col| col + 1));
        let format = format.unwrap_or(0);
        let kind = kind.unwrap_or(b"n");
        if col > MAX_COL {
            return Err(Stop::Odd);
        }
        let content = match (plain, tag.empty) {
            (true, true) => Some(Content { end: tag.end, ..Content::default() }),
            (true, false) => Content::read(b, tag, kind)?,
            (false, _) => None,
        };
        let chunk = &mut self.chunk;
        let before = (chunk.texts.ascii.len(), chunk.texts.wide.len(), chunk.numbers.len());
        let blank = tag.empty.then_some(BLANK);
        let words = content.as_ref().and_then(|content| blank.or_else(|| chunk.add(row, col, kind, content)));
        let end = match (words, content) {
            (Some((word, a, b)), Some(content)) => {
                chunk.cells.extend_from_slice(&[col | word, format, a, b]);
                content.end
            }
            _ => {
                chunk.texts.ascii.truncate(before.0);
                chunk.texts.wide.truncate(before.1);
                chunk.numbers.truncate(before.2);
                let end = element_end(b, tag)?;
                let len = chunk.texts.push(&b[open..end]);
                chunk.cells.extend_from_slice(&[col | (Kind::Raw as u32) << 16, format, len, 0]);
                end
            }
        };
        self.col = Some(col);
        self.part.pos = end;
        Ok(())
    }
}

/// The length of the byte order mark a part starts with: UTF-8's is dropped, and a part in another encoding,
/// by its mark or its declaration, is not read here.
fn byte_order_mark(b: &[u8]) -> Result<usize, Stop> {
    match b {
        [0xEF, 0xBB, 0xBF, ..] => Ok(3),
        [0xFF | 0xFE, ..] => Err(Stop::Odd),
        [] | [0xEF] | [0xEF, 0xBB] => Err(Stop::More),
        _ if b.starts_with(b"<?xml") => {
            let end = b.iter().position(|&b| b == b'>').ok_or(Stop::More)?;
            if says_utf8(&b[..end]) { Ok(0) } else { Err(Stop::Odd) }
        }
        _ => Ok(0),
    }
}

/// Whether an XML declaration names no encoding, or one that ASCII and UTF-8 are read the same in.
fn says_utf8(declaration: &[u8]) -> bool {
    let Some(at) = declaration.windows(8).position(|word| word == b"encoding") else {
        return true;
    };
    let is_edge = |b: &u8| is_space(*b) || matches!(b, b'=' | b'"' | b'\'');
    let name = declaration[at + 8..].iter().copied().skip_while(is_edge).take_while(|b| !is_edge(b));
    let name = name.map(|b| b.to_ascii_lowercase()).collect::<Vec<u8>>();
    matches!(&name[..], b"utf-8" | b"utf8" | b"us-ascii")
}

/// Whether `name` is one of `names` behind a namespace prefix.
fn ends_with_name(name: &[u8], names: &[&[u8]]) -> bool {
    name.iter().rposition(|&b| b == b':').is_some_and(|colon| names.contains(&&name[colon + 1..]))
}

/// The column of `AB12`.
fn column_of(name: &[u8]) -> Option<u32> {
    let letters = name.iter().take_while(|b| b.is_ascii_alphabetic()).count();
    let (letters, digits) = name.split_at(letters);
    if !(1..=3).contains(&letters.len()) || digits.is_empty() || !digits.iter().all(u8::is_ascii_digit) {
        return None;
    }
    Some(letters.iter().fold(0, |n, b| n * 26 + u32::from(b.to_ascii_uppercase() - b'A') + 1) - 1)
}

/// The formula of a cell.
enum Written<'a> {
    Here(&'a [u8]),
    /// The number of the shared formula it refers to.
    Shared(u32),
}

/// What stands inside a cell, when it is nothing out of the ordinary.
#[derive(Default)]
struct Content<'a> {
    formula: Option<Written<'a>>,
    value: Option<&'a [u8]>,
    inline: Option<&'a [u8]>,
    end: usize,
}

impl<'a> Content<'a> {
    /// None for a cell to hand over as it is.
    fn read(b: &'a [u8], cell: &Tag, kind: &[u8]) -> Result<Option<Content<'a>>, Stop> {
        let mut content = Content::default();
        let mut i = cell.end;
        let odd = |stop| if stop == Stop::Odd { Ok(None) } else { Err(stop) };
        loop {
            let (_, tag) = match next_tag(b, i) {
                Ok(next) => next,
                Err(stop) => return odd(stop),
            };
            if tag.closing {
                content.end = tag.end;
                return Ok((tag.name(b) == b"c").then_some(content));
            }
            i = match tag.name(b) {
                b"v" if content.value.is_none() => match element_text(b, &tag) {
                    Ok((text, end)) => {
                        content.value = Some(text);
                        end
                    }
                    Err(stop) => return odd(stop),
                },
                b"f" if content.formula.is_none() => match read_formula(b, &tag) {
                    Ok(Some((formula, end))) => {
                        content.formula = Some(formula);
                        end
                    }
                    Ok(None) => return Ok(None),
                    Err(stop) => return odd(stop),
                },
                b"is" if content.inline.is_none() && kind == b"inlineStr" => match simple_text(b, &tag) {
                    Ok(Some((text, end))) => {
                        content.inline = Some(text);
                        end
                    }
                    Ok(None) => return Ok(None),
                    Err(stop) => return odd(stop),
                },
                _ => return Ok(None),
            };
        }
    }
}

/// The formula in `<f>`, when it is an ordinary one or refers to a shared one.
fn read_formula<'a>(b: &'a [u8], tag: &Tag) -> Result<Option<(Written<'a>, usize)>, Stop> {
    let mut kind = None;
    let mut index = None;
    for attr in tag.attrs(b) {
        match attr.name {
            b"t" if kind.is_none() => kind = Some(attr.value),
            b"si" if index.is_none() => index = Some(attr.value),
            name if ends_with_name(name, &[b"t", b"si"]) => return Ok(None),
            _ => {}
        }
    }
    let (text, end) = element_text(b, tag)?;
    Ok(match (kind.unwrap_or(b"normal"), index.and_then(whole_number)) {
        (b"normal", _) if !text.is_empty() => Some((Written::Here(text), end)),
        (b"shared", Some(index)) if text.is_empty() => Some((Written::Shared(index), end)),
        _ => None,
    })
}

/// The text of `<si>` or `<is>` when it is one text without fonts or a phonetic guide of its own.
fn simple_text<'a>(b: &'a [u8], tag: &Tag) -> Result<Option<(&'a [u8], usize)>, Stop> {
    if tag.empty {
        return Ok(Some((&[], tag.end)));
    }
    let mut text = None;
    let mut i = tag.end;
    loop {
        let (_, next) = next_tag(b, i)?;
        if next.closing {
            return Ok((next.name(b) == tag.name(b)).then_some((text.unwrap_or_default(), next.end)));
        }
        i = match next.name(b) {
            b"t" if text.is_none() => {
                let (data, end) = element_text(b, &next)?;
                text = Some(data);
                end
            }
            b"t" | b"r" | b"rPr" | b"rPh" => return Ok(None),
            _ => element_end(b, &next)?,
        };
    }
}

/// Whether trimming could take something off `text` (which is left to JavaScript, where more than ASCII counts as space).
fn may_trim(text: &[u8]) -> bool {
    let edge = |b: Option<&u8>| b.is_some_and(|&b| b <= b' ' || b >= 0x7F);
    edge(text.first()) || edge(text.last())
}

/// The shared strings of a file, in order.
pub struct StringsReader {
    part: Part,
    /// Per string of the chunk, the length of its text.
    lengths: Vec<u32>,
    texts: Texts,
}

impl StringsReader {
    pub fn new(part: Part) -> StringsReader {
        StringsReader { part, lengths: Vec::new(), texts: Texts::default() }
    }

    pub fn lengths(&self) -> &[u32] {
        &self.lengths
    }

    pub fn take_ascii(&mut self) -> String {
        self.texts.take_ascii()
    }

    pub fn take_wide(&mut self) -> String {
        std::mem::take(&mut self.texts.wide)
    }

    /// Read on to the next chunk. The arrays hold that chunk only.
    pub fn step(&mut self) -> Status {
        self.lengths.clear();
        self.texts.clear();
        let mut taken = 0;
        loop {
            let from = self.part.pos;
            match self.string() {
                Ok(()) => {
                    taken += self.part.pos - from;
                    if self.lengths.len() >= CHUNK_ITEMS || taken >= CHUNK_BYTES {
                        return Status::Chunk;
                    }
                }
                Err(Stop::Odd) => return Status::Leave,
                Err(Stop::More) => {
                    let rest = &self.part.bytes()[self.part.pos..];
                    if rest.len() > MAX_ELEMENT {
                        return Status::Leave;
                    }
                    let tag_open = find(rest, 0, b'<').is_ok();
                    match self.part.fill() {
                        Fill::More => {}
                        Fill::End if !tag_open => return Status::Done,
                        _ => return Status::Leave,
                    }
                }
            }
        }
    }

    /// The next tag, and the string when it is one's.
    fn string(&mut self) -> Result<(), Stop> {
        let b = self.part.bytes();
        let from = if self.part.pos == 0 { byte_order_mark(b)? } else { self.part.pos };
        let (open, tag) = next_tag(b, from)?;
        self.part.pos = if tag.closing || tag.name(b) != b"si" {
            tag.end
        } else {
            let simple = match simple_text(b, &tag) {
                Err(Stop::More) => return Err(Stop::More),
                read => read.ok().flatten(),
            };
            match simple.and_then(|(text, end)| Some((self.texts.push_data(text)?, end))) {
                Some((len, end)) => {
                    self.lengths.push(len);
                    end
                }
                None => {
                    let end = element_end(b, &tag)?;
                    self.lengths.push(RAW | self.texts.push(&b[open..end]));
                    end
                }
            }
        };
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::compress::{crc32, deflate};

    /// A sheet read whole: the XML around its cells, its rows, and each cell written out.
    #[derive(Debug, PartialEq, Default)]
    struct Read {
        before: String,
        after: String,
        rows: Vec<(u32, String)>,
        cells: Vec<String>,
    }

    struct Cutter {
        ascii: Vec<u16>,
        wide: Vec<u16>,
        at: [usize; 2],
    }

    impl Cutter {
        fn new(ascii: String, wide: String) -> Cutter {
            Cutter { ascii: ascii.encode_utf16().collect(), wide: wide.encode_utf16().collect(), at: [0, 0] }
        }

        fn cut(&mut self, len: u32) -> String {
            let side = usize::from(len & WIDE != 0);
            let from = self.at[side];
            self.at[side] += (len & (RAW - 1)) as usize;
            String::from_utf16(&[&self.ascii, &self.wide][side][from..self.at[side]]).unwrap()
        }

        fn finish(self) {
            assert_eq!(self.at, [self.ascii.len(), self.wide.len()]);
        }
    }

    fn collect(mut reader: SheetReader) -> Option<Read> {
        let mut out = Read::default();
        let mut row = None;
        loop {
            let status = reader.step();
            let (rows, cells, numbers) =
                (reader.rows().to_vec(), reader.cells().to_vec(), reader.numbers().to_vec());
            let mut text = Cutter::new(reader.take_ascii(), reader.take_wide());
            let mut numbers = numbers.into_iter();
            let mut rows = rows.chunks(ROW_STRIDE).peekable();
            for (i, cell) in cells.chunks(CELL_STRIDE).enumerate() {
                while let Some(next) = rows.next_if(|row| row[1] as usize <= i) {
                    row = Some(next[0]);
                    out.rows.push((next[0], text.cut(next[2])));
                }
                let (col, kind, stored) = (cell[0] & 0x3FFF, cell[0] >> 16 & 0xF, cell[0] >> 20 & 0xF);
                let what = match kind {
                    0 => "blank".to_owned(),
                    1 => format!("{} {:?}", text.cut(cell[2]), numbers.next().unwrap()),
                    2 => format!("shared {}", cell[2]),
                    3 => format!("text {}", text.cut(cell[2])),
                    4 => format!("bool {}", cell[2]),
                    5 if cell[0] & FILLED != 0 => format!("filled {}", text.cut(cell[2])),
                    5 => format!("formula {}", text.cut(cell[2])),
                    6 => format!("si {}", cell[2]),
                    7 => format!("raw {}", text.cut(cell[2])),
                    _ => unreachable!(),
                };
                let result = match stored {
                    0 => String::new(),
                    1 => format!(" -> {:?}", numbers.next().unwrap()),
                    2 => format!(" -> \"{}\"", text.cut(cell[3])),
                    3 => " -> true".to_owned(),
                    4 => " -> false".to_owned(),
                    5 => format!(" -> error {}", text.cut(cell[3])),
                    _ => unreachable!(),
                };
                out.cells.push(format!("{},{col} s{} {what}{result}", row.unwrap(), cell[1]));
            }
            for next in rows {
                row = Some(next[0]);
                out.rows.push((next[0], text.cut(next[2])));
            }
            text.finish();
            assert_eq!(numbers.next(), None);
            match status {
                Status::Chunk => {}
                Status::Start => out.before = reader.take_around(),
                Status::Done => {
                    out.after = reader.take_around();
                    return Some(out);
                }
                Status::Leave => return None,
            }
        }
    }

    fn stored(xml: &[u8], at_a_time: usize) -> Part {
        let mut part = Part::new(xml.to_vec(), false, xml.len(), crc32(xml));
        part.at_a_time = at_a_time;
        part
    }

    /// Read `xml` whole, and again a byte, or a few, at a time: a cut anywhere gives the same.
    fn read(xml: &str) -> Option<Read> {
        let xml = xml.as_bytes();
        let packed = Part::new(deflate(xml), true, xml.len(), crc32(xml));
        let whole = collect(SheetReader::new(packed));
        for at_a_time in [1, 7, 64] {
            assert_eq!(collect(SheetReader::new(stored(xml, at_a_time))), whole);
        }
        whole
    }

    fn cells(rows: &str) -> Vec<String> {
        let xml = format!("<worksheet><sheetData>{rows}</sheetData></worksheet>");
        read(&xml).unwrap_or_else(|| panic!("{rows}")).cells
    }

    fn one(cell: &str) -> String {
        let read = cells(&format!("<row r=\"1\">{cell}</row>"));
        assert_eq!(read.len(), 1);
        read[0].split_once(' ').unwrap().1.split_once(' ').unwrap().1.to_owned()
    }

    #[test]
    fn reads_ordinary_cells() {
        assert_eq!(one("<c r=\"A1\"/>"), "blank");
        assert_eq!(one("<c r=\"A1\"></c>"), "blank");
        assert_eq!(one("<c r=\"A1\"><v></v></c>"), "blank");
        assert_eq!(one("<c r=\"A1\"><v>12.5</v></c>"), "12.5 12.5");
        assert_eq!(one("<c r=\"A1\" t=\"n\"><v>1E3</v></c>"), "1000 1000.0");
        assert_eq!(one("<c r=\"A1\"><v>0.30000000000000004</v></c>"), "0.3 0.30000000000000004");
        assert_eq!(one("<c r=\"A1\" t=\"s\"><v>7</v></c>"), "shared 7");
        assert_eq!(one("<c r=\"A1\" t=\"b\"><v>1</v></c>"), "bool 1");
        assert_eq!(one("<c r=\"A1\" t=\"str\"><v>a &amp; b</v></c>"), "text a & b");
        assert_eq!(one("<c r=\"A1\" t=\"inlineStr\"><is><t xml:space=\"preserve\"> 東京😀 </t></is></c>"), "text  東京😀 ");
        assert_eq!(one("<c r=\"A1\" t=\"inlineStr\"><is/></c>"), "blank");
        assert_eq!(one("<x:c r=\"A1\"><x:v>5</x:v></x:c>"), "5 5.0");
    }

    #[test]
    fn reads_formulas_and_their_results() {
        assert_eq!(one("<c r=\"A1\"><f>B1&gt;2</f><v>3</v></c>"), "formula =B1>2 -> 3.0");
        assert_eq!(one("<c r=\"A1\"><f>B1</f></c>"), "formula =B1");
        assert_eq!(one("<c r=\"A1\" t=\"str\"><f>B1&amp;\"大\"</f><v>大</v></c>"), "formula =B1&\"大\" -> \"大\"");
        assert_eq!(one("<c r=\"A1\" t=\"str\"><f>B1</f><v></v></c>"), "formula =B1 -> \"\"");
        assert_eq!(one("<c r=\"A1\" t=\"b\"><f>B1</f><v>0</v></c>"), "formula =B1 -> false");
        assert_eq!(one("<c r=\"A1\" t=\"e\"><f>1/0</f><v>#DIV/0!</v></c>"), "formula =1/0 -> error #DIV/0!");
        assert_eq!(one("<c r=\"A1\"><f t=\"shared\" si=\"4\"/><v>3</v></c>"), "si 4 -> 3.0");
        assert_eq!(one("<c r=\"A1\"><f t=\"shared\" si=\"4\"></f></c>"), "si 4");
    }

    #[test]
    fn hands_over_the_xml_of_other_cells() {
        for cell in [
            "<c r=\"A1\" t=\"d\"><v>2024-01-02</v></c>",
            "<c r=\"A1\" t=\"e\"><v>#N/A</v></c>",
            "<c r=\"A1\" t=\"s\"></c>",
            "<c r=\"A1\" vm=\"1\"><v>1</v></c>",
            "<c r=\"A1\" x:t=\"s\"><v>1</v></c>",
            "<c r=\"A1\" s=\"-1\"><v>1</v></c>",
            "<c r=\"A1\"><v> 1</v></c>",
            "<c r=\"A1\"><v>0x10</v></c>",
            "<c r=\"A1\"><v>1<!-- </c> --></v></c>",
            "<c r=\"A1\"><v>1</v><v>2</v></c>",
            "<c r=\"A1\"><v>1</v><extLst><ext><c>9</c></ext></extLst></c>",
            "<c r=\"A1\" t=\"str\"><v>a&#10;b</v></c>",
            "<c r=\"A1\" t=\"str\"><v>_x000D_</v></c>",
            "<c r=\"A1\" t=\"inlineStr\"><is><r><t>a</t></r></is></c>",
            "<c r=\"A1\"><f t=\"array\" ref=\"A1:A2\">B1:B2</f><v>1</v></c>",
            "<c r=\"A1\"><f t=\"shared\" si=\"0\" ref=\"A1:A2\">B1</f><v>1</v></c>",
            "<c r=\"A1\"><f/><v>1</v></c>",
            "<c r=\"A1\"><f> B1</f><v>1</v></c>",
            "<c r=\"A1\" t=\"s\"><f>B1</f><v>1</v></c>",
            "<c r=\"A1\"><f>B1</f><v>x</v></c>",
        ] {
            assert_eq!(cells(&format!("<row r=\"1\">{cell}</row>")), [format!("0,0 s0 raw {cell}")]);
        }
    }

    #[test]
    fn places_cells_without_references() {
        let read = read(
            "<worksheet><sheetData><row><c><v>1</v></c><c s=\"2\"/></row><row r=\"5\" ht=\"20\"><c r=\"AB5\"/><c/></row><row/></sheetData></worksheet>",
        )
        .unwrap();
        assert_eq!(read.cells, ["0,0 s0 1 1.0", "0,1 s2 blank", "4,27 s0 blank", "4,28 s0 blank"]);
        assert_eq!(read.rows, [(0, String::new()), (4, "<row r=\"5\" ht=\"20\">".to_owned()), (5, String::new())]);
    }

    #[test]
    fn gives_the_xml_around_the_cells() {
        let read = read(
            "\u{FEFF}<?xml version=\"1.0\"?><x:worksheet><cols><col min=\"1\"/></cols><x:sheetData><!-- a --><row r=\"1\"/><other><c/></other></x:sheetData><mergeCells/>東</x:worksheet>",
        )
        .unwrap();
        assert_eq!(read.before, "<?xml version=\"1.0\"?><x:worksheet><cols><col min=\"1\"/></cols>");
        assert_eq!(read.after, "<mergeCells/>東</x:worksheet>");
        assert_eq!((read.rows.len(), read.cells.len()), (1, 0));
        let empty = super::tests::read("<worksheet><sheetData/><a/></worksheet>").unwrap();
        assert_eq!(empty.after, "<a/></worksheet>");
    }

    #[test]
    fn leaves_parts_it_cannot_be_sure_of() {
        for xml in [
            "",
            "<worksheet/>",
            "<worksheet><cols/></worksheet>",
            "<worksheet><sheetData><row r=\"1\"><c r=\"A1\"><v>1</v></c>",
            "<worksheet><sheetData><row r=\"0\"/></sheetData></worksheet>",
            "<worksheet><sheetData><row r=\"1048577\"/></sheetData></worksheet>",
            "<worksheet><sheetData><row r=\"1\"><c r=\"XFE1\"/></row></sheetData></worksheet>",
            "<worksheet><sheetData><row r=\"1\"><c r=\"1A\"/></row></sheetData></worksheet>",
            "<worksheet><sheetData><c r=\"A1\"/></sheetData></worksheet>",
            "<worksheet><sheetData><row r=\"1\"><c r=\"A1\"><v>1</c></row></sheetData></worksheet>",
            "<worksheet><cols></worksheet><sheetData/></worksheet>",
            "<!DOCTYPE a [<!ENTITY b \"c\">]><worksheet><sheetData/></worksheet>",
            "<\0w\0>\0",
            "<?xml version='1.0' encoding='ISO-8859-1'?><worksheet><sheetData/></worksheet>",
        ] {
            assert_eq!(read(xml), None, "{xml}");
        }
        let utf16: Vec<u8> = "\u{FEFF}<worksheet><sheetData/></worksheet>".encode_utf16().flat_map(u16::to_le_bytes).collect();
        assert_eq!(collect(SheetReader::new(stored(&utf16, 100))), None);
        assert_eq!(StringsReader::new(stored(&utf16, 100)).step(), Status::Leave);
    }

    #[test]
    fn knows_a_formula_filled_down() {
        let filled = |above: &str, below: &str, by| filled_down(above.as_bytes(), below.as_bytes(), by);
        for (above, below, by) in [
            ("=A1", "=A2", 1),
            ("=$A9*B$1+Sheet1!C9", "=$A10*B$1+Sheet1!C10", 1),
            ("=IF(A99>5,\"A99\",'A99'!B99)", "=IF(A104>5,\"A99\",'A99'!B104)", 5),
            ("=LOG10(XFD1:XFD3)", "=LOG10(XFD2:XFD4)", 1),
            ("=1+2", "=1+2", 1),
            ("=大&A1", "=大&A2", 1),
        ] {
            assert!(filled(above, below, by), "{above} {below}");
        }
        for (above, below, by) in [
            ("", "=A2", 1),
            ("=A1", "=A3", 1),
            ("=A1", "=A1", 1),
            ("=A1", "=B2", 1),
            ("=A1+1", "=A2+2", 1),
            ("=A$1", "=A$2", 1),
            ("=XFE1", "=XFE2", 1),
            ("=ABCD1", "=ABCD2", 1),
            ("=\"A1\"", "=\"A2\"", 1),
            ("=A1_", "=A2_", 1),
            ("=T1[a]", "=T2[a]", 1),
            ("=A1#", "=A2#", 1),
            ("=A1", "=A2+1", 1),
            ("=A1048576", "=A1048577", 1),
            ("=Q1!A1", "=Q2!A2", 1),
            ("=A01", "=A2", 1),
        ] {
            assert!(!filled(above, below, by), "{above} {below}");
        }
        let column = "<row r=\"1\"><c r=\"B1\"><f>A1*2</f></c></row><row r=\"3\"><c r=\"B3\"><f>A3*2</f></c></row><row r=\"4\"><c r=\"B4\"><f>A3*2</f></c></row>";
        assert_eq!(cells(column), ["0,1 s0 formula =A1*2", "2,1 s0 filled =A3*2", "3,1 s0 formula =A3*2"]);
    }

    #[test]
    fn cuts_a_large_sheet_into_chunks() {
        let rows: String =
            (1..=20_000).map(|r| format!("<row r=\"{r}\"><c r=\"A{r}\"><v>{r}</v></c><c r=\"B{r}\"><f>A{r}+1</f><v>{}</v></c></row>", r + 1)).collect();
        let xml = format!("<worksheet><sheetData>{rows}</sheetData></worksheet>");
        let read = collect(SheetReader::new(Part::new(deflate(xml.as_bytes()), true, xml.len(), crc32(xml.as_bytes())))).unwrap();
        assert_eq!(read.cells.len(), 40_000);
        assert_eq!(read.rows.len(), 20_000);
        assert_eq!(read.cells[39_999], "19999,1 s0 filled =A20000+1 -> 20001.0");
    }

    fn strings(xml: &str) -> Option<Vec<String>> {
        let run = |part: Part| {
            let mut reader = StringsReader::new(part);
            let mut out = Vec::new();
            loop {
                let status = reader.step();
                let lengths = reader.lengths().to_vec();
                let mut text = Cutter::new(reader.take_ascii(), reader.take_wide());
                for len in lengths {
                    let raw = if len & RAW != 0 { "raw " } else { "" };
                    out.push(format!("{raw}{}", text.cut(len)));
                }
                text.finish();
                match status {
                    Status::Done => return Some(out),
                    Status::Leave => return None,
                    _ => {}
                }
            }
        };
        let whole = run(stored(xml.as_bytes(), usize::MAX));
        assert_eq!(run(stored(xml.as_bytes(), 1)), whole);
        whole
    }

    #[test]
    fn reads_shared_strings() {
        let xml = "<sst count=\"6\"><si><t>a&lt;b</t></si><si><t xml:space=\"preserve\"> 東京</t><rPh sb=\"0\" eb=\"2\"><t>トウキョウ</t></rPh><phoneticPr fontId=\"1\"/></si><si/><si><t/></si><si><r><rPr><b/></rPr><t>x</t></r></si><si><t>a&#10;b</t></si></sst>";
        assert_eq!(
            strings(xml).unwrap(),
            ["a<b", "raw <si><t xml:space=\"preserve\"> 東京</t><rPh sb=\"0\" eb=\"2\"><t>トウキョウ</t></rPh><phoneticPr fontId=\"1\"/></si>", "", "", "raw <si><r><rPr><b/></rPr><t>x</t></r></si>", "raw <si><t>a&#10;b</t></si>"]
        );
        assert_eq!(strings("<sst/>").unwrap(), [""; 0]);
        assert_eq!(strings("<sst><si><t>a</t></si><si><t>"), None);
    }
}
