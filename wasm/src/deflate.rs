// SPDX-License-Identifier: MIT
//! A DEFLATE (RFC 1951) encoder for the parts of an `.xlsx` file.
//!
//! The XML of a worksheet is the same few tags over and over around short
//! values, so one of the last two places where the next bytes stood is nearly
//! always the best to copy from. Looking there only takes half the time of a
//! search through all of them (`miniz_oxide`, level 4) for a file about 6%
//! larger. The `.rsf` container does not use it.

use crate::blocks::bits_at;

/// How far back a copy can reach.
pub const WINDOW: usize = 1 << 15;
const MAX_MATCH: usize = 258;
const HASH_BITS: u32 = 14;
/// Positions start here, so that an empty place in the table is out of reach.
const START: u32 = 2 * WINDOW as u32;

const END_OF_BLOCK: usize = 256;
const LITERALS: usize = 286;
const DISTANCES: usize = 30;
const MAX_CODE: usize = 15;
/// The code that tells the lengths of the other two.
const LENGTHS: usize = 19;
const MAX_LENGTH_CODE: usize = 7;
/// The order its own lengths are written in.
const LENGTH_ORDER: [usize; LENGTHS] = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];

/// The largest block that is not compressed.
const MAX_STORED: usize = 0xFFFF;

/// The symbol, extra bits and lowest value of each length and distance.
#[derive(Clone, Copy)]
struct Range {
    symbol: u16,
    extra: u8,
    from: u16,
}

/// By match length - 3.
static LENGTH_RANGES: [Range; 256] = length_ranges();

const fn length_ranges() -> [Range; 256] {
    let mut ranges = [Range { symbol: 285, extra: 0, from: 255 }; 256];
    let mut symbol = 257;
    let mut from = 0;
    while symbol < 285 {
        let extra = if symbol < 265 { 0 } else { (symbol - 261) / 4 };
        let mut i = from;
        while i < from + (1 << extra) && i < 255 {
            ranges[i] = Range { symbol: symbol as u16, extra: extra as u8, from: from as u16 };
            i += 1;
        }
        from += 1 << extra;
        symbol += 1;
    }
    ranges
}

/// The symbol, extra bits and lowest value for a distance - 1.
fn distance_range(distance: u32) -> Range {
    if distance < 4 {
        return Range { symbol: distance as u16, extra: 0, from: distance as u16 };
    }
    let extra = 30 - distance.leading_zeros();
    let half = distance >> extra & 1;
    Range { symbol: (2 * extra + 2 + half) as u16, extra: extra as u8, from: ((2 + half) << extra) as u16 }
}

/// Bits, the first in the lowest place.
#[derive(Default)]
struct Bits {
    waiting: u64,
    count: u32,
}

impl Bits {
    /// Add up to 32 bits.
    fn put(&mut self, value: u32, count: u32, out: &mut Vec<u8>) {
        self.waiting |= u64::from(value) << self.count;
        self.count += count;
        if self.count >= 32 {
            out.extend_from_slice(&(self.waiting as u32).to_le_bytes());
            self.waiting >>= 32;
            self.count -= 32;
        }
    }

    /// Add the bits `from..to` of another stream.
    fn copy(&mut self, stream: &[u8], from: u64, to: u64, out: &mut Vec<u8>) {
        let mut at = from;
        // Whole bytes of both streams at once, when they have them at the same places.
        if at % 8 == u64::from(self.count % 8) && to - at >= 64 {
            let odd = (8 - at % 8) % 8;
            self.put(bits_at(stream, at, odd as u32) as u32, odd as u32, out);
            at += odd;
            self.align(out);
            out.extend_from_slice(&stream[(at / 8) as usize..(to / 8) as usize]);
            at = to / 8 * 8;
        }
        out.reserve(((to - at) / 8) as usize + 8);
        while at < to {
            let count = (to - at).min(32) as u32;
            self.put(bits_at(stream, at, count) as u32, count, out);
            at += u64::from(count);
        }
    }

    /// Go on at the next whole byte.
    fn align(&mut self, out: &mut Vec<u8>) {
        let bytes = self.count.div_ceil(8) as usize;
        out.extend_from_slice(&self.waiting.to_le_bytes()[..bytes]);
        *self = Bits::default();
    }
}

/// A literal byte, or with this bit a copy: length - 3 from bit 16, distance - 1 below.
const COPY: u32 = 1 << 31;

pub struct Deflate {
    /// The last two places where the bytes of each hash stood.
    table: Vec<[u32; 2]>,
    /// The position of the first byte of the data given next.
    position: u32,
    tokens: Vec<u32>,
    literals: [u32; LITERALS],
    distances: [u32; DISTANCES],
    /// Bits beside the codes.
    extra: u64,
    bits: Bits,
}

impl Default for Deflate {
    fn default() -> Self {
        Deflate {
            table: vec![[0; 2]; 1 << HASH_BITS],
            position: START,
            tokens: Vec::new(),
            literals: [0; LITERALS],
            distances: [0; DISTANCES],
            extra: 0,
            bits: Bits::default(),
        }
    }
}

fn word(data: &[u8], at: usize) -> u64 {
    u64::from_le_bytes(data[at..at + 8].try_into().expect("eight bytes"))
}

/// The place in the table for the first five bytes of `word`.
fn hash(word: u64) -> usize {
    ((word << 24).wrapping_mul(0x9E37_79B1_85EB_CA87) >> (64 - HASH_BITS)) as usize
}

impl Deflate {
    /// Compress `data[seen..]` as one block. `data[..seen]` is what came
    /// right before it, up to `WINDOW` bytes or all there was.
    pub fn block(&mut self, data: &[u8], seen: usize, out: &mut Vec<u8>) {
        if data.len() == seen {
            return;
        }
        self.tokens.clear();
        self.literals = [0; LITERALS];
        self.distances = [0; DISTANCES];
        self.extra = 0;
        self.literals[END_OF_BLOCK] = 1;
        self.find(data, seen);
        self.position = self.position.wrapping_add((data.len() - seen) as u32);
        self.write(&data[seen..], out);
    }

    /// Go on with whole blocks of another stream, its bits `from..to`; the last block of the stream
    /// is among them when `last`. What they copy from has to stand before them here too, and one
    /// that is not compressed has to start at the same bit of a byte.
    pub fn copy_blocks(&mut self, stream: &[u8], from: u64, to: u64, last: bool, out: &mut Vec<u8>) {
        self.bits.copy(stream, from, to, out);
        if last {
            self.bits.align(out);
        }
    }

    /// End what was written on a whole byte with an empty block, the last of
    /// the stream when `last`.
    pub fn end(&mut self, last: bool, out: &mut Vec<u8>) {
        self.stored(&[], last, out);
    }

    /// Turn the data into literals and copies.
    fn find(&mut self, data: &[u8], seen: usize) {
        let end = data.len();
        let mut at = seen;
        while at + 8 <= end {
            let Some((mut length, distance)) = self.last_seen(data, seen, at) else {
                self.literal(data[at]);
                at += 1;
                continue;
            };
            // What stands before both may be the same too.
            let mut start = at;
            while length < MAX_MATCH && start > seen && start > distance && data[start - 1] == data[start - 1 - distance] {
                if !self.take_back(data[start - 1]) {
                    break;
                }
                start -= 1;
                length += 1;
            }
            self.copy(length, distance);
            at = start + length;
            // The end of a copy often starts the next one of its kind.
            if at + 7 <= end {
                self.note(word(data, at - 1), self.position_of(at - 1, seen));
            }
        }
        for &b in &data[at..] {
            self.literal(b);
        }
    }

    /// The position in the whole stream of `data[at]`.
    fn position_of(&self, at: usize, seen: usize) -> u32 {
        self.position.wrapping_add(at as u32).wrapping_sub(seen as u32)
    }

    /// Note where `word` stands; gives the last two places of its hash.
    fn note(&mut self, word: u64, position: u32) -> [u32; 2] {
        let places = &mut self.table[hash(word)];
        let before = *places;
        *places = [position, before[0]];
        before
    }

    /// The length and distance of the longer of the last two copies of what
    /// starts at `at`, when it takes fewer bits than the bytes themselves.
    fn last_seen(&mut self, data: &[u8], seen: usize, at: usize) -> Option<(usize, usize)> {
        let next = word(data, at);
        let here = self.position_of(at, seen);
        let mut best = (0, 0);
        for place in self.note(next, here) {
            let distance = here.wrapping_sub(place) as usize;
            if (1..=at.min(WINDOW)).contains(&distance) && word(data, at - distance) as u32 == next as u32 {
                let length = common(data, at - distance, at);
                if length > best.0 {
                    best = (length, distance);
                }
            }
        }
        let (length, distance) = best;
        // Far copies name their distance in more bits; the digit of a number takes three to four.
        (length * 3 >= 8 + distance.checked_ilog2().unwrap_or(0) as usize).then_some(best)
    }

    /// Undo the last literal, `b`; false when the last thing was a copy.
    fn take_back(&mut self, b: u8) -> bool {
        let is_literal = self.tokens.last().is_some_and(|&token| token & COPY == 0);
        if is_literal {
            self.tokens.pop();
            self.literals[usize::from(b)] -= 1;
        }
        is_literal
    }

    fn literal(&mut self, b: u8) {
        self.literals[usize::from(b)] += 1;
        self.tokens.push(u32::from(b));
    }

    fn copy(&mut self, length: usize, distance: usize) {
        let (length, distance) = (length as u32 - 3, distance as u32 - 1);
        let (of_length, of_distance) = (LENGTH_RANGES[length as usize], distance_range(distance));
        self.literals[usize::from(of_length.symbol)] += 1;
        self.distances[usize::from(of_distance.symbol)] += 1;
        self.extra += u64::from(of_length.extra + of_distance.extra);
        self.tokens.push(COPY | length << 16 | distance);
    }

    // ----- Blocks -----

    fn write(&mut self, plain: &[u8], out: &mut Vec<u8>) {
        let literals = Code::<LITERALS>::new(&self.literals, MAX_CODE);
        let distances = Code::<DISTANCES>::new(&self.distances, MAX_CODE);
        let lengths = Lengths::new(&literals.lengths, &distances.lengths);
        let size = lengths.size + literals.size(&self.literals) + distances.size(&self.distances) + self.extra;
        if size / 8 >= plain.len() as u64 {
            for piece in plain.chunks(MAX_STORED) {
                self.stored(piece, false, out);
            }
            return;
        }
        out.reserve(size as usize / 8 + 16);
        let mut bits = std::mem::take(&mut self.bits);
        bits.put(0b100, 3, out); // not the last block, with codes of its own
        lengths.write(&mut bits, out);
        // The code and extra bits of each length are one value.
        let mut copies = [(0u32, 0u32); 256];
        for (i, copy) in copies.iter_mut().enumerate() {
            let range = LENGTH_RANGES[i];
            let (code, length) = literals.code(usize::from(range.symbol));
            *copy = (code | (i as u32 - u32::from(range.from)) << length, length + u32::from(range.extra));
        }
        for &token in &self.tokens {
            if token & COPY == 0 {
                let (code, length) = literals.code(token as usize);
                bits.put(code, length, out);
                continue;
            }
            let (code, length) = copies[(token >> 16 & 0xFF) as usize];
            bits.put(code, length, out);
            let distance = token & 0xFFFF;
            let range = distance_range(distance);
            let (code, length) = distances.code(usize::from(range.symbol));
            bits.put(code | (distance - u32::from(range.from)) << length, length + u32::from(range.extra), out);
        }
        let (code, length) = literals.code(END_OF_BLOCK);
        bits.put(code, length, out);
        self.bits = bits;
    }

    fn stored(&mut self, piece: &[u8], last: bool, out: &mut Vec<u8>) {
        self.bits.put(u32::from(last), 3, out);
        self.bits.align(out);
        let length = piece.len() as u16;
        out.extend_from_slice(&length.to_le_bytes());
        out.extend_from_slice(&(!length).to_le_bytes());
        out.extend_from_slice(piece);
    }
}

/// How many bytes from `at` on are the same as those from `from` on, at most as many as one copy holds.
fn common(data: &[u8], from: usize, at: usize) -> usize {
    let most = MAX_MATCH.min(data.len() - at);
    let mut length = 0;
    while length + 8 <= most {
        let differing = word(data, from + length) ^ word(data, at + length);
        if differing != 0 {
            return length + differing.trailing_zeros() as usize / 8;
        }
        length += 8;
    }
    while length < most && data[from + length] == data[at + length] {
        length += 1;
    }
    length
}

// ----- Codes -----

/// A canonical Huffman code: the length of each symbol's code (0: it has none) and its bits as they are written.
struct Code<const N: usize> {
    lengths: [u8; N],
    codes: [u16; N],
}

impl<const N: usize> Code<N> {
    /// The best code for symbols that come as often as `counts` says, with no code longer than `longest`.
    fn new(counts: &[u32; N], longest: usize) -> Self {
        let mut used: Vec<(u32, usize)> = (0..N).filter(|&i| counts[i] > 0).map(|i| (counts[i], i)).collect();
        // A code of one symbol is no complete code, which not every decoder takes.
        for i in 0..N {
            if used.len() < 2 && counts[i] == 0 {
                used.push((0, i));
            }
        }
        used.sort_unstable();
        let mut left = used.len();
        let mut lengths = [0; N];
        let by_length = code_lengths(&used, longest);
        for (length, &count) in by_length.iter().enumerate() {
            for _ in 0..count {
                left -= 1;
                lengths[used[left].1] = length as u8;
            }
        }
        let mut codes = [0; N];
        let mut next = 0u16;
        for length in 1..=longest {
            for i in (0..N).filter(|&i| usize::from(lengths[i]) == length) {
                codes[i] = next.reverse_bits() >> (16 - length);
                next += 1;
            }
            next <<= 1;
        }
        Code { lengths, codes }
    }

    fn code(&self, symbol: usize) -> (u32, u32) {
        (u32::from(self.codes[symbol]), u32::from(self.lengths[symbol]))
    }

    /// The bits that all symbols take together.
    fn size(&self, counts: &[u32; N]) -> u64 {
        counts.iter().zip(&self.lengths).map(|(&count, &length)| u64::from(count) * u64::from(length)).sum()
    }
}

/// How many of the symbols, sorted by how often they come, get a code of each length.
fn code_lengths(used: &[(u32, usize)], longest: usize) -> [u32; MAX_CODE + 1] {
    let leaves = used.len();
    let nodes = 2 * leaves - 1;
    let mut weights: Vec<u32> = used.iter().map(|&(count, _)| count).collect();
    let mut parents = vec![0; nodes];
    // The lightest two become one until one is left; those made are in order themselves.
    let (mut leaf, mut inner) = (0, leaves);
    for made in leaves..nodes {
        let mut weight = 0;
        for _ in 0..2 {
            let is_leaf = leaf < leaves && (inner >= made || weights[leaf] <= weights[inner]);
            let lightest = if is_leaf { &mut leaf } else { &mut inner };
            weight += weights[*lightest];
            parents[*lightest] = made;
            *lightest += 1;
        }
        weights.push(weight);
    }
    let mut depths = vec![0usize; nodes];
    let mut counts = [0; MAX_CODE + 1];
    for node in (0..nodes - 1).rev() {
        depths[node] = depths[parents[node]] + 1;
        if node < leaves {
            counts[depths[node].min(longest)] += 1;
        }
    }
    // Codes cut short take more room than there is: make it by lengthening others.
    let room = 1u32 << longest;
    let mut taken: u32 = (1..=longest).map(|length| counts[length] << (longest - length)).sum();
    while taken > room {
        counts[longest] -= 1;
        let shorter = (1..longest).rev().find(|&length| counts[length] > 0).expect("a shorter code");
        counts[shorter] -= 1;
        counts[shorter + 1] += 2;
        taken -= 1;
    }
    counts
}

/// The start of a block: the code lengths of its two codes, themselves in a code.
struct Lengths {
    literals: usize,
    distances: usize,
    /// Symbols with the value and count of their extra bits.
    runs: Vec<(u8, u8, u8)>,
    code: Code<LENGTHS>,
    /// How many of the code's own lengths are written.
    written: usize,
    /// The bits it all takes.
    size: u64,
}

impl Lengths {
    fn new(literals: &[u8; LITERALS], distances: &[u8; DISTANCES]) -> Self {
        let used = |lengths: &[u8], least: usize| lengths.iter().rposition(|&l| l > 0).map_or(least, |i| least.max(i + 1));
        let (literal_count, distance_count) = (used(literals, 257), used(distances, 1));
        let all = [&literals[..literal_count], &distances[..distance_count]].concat();
        let mut runs = Vec::new();
        for same in all.chunk_by(|a, b| a == b) {
            let (length, mut left) = (same[0], same.len());
            if length > 0 {
                runs.push((length, 0, 0));
                left -= 1;
            }
            while left > 0 {
                let run = match (length, left) {
                    (0, 11..) => (18, left.min(138), 11, 7),
                    (0, 3..) => (17, left.min(10), 3, 3),
                    (1.., 3..) => (16, left.min(6), 3, 2),
                    _ => (length, 1, 1, 0),
                };
                runs.push((run.0, (run.1 - run.2) as u8, run.3));
                left -= run.1;
            }
        }
        let mut counts = [0; LENGTHS];
        for &(symbol, ..) in &runs {
            counts[usize::from(symbol)] += 1;
        }
        let code = Code::<LENGTHS>::new(&counts, MAX_LENGTH_CODE);
        let written = LENGTH_ORDER.iter().rposition(|&symbol| code.lengths[symbol] > 0).map_or(4, |i| 4.max(i + 1));
        let extra: u64 = runs.iter().map(|&(_, _, bits)| u64::from(bits)).sum();
        let size = 3 + 14 + 3 * written as u64 + code.size(&counts) + extra;
        Lengths { literals: literal_count, distances: distance_count, runs, code, written, size }
    }

    fn write(&self, bits: &mut Bits, out: &mut Vec<u8>) {
        bits.put(self.literals as u32 - 257, 5, out);
        bits.put(self.distances as u32 - 1, 5, out);
        bits.put(self.written as u32 - 4, 4, out);
        for &symbol in &LENGTH_ORDER[..self.written] {
            bits.put(u32::from(self.code.lengths[symbol]), 3, out);
        }
        for &(symbol, value, count) in &self.runs {
            let (code, length) = self.code.code(usize::from(symbol));
            bits.put(code | u32::from(value) << length, length + u32::from(count), out);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::compress::inflate;

    /// Compress in pieces and read it back with the crate's other decoder.
    fn packed(data: &[u8], piece: usize) -> Vec<u8> {
        let mut deflate = Deflate::default();
        let mut out = Vec::new();
        let mut at = 0;
        while at < data.len() {
            let end = data.len().min(at + piece);
            let seen = at.min(WINDOW);
            deflate.block(&data[at - seen..end], seen, &mut out);
            at = end;
        }
        deflate.end(true, &mut out);
        assert_eq!(inflate(&out, data.len()).as_deref(), Some(data));
        out
    }

    /// Bytes that do not repeat themselves (xorshift).
    fn noise(count: usize) -> Vec<u8> {
        let mut state = 0x2545_F491_4F6C_DD1Du64;
        (0..count)
            .map(|_| {
                state ^= state << 13;
                state ^= state >> 7;
                state ^= state << 17;
                (state >> 32) as u8
            })
            .collect()
    }

    #[test]
    fn gives_back_what_went_in() {
        let xml: Vec<u8> = (0..20_000).flat_map(|i| format!("<c r=\"B{i}\" s=\"3\"><v>{}</v></c>", i * i).into_bytes()).collect();
        let mut mixed = xml[..70_000].to_vec();
        mixed.extend(noise(100_000));
        mixed.extend(&xml[..70_000]);
        for data in [&xml, &mixed, &noise(200_000), &vec![b'a'; 300_000], &b"abc".to_vec(), &Vec::new()] {
            for piece in [1 << 17, 9_999] {
                packed(data, piece);
            }
        }
        for length in 0..600 {
            packed(&xml[..length], 1 << 17);
            packed(&vec![7; length], 100);
        }
        let usual = miniz_oxide::deflate::compress_to_vec(&xml, 4).len();
        assert!(packed(&xml, 1 << 17).len() < usual, "{} {usual}", packed(&xml, 1 << 17).len());
        let random = noise(200_000);
        assert!(packed(&random, 1 << 17).len() < random.len() + 100);
    }

    #[test]
    fn reaches_every_length_and_distance() {
        for (i, range) in LENGTH_RANGES.iter().enumerate() {
            assert!(i >= usize::from(range.from) && i - usize::from(range.from) < 1 << range.extra);
        }
        assert_eq!((LENGTH_RANGES[0].symbol, LENGTH_RANGES[254].symbol, LENGTH_RANGES[255].symbol), (257, 284, 285));
        for distance in 0..WINDOW as u32 {
            let range = distance_range(distance);
            assert!(distance >= u32::from(range.from) && distance - u32::from(range.from) < 1 << range.extra);
        }
        assert_eq!((distance_range(4).symbol, distance_range(6).symbol, distance_range(32767).symbol), (4, 5, 29));
        // A copy from as far back as one can reach, and from one byte further.
        for gap in [WINDOW - 20, WINDOW - 19, WINDOW] {
            let mut data = b"the first twenty byt".to_vec();
            data.extend(noise(gap));
            data.extend(b"the first twenty byt and more");
            packed(&data, 1 << 17);
            packed(&data, 1 << 12);
        }
    }

    #[test]
    fn keeps_codes_short_enough() {
        // Counts like these make the longest codes there are.
        let mut counts = [0u32; LITERALS];
        let (mut a, mut b) = (1, 1);
        for count in counts.iter_mut().take(40) {
            *count = a;
            (a, b) = (b, a + b);
        }
        let code = Code::new(&counts, MAX_CODE);
        assert_eq!(code.lengths.iter().max(), Some(&15));
        let room: u32 = code.lengths.iter().filter(|&&l| l > 0).map(|&l| 1 << (15 - l)).sum();
        assert_eq!(room, 1 << 15);
    }
}
