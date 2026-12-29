// SPDX-License-Identifier: MIT
/**
 * Reference rewriting: adjusting a formula's references for row/column
 * insertion and deletion, copies, and worksheet renames and deletions,
 * always preserving the written `$` markers.
 */
import { type PlainRef, plainRefs } from './plain-refs';
import {
  type CellRefEx,
  columnLabel,
  isFormula,
  parseRefEx,
  parseWholeColumnEx,
  parseWholeRowEx,
  quoteSheetName,
  quoteSheetSpan,
  refLabel,
  sheetNameKey,
  type SpanEnd,
} from './refs';
import { type Token, tokenize } from './tokenizer';

// ---------------------------------------------------------------------------
// Reference rewriting (insert/delete/copy adjustments)
// ---------------------------------------------------------------------------

/**
 * Maps one cell reference to its rewritten coordinates. The input carries the
 * reference's `$` markers so mappers can hold absolute components fixed
 * (copy/paste) or ignore the markers (structural edits); the rewriter itself
 * always re-renders the original markers on the mapped output.
 */
export type RefMap = (ref: CellRefEx) => { row: number; col: number } | 'REF_ERROR';
export type RangeMap = (
  from: CellRefEx,
  to: CellRefEx,
) => { from: { row: number; col: number }; to: { row: number; col: number } } | 'REF_ERROR';
/** Map the endpoints of a whole-column or whole-row span (1-D, with `$` markers). */
export type SpanMap = (from: SpanEnd, to: SpanEnd) => { from: number; to: number } | 'REF_ERROR';

/** Where each kind of reference leads afterwards. A kind that is left out stays where it is. */
export interface RefMaps {
  mapRef?: RefMap;
  mapRange?: RangeMap;
  mapColSpan?: SpanMap;
  mapRowSpan?: SpanMap;
}

/**
 * Cross-sheet options for {@link refRewriter}. Omitting them keeps the
 * single-worksheet behavior: every reference is remapped and any worksheet
 * qualifier is preserved exactly as written.
 */
export interface SheetRewriteOptions {
  /**
   * The worksheet the formula being rewritten lives in. An unqualified
   * reference belongs to this worksheet, which is what `shouldMapCoords`
   * receives as the reference's effective worksheet.
   */
  homeSheet?: string;
  /**
   * Transform an explicit worksheet qualifier. Return a name to rewrite the
   * prefix (re-quoted as needed), `'REF_ERROR'` to turn the whole reference
   * into #REF! (the worksheet was deleted), or null to keep the prefix
   * exactly as written. For a range of worksheets (`Jan:Mar!A1`) it is asked
   * for each end, with the other one as `other`.
   */
  mapSheet?: (sheet: string, other?: string) => string | 'REF_ERROR' | null;
  /**
   * Whether the coordinate mappers apply to a reference whose effective
   * worksheet is `sheet` (null when the formula's own worksheet is unknown).
   * Structural row/column edits use this so inserting a row in one worksheet
   * never shifts references that point at a different one. Defaults to
   * remapping every reference. Where it is given, one to several worksheets
   * stays: the edit is made on one of them only.
   */
  shouldMapCoords?: (sheet: string | null) => boolean;
  /**
   * Move only what is fixed with `$`: the row, the column, or a cell with
   * both. The rest of a defined name counts from where the name is used, and
   * so leads on to the cell that is as far away as before.
   */
  onlyFixed?: 'row' | 'col' | 'both';
  /** What is put before a reference without a worksheet (`Data!`). */
  homePrefix?: string;
}

/** The parts of `maps` for references fixed with `$` along `axis` (see {@link SheetRewriteOptions.onlyFixed}). */
function fixedMaps(
  { mapRef, mapRange, mapColSpan, mapRowSpan }: RefMaps,
  axis: 'row' | 'col' | 'both',
): RefMaps {
  const isFixed = ({ absRow, absCol }: CellRefEx): boolean =>
    axis === 'row' ? absRow : axis === 'col' ? absCol : absRow && absCol;
  /** One end of a range whose other end is not fixed. */
  const moved = (end: CellRefEx): { row: number; col: number } => {
    const to = isFixed(end) && mapRef ? mapRef(end) : end;
    return to === 'REF_ERROR' ? end : to;
  };
  const span =
    (map: SpanMap | undefined): SpanMap =>
    (from, to) =>
      map && from.abs && to.abs ? map(from, to) : { from: from.index, to: to.index };
  return {
    mapRef: (ref) => (isFixed(ref) && mapRef ? mapRef(ref) : ref),
    mapRange: (from, to) =>
      isFixed(from) && isFixed(to) && mapRange ? mapRange(from, to) : { from: moved(from), to: moved(to) },
    mapColSpan: span(mapColSpan),
    mapRowSpan: span(mapRowSpan),
  };
}

/**
 * Rewrites every cell reference of a formula with the given mapping
 * functions, preserving all other text — including each reference's `$`
 * absolute markers, which are re-rendered onto the mapped coordinates, and its
 * worksheet qualifier (`Sheet1!`, `'Quarter 1'!`), which is preserved or
 * transformed through {@link SheetRewriteOptions.mapSheet}. A reference that
 * stays where it is stays as it is written. References that map
 * to 'REF_ERROR' — and references into a deleted worksheet — are replaced with
 * the literal #REF! error. Formulas that do not tokenize are returned unchanged
 * (they already display #ERROR!).
 *
 * `mapColSpan`/`mapRowSpan` handle whole-column (`A:C`) and whole-row (`1:10`)
 * ranges. A change of the rows of a worksheet goes through all of its
 * formulas, so what holds for all of them is worked out once, here.
 */
export function refRewriter(allMaps: RefMaps, sheetOpts: SheetRewriteOptions = {}): (src: string) => string {
  const { homeSheet = null, shouldMapCoords, mapSheet, onlyFixed, homePrefix } = sheetOpts;
  const maps = onlyFixed ? fixedMaps(allMaps, onlyFixed) : allMaps;
  const moves = Object.values(maps).some((map) => map !== undefined);
  const movesHome = moves && (shouldMapCoords?.(homeSheet) ?? true);
  const movesOn = (sheet: string): boolean => moves && (shouldMapCoords?.(sheet) ?? true);
  const follows = (qualifier: Qualifier | null): boolean =>
    qualifier === null
      ? movesHome
      : movesOn(qualifier.name) && (qualifier.last === undefined || !shouldMapCoords);
  const prefixOf = (name: string, last?: string): ReturnType<typeof resolvePrefix> =>
    mapSheet && resolvePrefix(mapSheet, name, last);

  /** `src` with the first `count` of `refs` where they lead now. */
  const rewritePlain = (src: string, refs: readonly PlainRef[], count: number): string => {
    let out = '';
    let copied = 0;
    for (let k = 0; k < count; k++) {
      const { sheet, start, cell, ranges } = refs[k];
      const own = (sheet === null ? movesHome : movesOn(sheet)) ? maps : STILL;
      const prefix = sheet === null ? homePrefix : prefixOf(sheet);
      const coords = ranges ? rangeCoords(refs[k], refs[k + 1], own) : cellCoords(refs[k], own);
      if (ranges) k += 1;
      const { end } = refs[k];
      if (prefix !== undefined || coords !== undefined) {
        out += src.slice(copied, start) + replaced(src, prefix, coords, start, cell, end);
        copied = end;
      }
    }
    return copied === 0 ? src : out + src.slice(copied);
  };

  return (src) => {
    if (!isFormula(src) || (!movesHome && homePrefix === undefined && !src.includes('!'))) {
      return src;
    }
    const plain = plainRefs(src);
    if (plain) {
      return rewritePlain(src, plain.refs, plain.count);
    }
    // Token offsets are relative to the text after '='.
    const body = src.slice(1);
    let tokens: Token[];
    try {
      tokens = tokenize(body);
    } catch {
      return src;
    }
    let out = '';
    let copied = 0;
    let i = 0;
    while (i < tokens.length) {
      // An optional worksheet qualifier: `Name!`, `'Quoted Name'!` or `Jan:Mar!`.
      const qualifier = readQualifier(tokens, i);
      const j = qualifier ? qualifier.next : i;
      const token = tokens[j];
      if (!token) {
        i += 1;
        continue;
      }
      if (tokens[j + 1]?.type === 'lparen') {
        i = j + 1; // a function name, never a reference
        continue;
      }
      const prefix = qualifier ? prefixOf(qualifier.name, qualifier.last) : homePrefix;
      const occurrence = matchOccurrence(tokens, j, follows(qualifier) ? maps : STILL);
      if (!occurrence) {
        // Not a reference occurrence; skip just the head token so a stray
        // qualifier cannot swallow the tokens that follow it.
        i += 1;
        continue;
      }
      const { coords, end, lastIndex } = occurrence;
      if (prefix !== undefined || coords !== undefined) {
        const start = qualifier ? qualifier.start : token.start;
        out += body.slice(copied, start) + replaced(body, prefix, coords, start, token.start, end);
        copied = end;
      }
      i = lastIndex + 1;
    }
    return copied === 0 ? src : `=${out}${body.slice(copied)}`;
  };
}

/**
 * What stands in `text` from `start` to `end` afterwards, where the worksheet
 * goes up to `cell`: see {@link resolvePrefix} and {@link Occurrence.coords}.
 */
const replaced = (
  text: string,
  prefix: string | null | undefined,
  coords: string | null | undefined,
  start: number,
  cell: number,
  end: number,
): string =>
  prefix === null || coords === null
    ? '#REF!'
    : (prefix ?? text.slice(start, cell)) + (coords ?? text.slice(cell, end));

/** The rewriter of the formulas on each worksheet, made with its name when the first one is met. */
export function bySheet(
  make: (homeSheet: string) => (src: string) => string,
): (src: string, homeSheet: string) => string {
  const made = new Map<string, (src: string) => string>();
  return (src, homeSheet) => {
    let rewrite = made.get(homeSheet);
    if (!rewrite) made.set(homeSheet, (rewrite = make(homeSheet)));
    return rewrite(src);
  };
}

/** References that stay where they are, whatever their worksheet is called afterwards. */
const STILL: RefMaps = {};

/**
 * A reference occurrence: its rewritten coordinate text (null when it becomes
 * #REF!, undefined when it stays as written), the source offset it ends at,
 * and the index of its last token.
 */
interface Occurrence {
  coords: string | null | undefined;
  end: number;
  lastIndex: number;
}

interface Qualifier {
  name: string;
  /** The other end, of a range of worksheets. */
  last?: string;
  start: number;
  /** The token after the `!`. */
  next: number;
}

/** A `Name!`, `'Quoted Name'!`, `Jan:Mar!` or `'Jan 1:Mar 1'!` qualifier starting at token `i`, if any. */
function readQualifier(tokens: Token[], i: number): Qualifier | null {
  const head = tokens[i];
  const second = tokens[i + 1]?.type;
  if (second === 'bang' && head.type === 'ident') {
    return { name: head.text, start: head.start, next: i + 2 };
  }
  if (second === 'bang' && head.type === 'sheetname') {
    const [name, last] = (head.value as string).split(':');
    return { name, last, start: head.start, next: i + 2 };
  }
  if (second !== 'colon' || head.type !== 'ident' || tokens[i + 3]?.type !== 'bang') {
    return null;
  }
  const { type, text: last } = tokens[i + 2];
  return type === 'ident' && !parseRefEx(head.text)
    ? { name: head.text, last, start: head.start, next: i + 4 }
    : null;
}

/** The rewritten `Sheet!` prefix, null for #REF!, or undefined when it stays as written. */
function resolvePrefix(
  mapSheet: NonNullable<SheetRewriteOptions['mapSheet']>,
  name: string,
  last?: string,
): string | null | undefined {
  const first = mapSheet(name, last);
  const end = last === undefined ? null : mapSheet(last, name);
  if (first === 'REF_ERROR' || end === 'REF_ERROR') {
    return null;
  }
  if (first === null && end === null) {
    return undefined;
  }
  return `${last === undefined ? quoteSheetName(first ?? name) : quoteSheetSpan(first ?? name, end ?? last)}!`;
}

/** The reference occurrence at token `j` (after any qualifier), or null. */
function matchOccurrence(tokens: Token[], j: number, maps: RefMaps): Occurrence | null {
  const token = tokens[j];
  if (token.type !== 'number' && token.type !== 'ident') {
    return null;
  }
  const ref = token.type === 'ident' ? parseRefEx(token.text) : null;
  if (ref) {
    return matchCellOrRange(tokens, j, ref, maps);
  }
  if (tokens[j + 1]?.type !== 'colon') {
    return null;
  }
  return (
    matchSpan(tokens, j, parseWholeColumnEx, columnLabel, maps.mapColSpan) ??
    matchSpan(tokens, j, parseWholeRowEx, (row) => String(row + 1), maps.mapRowSpan)
  );
}

/** `ref` or `ref ':' ref`. */
function matchCellOrRange(tokens: Token[], j: number, ref: CellRefEx, maps: RefMaps): Occurrence {
  const endToken = tokens[j + 1]?.type === 'colon' ? tokens[j + 2] : undefined;
  const endRef = endToken?.type === 'ident' ? parseRefEx(endToken.text) : null;
  if (endRef && endToken) {
    return {
      coords: rangeCoords(ref, endRef, maps, tokens[j + 1].text),
      end: endToken.end,
      lastIndex: j + 2,
    };
  }
  return { coords: cellCoords(ref, maps), end: tokens[j].end, lastIndex: j };
}

const cellCoords = (ref: CellRefEx, maps: RefMaps): Occurrence['coords'] =>
  written(
    maps.mapRef?.(ref),
    (place) => isAt(place, ref),
    (place) => labelAt(place, ref),
  );

/** `colon` is what stands between the two ends: a plain one, or one that leaves out blank rows and columns. */
const rangeCoords = (first: CellRefEx, last: CellRefEx, maps: RefMaps, colon = ':'): Occurrence['coords'] =>
  written(
    maps.mapRange?.(first, last),
    ({ from, to }) => isAt(from, first) && isAt(to, last),
    ({ from, to }) => `${labelAt(from, first)}${colon}${labelAt(to, last)}`,
  );

/** The {@link Occurrence.coords} of a reference that a mapping function takes to `mapped`. */
function written<T extends object>(
  mapped: T | 'REF_ERROR' | undefined,
  stays: (mapped: T) => boolean,
  text: (mapped: T) => string,
): Occurrence['coords'] {
  if (mapped === undefined) {
    return undefined;
  }
  return mapped === 'REF_ERROR' ? null : stays(mapped) ? undefined : text(mapped);
}

type Place = { row: number; col: number };

const isAt = (place: Place, ref: CellRefEx): boolean => place.row === ref.row && place.col === ref.col;

/** `place` written with the `$` markers of `ref`. */
const labelAt = (place: Place, ref: CellRefEx): string =>
  refLabel(place.row, place.col, ref.absRow, ref.absCol);

/**
 * A range of whole columns (`A:C`, `$A:$C`) or whole rows. An end of a range of
 * rows is a number token (`1`) or, with its `$`, an ident (`$1`).
 */
function matchSpan(
  tokens: Token[],
  j: number,
  parseEnd: (text: string) => SpanEnd | null,
  label: (index: number) => string,
  map: SpanMap | undefined,
): Occurrence | null {
  const endToken = tokens[j + 2];
  const from = parseEnd(tokens[j].text);
  const to =
    from && (endToken?.type === 'number' || endToken?.type === 'ident') ? parseEnd(endToken.text) : null;
  if (!from || !to) {
    return null;
  }
  const coords = written(
    map?.(from, to),
    (mapped) => mapped.from === from.index && mapped.to === to.index,
    (mapped) =>
      `${spanText(label(mapped.from), from.abs)}${tokens[j + 1].text}${spanText(label(mapped.to), to.abs)}`,
  );
  return { coords, end: endToken.end, lastIndex: j + 2 };
}

function spanText(label: string, abs: boolean): string {
  return `${abs ? '$' : ''}${label}`;
}

// ---------------------------------------------------------------------------
// Worksheet-scoped rewrites (rename / delete a worksheet)
// ---------------------------------------------------------------------------

/**
 * Rewrite every reference to worksheet `oldName` so it names `newName`
 * instead, re-quoting the prefix only as the new name requires. Coordinates,
 * `$` markers, and all other formula text are untouched, so a rename never
 * changes what a formula computes. Worksheet names match case-insensitively,
 * matching the uniqueness policy.
 */
export function renameSheetInFormula(src: string, oldName: string, newName: string): string {
  const target = sheetNameKey(oldName);
  return refRewriter(STILL, {
    mapSheet: (sheet) => (sheetNameKey(sheet) === target ? newName : null),
  })(src);
}

/**
 * Turn every reference to worksheet `sheetName` into the explicit #REF! error
 * (the worksheet was deleted). References to other worksheets and to the
 * formula's own worksheet are left untouched — a deleted worksheet is never
 * silently redirected to a different one. Only a range of worksheets that
 * began or ended with it now does so with the next one inside: `order` has the
 * names of the worksheets in their order, the deleted one included.
 */
export function invalidateSheetRefsInFormula(
  src: string,
  sheetName: string,
  order: readonly string[] = [],
): string {
  const target = sheetNameKey(sheetName);
  const place = (name: string): number => order.findIndex((one) => sheetNameKey(one) === sheetNameKey(name));
  return refRewriter(STILL, {
    mapSheet: (sheet, other) => {
      if (sheetNameKey(sheet) !== target) {
        return null;
      }
      const [from, to] = [place(sheet), other === undefined ? -1 : place(other)];
      return from < 0 || to < 0 || from === to ? 'REF_ERROR' : order[from + Math.sign(to - from)];
    },
  })(src);
}

/**
 * True when the formula contains at least one reference qualified with
 * `sheetName` (case-insensitively). Used to report which worksheets a delete
 * or rename will affect without rewriting anything.
 */
export function formulaReferencesSheet(src: string, sheetName: string): boolean {
  const target = sheetNameKey(sheetName);
  let found = false;
  refRewriter(STILL, {
    mapSheet: (sheet) => {
      if (sheetNameKey(sheet) === target) {
        found = true;
      }
      return null;
    },
  })(src);
  return found;
}
