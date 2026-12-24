// SPDX-License-Identifier: MIT
//! A ZIP entry being written: its bytes are checked and compressed while they
//! come, so the whole of a part is never in memory.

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
        self.pack();
        self.deflate.end(true, &mut self.packed);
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
}
