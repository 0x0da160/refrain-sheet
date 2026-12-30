// SPDX-License-Identifier: MIT
/**
 * Data > Check Characters…: the characters in a CSV file that may not
 * survive being saved in an encoding or read by the system it is going to.
 * Read-only: it never changes the document.
 *
 * Four kinds, each character counted under the first that fits:
 *
 * - `invisible`: characters that show as nothing or as a plain space, such
 *   as a zero-width space, a byte order mark in the middle of a value, a
 *   control character, or a no-break space. They make two equal-looking
 *   values differ.
 * - `unrepresentable`: characters the chosen encoding cannot hold, by the
 *   same round-trip test a save uses (`findUnrepresentableChars`). A cell
 *   left as it was is written back byte for byte when the file is saved in
 *   its own encoding, so only edited cells count then; saving in another
 *   encoding rewrites every cell, so every cell counts.
 * - `vendor`: characters that Shift_JIS / CP932 holds only in its vendor
 *   extensions (NEC special characters such as ① and ㈱, the NEC-selected
 *   and IBM extensions such as 髙) or its user-defined area, and any
 *   private-use character. Many systems that take Shift_JIS reject them.
 * - `halfwidthKana`: half-width katakana (U+FF61–U+FF9F).
 *
 * U+FFFD, which stands for bytes that could not be read, is never counted:
 * the file's own problems list reports those, and an unedited cell keeps
 * its original bytes.
 */
import { decodeBytes, encodeText, type EncodingId } from './encoding';

export type CharIssueKind = 'invisible' | 'unrepresentable' | 'vendor' | 'halfwidthKana';

/** Every kind, in the order a character is classed and a cell lists them. */
export const CHAR_ISSUE_KINDS: readonly CharIssueKind[] = [
  'invisible',
  'unrepresentable',
  'vendor',
  'halfwidthKana',
];

/** The most cells a check lists for any set of kinds; the counts cover every cell. */
export const MAX_CHAR_ISSUE_CELLS = 1000;

/** What a check reads: a CSV document (`LosslessDocument`) or a stand-in. */
export interface CharCheckSource {
  readonly encoding: EncodingId;
  readonly rowCount: number;
  fieldCount(row: number): number;
  getValue(row: number, col: number): string;
  isEdited(row: number, col: number): boolean;
}

/** One kind's characters in one cell. */
export interface CharIssueGroup {
  kind: CharIssueKind;
  /** The distinct characters, in the order they first appear. */
  chars: string[];
}

/** A cell with at least one character of a kind. */
export interface CharIssueCell {
  row: number;
  col: number;
  /** One group per kind found, in {@link CHAR_ISSUE_KINDS} order. */
  groups: CharIssueGroup[];
}

/** The cells to list for some kinds, and how many cells there are in all. */
export interface CharIssueSelection {
  cells: CharIssueCell[];
  /** Every cell with a character of the chosen kinds, listed or not. */
  count: number;
  truncated: boolean;
}

const BIT: Record<CharIssueKind, number> = {
  invisible: 1,
  unrepresentable: 2,
  vendor: 4,
  halfwidthKana: 8,
};

const REPLACEMENT_CHARACTER = 0xfffd;

/** Characters that show as nothing or as a plain space (TAB, LF and CR are a cell's own). */
export function isInvisible(cp: number): boolean {
  if (cp < 0x20) {
    return cp !== 0x09 && cp !== 0x0a && cp !== 0x0d;
  }
  return (
    (cp >= 0x7f && cp <= 0xa0) || // DEL, C1 controls, no-break space
    cp === 0xad || // soft hyphen
    cp === 0x034f || // combining grapheme joiner
    cp === 0x061c || // Arabic letter mark
    cp === 0x180e || // Mongolian vowel separator
    (cp >= 0x200b && cp <= 0x200f) || // zero-width space, joiners, direction marks
    (cp >= 0x2028 && cp <= 0x202f) || // line/paragraph separators, embeddings, narrow no-break space
    (cp >= 0x2060 && cp <= 0x2064) || // word joiner, invisible operators
    (cp >= 0x2066 && cp <= 0x206f) || // isolates, deprecated format characters
    cp === 0xfeff || // zero-width no-break space (a byte order mark inside a value)
    (cp >= 0xfff9 && cp <= 0xfffb) // interlinear annotation
  );
}

function isPrivateUse(cp: number): boolean {
  return (cp >= 0xe000 && cp <= 0xf8ff) || cp >= 0xf0000;
}

/**
 * Lead bytes of the Shift_JIS / CP932 vendor extensions: NEC special
 * characters (row 13, 0x87), the NEC-selected IBM extensions (0xED–0xEE),
 * the user-defined area (0xF0–0xF9) and the IBM extensions (0xFA–0xFC).
 */
function isVendorLeadByte(byte: number): boolean {
  return byte === 0x87 || byte === 0xed || byte === 0xee || (byte >= 0xf0 && byte <= 0xfc);
}

/** True when `value` holds only printable ASCII, TAB, LF and CR: nothing to class. */
function isPlainAscii(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code >= 0x7f || (code < 0x20 && code !== 0x09 && code !== 0x0a && code !== 0x0d)) {
      return false;
    }
  }
  return true;
}

/**
 * Classes characters for one target encoding, remembering each one, so a
 * file with a million cells costs one round trip per distinct character.
 */
class CharClassifier {
  private readonly bits = new Map<number, number>();

  constructor(private readonly target: EncodingId) {}

  /** Every kind `ch` (one code point) belongs to, as bits; 0 for none. */
  bitsOf(ch: string, cp: number): number {
    if (cp < 0x80) {
      return isInvisible(cp) ? BIT.invisible : 0;
    }
    let bits = this.bits.get(cp);
    if (bits === undefined) {
      bits = this.classify(ch, cp);
      this.bits.set(cp, bits);
    }
    return bits;
  }

  private classify(ch: string, cp: number): number {
    if (cp === REPLACEMENT_CHARACTER) {
      return 0;
    }
    let bits = 0;
    if (isInvisible(cp)) {
      bits |= BIT.invisible;
    }
    if (cp >= 0xff61 && cp <= 0xff9f) {
      bits |= BIT.halfwidthKana;
    }
    if (this.target !== 'utf-8' && decodeBytes(encodeText(ch, this.target), this.target) !== ch) {
      bits |= BIT.unrepresentable;
    }
    if (isPrivateUse(cp)) {
      bits |= BIT.vendor;
    } else {
      const sjis = encodeText(ch, 'shift_jis');
      if (sjis.length === 2 && isVendorLeadByte(sjis[0]) && decodeBytes(sjis, 'shift_jis') === ch) {
        bits |= BIT.vendor;
      }
    }
    return bits;
  }
}

/**
 * Every kind of character a value holds, for a check sheet's `refuse`
 * (`src/core/csv/check.ts`). Unlike a check, which lists each character
 * under the first kind it fits, a character counts here for every kind it
 * fits, so refusing only the characters an encoding cannot hold still finds
 * an invisible one that encoding cannot hold either.
 */
export class CharKindFinder {
  private readonly classifier: CharClassifier;

  constructor(readonly target: EncodingId) {
    this.classifier = new CharClassifier(target);
  }

  /**
   * The characters of `value` of each of `kinds`, as groups in
   * {@link CHAR_ISSUE_KINDS} order with their distinct characters; none
   * when the value has none. `keepsBytes` leaves out `unrepresentable`, for
   * a cell that a save writes back byte for byte.
   */
  find(value: string, kinds: readonly CharIssueKind[], keepsBytes: boolean): CharIssueGroup[] {
    const mask = maskOf(kinds) & (keepsBytes ? ~BIT.unrepresentable : ~0);
    if (mask === 0 || isPlainAscii(value)) {
      return [];
    }
    const found = new Map<CharIssueKind, string[]>();
    for (const ch of value) {
      const bits = this.classifier.bitsOf(ch, ch.codePointAt(0)!) & mask;
      if (bits === 0) {
        continue;
      }
      for (const kind of CHAR_ISSUE_KINDS) {
        if (bits & BIT[kind]) {
          const chars = found.get(kind);
          if (!chars) {
            found.set(kind, [ch]);
          } else if (!chars.includes(ch)) {
            chars.push(ch);
          }
        }
      }
    }
    return CHAR_ISSUE_KINDS.filter((kind) => found.has(kind)).map((kind) => ({
      kind,
      chars: found.get(kind)!,
    }));
  }
}

/** The kind a character is listed under: the first of `bits` in {@link CHAR_ISSUE_KINDS} order. */
function kindOf(bits: number): CharIssueKind | null {
  for (const kind of CHAR_ISSUE_KINDS) {
    if (bits & BIT[kind]) {
      return kind;
    }
  }
  return null;
}

/** The kinds as bits. */
function maskOf(kinds: Iterable<CharIssueKind>): number {
  let mask = 0;
  for (const kind of kinds) {
    mask |= BIT[kind];
  }
  return mask;
}

/**
 * The finished check of one document for one target encoding. Per kind it
 * keeps the first {@link MAX_CHAR_ISSUE_CELLS} cells (row by row), which is
 * enough to list the first cells of any set of kinds exactly; and it counts
 * every cell by the set of kinds it has, so any set's total is exact too.
 */
export class CharCheckResult {
  constructor(
    readonly target: EncodingId,
    private readonly perKind: ReadonlyMap<CharIssueKind, readonly CharIssueCell[]>,
    private readonly cellsByMask: Uint32Array,
  ) {}

  /** Cells with at least one character of `kind`. */
  count(kind: CharIssueKind): number {
    return this.countOf(BIT[kind]);
  }

  /**
   * The cells with a character of any of `kinds`, in row then column order,
   * at most {@link MAX_CHAR_ISSUE_CELLS}; each keeps only those kinds' groups.
   */
  select(kinds: Iterable<CharIssueKind>): CharIssueSelection {
    const mask = maskOf(kinds);
    const picked = new Set<CharIssueCell>();
    for (const kind of CHAR_ISSUE_KINDS) {
      if (mask & BIT[kind]) {
        for (const cell of this.perKind.get(kind) ?? []) {
          picked.add(cell);
        }
      }
    }
    const cells = [...picked]
      .sort((a, b) => a.row - b.row || a.col - b.col)
      .slice(0, MAX_CHAR_ISSUE_CELLS)
      .map((cell) => ({ ...cell, groups: cell.groups.filter((group) => mask & BIT[group.kind]) }));
    const count = this.countOf(mask);
    return { cells, count, truncated: count > cells.length };
  }

  private countOf(mask: number): number {
    let count = 0;
    for (let cellMask = 1; cellMask < this.cellsByMask.length; cellMask++) {
      if (cellMask & mask) {
        count += this.cellsByMask[cellMask];
      }
    }
    return count;
  }
}

/**
 * A check in progress, a row at a time, so a long scan can yield to the
 * browser between slices (`forEachIndexSliced`). Read-only: the document
 * must not change while it runs, or the result describes no one state.
 */
export class CharCheckScan {
  private readonly classifier: CharClassifier;
  private readonly rewritesAll: boolean;
  private readonly perKind = new Map<CharIssueKind, CharIssueCell[]>(
    CHAR_ISSUE_KINDS.map((kind) => [kind, []]),
  );
  private readonly cellsByMask = new Uint32Array(1 << CHAR_ISSUE_KINDS.length);

  constructor(
    private readonly source: CharCheckSource,
    readonly target: EncodingId,
  ) {
    this.classifier = new CharClassifier(target);
    this.rewritesAll = target !== source.encoding;
  }

  scanRow(row: number): void {
    const fields = this.source.fieldCount(row);
    for (let col = 0; col < fields; col++) {
      const value = this.source.getValue(row, col);
      if (isPlainAscii(value)) {
        continue;
      }
      // Saved in its own encoding, an unedited cell keeps its original bytes.
      const ignore = this.rewritesAll || this.source.isEdited(row, col) ? 0 : BIT.unrepresentable;
      const groups = this.groupsIn(value, ignore);
      if (groups.length === 0) {
        continue;
      }
      const cell: CharIssueCell = { row, col, groups };
      this.cellsByMask[maskOf(groups.map((group) => group.kind))] += 1;
      for (const group of groups) {
        const listed = this.perKind.get(group.kind)!;
        if (listed.length < MAX_CHAR_ISSUE_CELLS) {
          listed.push(cell);
        }
      }
    }
  }

  result(): CharCheckResult {
    return new CharCheckResult(this.target, this.perKind, this.cellsByMask);
  }

  private groupsIn(value: string, ignore: number): CharIssueGroup[] {
    const found = new Map<CharIssueKind, string[]>();
    for (const ch of value) {
      const kind = kindOf(this.classifier.bitsOf(ch, ch.codePointAt(0)!) & ~ignore);
      if (kind === null) {
        continue;
      }
      const chars = found.get(kind);
      if (!chars) {
        found.set(kind, [ch]);
      } else if (!chars.includes(ch)) {
        chars.push(ch);
      }
    }
    return CHAR_ISSUE_KINDS.filter((kind) => found.has(kind)).map((kind) => ({
      kind,
      chars: found.get(kind)!,
    }));
  }
}

/** Check every cell of `source` at once (a small file, or a test). */
export function checkCharacters(source: CharCheckSource, target: EncodingId): CharCheckResult {
  const scan = new CharCheckScan(source, target);
  for (let row = 0; row < source.rowCount; row++) {
    scan.scanRow(row);
  }
  return scan.result();
}
