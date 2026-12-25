// SPDX-License-Identifier: MIT
//! Where the blocks of a DEFLATE stream are, so that the ones a change does
//! not touch can go into a new stream as they are ([`Packed::copy`]).
//!
//! [`Packed::copy`]: crate::packed::Packed::copy

use miniz_oxide::inflate::core::{
    decompress,
    inflate_flags::{TINFL_FLAG_STOP_ON_BLOCK_BOUNDARY, TINFL_FLAG_USING_NON_WRAPPING_OUTPUT_BUF},
    DecompressorOxide,
};
use miniz_oxide::inflate::TINFLStatus;

use crate::compress::crc32_next;

/// One byte of DEFLATE comes to at most this many: whoever says more is wrong.
const MOST_PER_BYTE: usize = 1032;

/// The start of a block, or the end of the stream after the last one.
#[derive(Clone, Copy, PartialEq, Debug)]
pub struct Boundary {
    /// Its place in the stream, in bits.
    pub bit: u64,
    /// How much was decompressed before it, and the checksum of that.
    pub byte: u64,
    pub crc: u32,
    /// The block holds its bytes as they are, from the next whole byte of the stream on.
    pub stored: bool,
}

pub struct Inflated {
    pub bytes: Vec<u8>,
    pub blocks: Vec<Boundary>,
}

/// Decompress a stream that is known to hold `len` bytes. `None` when it is
/// corrupt or holds another number.
pub fn inflate(stream: &[u8], len: usize) -> Option<Inflated> {
    if len > stream.len().saturating_mul(MOST_PER_BYTE) {
        return None;
    }
    let mut state = Box::<DecompressorOxide>::default();
    let mut bytes = vec![0; len];
    let mut blocks = Vec::new();
    let (mut read, mut made, mut bit, mut crc) = (0, 0, 0u64, 0);
    let flags = TINFL_FLAG_USING_NON_WRAPPING_OUTPUT_BUF | TINFL_FLAG_STOP_ON_BLOCK_BOUNDARY;
    loop {
        blocks.push(Boundary { bit, byte: made as u64, crc, stored: bits_at(stream, bit + 1, 2) == 0 });
        let (status, taken, fresh) = decompress(&mut state, &stream[read..], &mut bytes, made, flags);
        crc = crc32_next(crc, &bytes[made..made + fresh]);
        read += taken;
        made += fresh;
        match status {
            TINFLStatus::BlockBoundary => {
                bit = read as u64 * 8 - u64::from(state.block_boundary_state()?.num_bits);
            }
            TINFLStatus::Done if made == len => {
                blocks.push(Boundary { bit: read as u64 * 8, byte: made as u64, crc, stored: false });
                return Some(Inflated { bytes, blocks });
            }
            _ => return None,
        }
    }
}

/// Up to 56 bits of a stream; those past its end are 0.
pub fn bits_at(stream: &[u8], bit: u64, count: u32) -> u64 {
    let from = (bit / 8) as usize;
    let mut word = [0; 8];
    let here = stream.get(from..).unwrap_or_default();
    let known = here.len().min(8);
    word[..known].copy_from_slice(&here[..known]);
    u64::from_le_bytes(word) >> (bit % 8) & ((1 << count) - 1)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::compress::{crc32, deflate};

    #[test]
    fn finds_every_block() {
        let text: Vec<u8> = (0..60_000).flat_map(|i| format!("<c r=\"A{i}\"><v>{}</v></c>", i * 13).into_bytes()).collect();
        let stream = deflate(&text);
        let Inflated { bytes, blocks } = inflate(&stream, text.len()).expect("a whole stream");
        assert_eq!(bytes, text);
        assert!(blocks.len() > 5, "{}", blocks.len());
        assert_eq!(blocks[0], Boundary { bit: 0, byte: 0, crc: 0, stored: false });
        let end = blocks[blocks.len() - 1];
        assert_eq!((end.bit, end.byte, end.crc), (stream.len() as u64 * 8, text.len() as u64, crc32(&text)));
        for pair in blocks.windows(2) {
            assert!(pair[0].bit < pair[1].bit && pair[0].byte <= pair[1].byte);
            assert_eq!(pair[0].crc, crc32(&text[..pair[0].byte as usize]));
        }
        assert!(inflate(&stream, text.len() - 1).is_none());
        assert!(inflate(&stream, text.len() + 1).is_none());
        assert!(inflate(&stream[..stream.len() / 2], text.len()).is_none());
        assert!(inflate(&stream, usize::MAX).is_none());
        assert!(inflate(&[], 0).is_none());
    }
}
