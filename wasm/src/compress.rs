// SPDX-License-Identifier: MIT
//! Compression and integrity primitives for the binary RSF container.
//!
//! The container framing (magic bytes, header, checksum) lives on the
//! JavaScript side in `src/core/workbook/rsf-codec.ts`; this module provides only the
//! CPU-heavy primitives: the pure-Rust compression codecs and a CRC-32
//! checksum. Every decompressor is bounded by an explicit output limit so a
//! malicious "decompression bomb" cannot exhaust memory.
//!
//! Codecs (all pure Rust, no C toolchain, `wasm32-unknown-unknown`-clean):
//!
//!   * DEFLATE (RFC 1951) — `miniz_oxide` — container method `0x01`.
//!   * Zstandard          — `ruzstd`      — container method `0x02` (default).
//!   * LZ4 Frame          — `lz4_flex`    — container method `0x03`.
//!
//! Method `0x00` (store / uncompressed) is handled entirely on the JS side.

use std::io::{Read, Write};

use lz4_flex::frame::{FrameDecoder as Lz4FrameDecoder, FrameEncoder as Lz4FrameEncoder};
use miniz_oxide::deflate::compress_to_vec;
use miniz_oxide::inflate::decompress_to_vec_with_limit;
use ruzstd::decoding::StreamingDecoder;
use ruzstd::encoding::{compress_to_vec as zstd_compress_to_vec, CompressionLevel};

/// Read a bounded stream to a `Vec`, refusing to produce more than `max_len`
/// bytes of output. `take(max_len + 1)` caps the work and the allocation, and
/// any overflow past `max_len` is treated as a decompression bomb (`None`).
fn read_bounded<R: Read>(reader: R, max_len: usize) -> Option<Vec<u8>> {
    let cap = (max_len as u64).saturating_add(1);
    let mut out = Vec::new();
    reader.take(cap).read_to_end(&mut out).ok()?;
    if out.len() > max_len {
        return None; // exceeded the declared uncompressed length
    }
    Some(out)
}

/// Raw DEFLATE compress at a fixed level (6: a balanced default).
pub fn deflate(bytes: &[u8]) -> Vec<u8> {
    compress_to_vec(bytes, 6)
}

/// Raw DEFLATE decompress, refusing to allocate more than `max_len` bytes of
/// output. Returns `None` when the stream is corrupt or exceeds the limit.
pub fn inflate(bytes: &[u8], max_len: usize) -> Option<Vec<u8>> {
    decompress_to_vec_with_limit(bytes, max_len).ok()
}

/// Zstandard compress into a standard `.zst` frame.
///
/// `ruzstd`'s encoder implements `Fastest` (≈ zstd level 1) and `Uncompressed`;
/// its higher levels are not yet implemented, so `Fastest` is the moderate
/// default the RSF container writes for method `0x02`. The output is a
/// conformant Zstandard frame readable by any compliant decoder.
pub fn zstd(bytes: &[u8]) -> Vec<u8> {
    zstd_compress_to_vec(bytes, CompressionLevel::Fastest)
}

/// Zstandard decompress, bounded by `max_len` output bytes (bomb guard).
/// Returns `None` on a corrupt/truncated frame or when the limit is exceeded.
pub fn unzstd(bytes: &[u8], max_len: usize) -> Option<Vec<u8>> {
    let decoder = StreamingDecoder::new(bytes).ok()?;
    read_bounded(decoder, max_len)
}

/// LZ4 Frame compress (the framed `.lz4` format, not a raw block).
pub fn lz4(bytes: &[u8]) -> Vec<u8> {
    let mut encoder = Lz4FrameEncoder::new(Vec::new());
    // Writing into an in-memory Vec cannot fail; a broken pipe is impossible.
    encoder.write_all(bytes).expect("lz4 frame write to Vec");
    encoder.finish().expect("lz4 frame finish")
}

/// LZ4 Frame decompress, bounded by `max_len` output bytes (bomb guard).
/// Returns `None` on a corrupt/truncated frame or when the limit is exceeded.
pub fn unlz4(bytes: &[u8], max_len: usize) -> Option<Vec<u8>> {
    read_bounded(Lz4FrameDecoder::new(bytes), max_len)
}

/// The CRC-32 polynomial (IEEE 802.3), bit-reversed.
const CRC_POLYNOMIAL: u32 = 0xEDB8_8320;

/// `CRC_TABLES[n][b]`: the checksum of byte `b` with `n` zero bytes after it.
static CRC_TABLES: [[u32; 256]; 16] = crc_tables();

const fn crc_tables() -> [[u32; 256]; 16] {
    let mut tables = [[0u32; 256]; 16];
    let mut b = 0;
    while b < 256 {
        let mut crc = b as u32;
        let mut bit = 0;
        while bit < 8 {
            crc = if crc & 1 == 1 { CRC_POLYNOMIAL ^ (crc >> 1) } else { crc >> 1 };
            bit += 1;
        }
        tables[0][b] = crc;
        b += 1;
    }
    let mut n = 1;
    while n < 16 {
        let mut b = 0;
        while b < 256 {
            let before = tables[n - 1][b];
            tables[n][b] = (before >> 8) ^ tables[0][(before & 0xFF) as usize];
            b += 1;
        }
        n += 1;
    }
    tables
}

/// CRC-32 (IEEE 802.3, polynomial 0xEDB88320), matching the JS fallback.
pub fn crc32(bytes: &[u8]) -> u32 {
    crc32_next(0, bytes)
}

/// CRC-32 of data read piece by piece: `before` is the value for what came
/// before `bytes`, 0 at the start. Sixteen bytes are taken at a time.
pub fn crc32_next(before: u32, bytes: &[u8]) -> u32 {
    let t = &CRC_TABLES;
    let mut crc = !before;
    let mut blocks = bytes.chunks_exact(16);
    for block in &mut blocks {
        let mut next = 0;
        for (i, word) in block.chunks_exact(4).enumerate() {
            let mut w = u32::from_le_bytes([word[0], word[1], word[2], word[3]]);
            if i == 0 {
                w ^= crc;
            }
            let last = 15 - i * 4;
            next ^= t[last][(w & 0xFF) as usize]
                ^ t[last - 1][((w >> 8) & 0xFF) as usize]
                ^ t[last - 2][((w >> 16) & 0xFF) as usize]
                ^ t[last - 3][(w >> 24) as usize];
        }
        crc = next;
    }
    for &b in blocks.remainder() {
        crc = (crc >> 8) ^ t[0][((crc ^ u32::from(b)) & 0xFF) as usize];
    }
    !crc
}

/// The CRC-32 of two pieces of data one after the other, from the checksum of
/// each and the length of the second.
pub fn crc32_joined(first: u32, second: u32, second_len: u64) -> u32 {
    // A checksum is a polynomial over GF(2); every byte after it multiplies it by x^8.
    let mut shift = 1 << 31; // 1
    let mut power = 1 << 23; // x^8
    let mut left = second_len;
    while left > 0 {
        if left & 1 == 1 {
            shift = crc_product(shift, power);
        }
        power = crc_product(power, power);
        left >>= 1;
    }
    crc_product(shift, first) ^ second
}

/// The product of two polynomials modulo the checksum's, all bit-reversed.
fn crc_product(a: u32, mut b: u32) -> u32 {
    let mut product = 0;
    for bit in (0..32).rev() {
        if a >> bit & 1 == 1 {
            product ^= b;
        }
        b = if b & 1 == 1 { CRC_POLYNOMIAL ^ (b >> 1) } else { b >> 1 };
    }
    product
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn joins_checksums() {
        let data = sample();
        for at in [0, 1, 16, 1000, data.len() - 1, data.len()] {
            let (first, second) = data.split_at(at);
            assert_eq!(crc32_joined(crc32(first), crc32(second), second.len() as u64), crc32(&data));
        }
    }

    fn sample() -> Vec<u8> {
        b"hello, hello, hello, world; the quick brown fox jumps over 123456".repeat(64)
    }

    #[test]
    fn round_trips_deflate() {
        let data = sample();
        let packed = deflate(&data);
        assert!(packed.len() < data.len());
        let back = inflate(&packed, data.len() + 16).expect("inflate");
        assert_eq!(back, data);
    }

    #[test]
    fn inflate_respects_the_limit() {
        let data = vec![0u8; 4096];
        let packed = deflate(&data);
        assert!(inflate(&packed, 100).is_none());
    }

    #[test]
    fn round_trips_zstd() {
        let data = sample();
        let packed = zstd(&data);
        assert!(packed.len() < data.len(), "zstd should shrink repetitive data");
        let back = unzstd(&packed, data.len() + 16).expect("unzstd");
        assert_eq!(back, data);
    }

    #[test]
    fn zstd_round_trips_empty_and_binary() {
        for data in [Vec::new(), (0u8..=255).cycle().take(5000).collect::<Vec<u8>>()] {
            let packed = zstd(&data);
            let back = unzstd(&packed, data.len() + 64).expect("unzstd");
            assert_eq!(back, data);
        }
    }

    #[test]
    fn unzstd_respects_the_limit() {
        let data = vec![7u8; 8192];
        let packed = zstd(&data);
        assert!(unzstd(&packed, 100).is_none());
    }

    #[test]
    fn unzstd_rejects_corruption() {
        assert!(unzstd(b"not a zstd frame at all", 4096).is_none());
        let mut packed = zstd(&sample());
        packed.truncate(packed.len() / 2);
        assert!(unzstd(&packed, 1 << 20).is_none());
    }

    #[test]
    fn round_trips_lz4() {
        let data = sample();
        let packed = lz4(&data);
        assert!(packed.len() < data.len(), "lz4 should shrink repetitive data");
        let back = unlz4(&packed, data.len() + 16).expect("unlz4");
        assert_eq!(back, data);
    }

    #[test]
    fn unlz4_respects_the_limit() {
        let data = vec![9u8; 8192];
        let packed = lz4(&data);
        assert!(unlz4(&packed, 100).is_none());
    }

    #[test]
    fn unlz4_rejects_corruption() {
        assert!(unlz4(b"\x00\x01\x02 not lz4", 4096).is_none());
    }

    #[test]
    fn crc32_known_vector() {
        assert_eq!(crc32(b"123456789"), 0xCBF4_3926);
        assert_eq!(crc32(b""), 0);
    }

    #[test]
    fn crc32_is_the_same_in_pieces_and_bit_by_bit() {
        let data: Vec<u8> = (0..1000u32).map(|i| (i.wrapping_mul(2_654_435_761) >> 24) as u8).collect();
        let mut slow = !0u32;
        for &b in &data {
            slow ^= u32::from(b);
            for _ in 0..8 {
                slow = (slow >> 1) ^ (CRC_POLYNOMIAL & (slow & 1).wrapping_neg());
            }
        }
        assert_eq!(crc32(&data), !slow);
        for cut in [0, 1, 15, 16, 17, 500, 999, 1000] {
            assert_eq!(crc32_next(crc32(&data[..cut]), &data[cut..]), !slow);
        }
    }
}
