// SPDX-License-Identifier: MIT
//! WebAssembly bindings for Refrain Sheet's byte-level CSV core.
//!
//! The exported surface mirrors `src/core/csv/csv-engine.ts` on the JavaScript
//! side: parsing returns flat `u32` index arrays (copied out of WASM memory
//! once per parse), and serialization is expressed as byte-range replacement
//! plans over the original bytes so unmodified regions stay byte-identical.

pub mod compress;
pub mod crypto;
pub mod csv;
pub mod number;
pub mod ops;
pub mod part;
pub mod xlsx_read;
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
// read transparently by `src/core/workbook/rsf-codec.ts`, but these primitives only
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
