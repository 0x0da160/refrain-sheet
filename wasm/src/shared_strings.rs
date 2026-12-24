// SPDX-License-Identifier: MIT
//! The text of a workbook being written, each different one kept once and
//! numbered in the order it first came (`xl/sharedStrings.xml`).

use crate::number::write_integer;
use crate::packed::Packed;
use crate::text::{escape, keeps_space};

/// Bytes of items written at a time.
const PIECE: usize = 1 << 18;

struct Item {
    hash: u64,
    /// Where its text ends in `data`; it starts where the one before ends.
    end: usize,
    /// The text is XML already: parts with looks of their own.
    rich: bool,
}

#[derive(Default)]
pub struct SharedStrings {
    items: Vec<Item>,
    data: Vec<u8>,
    /// Item numbers from 1 by hash, 0 where there is none; a power of two long and never full.
    table: Vec<u32>,
    /// How many cells use a string.
    uses: u32,
    /// Items written so far.
    written: usize,
    pub part: Packed,
}

fn hash(text: &[u8], rich: bool) -> u64 {
    const FACTOR: u64 = 0x9E37_79B9_7F4A_7C15;
    let mix = |h: u64, word: u64| {
        let h = (h ^ word).wrapping_mul(FACTOR);
        h ^ (h >> 32)
    };
    let mut words = text.chunks_exact(8);
    let mut h = mix(u64::from(rich), text.len() as u64);
    for word in &mut words {
        h = mix(h, u64::from_le_bytes(word.try_into().expect("eight bytes")));
    }
    let last = words.remainder().iter().fold(0u64, |word, &b| word << 8 | u64::from(b));
    mix(h, last)
}

impl SharedStrings {
    fn text(&self, item: usize) -> &[u8] {
        let from = if item == 0 { 0 } else { self.items[item - 1].end };
        &self.data[from..self.items[item].end]
    }

    /// The number of `text`, used once more. `rich`: it is the XML of an item's parts.
    pub fn index(&mut self, text: &[u8], rich: bool) -> u32 {
        self.uses = self.uses.wrapping_add(1);
        if self.items.len() * 2 >= self.table.len() {
            self.grow();
        }
        let hash = hash(text, rich);
        let mask = self.table.len() - 1;
        let mut at = hash as usize & mask;
        while self.table[at] != 0 {
            let item = self.table[at] - 1;
            let known = &self.items[item as usize];
            if known.hash == hash && known.rich == rich && self.text(item as usize) == text {
                return item;
            }
            at = (at + 1) & mask;
        }
        self.data.extend_from_slice(text);
        self.items.push(Item { hash, end: self.data.len(), rich });
        self.table[at] = self.items.len() as u32;
        self.table[at] - 1
    }

    fn grow(&mut self) {
        let size = (self.table.len() * 2).max(1024);
        self.table = vec![0; size];
        for (i, item) in self.items.iter().enumerate() {
            let mut at = item.hash as usize & (size - 1);
            while self.table[at] != 0 {
                at = (at + 1) & (size - 1);
            }
            self.table[at] = i as u32 + 1;
        }
    }

    pub fn is_empty(&self) -> bool {
        self.items.is_empty()
    }

    /// Write the next items to `part`; false when all of them are, and the part is finished.
    pub fn write(&mut self) -> bool {
        let mut part = std::mem::take(&mut self.part);
        let out = part.plain();
        let from = out.len();
        while self.written < self.items.len() && out.len() - from < PIECE {
            let text = self.text(self.written);
            out.extend_from_slice(b"<si>");
            if self.items[self.written].rich {
                out.extend_from_slice(text);
            } else {
                let keep = std::str::from_utf8(text).is_ok_and(keeps_space);
                out.extend_from_slice(if keep { b"<t xml:space=\"preserve\">" } else { b"<t>" });
                escape(text, true, out);
                out.extend_from_slice(b"</t>");
            }
            out.extend_from_slice(b"</si>");
            self.written += 1;
        }
        let more = self.written < self.items.len();
        if more {
            part.settle();
        } else {
            out.extend_from_slice(b"</sst>");
            part.finish();
        }
        self.part = part;
        more
    }

    /// Put the start of the part before its items. `start` is everything up
    /// to the counts of its root element.
    pub fn head(&mut self, start: &str) -> Vec<u8> {
        let mut head = start.as_bytes().to_vec();
        head.extend_from_slice(b" count=\"");
        write_integer(u64::from(self.uses), &mut head);
        head.extend_from_slice(b"\" uniqueCount=\"");
        write_integer(self.items.len() as u64, &mut head);
        head.extend_from_slice(b"\">");
        self.part.head(&head)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::compress::inflate;

    #[test]
    fn numbers_each_text_once() {
        let mut strings = SharedStrings::default();
        let names: Vec<String> = (0..5000).map(|i| format!("name {i}")).collect();
        for round in 0..2 {
            for (i, name) in names.iter().enumerate() {
                assert_eq!(strings.index(name.as_bytes(), false), i as u32, "{round}");
            }
        }
        assert_eq!(strings.index(b"name 1", true), 5000);
        assert_eq!(strings.index(b"", false), 5001);
        assert_eq!(strings.index(b"", false), 5001);
    }

    #[test]
    fn writes_the_part() {
        let mut strings = SharedStrings::default();
        for text in ["a<b", " x", "a<b"] {
            strings.index(text.as_bytes(), false);
        }
        strings.index(b"<r><t>y</t></r>", true);
        while strings.write() {}
        let mut packed = strings.head("<sst");
        packed.extend(strings.part.take());
        assert_eq!(
            String::from_utf8(inflate(&packed, 1000).unwrap()).unwrap(),
            "<sst count=\"4\" uniqueCount=\"3\"><si><t>a&lt;b</t></si>\
             <si><t xml:space=\"preserve\"> x</t></si><si><r><t>y</t></r></si></sst>"
        );
    }
}
