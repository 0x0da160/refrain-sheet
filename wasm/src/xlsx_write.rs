// SPDX-License-Identifier: MIT
//! The rows of an `.xlsx` worksheet, written from what the app says of its
//! cells: a chunk of operations at a time, straight into the compressed part.
//!
//! `src/core/interchange/xlsx/write/sheet-core.ts` is the other side; the XML
//! is the same as `src/core/interchange/xlsx/write/sheet.ts` makes. An operation is four words, and
//! takes its numbers and texts from two more arrays in order:
//!
//! | kind    | word 1 | word 2         | word 3         | numbers  | texts        |
//! | ------- | ------ | -------------- | -------------- | -------- | ------------ |
//! | Row     | row    |                |                | (height) |              |
//! | Blank   | look   |                |                |          |              |
//! | Input   | look   | length         |                |          | as typed     |
//! | Text    | look   | length         |                |          | text         |
//! | Rich    | look   | length         | length         |          | text, XML    |
//! | Value   | look   |                | lengths        | (number) | (error)      |
//! | Formula | look   | formula        | lengths        | (number) | (text), or   |
//! |         |        |                |                |          | error, shown |
//! | Made    | look   | length         | length         |          | shown, XML   |
//!
//! Word 0 holds the kind, a formula's kind of result, flags and the column.
//! Lengths are in the units JavaScript counts. A **look** is a style with
//! what the writer has to know of it; its number in the file is asked for
//! when a cell first needs it, because styles are numbered in that order.

use std::collections::HashMap;

use crate::number::{canonical, write_integer, write_number};
use crate::packed::Packed;
use crate::shared_strings::SharedStrings;
use crate::text::{escape, half_widths, number_of, utf16_len};

const STRIDE: usize = 4;

const ROW: u32 = 0;
const BLANK: u32 = 1;
const INPUT: u32 = 2;
const TEXT: u32 = 3;
const RICH: u32 = 4;
const VALUE: u32 = 5;
const FORMULA: u32 = 6;

/// Results, in bits 4 to 7.
const NUMBER: u32 = 0;
const STRING: u32 = 1;
const TRUE: u32 = 2;
const FALSE: u32 = 3;
const ERROR: u32 = 4;
const EMPTY: u32 = 5;
// 6: `UNKNOWN_NAME`, a result left to the application that opens the file
const UNKNOWN_NAME: &str = "#NAME?";

/// Row flags, in bits 8 to 15.
const HEIGHT: u32 = 1 << 8;
const HIDDEN: u32 = 1 << 9;
const ALWAYS: u32 = 1 << 10;
/// How many groups the row is in, in 3 bits from this one on.
const LEVEL_SHIFT: u32 = 11;
const LEVEL: u32 = 7 << LEVEL_SHIFT;
/// The group next to the row is folded.
const COLLAPSED: u32 = 1 << 14;
/// Cell flags, in the same bits. A number is one only when it is typed as it would be shown.
const EXACT: u32 = 1 << 8;
/// The style's date format cannot draw the number.
const PLAIN: u32 = 1 << 9;
/// The caller sees to the column's width; the cell takes one line.
const SIZED: u32 = 1 << 10;
/// Whether the text would be read as something else is said by the next flag instead of found out.
const JUDGED: u32 = 1 << 11;
const QUOTED: u32 = 1 << 12;

/// A style's numbers in the file: as it is, for a number its date format cannot draw, for text that looks like a number.
const AS_IT_IS: usize = 0;
const AS_PLAIN: usize = 1;
const AS_QUOTED: usize = 2;
const UNKNOWN: u32 = u32::MAX;

/// The height of the app's rows, and the greatest the format allows, in points.
const ROW_HEIGHT: f64 = 18.0;
const MAX_ROW_HEIGHT: f64 = 409.0;
/// Text longer than this is not measured: it does not fit a column anyway.
const MAX_MEASURED: u32 = 180;
/// Lines of a text that are looked at.
const MAX_LINES: usize = 30;
/// Numbers from here on may be shown shorter than smaller ones.
const LONG_NUMBER: f64 = 1e18;
/// The most characters the app shows of a number without a format.
const MAX_SHOWN: usize = 11;
/// A larger font, in points, takes a taller row.
const TALL_FONT: f64 = 13.0;

struct Look {
    index: [u32; 3],
    /// The font size, in points.
    size: f64,
    /// The width of a half-width character in the app, px.
    half: f64,
    /// It has a number format, so the caller works out how wide its numbers are.
    formatted: bool,
    /// Long text wraps onto several lines.
    wrap: bool,
    /// How much of a turned text's length and of the height of its line stands upright; 0 along for one that is not turned.
    along: f64,
    across: f64,
}

/// What the cells of one look in one column need, for the column's width.
#[derive(Clone, Default)]
pub struct Fit {
    pub col: u32,
    pub look: u32,
    /// One more than the width of the widest number and of the widest text
    /// that fits, in half-width characters; 0 for none.
    pub number: u32,
    pub text: u32,
    /// The greatest number at or above zero and the least below, for a look with a number format.
    pub most: Option<f64>,
    pub least: Option<f64>,
}

/// A formula as it is written for one row, cut at the row numbers that move with it.
struct Formula {
    row: u32,
    pieces: Vec<(Vec<u8>, u32)>,
    end: Vec<u8>,
}

#[derive(Default)]
struct Chunk {
    words: Vec<u32>,
    numbers: Vec<f64>,
    text: String,
    ascii: bool,
    /// The next operation, number and byte of text.
    at: Cursor,
}

#[derive(Clone, Copy, Default)]
struct Cursor {
    word: usize,
    number: usize,
    text: usize,
}

impl Chunk {
    fn number(&self, at: &mut Cursor) -> f64 {
        at.number += 1;
        self.numbers.get(at.number - 1).copied().unwrap_or(0.0)
    }

    /// The next text, `length` UTF-16 units long.
    fn text(&self, at: &mut Cursor, length: u32) -> &str {
        let from = at.text;
        if self.ascii {
            at.text = (from + length as usize).min(self.text.len());
        } else {
            let mut left = length as usize;
            let mut chars = self.text[from..].chars();
            while left > 0 {
                let Some(c) = chars.next() else { break };
                left = left.saturating_sub(c.len_utf16());
            }
            at.text = self.text.len() - chars.as_str().len();
        }
        &self.text[from..at.text]
    }
}

#[derive(Default)]
pub struct Row {
    number: u32,
    flags: u32,
    height: f64,
    /// Its number as text, for the cells' references.
    label: Vec<u8>,
    /// The height the tallest cell needs.
    need: f64,
    /// Its cells.
    cells: Vec<u8>,
}

#[derive(Clone, Copy)]
pub struct Area {
    pub top: u32,
    pub left: u32,
    pub bottom: u32,
    pub right: u32,
}

/// Text or a number, and which of a style's numbers a cell that holds it takes.
enum Typed<'a> {
    Number(f64, &'a [u8]),
    Text(&'a str, bool),
}

pub struct SheetWriter {
    /// The room for text in each column in the app, px, and in the others.
    rooms: Vec<f64>,
    room: f64,
    looks: Vec<Look>,
    formulas: Vec<Formula>,
    chunk: Chunk,
    row: Option<Row>,
    /// The column letters.
    labels: Vec<Vec<u8>>,
    fits: Vec<Fit>,
    fit_of: HashMap<(u32, u32), usize>,
    /// By column, the look of its last cell and its place in `fits`.
    last_fit: Vec<(u32, usize)>,
    /// Numbers too long for `Fit`, by place in `fits`.
    pub long: Vec<(u32, f64)>,
    /// The last row and column with a cell.
    pub used: Option<(u32, u32)>,
    /// Where text that looks like a number is.
    pub quoted: Option<Area>,
    pub part: Packed,
}

fn result(word: u32) -> u32 {
    word >> 4 & 0xF
}

/// How long a text is, in half-width characters.
fn units_of(text: &str) -> u32 {
    let length = utf16_len(text);
    if length > MAX_MEASURED {
        length
    } else {
        half_widths(text)
    }
}

fn letters(mut col: u32) -> Vec<u8> {
    let mut out = Vec::new();
    loop {
        out.insert(0, b'A' + (col % 26) as u8);
        if col < 26 {
            return out;
        }
        col = col / 26 - 1;
    }
}

impl SheetWriter {
    pub fn new(rooms: Vec<f64>, room: f64) -> Self {
        SheetWriter {
            rooms,
            room,
            looks: Vec::new(),
            formulas: Vec::new(),
            chunk: Chunk::default(),
            row: None,
            labels: Vec::new(),
            fits: Vec::new(),
            fit_of: HashMap::new(),
            last_fit: Vec::new(),
            long: Vec::new(),
            used: None,
            quoted: None,
            part: Packed::default(),
        }
    }

    /// `along` and `across`: how much of a turned text's length and of the height of its line stands upright.
    pub fn add_look(&mut self, size: f64, half: f64, formatted: bool, wrap: bool, along: f64, across: f64) {
        self.looks.push(Look { index: [UNKNOWN; 3], size, half, formatted, wrap, along, across });
    }

    /// Say which number of the file a look has in one of its variants.
    pub fn set_style(&mut self, look: usize, variant: usize, index: u32) {
        self.looks[look].index[variant] = index;
    }

    /// A formula written for `row`, as XML with a NUL where each of the row
    /// numbers `rows` (from 1) stands.
    pub fn add_formula(&mut self, row: u32, text: &str, rows: &[u32]) {
        let mut pieces = text.split('\0').map(|piece| piece.as_bytes().to_vec());
        let numbered = rows.iter().map(|&slot| (pieces.next().unwrap_or_default(), slot)).collect();
        self.formulas.push(Formula { row, pieces: numbered, end: pieces.next().unwrap_or_default() });
    }

    /// Take in the next chunk; `run` writes it.
    pub fn give(&mut self, words: Vec<u32>, numbers: Vec<f64>, text: String) {
        let ascii = text.is_ascii();
        self.chunk = Chunk { words, numbers, text, ascii, at: Cursor::default() };
    }

    /// Write the chunk. When a cell needs a style that has no number yet,
    /// stop before it and give the look and its variant.
    pub fn run(&mut self, strings: &mut SharedStrings) -> Option<(usize, usize)> {
        let mut chunk = std::mem::take(&mut self.chunk);
        let mut missing = None;
        while let Some(words) = chunk.words.get(chunk.at.word..chunk.at.word + STRIDE) {
            let mut at = chunk.at;
            at.word += STRIDE;
            if words[0] & 0xF == ROW {
                let height = if words[0] & HEIGHT != 0 { chunk.number(&mut at) } else { 0.0 };
                self.start_row(words[1], words[0], height);
            } else if let Err(variant) = self.cell([words[0], words[1], words[2], words[3]], &chunk, &mut at, strings) {
                missing = Some((words[1] as usize, variant));
                break;
            }
            chunk.at = at;
        }
        if missing.is_some() {
            self.chunk = chunk;
        }
        self.part.settle();
        missing
    }

    // ----- Rows -----

    fn start_row(&mut self, number: u32, flags: u32, height: f64) {
        let mut row = self.end_row();
        row.number = number;
        row.flags = flags;
        row.height = height;
        row.need = ROW_HEIGHT;
        row.label.clear();
        write_integer(u64::from(number) + 1, &mut row.label);
        row.cells.clear();
        self.row = Some(row);
    }

    /// Write the row that is open; gives its buffers for the next.
    pub fn end_row(&mut self) -> Row {
        let Some(row) = self.row.take() else {
            return Row::default();
        };
        if row.cells.is_empty() && row.flags & (HEIGHT | HIDDEN | ALWAYS | LEVEL | COLLAPSED) == 0 {
            return row;
        }
        let out = self.part.plain();
        out.extend_from_slice(b"<row r=\"");
        out.extend_from_slice(&row.label);
        let own = row.flags & HEIGHT != 0;
        if own || row.need > ROW_HEIGHT {
            out.extend_from_slice(b"\" ht=\"");
            write_number(if own { row.height } else { row.need.min(MAX_ROW_HEIGHT) }, out);
        }
        if own {
            out.extend_from_slice(b"\" customHeight=\"1");
        }
        if row.flags & HIDDEN != 0 {
            out.extend_from_slice(b"\" hidden=\"1");
        }
        if row.flags & LEVEL != 0 {
            out.extend_from_slice(b"\" outlineLevel=\"");
            out.push(b'0' + ((row.flags & LEVEL) >> LEVEL_SHIFT) as u8);
        }
        if row.flags & COLLAPSED != 0 {
            out.extend_from_slice(b"\" collapsed=\"1");
        }
        if row.cells.is_empty() {
            out.extend_from_slice(b"\"/>");
        } else {
            out.extend_from_slice(b"\">");
            out.extend_from_slice(&row.cells);
            out.extend_from_slice(b"</row>");
        }
        self.part.settle();
        row
    }

    // ----- Cells -----

    /// Write one cell, or give the variant of its style that has no number yet.
    fn cell(
        &mut self,
        words: [u32; STRIDE],
        chunk: &Chunk,
        at: &mut Cursor,
        strings: &mut SharedStrings,
    ) -> Result<(), usize> {
        let [word, look, second, third] = words;
        let kind = word & 0xF;
        let col = word >> 16;
        if matches!(kind, INPUT | TEXT | RICH) {
            return match typed(chunk.text(at, second), word) {
                Typed::Number(value, spelled) => {
                    let style = self.style(look, AS_IT_IS)?;
                    self.open(col, style, "");
                    self.number(col, look, value, spelled);
                    Ok(())
                }
                Typed::Text(text, quoted) => {
                    let style = self.style(look, if quoted { AS_QUOTED } else { AS_IT_IS })?;
                    let index = if kind == RICH {
                        strings.index(chunk.text(at, third).as_bytes(), true)
                    } else {
                        strings.index(text.as_bytes(), false)
                    };
                    self.fit_text(col, look, text);
                    if quoted {
                        self.add_quoted(col);
                    }
                    self.open(col, style, "s");
                    let cells = self.cells();
                    cells.extend_from_slice(b"><v>");
                    write_integer(u64::from(index), cells);
                    cells.extend_from_slice(b"</v></c>");
                    Ok(())
                }
            };
        }
        let style = self.style(look, if word & PLAIN != 0 { AS_PLAIN } else { AS_IT_IS })?;
        match kind {
            BLANK => {
                self.open(col, style, "");
                self.cells().extend_from_slice(b"/>");
            }
            VALUE | FORMULA => {
                self.open(col, style, type_of(result(word)));
                self.cells().push(b'>');
                if kind == FORMULA {
                    self.formula(second as usize);
                }
                self.result(col, words, chunk, at);
                self.cells().extend_from_slice(b"</c>");
            }
            _ => {
                let shown = chunk.text(at, second);
                if word & SIZED != 0 {
                    self.grow(1.0, look);
                } else {
                    self.fit_text(col, look, shown);
                }
                self.open(col, style, "");
                self.cells().extend_from_slice(chunk.text(at, third).as_bytes());
            }
        }
        Ok(())
    }

    /// A typed number, `spelled` as JavaScript spells it or empty.
    fn number(&mut self, col: u32, look: u32, value: f64, spelled: &[u8]) {
        let cells = self.cells();
        cells.extend_from_slice(b"><v>");
        let from = cells.len();
        if spelled.is_empty() {
            write_number(value, cells);
        } else {
            cells.extend_from_slice(spelled);
        }
        let units = whole_part(&cells[from..]);
        cells.extend_from_slice(b"</v></c>");
        self.fit_number(col, look, value, units);
    }

    fn style(&self, look: u32, variant: usize) -> Result<u32, usize> {
        match self.looks[look as usize].index[variant] {
            UNKNOWN => Err(variant),
            index => Ok(index),
        }
    }

    fn cells(&mut self) -> &mut Vec<u8> {
        &mut self.row.as_mut().expect("a cell is in a row").cells
    }

    /// `<c r="B2" s="3" t="s"`, and what it does to the area in use.
    fn open(&mut self, col: u32, style: u32, kind: &str) {
        while self.labels.len() <= col as usize {
            self.labels.push(letters(self.labels.len() as u32));
        }
        let row = self.row.as_mut().expect("a cell is in a row");
        let out = &mut row.cells;
        out.extend_from_slice(b"<c r=\"");
        out.extend_from_slice(&self.labels[col as usize]);
        out.extend_from_slice(&row.label);
        if style != 0 {
            out.extend_from_slice(b"\" s=\"");
            write_integer(u64::from(style), out);
        }
        if !kind.is_empty() {
            out.extend_from_slice(b"\" t=\"");
            out.extend_from_slice(kind.as_bytes());
        }
        out.push(b'"');
        let (bottom, right) = self.used.unwrap_or((0, 0));
        self.used = Some((bottom.max(row.number), right.max(col)));
    }

    fn formula(&mut self, index: usize) {
        let formula = &self.formulas[index];
        let row = self.row.as_mut().expect("a cell is in a row");
        let shift = row.number.saturating_sub(formula.row);
        row.cells.extend_from_slice(b"<f>");
        for (piece, slot) in &formula.pieces {
            row.cells.extend_from_slice(piece);
            write_integer(u64::from(slot + shift), &mut row.cells);
        }
        row.cells.extend_from_slice(&formula.end);
        row.cells.extend_from_slice(b"</f>");
    }

    /// The value of a cell without a formula, or a formula's result, and the
    /// room it takes. Of the values that are no number, only a formula's take any.
    fn result(&mut self, col: u32, words: [u32; STRIDE], chunk: &Chunk, at: &mut Cursor) {
        let [word, look, _, length] = words;
        let cells = self.cells();
        let shown = match result(word) {
            NUMBER => {
                let value = chunk.number(at);
                cells.extend_from_slice(b"<v>");
                let from = cells.len();
                write_number(value, cells);
                let units = whole_part(&cells[from..]);
                cells.extend_from_slice(b"</v>");
                if word & SIZED != 0 {
                    self.grow(1.0, look);
                } else {
                    self.fit_number(col, look, value, units);
                }
                return;
            }
            TRUE => {
                cells.extend_from_slice(b"<v>1</v>");
                "TRUE"
            }
            FALSE => {
                cells.extend_from_slice(b"<v>0</v>");
                "FALSE"
            }
            EMPTY => {
                cells.extend_from_slice(b"<v></v>");
                ""
            }
            STRING => {
                let text = chunk.text(at, length);
                cells.extend_from_slice(b"<v>");
                escape(text.as_bytes(), false, cells);
                cells.extend_from_slice(b"</v>");
                text
            }
            ERROR => {
                cells.extend_from_slice(b"<v>");
                cells.extend_from_slice(chunk.text(at, length & 0xFFFF).as_bytes());
                cells.extend_from_slice(b"</v>");
                chunk.text(at, length >> 16)
            }
            _ => UNKNOWN_NAME,
        };
        if word & 0xF == FORMULA {
            self.fit_text(col, look, shown);
        }
    }

    // ----- Sizes -----

    fn fit(&mut self, col: u32, look: u32) -> usize {
        if self.last_fit.len() <= col as usize {
            self.last_fit.resize(col as usize + 1, (UNKNOWN, 0));
        }
        let (last, place) = self.last_fit[col as usize];
        if last == look {
            return place;
        }
        let next = self.fits.len();
        let place = *self.fit_of.entry((look, col)).or_insert(next);
        if place == next {
            self.fits.push(Fit { col, look, ..Fit::default() });
        }
        self.last_fit[col as usize] = (look, place);
        place
    }

    /// `units`: the width of the number without a format, which is rounded to fit down to its whole part.
    fn fit_number(&mut self, col: u32, look: u32, value: f64, units: u32) {
        self.grow(1.0, look);
        if self.looks[look as usize].along > 0.0 {
            return; // its length is not across the column
        }
        let place = self.fit(col, look);
        let fit = &mut self.fits[place];
        if !self.looks[look as usize].formatted {
            fit.number = fit.number.max(units + 1);
        } else if value.abs() >= LONG_NUMBER {
            if self.long.last() != Some(&(place as u32, value)) {
                self.long.push((place as u32, value));
            }
        } else if value < 0.0 {
            fit.least = Some(fit.least.map_or(value, |least| least.min(value)));
        } else {
            fit.most = Some(fit.most.map_or(value, |most| most.max(value)));
        }
    }

    /// Text that fitted its column in the app has to fit in the file too.
    fn fit_text(&mut self, col: u32, look: u32, text: &str) {
        let Look { size, half, wrap, along, across, .. } = self.looks[look as usize];
        if along > 0.0 {
            let units = f64::from(units_of(text));
            self.need((units / 2.0 * size * along + size * 1.3 * across + 3.7 + 0.5).floor());
            return;
        }
        let room = self.rooms.get(col as usize).copied().unwrap_or(self.room);
        let mut widest = 0;
        let mut lines = 0.0;
        let mut measure = |line: &str| {
            let units = units_of(line);
            let width = f64::from(units) * half;
            if width <= room {
                widest = widest.max(units + 1);
            }
            (width / room.max(1.0)).ceil().max(1.0)
        };
        if wrap {
            for line in text.split('\n').take(MAX_LINES) {
                lines += measure(line);
            }
        } else {
            measure(text);
            lines = 1.0;
        }
        self.grow(lines, look);
        if widest > 0 {
            let place = self.fit(col, look);
            self.fits[place].text = self.fits[place].text.max(widest);
        }
    }

    fn grow(&mut self, lines: f64, look: u32) {
        let size = self.looks[look as usize].size;
        if lines > 1.0 || size > TALL_FONT {
            self.need((lines * size * 1.3 + 3.7 + 0.5).floor());
        }
    }

    /// A cell of the row needs it to be so tall, in points.
    fn need(&mut self, height: f64) {
        let row = self.row.as_mut().expect("a cell is in a row");
        row.need = row.need.max(height);
    }

    fn add_quoted(&mut self, col: u32) {
        let row = self.row.as_ref().expect("a cell is in a row").number;
        let area = self.quoted.get_or_insert(Area { top: row, left: col, bottom: row, right: col });
        area.top = area.top.min(row);
        area.left = area.left.min(col);
        area.bottom = area.bottom.max(row);
        area.right = area.right.max(col);
    }

    pub fn fits(&self) -> &[Fit] {
        &self.fits
    }
}

/// What the app reads in `text`; `word` says how it is to be taken.
fn typed(text: &str, word: u32) -> Typed<'_> {
    let kind = word & 0xF;
    if word & JUDGED != 0 {
        return Typed::Text(text, word & QUOTED != 0);
    }
    if kind == INPUT {
        if let Some(value) = canonical(text.as_bytes()) {
            return Typed::Number(value, text.as_bytes());
        }
    }
    match number_of(text) {
        Some(value) if kind == INPUT && word & EXACT == 0 => Typed::Number(value, b""),
        Some(value) if kind == INPUT && is_exact(value, text) => Typed::Number(value, text.as_bytes()),
        number => Typed::Text(text, number.is_some() || text.starts_with('=')),
    }
}

/// Whether `text` is how the app shows `value`, without an exponent.
fn is_exact(value: f64, text: &str) -> bool {
    let mut spelled = Vec::with_capacity(32);
    write_number(value, &mut spelled);
    spelled == text.as_bytes() && !text.contains('e')
}

fn type_of(result: u32) -> &'static str {
    match result {
        STRING | EMPTY => "str",
        TRUE | FALSE => "b",
        ERROR => "e",
        _ => "",
    }
}

/// The length of a number up to its point, at most what a cell without a format shows.
fn whole_part(number: &[u8]) -> u32 {
    number.iter().position(|&b| b == b'.').unwrap_or(number.len()).min(MAX_SHOWN) as u32
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::compress::inflate;

    fn word(kind: u32, col: u32, flags: u32) -> u32 {
        kind | flags | col << 16
    }

    #[test]
    fn writes_each_kind_of_cell() {
        let mut sheet = SheetWriter::new(vec![80.0], 80.0);
        let mut strings = SharedStrings::default();
        sheet.add_look(11.0, 6.5, false, false, 0.0, 0.0);
        sheet.add_look(20.0, 13.0, true, false, 0.0, 0.0);
        sheet.add_formula(1, "A\0*2", &[2]);
        #[rustfmt::skip]
        let words = vec![
            word(ROW, 0, 0), 0, 0, 0,
            word(INPUT, 0, 0), 0, 4, 0,
            word(INPUT, 1, 0), 0, 3, 0,
            word(INPUT, 27, EXACT), 0, 3, 0,
            word(ROW, 0, 0), 1, 0, 0,
            word(ROW, 0, HEIGHT | HIDDEN), 2, 0, 0,
            word(BLANK, 0, 0), 1, 0, 0,
            word(FORMULA, 1, 0), 1, 0, 0,
            word(FORMULA, 2, STRING << 4), 0, 0, 3,
            word(FORMULA, 3, ERROR << 4), 0, 0, 5 | 7 << 16,
            word(VALUE, 4, TRUE << 4), 0, 0, 0,
            word(7, 5, SIZED), 0, 0, 4,
            word(ROW, 0, HIDDEN | 2 << LEVEL_SHIFT), 3, 0, 0,
            word(ROW, 0, COLLAPSED), 4, 0, 0,
        ];
        let text = "りん😀 5 007x>y#NUM!#CYCLE!/>ab".to_owned();
        sheet.give(words, vec![30.0, -2.5], text);
        let mut asked = Vec::new();
        while let Some((look, variant)) = sheet.run(&mut strings) {
            sheet.set_style(look, variant, asked.len() as u32);
            asked.push((look, variant));
        }
        sheet.end_row();
        let used = sheet.used;
        sheet.part.finish();
        let xml = String::from_utf8(inflate(&sheet.part.take(), 10_000).unwrap()).unwrap();
        assert_eq!(asked, [(0, AS_IT_IS), (0, AS_QUOTED), (1, AS_IT_IS)]);
        assert_eq!(
            xml,
            "<row r=\"1\"><c r=\"A1\" t=\"s\"><v>0</v></c><c r=\"B1\"><v>5</v></c>\
             <c r=\"AB1\" s=\"1\" t=\"s\"><v>1</v></c></row>\
             <row r=\"3\" ht=\"30\" customHeight=\"1\" hidden=\"1\"><c r=\"A3\" s=\"2\"/>\
             <c r=\"B3\" s=\"2\"><f>A3*2</f><v>-2.5</v></c><c r=\"C3\" t=\"str\"><f>A3*2</f><v>x&gt;y</v></c>\
             <c r=\"D3\" t=\"e\"><f>A3*2</f><v>#NUM!</v></c><c r=\"E3\" t=\"b\"><v>1</v></c>\
             <c r=\"F3\"/>ab</row>\
             <row r=\"4\" hidden=\"1\" outlineLevel=\"2\"/><row r=\"5\" collapsed=\"1\"/>"
        );
        assert_eq!(used, Some((2, 27)));
        assert_eq!(sheet.fits()[0].text, 7);
        assert_eq!(sheet.fits()[1].number, 2);
        assert_eq!(sheet.fits().iter().find(|fit| fit.look == 1).unwrap().least, Some(-2.5));
    }

    #[test]
    fn tells_numbers_from_text() {
        let kind = |text: &'static str, flags: u32| match typed(text, INPUT | flags) {
            Typed::Number(value, _) => format!("{value}"),
            Typed::Text(_, quoted) => (if quoted { "quoted" } else { "text" }).to_owned(),
        };
        for (text, usual, exact) in [
            ("12.5", "12.5", "12.5"),
            ("1.50", "1.5", "quoted"),
            ("0.1234567890123456", "0.1234567890123456", "0.1234567890123456"),
            ("1e+21", "1000000000000000000000", "quoted"),
            ("-0", "-0", "quoted"),
            ("=", "quoted", "quoted"),
            ("a", "text", "text"),
        ] {
            assert_eq!((kind(text, 0).as_str(), kind(text, EXACT).as_str()), (usual, exact), "{text}");
        }
    }
}
