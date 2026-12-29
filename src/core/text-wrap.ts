// SPDX-License-Identifier: MIT
/**
 * DOM-independent visual-line counting for conditional cell-text wrapping.
 *
 * Wrapping is decided from *measured text width* — the injected `measure`
 * returns the rendered pixel width of a string under the active sheet font —
 * never from a character or byte count, and a formula cell passes its
 * *displayed result* here, not its source expression. The model mirrors the
 * CSS the grid actually applies to wrapped cells (`white-space: pre-wrap` +
 * `overflow-wrap: break-word`):
 *
 *   - explicit newlines (`\n`, `\r\n`, `\r`) always start a new visual line;
 *   - within a line, text wraps at whitespace when the next word would
 *     overflow the content box, and beside any character of Chinese, Japanese
 *     or Korean text but where its punctuation may not start or end a line;
 *   - a single word wider than the content box breaks within the word so it
 *     never overflows.
 *
 * The result is capped at `maxLines` so a pathological value cannot grow a row
 * without bound.
 */

export interface WrapMeasure {
  (text: string): number;
  /** True only for text that is certainly no wider than `width`, which takes far less time to say than how wide it is. */
  surelyFits?: (text: string, width: number) => boolean;
  /** A width that `text` is certainly no wider than, just as fast; Infinity where that is not known. */
  widest?: (text: string) => number;
}
/** The same for `text` that starts at `at`; -1 for a space that may be anywhere. */
export type PlacedMeasure = (text: string, at: number) => number;

/** Characters that never start a line: they stay with what stands before them. */
const CLOSING = new Set(
  '、。，．・：；？！゛゜ヽヾゝゞ々〻ー’”）〕］｝〉》」』】〙〗〟｠％‰℃°′″ぁぃぅぇぉっゃゅょゎゕゖァィゥェォッャュョヮヵヶ｡｣､･ｧｨｩｪｫｬｭｮｯｰﾞﾟ',
);
/** Those that never end one. */
const OPENING = new Set('‘“（〔［｛〈《「『【〘〖〝｟＄￥￡');

/** Whether a line may break beside a character without a space: one of Chinese, Japanese or Korean text. */
const isWide = (code: number): boolean =>
  (code >= 0x2e80 && code <= 0xd7af) ||
  (code >= 0xf900 && code <= 0xfaff) ||
  (code >= 0xfe30 && code <= 0xfe4f) ||
  (code >= 0xff00 && code <= 0xffef) ||
  (code >= 0x20000 && code <= 0x3ffff);

const isLetter = (code: number): boolean => (code | 0x20) >= 0x61 && (code | 0x20) <= 0x7a;

/** Whether a line may break between two characters neither of which is a space. */
function breaksBetween(before: string, after: string): boolean {
  if (before === '-') {
    return isLetter(after.charCodeAt(0));
  }
  return (
    (isWide(before.codePointAt(0)!) || isWide(after.codePointAt(0)!)) &&
    !CLOSING.has(after) &&
    !OPENING.has(before)
  );
}

/** Where what a line does not break inside of ends that starts at `from`: at a space, or where a line may break. */
function unitEnd(segment: string, from: number): number {
  let before = '';
  for (let at = from; at < segment.length;) {
    const ch = String.fromCodePoint(segment.codePointAt(at)!);
    if (ch === ' ' || (before !== '' && breaksBetween(before, ch))) {
      return at;
    }
    before = ch;
    at += ch.length;
  }
  return segment.length;
}

/**
 * Walks one segment (no explicit newline) line by line, giving `take` the
 * start and the end of each; it says when there are enough.
 */
function breakLines(
  segment: string,
  measure: PlacedMeasure,
  contentWidth: number,
  take: (start: number, end: number) => boolean,
): void {
  const spaceWidth = measure(' ', -1);
  let start = 0; // of the line
  let end = 0; // of the last unit on it, its spaces left out
  let used = 0; // the width up to there
  let gap = 0; // the width of the spaces after it
  for (let at = 0; at < segment.length;) {
    const until = unitEnd(segment, at);
    const unit = segment.slice(at, until);
    const width = unit === '' ? 0 : measure(unit, at);
    if (used > 0 && used + gap + width > contentWidth) {
      if (!take(start, end)) return;
      start = at;
      used = 0;
      gap = 0;
    }
    if (width <= contentWidth) {
      used += gap + width;
    } else {
      // A long unbroken word: broken character by character (overflow-wrap).
      let from = at;
      let chunk = 0;
      for (const ch of unit) {
        const chWidth = measure(ch, from);
        if (chunk > 0 && chunk + chWidth > contentWidth) {
          if (!take(start, from)) return;
          start = from;
          chunk = 0;
        }
        chunk += chWidth;
        from += ch.length;
      }
      used = chunk;
    }
    end = until;
    at = until;
    while (segment[at] === ' ') at += 1;
    gap = (at - until) * spaceWidth;
  }
  take(start, end);
}

/** Visual lines that one segment (no explicit newline) occupies. */
function segmentLines(segment: string, measure: WrapMeasure, contentWidth: number, maxLines: number): number {
  // A blank segment (e.g. between two newlines) still occupies one line, and a
  // segment that already fits never wraps — the fast path for typical cells.
  if (segment === '' || measure(segment) <= contentWidth) {
    return 1;
  }
  if (maxLines === 2 && !segment.endsWith(' ')) {
    return 2; // where it breaks makes no difference
  }
  let lines = 0;
  breakLines(segment, measure, contentWidth, () => ++lines < maxLines);
  return lines;
}

/**
 * Number of visual lines the displayed value occupies inside a content box of
 * `contentWidth` pixels. Returns 1 when the box is too narrow to wrap into or
 * wrapping is disabled (`maxLines <= 1`), so callers get single-line behavior
 * as the safe default.
 */
export function countVisualLines(
  value: string,
  measure: WrapMeasure,
  contentWidth: number,
  maxLines: number,
): number {
  if (contentWidth <= 0 || maxLines <= 1 || measure.surelyFits?.(value, contentWidth)) {
    return 1;
  }
  let total = 0;
  for (const segment of value.split(/\r\n|\r|\n/)) {
    total += segmentLines(segment, measure, contentWidth, maxLines);
    if (total >= maxLines) {
      return maxLines;
    }
  }
  return Math.max(1, Math.min(maxLines, total));
}

/**
 * Where the wrapped lines of `value` start and end, at most `maxLines`, by the
 * rules of {@link wrapVisualLines}. `measure` gets a place in all of `value`,
 * for text whose parts are of different sizes.
 */
export function wrapRanges(
  value: string,
  measure: PlacedMeasure,
  contentWidth: number,
  maxLines: number,
): Array<[start: number, end: number]> {
  const lines: Array<[number, number]> = [];
  let base = 0;
  for (const segment of value.split('\n')) {
    if (lines.length >= maxLines) {
      break;
    }
    const start = base;
    const own: PlacedMeasure = (text, at) => measure(text, at < 0 ? at : start + at);
    if (segment === '' || own(segment, 0) <= contentWidth) {
      lines.push([start, start + segment.length]);
    } else {
      breakLines(segment, own, contentWidth, (from, to) => {
        lines.push([start + from, start + to]);
        return lines.length < maxLines;
      });
    }
    base += segment.length + 1;
  }
  return lines;
}

/** One segment's (no explicit newline) actual wrapped line strings — the same walk as `segmentLines`. */
function segmentToLines(
  segment: string,
  measure: WrapMeasure,
  contentWidth: number,
  maxLines: number,
): string[] {
  if (segment === '' || measure(segment) <= contentWidth) {
    return [segment];
  }
  const lines: string[] = [];
  breakLines(segment, measure, contentWidth, (start, end) => {
    lines.push(segment.slice(start, end));
    return lines.length < maxLines;
  });
  return lines;
}

/**
 * The actual wrapped line strings for `value` inside a content box of
 * `contentWidth` pixels, using the same wrapping rules as
 * {@link countVisualLines} (so `wrapVisualLines(...).length` never exceeds
 * `countVisualLines(...)`). Used where the rendered text itself is needed
 * (e.g. painting a screen-accurate screenshot to a canvas) rather than just a
 * line count.
 */
export function wrapVisualLines(
  value: string,
  measure: WrapMeasure,
  contentWidth: number,
  maxLines: number,
): string[] {
  if (contentWidth <= 0 || maxLines <= 1) {
    return [value];
  }
  const lines: string[] = [];
  for (const segment of value.split(/\r\n|\r|\n/)) {
    if (lines.length >= maxLines) {
      break;
    }
    lines.push(...segmentToLines(segment, measure, contentWidth, maxLines - lines.length));
  }
  return lines.length > 0 ? lines.slice(0, maxLines) : [''];
}

/**
 * Visual lines `value` takes from its own line breaks alone, capped at
 * `maxLines`: long text never adds lines. This is the line count of a cell
 * whose text does not wrap (Wrap Long Cell Text off) while it is being edited.
 */
export function countExplicitLines(value: string, maxLines: number): number {
  if (maxLines <= 1) {
    return 1;
  }
  // `split` with a limit stops early, so a huge value costs only `maxLines`
  // pieces of work.
  return Math.max(1, value.split(/\r\n|\r|\n/, maxLines).length);
}

/**
 * Pixel height for a row occupying `lines` visual lines. A single line keeps
 * the exact single-line row height (`base`) so unwrapped rows are pixel-for-
 * pixel identical to a uniform grid; multi-line rows are the vertical chrome
 * (padding + borders) plus `lines` line boxes.
 */
export function rowHeightForLines(
  lines: number,
  base: number,
  lineHeight: number,
  verticalChrome: number,
): number {
  if (lines <= 1) {
    return base;
  }
  return Math.ceil(verticalChrome + lines * lineHeight);
}
