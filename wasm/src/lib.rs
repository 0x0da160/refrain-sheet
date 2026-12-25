// SPDX-License-Identifier: MIT
//! WebAssembly bindings for Refrain Sheet's byte-level core.
//!
//! The exported surface mirrors `src/core/csv/engine.ts` on the JavaScript
//! side. For CSV, parsing returns flat `u32` index arrays (copied out of WASM memory
//! once per parse), and serialization is expressed as byte-range replacement
//! plans over the original bytes so unmodified regions stay byte-identical.
//! The cells of an `.xlsx` file are read and written in chunks.

pub mod blocks;
pub mod compress;
pub mod crypto;
pub mod csv;
pub mod deflate;
pub mod number;
pub mod ops;
pub mod packed;
pub mod part;
pub mod shared_strings;
pub mod text;
pub mod xlsx_read;
pub mod xlsx_write;
pub mod xml;

use wasm_bindgen::prelude::*;

/// Structural index of one parsed CSV byte sequence. See `csv.rs` for the
/// array layouts (record/field/diagnostic strides).
#[wasm_bindgen]
pub struct ParseIndex {
    inner: csv::ParseOutput,
}

#[wasm_bindgen]
impl ParseIndex {
    #[wasm_bindgen(getter)]
    pub fn records(&self) -> Vec<u32> {
        self.inner.records.clone()
    }

    #[wasm_bindgen(getter)]
    pub fn fields(&self) -> Vec<u32> {
        self.inner.fields.clone()
    }

    #[wasm_bindgen(getter)]
    pub fn diagnostics(&self) -> Vec<u32> {
        self.inner.diagnostics.clone()
    }

    #[wasm_bindgen(getter)]
    pub fn crlf(&self) -> u32 {
        self.inner.crlf
    }

    #[wasm_bindgen(getter)]
    pub fn lf(&self) -> u32 {
        self.inner.lf
    }

    #[wasm_bindgen(getter)]
    pub fn cr(&self) -> u32 {
        self.inner.cr
    }

    #[wasm_bindgen(getter, js_name = hasFinalNewline)]
    pub fn has_final_newline(&self) -> bool {
        self.inner.has_final_newline
    }

    #[wasm_bindgen(getter, js_name = bomLength)]
    pub fn bom_length(&self) -> u32 {
        self.inner.bom_length
    }
}

/// Parse CSV structure at the byte level. Never modifies or normalizes the
/// input; text decoding stays on the JavaScript side.
#[wasm_bindgen(js_name = parseCsv)]
pub fn parse_csv(bytes: &[u8], delimiter: u8, treat_utf8_bom: bool) -> ParseIndex {
    ParseIndex {
        inner: csv::parse(bytes, delimiter, treat_utf8_bom),
    }
}

/// Delimiter sniffing over the first 64 KiB (outside quoted regions).
#[wasm_bindgen(js_name = sniffDelimiter)]
pub fn sniff_delimiter(bytes: &[u8]) -> u8 {
    csv::sniff_delimiter(bytes)
}

/// Serialization planning: ordered `[kind, a, b]` triples describing the
/// output as verbatim copies of the original bytes plus payload segments.
/// Rejects (throws a JS error for) mismatched-length or out-of-bounds inputs
/// instead of panicking; see `csv::plan_replacements`.
#[wasm_bindgen(js_name = planReplacements)]
pub fn plan_replacements(bytes_len: u32, ranges: &[u32], payload_lens: &[u32]) -> Result<Vec<u32>, JsValue> {
    csv::plan_replacements(bytes_len, ranges, payload_lens).map_err(|e| JsValue::from_str(&e.to_string()))
}

/// Apply byte-range replacements to the original bytes. Bytes outside the
/// replaced ranges are copied verbatim. Rejects (throws a JS error for)
/// mismatched-length or out-of-bounds inputs instead of panicking; see
/// `csv::apply_replacements`.
#[wasm_bindgen(js_name = applyReplacements)]
pub fn apply_replacements(
    bytes: &[u8],
    ranges: &[u32],
    payload: &[u8],
    payload_lens: &[u32],
) -> Result<Vec<u8>, JsValue> {
    csv::apply_replacements(bytes, ranges, payload, payload_lens).map_err(|e| JsValue::from_str(&e.to_string()))
}

// ----- Binary RSF container primitives (see compress.rs) -----
//
// Legacy `.rcsv` containers (magic "RCSV", container version 2) are still
// read transparently by `src/core/rsf/codec.ts`, but these primitives only
// ever serve the current RSF container format; nothing here decodes RCSV
// specifically.

/// Raw DEFLATE compression for the RSF container payload.
#[wasm_bindgen(js_name = rsfDeflate)]
pub fn rsf_deflate(bytes: &[u8]) -> Vec<u8> {
    compress::deflate(bytes)
}

/// Raw DEFLATE decompression, bounded by `max_len` output bytes (a
/// decompression-bomb guard). Returns an empty array on failure; the caller
/// distinguishes "empty payload" via the container's stored length.
#[wasm_bindgen(js_name = rsfInflate)]
pub fn rsf_inflate(bytes: &[u8], max_len: u32) -> Option<Vec<u8>> {
    compress::inflate(bytes, max_len as usize)
}

/// Zstandard compression (method 0x02) for the RSF container payload.
#[wasm_bindgen(js_name = rsfZstd)]
pub fn rsf_zstd(bytes: &[u8]) -> Vec<u8> {
    compress::zstd(bytes)
}

/// Zstandard decompression, bounded by `max_len` output bytes (bomb guard).
#[wasm_bindgen(js_name = rsfUnzstd)]
pub fn rsf_unzstd(bytes: &[u8], max_len: u32) -> Option<Vec<u8>> {
    compress::unzstd(bytes, max_len as usize)
}

/// LZ4 Frame compression (method 0x03) for the RSF container payload.
#[wasm_bindgen(js_name = rsfLz4)]
pub fn rsf_lz4(bytes: &[u8]) -> Vec<u8> {
    compress::lz4(bytes)
}

/// LZ4 Frame decompression, bounded by `max_len` output bytes (bomb guard).
#[wasm_bindgen(js_name = rsfUnlz4)]
pub fn rsf_unlz4(bytes: &[u8], max_len: u32) -> Option<Vec<u8>> {
    compress::unlz4(bytes, max_len as usize)
}

/// CRC-32 (IEEE) checksum of the container's uncompressed body.
#[wasm_bindgen(js_name = rsfCrc32)]
pub fn rsf_crc32(bytes: &[u8]) -> u32 {
    compress::crc32(bytes)
}

/// [`rsf_crc32`] of data read piece by piece: `before` is the value for what
/// came before `bytes`, 0 at the start.
#[wasm_bindgen(js_name = crc32Next)]
pub fn crc32_next(before: u32, bytes: &[u8]) -> u32 {
    compress::crc32_next(before, bytes)
}

/// A ZIP entry decompressed, and where the blocks of its stream are (see blocks.rs).
#[wasm_bindgen]
pub struct ZipBlocks {
    inner: blocks::Inflated,
}

#[wasm_bindgen]
impl ZipBlocks {
    /// Decompress a raw DEFLATE stream that holds `len` bytes; `None` when it is damaged or holds another number.
    pub fn read(stream: &[u8], len: u32) -> Option<ZipBlocks> {
        blocks::inflate(stream, len as usize).map(|inner| ZipBlocks { inner })
    }

    /// The decompressed bytes; once.
    pub fn bytes(&mut self) -> Vec<u8> {
        std::mem::take(&mut self.inner.bytes)
    }

    /// Of every block, and then of the end of the stream: the bit it starts at, how many bytes come
    /// before it, their checksum, and 1 when it is not compressed.
    pub fn starts(&self) -> Vec<f64> {
        let blocks = self.inner.blocks.iter();
        blocks.flat_map(|b| [b.bit as f64, b.byte as f64, f64::from(b.crc), f64::from(u8::from(b.stored))]).collect()
    }
}

/// A ZIP entry compressed while its bytes are given (see packed.rs).
#[wasm_bindgen]
#[derive(Default)]
pub struct ZipPacker {
    inner: packed::Packed,
}

#[wasm_bindgen]
impl ZipPacker {
    #[wasm_bindgen(constructor)]
    pub fn new() -> ZipPacker {
        ZipPacker::default()
    }

    /// Take the next bytes of the entry; gives what is compressed of it so far and was not given yet.
    pub fn add(&mut self, bytes: &[u8]) -> Vec<u8> {
        self.inner.plain().extend_from_slice(bytes);
        self.inner.settle();
        self.inner.take()
    }

    /// Go on with whole compressed blocks of another entry, the `bits` of `stream` after the first `skip`:
    /// the last of the entry when `last`. They hold `size` bytes, and `before` and `after` are the
    /// checksums of what that entry holds up to them and up to their end. Gives what {@link add} does.
    #[allow(clippy::too_many_arguments)]
    pub fn copy(&mut self, stream: &[u8], skip: u32, bits: f64, size: f64, before: u32, after: u32, last: bool) -> Vec<u8> {
        let from = blocks::Boundary { bit: u64::from(skip), byte: 0, crc: before, stored: false };
        let to = blocks::Boundary { bit: u64::from(skip) + bits as u64, byte: size as u64, crc: after, stored: false };
        self.inner.copy(stream, &from, &to, last);
        self.inner.take()
    }

    /// End the entry, and give the rest of it.
    pub fn finish(&mut self) -> Vec<u8> {
        self.inner.finish();
        self.inner.take()
    }

    pub fn crc(&self) -> u32 {
        self.inner.crc()
    }

    pub fn size(&self) -> f64 {
        self.inner.size() as f64
    }
}

// ----- Reading an `.xlsx` file (see xlsx_read.rs) -----

/// The cells of a worksheet part, read chunk by chunk from its ZIP entry.
#[wasm_bindgen]
pub struct XlsxSheetReader {
    inner: xlsx_read::SheetReader,
}

#[wasm_bindgen]
impl XlsxSheetReader {
    /// `size` and `crc` are what the archive says of the entry once decompressed.
    #[wasm_bindgen(constructor)]
    pub fn new(entry: Vec<u8>, deflated: bool, size: u32, crc: u32) -> XlsxSheetReader {
        let part = part::Part::new(entry, deflated, size as usize, crc);
        XlsxSheetReader { inner: xlsx_read::SheetReader::new(part) }
    }

    /// Read the next chunk; returns an `xlsx_read::Status`.
    pub fn step(&mut self) -> u32 {
        self.inner.step() as u32
    }

    pub fn rows(&self) -> Vec<u32> {
        self.inner.rows().to_vec()
    }

    pub fn cells(&self) -> Vec<u32> {
        self.inner.cells().to_vec()
    }

    pub fn numbers(&self) -> Vec<f64> {
        self.inner.numbers().to_vec()
    }

    #[wasm_bindgen(js_name = takeAscii)]
    pub fn take_ascii(&mut self) -> String {
        self.inner.take_ascii()
    }

    #[wasm_bindgen(js_name = takeWide)]
    pub fn take_wide(&mut self) -> String {
        self.inner.take_wide()
    }

    #[wasm_bindgen(js_name = takeAround)]
    pub fn take_around(&mut self) -> String {
        self.inner.take_around()
    }
}

/// The shared strings part, read chunk by chunk from its ZIP entry.
#[wasm_bindgen]
pub struct XlsxStringsReader {
    inner: xlsx_read::StringsReader,
}

#[wasm_bindgen]
impl XlsxStringsReader {
    #[wasm_bindgen(constructor)]
    pub fn new(entry: Vec<u8>, deflated: bool, size: u32, crc: u32) -> XlsxStringsReader {
        let part = part::Part::new(entry, deflated, size as usize, crc);
        XlsxStringsReader { inner: xlsx_read::StringsReader::new(part) }
    }

    /// Read the next chunk; returns an `xlsx_read::Status`.
    pub fn step(&mut self) -> u32 {
        self.inner.step() as u32
    }

    pub fn lengths(&self) -> Vec<u32> {
        self.inner.lengths().to_vec()
    }

    #[wasm_bindgen(js_name = takeAscii)]
    pub fn take_ascii(&mut self) -> String {
        self.inner.take_ascii()
    }

    #[wasm_bindgen(js_name = takeWide)]
    pub fn take_wide(&mut self) -> String {
        self.inner.take_wide()
    }
}

// ----- Password key derivation for the encrypted container (see crypto.rs) -----

/// Argon2id (RFC 9106, version 0x13): a 32-byte key-encryption key from a
/// password and a 16-byte salt. Returns `undefined` when a cost parameter is out
/// of bounds or the salt length is wrong. AES-GCM runs in WebCrypto instead.
#[wasm_bindgen(js_name = rsfArgon2id)]
pub fn rsf_argon2id(password: &[u8], salt: &[u8], m_kib: u32, passes: u32, lanes: u32) -> Option<Vec<u8>> {
    crypto::argon2id(password, salt, m_kib, passes, lanes).map(|key| key.to_vec())
}

// ----- Selection statistics and literal search (see ops.rs) -----

/// Reduce finite numbers to `[sum, min, max]` for selection statistics.
#[wasm_bindgen(js_name = statsAggregate)]
pub fn stats_aggregate(values: &[f64]) -> Vec<f64> {
    ops::aggregate(values).to_vec()
}

/// Count non-overlapping occurrences of `needle` in `haystack` (literal search).
#[wasm_bindgen(js_name = countLiteral)]
pub fn count_literal(haystack: &[u8], needle: &[u8]) -> u32 {
    ops::count_literal(haystack, needle)
}

/// The text of a workbook being written to `.xlsx`, shared by its worksheets.
#[wasm_bindgen]
#[derive(Default)]
pub struct XlsxStringsWriter {
    inner: shared_strings::SharedStrings,
}

#[wasm_bindgen]
impl XlsxStringsWriter {
    #[wasm_bindgen(constructor)]
    pub fn new() -> XlsxStringsWriter {
        XlsxStringsWriter::default()
    }

    #[wasm_bindgen(js_name = isEmpty)]
    pub fn is_empty(&self) -> bool {
        self.inner.is_empty()
    }

    /// Write some of the strings to the part; false once it is finished.
    pub fn write(&mut self) -> bool {
        self.inner.write()
    }

    /// The compressed start of the part, from `start`: all up to the counts of its root element.
    pub fn head(&mut self, start: &str) -> Vec<u8> {
        self.inner.head(start)
    }

    /// What was compressed since the last call.
    pub fn take(&mut self) -> Vec<u8> {
        self.inner.part.take()
    }

    pub fn crc(&self) -> u32 {
        self.inner.part.crc()
    }

    pub fn size(&self) -> f64 {
        self.inner.part.size() as f64
    }
}

/// The rows of a worksheet being written to `.xlsx`; see `xlsx_write.rs`.
#[wasm_bindgen]
pub struct XlsxSheetWriter {
    inner: xlsx_write::SheetWriter,
}

#[wasm_bindgen]
impl XlsxSheetWriter {
    /// `rooms`: the room for text in each of the first columns, px; `room`: in the others.
    #[wasm_bindgen(constructor)]
    pub fn new(rooms: Vec<f64>, room: f64) -> XlsxSheetWriter {
        XlsxSheetWriter { inner: xlsx_write::SheetWriter::new(rooms, room) }
    }

    /// Add the next look: its font size (points), the width of a half-width character (px), whether it
    /// formats numbers and wraps long text, and how much of a turned text's length and of the height of
    /// its line stands upright (0 along for one that is not turned).
    #[wasm_bindgen(js_name = addLook)]
    pub fn add_look(&mut self, size: f64, half: f64, formatted: bool, wrap: bool, along: f64, across: f64) {
        self.inner.add_look(size, half, formatted, wrap, along, across);
    }

    #[wasm_bindgen(js_name = setStyle)]
    pub fn set_style(&mut self, look: u32, variant: u32, index: u32) {
        self.inner.set_style(look as usize, variant as usize, index);
    }

    /// Add the next formula, written for `row`: its XML, with a NUL where each of the row numbers `rows` stands.
    #[wasm_bindgen(js_name = addFormula)]
    pub fn add_formula(&mut self, row: u32, text: &str, rows: &[u32]) {
        self.inner.add_formula(row, text, rows);
    }

    /// Write a chunk of operations; `text` is UTF-8. Gives -1 when all of it is written, or
    /// the style to {@link setStyle} before {@link resume}: look × 4 + variant.
    pub fn write(&mut self, words: Vec<u32>, numbers: Vec<f64>, text: Vec<u8>, strings: &mut XlsxStringsWriter) -> i32 {
        self.inner.give(words, numbers, String::from_utf8(text).unwrap_or_default());
        self.resume(strings)
    }

    pub fn resume(&mut self, strings: &mut XlsxStringsWriter) -> i32 {
        self.inner.run(&mut strings.inner).map_or(-1, |(look, variant)| (look * 4 + variant) as i32)
    }

    /// Write the last row. What the columns need is known from here on.
    #[wasm_bindgen(js_name = endRows)]
    pub fn end_rows(&mut self) {
        self.inner.end_row();
    }

    /// The last row and column with a cell, or nothing.
    pub fn used(&self) -> Vec<u32> {
        self.inner.used.map_or_else(Vec::new, |(row, col)| vec![row, col])
    }

    /// Top, left, bottom and right of the text that looks like numbers, or nothing.
    pub fn quoted(&self) -> Vec<u32> {
        self.inner.quoted.map_or_else(Vec::new, |area| vec![area.top, area.left, area.bottom, area.right])
    }

    /// By column and look: column, look, and one more than the width of the widest number and text (0: none).
    pub fn fits(&self) -> Vec<u32> {
        self.inner.fits().iter().flat_map(|fit| [fit.col, fit.look, fit.number, fit.text]).collect()
    }

    /// Of the same: the greatest number from zero up and the least below it, NaN for none.
    pub fn extremes(&self) -> Vec<f64> {
        self.inner.fits().iter().flat_map(|fit| [fit.most, fit.least]).map(|end| end.unwrap_or(f64::NAN)).collect()
    }

    /// Numbers to measure besides: the place of their column and look in {@link fits}, and the number.
    #[wasm_bindgen(js_name = longNumbers)]
    pub fn long_numbers(&self) -> Vec<f64> {
        self.inner.long.iter().flat_map(|&(place, value)| [f64::from(place), value]).collect()
    }

    /// How many bytes {@link take} would give.
    pub fn ready(&self) -> u32 {
        self.inner.part.ready() as u32
    }

    /// What was compressed since the last call.
    pub fn take(&mut self) -> Vec<u8> {
        self.inner.part.take()
    }

    /// End the part with `tail`, and give its compressed start, `head`.
    pub fn finish(&mut self, head: &str, tail: &str) -> Vec<u8> {
        self.inner.part.plain().extend_from_slice(tail.as_bytes());
        self.inner.part.finish();
        self.inner.part.head(head.as_bytes())
    }

    pub fn crc(&self) -> u32 {
        self.inner.part.crc()
    }

    pub fn size(&self) -> f64 {
        self.inner.part.size() as f64
    }
}
