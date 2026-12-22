// SPDX-License-Identifier: MIT
//! One entry of a ZIP archive, decompressed a stretch at a time.
//!
//! A worksheet part can be hundreds of megabytes of XML, so the whole of it is
//! never held: the reader looks at the bytes it has, takes the ones it is done
//! with ([`Part::pos`]) and asks for more ([`Part::fill`]). The entry's size
//! and checksum are checked as it goes, and nothing is decompressed past the
//! size it declares.

use miniz_oxide::inflate::core::{
    decompress, inflate_flags::TINFL_FLAG_USING_NON_WRAPPING_OUTPUT_BUF, DecompressorOxide,
};
use miniz_oxide::inflate::TINFLStatus;

use crate::compress::crc32_next;

/// How far back DEFLATE may refer.
const WINDOW: usize = 1 << 15;
const FIRST_BUFFER: usize = 1 << 18;

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Fill {
    More,
    /// The entry ended where it says it does, and its checksum matches.
    End,
    Damaged,
}

pub struct Part {
    input: Vec<u8>,
    read: usize,
    /// None for an entry stored as it is.
    inflate: Option<Box<DecompressorOxide>>,
    finished: bool,
    expected_len: usize,
    expected_crc: u32,
    produced: usize,
    crc: u32,
    buf: Vec<u8>,
    end: usize,
    /// Where the bytes not yet taken start in [`Part::bytes`].
    pub pos: usize,
    /// The most bytes of a stored entry one [`Part::fill`] gives, so a test can cut an element anywhere.
    #[cfg(test)]
    pub at_a_time: usize,
}

impl Part {
    pub fn new(input: Vec<u8>, deflated: bool, expected_len: usize, expected_crc: u32) -> Part {
        Part {
            input,
            read: 0,
            inflate: deflated.then(Box::default),
            finished: false,
            expected_len,
            expected_crc,
            produced: 0,
            crc: 0,
            buf: vec![0; FIRST_BUFFER],
            end: 0,
            pos: 0,
            #[cfg(test)]
            at_a_time: usize::MAX,
        }
    }

    /// The bytes at hand; those before [`Part::pos`] are taken already.
    pub fn bytes(&self) -> &[u8] {
        &self.buf[..self.end]
    }

    /// Get more bytes after the ones at hand, which move to the front.
    pub fn fill(&mut self) -> Fill {
        if self.finished {
            return if self.produced == self.expected_len && self.crc == self.expected_crc {
                Fill::End
            } else {
                Fill::Damaged
            };
        }
        let keep = self.pos.min(self.end.saturating_sub(WINDOW));
        self.buf.copy_within(keep..self.end, 0);
        self.pos -= keep;
        self.end -= keep;
        // What is not taken yet is looked at again from its start, so the buffer at least
        // doubles it each time: one element of any length costs a fixed number of looks per byte.
        while (self.end - self.pos) * 2 + WINDOW > self.buf.len() {
            self.buf.resize(self.buf.len() * 2, 0);
        }
        let start = self.end;
        let input = &self.input[self.read..];
        match &mut self.inflate {
            Some(state) => {
                let flags = TINFL_FLAG_USING_NON_WRAPPING_OUTPUT_BUF;
                let (status, taken, made) = decompress(state, input, &mut self.buf, start, flags);
                self.read += taken;
                self.end += made;
                match status {
                    TINFLStatus::Done => self.finished = true,
                    TINFLStatus::HasMoreOutput if made > 0 => {}
                    _ => return Fill::Damaged,
                }
            }
            None => {
                let count = input.len().min(self.buf.len() - start);
                #[cfg(test)]
                let count = count.min(self.at_a_time);
                self.buf[start..start + count].copy_from_slice(&input[..count]);
                self.read += count;
                self.end += count;
                self.finished = self.read == self.input.len();
            }
        }
        self.produced += self.end - start;
        if self.produced > self.expected_len {
            return Fill::Damaged;
        }
        self.crc = crc32_next(self.crc, &self.buf[start..self.end]);
        if self.end == start { self.fill() } else { Fill::More }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::compress::{crc32, deflate};

    /// Read all of a part, taking `step` bytes at a time.
    fn read(mut part: Part, step: usize) -> Result<Vec<u8>, ()> {
        let mut out = Vec::new();
        loop {
            let taken = step.min(part.bytes().len() - part.pos);
            out.extend_from_slice(&part.bytes()[part.pos..part.pos + taken]);
            part.pos += taken;
            if taken < step {
                match part.fill() {
                    Fill::More => {}
                    Fill::End => return Ok(out),
                    Fill::Damaged => return Err(()),
                }
            }
        }
    }

    fn sample(len: usize) -> Vec<u8> {
        (0..len as u32).map(|i| b"<c r=\"A1\"><v>0123456789"[(i.wrapping_mul(i / 7 + 3) % 23) as usize]).collect()
    }

    #[test]
    fn reads_an_entry_in_pieces() {
        for len in [0, 1, 1000, FIRST_BUFFER, 3 * FIRST_BUFFER + 17] {
            let data = sample(len);
            for step in [7919, 100_000, 1 << 20] {
                let packed = Part::new(deflate(&data), true, len, crc32(&data));
                assert_eq!(read(packed, step).as_deref(), Ok(&data[..]));
                let stored = Part::new(data.clone(), false, len, crc32(&data));
                assert_eq!(read(stored, step).as_deref(), Ok(&data[..]));
            }
        }
    }

    #[test]
    fn grows_for_one_long_element() {
        let data = sample(2_000_000);
        let mut part = Part::new(deflate(&data), true, data.len(), crc32(&data));
        while part.fill() == Fill::More {}
        assert_eq!(part.bytes(), &data[..]);
    }

    #[test]
    fn refuses_a_damaged_entry() {
        let data = sample(700_000);
        let packed = deflate(&data);
        let crc = crc32(&data);
        let len = data.len();
        assert!(read(Part::new(packed.clone(), true, len - 1, crc), 1000).is_err());
        assert!(read(Part::new(packed.clone(), true, len + 1, crc), 1000).is_err());
        assert!(read(Part::new(packed.clone(), true, len, crc ^ 1), 1000).is_err());
        assert!(read(Part::new(packed[..packed.len() / 2].to_vec(), true, len, crc), 1000).is_err());
        assert!(read(Part::new(vec![0xFF; 100], true, len, crc), 1000).is_err());
        assert!(read(Part::new(Vec::new(), true, 0, 0), 1000).is_err());
        assert!(read(Part::new(data, false, len, crc ^ 1), 1000).is_err());
    }
}
