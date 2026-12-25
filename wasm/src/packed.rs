// SPDX-License-Identifier: MIT
//! A ZIP entry being written: its bytes are checked and compressed while they
//! come, so the whole of a part is never in memory.

use crate::blocks::Boundary;
use crate::compress::{crc32_joined, crc32_next};
use crate::deflate::{Deflate, WINDOW};

/// Bytes gathered before they are compressed.
const PIECE: usize = 1 << 17;

/// One DEFLATE stream with the checksum and length of what went in.
#[derive(Default)]
pub struct Packed {
    /// What is written and not yet compressed, after the end of what is.
    plain: Vec<u8>,
    /// The length of that end, which copies can still reach into.
    seen: usize,
    deflate: Deflate,
    packed: Vec<u8>,
    crc: u32,
    size: u64,
    /// The last block of the stream is written.
    ended: bool,
}

impl Packed {
    /// Where to write the next bytes: at the end.
    pub fn plain(&mut self) -> &mut Vec<u8> {
        &mut self.plain
    }

    /// Compress what is written once there is enough of it.
    pub fn settle(&mut self) {
        if self.plain.len() - self.seen >= PIECE {
            self.pack();
        }
    }

    fn pack(&mut self) {
        let fresh = &self.plain[self.seen..];
        self.crc = crc32_next(self.crc, fresh);
        self.size += fresh.len() as u64;
        self.deflate.block(&self.plain, self.seen, &mut self.packed);
        self.seen = self.plain.len().min(WINDOW);
        self.plain.drain(..self.plain.len() - self.seen);
    }

    /// Go on with the blocks of another stream between two of its boundaries, up to its end when `last`.
    /// See [`Deflate::copy_blocks`] for which ones that can be.
    pub fn copy(&mut self, stream: &[u8], from: &Boundary, to: &Boundary, last: bool) {
        self.pack();
        self.plain.clear();
        self.seen = 0;
        self.deflate.copy_blocks(stream, from.bit, to.bit, last, &mut self.packed);
        self.ended = last;
        let size = to.byte - from.byte;
        // The checksum of what is between the two: that of what is before both cancels itself out.
        let own = crc32_joined(from.crc, to.crc, size);
        self.crc = crc32_joined(self.crc, own, size);
        self.size += size;
    }

    /// The compressed bytes that were not taken yet.
    pub fn take(&mut self) -> Vec<u8> {
        std::mem::take(&mut self.packed)
    }

    /// How many bytes `take` would give.
    pub fn ready(&self) -> usize {
        self.packed.len()
    }

    /// End the stream.
    pub fn finish(&mut self) {
        if !self.ended {
            self.pack();
            self.deflate.end(true, &mut self.packed);
        }
    }

    /// Put `head`, known only now, in front of everything written. Gives its
    /// compressed bytes: they end on a whole byte, and no block of theirs is
    /// the last of the stream, so what was taken before goes on after them.
    pub fn head(&mut self, head: &[u8]) -> Vec<u8> {
        let mut before = Packed::default();
        before.plain.extend_from_slice(head);
        before.pack();
        before.deflate.end(false, &mut before.packed);
        self.crc = crc32_joined(before.crc, self.crc, self.size);
        self.size += before.size;
        before.packed
    }

    /// The checksum of everything compressed.
    pub fn crc(&self) -> u32 {
        self.crc
    }

    /// The length of everything compressed, before it was.
    pub fn size(&self) -> u64 {
        self.size
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::compress::{crc32, inflate};

    #[test]
    fn is_one_stream_whatever_the_order_it_was_made_in() {
        let body: Vec<u8> = (0..40_000).flat_map(|i| format!("<c r=\"A{i}\"><v>{}</v></c>", i * 7).into_bytes()).collect();
        let mut part = Packed::default();
        let mut taken = Vec::new();
        for piece in body.chunks(9_999) {
            part.plain().extend_from_slice(piece);
            part.settle();
            taken.extend(part.take());
        }
        part.plain().extend_from_slice(b"</end>");
        part.finish();
        taken.extend(part.take());
        let mut packed = part.head(b"<start>");
        packed.extend(taken);
        let whole = [b"<start>", body.as_slice(), b"</end>"].concat();
        assert_eq!(inflate(&packed, whole.len()).as_deref(), Some(whole.as_slice()));
        assert_eq!((part.crc(), part.size()), (crc32(&whole), whole.len() as u64));
        assert!(packed.len() * 4 < whole.len());
    }

    /// Put `text` in the place of `from..to` of `whole`, keeping every block that can stay.
    fn patched(whole: &[u8], stream: &[u8], from: usize, to: usize, text: &[u8]) -> (Vec<u8>, usize) {
        let blocks = crate::blocks::inflate(stream, whole.len()).unwrap().blocks;
        let last = blocks.len() - 2;
        let mut part = Packed::default();
        let mut kept = 0;
        let mut at = 0;
        for (i, pair) in blocks.windows(2).enumerate() {
            let (start, end) = (pair[0].byte as usize, pair[1].byte as usize);
            if (from < end || i == last) && to + WINDOW > start || pair[0].stored {
                let own = |a: usize, b: usize| &whole[a.clamp(at, end)..b.clamp(at, end).max(a.clamp(at, end))];
                part.plain().extend_from_slice(own(at, from));
                if (at..end).contains(&from) || (i == last && from == end) {
                    part.plain().extend_from_slice(text);
                }
                part.plain().extend_from_slice(own(to.max(at), end));
                part.settle();
            } else {
                part.copy(stream, &pair[0], &pair[1], i == last);
                kept += 1;
            }
            at = end;
        }
        part.finish();
        let packed = part.take();
        let new = [&whole[..from], text, &whole[to..]].concat();
        assert_eq!(inflate(&packed, new.len()).as_deref(), Some(new.as_slice()));
        assert_eq!((part.crc(), part.size()), (crc32(&new), new.len() as u64));
        (packed, kept)
    }

    #[test]
    fn keeps_the_blocks_without_a_change() {
        let whole: Vec<u8> = (0..60_000u64).flat_map(|i| format!("<c r=\"A{i}\"><v>{}</v></c>", i * i % 9973).into_bytes()).collect();
        let stored = miniz_oxide::deflate::compress_to_vec(&whole, 0);
        for stream in [crate::compress::deflate(&whole), miniz_oxide::deflate::compress_to_vec(&whole, 1), stored] {
            let blocks = crate::blocks::inflate(&stream, whole.len()).unwrap().blocks;
            let edge = blocks[blocks.len() / 2].byte as usize;
            for from in [0, 1, edge - 1, edge, edge + 1, edge - WINDOW, edge + WINDOW, whole.len() / 3, whole.len()] {
                for (length, text) in [(0, "x"), (1, ""), (9, "<c/>"), (70_000, "and more"), (0, "")] {
                    let to = (from + length).min(whole.len());
                    let (packed, kept) = patched(&whole, &stream, from, to, text.as_bytes());
                    if blocks.iter().all(|block| !block.stored) && length < 10 {
                        assert!(kept + 4 >= blocks.len() - 1, "{from} {length} {kept} {}", blocks.len());
                        assert!(packed.len() < stream.len() + stream.len() / 8);
                    }
                }
            }
        }
    }
}
