// SPDX-License-Identifier: MIT
/**
 * A search that reads every row, a part at a time.
 *
 * `SearchRun` neither waits nor looks at a clock. Its caller has it `read` for
 * as long as `more()` says so, and again later, so the page stays free in
 * between (`src/ui/find/search.ts`). Until the last row is read, a count is
 * only the count so far and "no match" is not known, so `result()` gives such
 * numbers another name (`partial`) than final ones.
 *
 * A move to the next match asks `find` for it. When rows on the way there were
 * not read yet, `find` answers with those, and the caller has them read before
 * any others: a match near the selection is gone to at once, however long the
 * whole file takes.
 *
 * However many matches there are, few are held in memory. The rows are split
 * into spans, one for each read. A span with few matches keeps them. One with
 * many keeps only their number, and is read again when they are needed.
 */
import { PatternTooSlow } from './pattern';
import { countMatchesInValue, matchesInValue, type CompiledQuery, type ValueMatch } from './search';

/** A worksheet as it is searched, or a CSV file, which is one. */
export interface SearchedSheet {
  /** The worksheet's stable id, never its place or its name; '' for a CSV file. */
  readonly id: string;
  readonly name: string;
  readonly rowCount: number;
  fieldCount(row: number): number;
  getValue(row: number, col: number): string;
  /** It holds one text in one cell: a move goes from occurrence to occurrence, not from cell to cell. */
  readonly oneText?: boolean;
  /** That text is what a Markdown worksheet's formatted view shows, not its Markdown. */
  readonly shown?: boolean;
}

/** Where Next and Previous stop: a cell with a match, or one occurrence in a worksheet that holds one text. */
export interface Stop {
  readonly sheet: SearchedSheet;
  readonly row: number;
  readonly col: number;
  /** The occurrences in the cell; only the one stopped at, in a worksheet that holds one text. */
  readonly ranges: readonly ValueMatch[];
}

/** Where a move starts from. */
export interface Place {
  readonly sheetId: string;
  readonly row: number;
  readonly col: number;
  /** What is selected in the text, in a worksheet that holds one. */
  readonly range?: { readonly start: number; readonly end: number };
  /** A match shown before is still selected, so the move goes past it; otherwise it may stay where it is. */
  readonly past: boolean;
}

/** A match a move leads to. */
export interface Nearest {
  readonly kind: 'stop';
  readonly stop: Stop;
  /** The move went past the end of the document (or its start) and round to the other one. */
  readonly wrapped: boolean;
}

/** Rows not read yet that a move leads through: read them (`SearchRun.read`), then ask again. */
export interface Gap {
  readonly kind: 'gap';
  readonly span: Span;
  readonly row: number;
  readonly direction: Direction;
}

export type Direction = 1 | -1;

export interface SearchCount {
  /** Every occurrence, also when a cell holds several. */
  readonly matches: number;
  readonly cells: number;
  readonly sheets: number;
  /** What Next and Previous step through: see {@link Stop}. */
  readonly stops: number;
}

/** What reading something large gave: `value` is there only once all of it was read. */
export type Scan<T> =
  | { readonly complete: true; readonly value: T; readonly rows: number }
  | {
      readonly complete: false;
      readonly partial: T;
      readonly rowsRead: number;
      readonly rows: number;
      readonly why: 'reading' | 'cancelled' | 'pattern-too-slow';
    };

/** Rows of one worksheet that follow each other, and what was found in them. */
interface Span {
  readonly sheet: number;
  readonly first: number;
  /** The row after the last. */
  readonly end: number;
  /** Only the cells before this column were read: the one there took too long. */
  readonly cols?: number;
  /** Null while the rows are not read. */
  readonly found: Tally | null;
}

interface Tally {
  cells: number;
  matches: number;
  stops: number;
  /** The stops in order, or null when there are too many to keep. */
  kept: Stop[] | null;
}

/** A row being read. A read can end in the middle of one, since a cell can take long to search. */
interface OpenRow {
  readonly sheet: number;
  row: number;
  col: number;
  found: Tally;
}

/** The most matches a span keeps, once the run holds `FEW_HELD`. */
const MOST_KEPT = 100;
/** The most it keeps before that, so that the first ones, which Find All lists, are at hand. */
const MOST_KEPT_AT_FIRST = 1000;
const FEW_HELD = 10_000;
/** How many spans read a second time are remembered: those a move and the marks on the screen need. */
const MOST_RECENT = 4;
/** Cells between two looks at the time, since a look can take longer than a cell. */
const CELLS_PER_LOOK = 256;
/** A longer cell takes time worth measuring, whatever is looked for, so the time is looked at right after it. */
const QUICK_LENGTH = 4096;

export class SearchRun {
  /** Every row of every worksheet, in order. */
  private readonly spans: Span[];
  private readonly recent = new Map<Span, readonly Stop[]>();
  /** The length up to which a cell is over in no time: with a pattern, often less than `QUICK_LENGTH`. */
  private readonly quickLength: number;
  private cellsSinceLook = 0;
  /** How many matches the spans keep between them, and how many the one being read may keep. */
  private held = 0;
  private mostKept = MOST_KEPT_AT_FIRST;
  private open: OpenRow | null = null;
  /** A cell took too long to search. The search ends there, since the next one may take as long. */
  private tooSlow = false;

  constructor(
    private readonly sheets: readonly SearchedSheet[],
    private readonly query: Extract<CompiledQuery, { ok: true }>,
  ) {
    this.spans = sheets.flatMap((sheet, index) =>
      sheet.rowCount > 0 ? [{ sheet: index, first: 0, end: sheet.rowCount, found: null }] : [],
    );
    this.quickLength =
      query.kind === 'regex' ? Math.min(query.pattern.quickLength, QUICK_LENGTH) : QUICK_LENGTH;
  }

  /** Nothing is left to read, or nothing more will be. */
  get ended(): boolean {
    return this.tooSlow || this.spans.every((span) => span.found !== null);
  }

  result(): Scan<SearchCount> {
    let rows = 0;
    let rowsRead = 0;
    const count = { matches: 0, cells: 0, sheets: 0, stops: 0 };
    let sheet = -1;
    for (const span of this.spans) {
      rows += span.end - span.first;
      if (!span.found) {
        continue;
      }
      rowsRead += span.cols === undefined ? span.end - span.first : 0;
      count.matches += span.found.matches;
      count.cells += span.found.cells;
      count.stops += span.found.stops;
      if (span.found.cells > 0 && span.sheet !== sheet) {
        sheet = span.sheet;
        count.sheets += 1;
      }
    }
    if (this.ended && !this.tooSlow) {
      return { complete: true, value: count, rows };
    }
    const why = this.tooSlow ? 'pattern-too-slow' : 'reading';
    return { complete: false, partial: count, rowsRead, rows, why };
  }

  // ----- Reading -----

  /**
   * Read on for as long as `more()` says so: from `gap` in its direction, or
   * else down from the first row not read. At least one cell is read.
   */
  read(more: () => boolean, gap: Gap | null = this.firstGap()): void {
    if (!gap || this.tooSlow) {
      return;
    }
    const { span, direction } = gap;
    const sheet = this.sheets[span.sheet];
    const last = direction === 1 ? span.end - 1 : span.first;
    this.mostKept = this.held < FEW_HELD ? MOST_KEPT_AT_FIRST : MOST_KEPT;
    const total = emptyTally(true);
    const at: OpenRow =
      this.open?.sheet === span.sheet && this.open.row === gap.row
        ? this.open
        : { sheet: span.sheet, row: gap.row, col: 0, found: emptyTally(true) };
    let rows = 0;
    let midRow: boolean;
    for (;;) {
      midRow = !this.readRow(sheet, at, more);
      if (midRow) {
        break;
      }
      rows += 1;
      if (at.found.cells > 0) {
        addRow(total, at.found, direction, this.mostKept);
        at.found = emptyTally(total.kept !== null);
      }
      if (at.row === last) {
        break;
      }
      at.row += direction;
      at.col = 0;
      if (!this.goOn(more)) {
        break;
      }
    }
    this.open = midRow && !this.tooSlow ? at : null;
    if (rows > 0) {
      const first = direction === 1 ? gap.row : gap.row - rows + 1;
      this.settle(span, { sheet: span.sheet, first, end: first + rows, found: total });
    }
    if (this.tooSlow) {
      const rest = this.spans.find((each) => holds(each, at.sheet, at.row))!;
      this.settle(rest, { sheet: at.sheet, first: at.row, end: at.row + 1, cols: at.col, found: at.found });
    }
  }

  /** Read a row from where it was left: false when it was left again before its end. */
  private readRow(sheet: SearchedSheet, at: OpenRow, more: () => boolean): boolean {
    const cols = sheet.fieldCount(at.row);
    while (at.col < cols) {
      try {
        this.addCell(sheet, at);
      } catch (err) {
        if (!(err instanceof PatternTooSlow)) {
          throw err;
        }
        this.tooSlow = true;
        return false;
      }
      at.col += 1;
      if (at.col < cols && !this.goOn(more)) {
        return false;
      }
    }
    return true;
  }

  private addCell(sheet: SearchedSheet, { row, col, found }: OpenRow): void {
    const value = sheet.getValue(row, col);
    if (value.length > this.quickLength) {
      this.cellsSinceLook = CELLS_PER_LOOK;
    }
    // A pattern finds its matches to count them. A text is counted sooner than its matches are listed.
    const listed = found.kept && this.query.kind === 'regex' ? matchesInValue(value, this.query) : null;
    const count = listed ? listed.length : countMatchesInValue(value, this.query);
    if (count === 0) {
      return;
    }
    found.cells += 1;
    found.matches += count;
    found.stops += sheet.oneText ? count : 1;
    if (found.matches > this.mostKept) {
      found.kept = null;
    }
    found.kept?.push(...stopsAt(sheet, row, col, listed ?? matchesInValue(value, this.query)));
  }

  private goOn(more: () => boolean): boolean {
    this.cellsSinceLook += 1;
    if (this.cellsSinceLook < CELLS_PER_LOOK) {
      return true;
    }
    this.cellsSinceLook = 0;
    return more();
  }

  private firstGap(): Gap | null {
    const span = this.spans.find((each) => each.found === null);
    return span ? { kind: 'gap', span, row: span.first, direction: 1 } : null;
  }

  /** Put `read` where it was read from; what is left of `span` on either side of it stays unread. */
  private settle(span: Span, read: Span): void {
    const parts = [read];
    if (span.first < read.first) {
      parts.unshift({ ...span, end: read.first });
    }
    if (read.end < span.end) {
      parts.push({ ...span, first: read.end });
    }
    this.spans.splice(this.spans.indexOf(span), 1, ...parts);
    this.held += read.found?.kept?.length ?? 0;
  }

  // ----- The matches -----

  /**
   * The nearest stop from `from` on, going round at either end of the document;
   * the rows to read first when some on the way were not; null when there is none.
   */
  find(from: Place, direction: Direction): Nearest | Gap | null {
    const { spans } = this;
    const sheet = Math.max(
      0,
      this.sheets.findIndex((each) => each.id === from.sheetId),
    );
    // The first span that reaches past the place: spans.length or -1 when none does.
    const start =
      direction === 1
        ? firstIndex(spans, (span) => span.sheet > sheet || (span.sheet === sheet && span.end > from.row))
        : firstIndex(spans, (span) => span.sheet > sheet || (span.sheet === sheet && span.first > from.row)) -
          1;
    // Once round, and the first span a second time for what lies behind the place in it.
    for (let step = 0; step <= spans.length && spans.length > 0; step++) {
      const at = start + step * direction;
      const wrapped = at < 0 || at >= spans.length;
      const span = spans[(at + 2 * spans.length) % spans.length];
      const here = step === 0 && !wrapped && span.sheet === sheet;
      if (!span.found) {
        if (this.tooSlow) {
          continue;
        }
        const edge = direction === 1 ? span.first : span.end - 1;
        const row = here ? Math.min(Math.max(from.row, span.first), span.end - 1) : edge;
        return { kind: 'gap', span, row, direction };
      }
      let stops = this.stopsOf(span);
      if (here) {
        stops = stops.filter((stop) => isBeyond(stop, from, direction));
      }
      if (stops.length > 0) {
        return { kind: 'stop', stop: stops[direction === 1 ? 0 : stops.length - 1], wrapped };
      }
    }
    return null;
  }

  /** The place of a stop among those found so far, from 0; -1 when it is none of them. */
  indexOf(stop: Stop): number {
    let before = 0;
    for (const span of this.spans) {
      if (this.sheets[span.sheet].id === stop.sheet.id && span.first <= stop.row && stop.row < span.end) {
        const at = this.stopsOf(span).findIndex((each) => sameStop(each, stop));
        return at < 0 ? -1 : before + at;
      }
      before += span.found?.stops ?? 0;
    }
    return -1;
  }

  /**
   * The first stops, at most `limit`: up to the first row not read yet, so that
   * what is listed only grows, or with `beyond` also those found after it.
   */
  first(limit: number, beyond: boolean): Stop[] {
    const list: Stop[] = [];
    for (const span of this.spans) {
      if (list.length === limit || (!span.found && !beyond)) {
        break;
      }
      if (span.found && span.found.stops > 0) {
        list.push(...this.stopsOf(span).slice(0, limit - list.length));
      }
    }
    return list;
  }

  /** The occurrences found in a worksheet that holds one text, in order; null while it is not read. */
  occurrencesIn(sheetId: string): readonly Stop[] | null {
    const span = this.spans.find((each) => this.sheets[each.sheet].id === sheetId);
    return span?.found ? this.stopsOf(span) : null;
  }

  /** A stop of this run or of an earlier one as it is now; null when it is not there any more. */
  again(stop: Stop): Stop | null {
    const sheet = this.sheets.find((each) => each.id === stop.sheet.id);
    if (!sheet || stop.row >= sheet.rowCount || stop.col >= sheet.fieldCount(stop.row)) {
      return null;
    }
    const stops: Stop[] = [];
    this.addStops(stops, sheet, stop.row, stop.col, stop.col + 1);
    return stops.find((each) => sameStop(each, stop)) ?? null;
  }

  /** The occurrences found in a cell; null while its row is not read. */
  rangesAt(sheetId: string, row: number, col: number): readonly ValueMatch[] | null {
    const sheet = this.sheets.findIndex((each) => each.id === sheetId);
    const after = firstIndex(
      this.spans,
      (span) => span.sheet > sheet || (span.sheet === sheet && span.first > row),
    );
    const span: Span | undefined = this.spans[after - 1];
    if (!span?.found || !holds(span, sheet, row)) {
      return null;
    }
    const stops = this.stopsOf(span);
    const at = firstIndex(stops, (stop) => stop.row > row || (stop.row === row && stop.col >= col));
    const stop: Stop | undefined = stops[at];
    return stop?.row === row && stop.col === col ? stop.ranges : [];
  }

  private stopsOf(span: Span): readonly Stop[] {
    if (!span.found) {
      return [];
    }
    if (span.found.kept) {
      return span.found.kept;
    }
    const stops = this.recent.get(span) ?? this.readAgain(span);
    this.recent.delete(span);
    this.recent.set(span, stops);
    for (const oldest of this.recent.keys()) {
      if (this.recent.size <= MOST_RECENT) {
        break;
      }
      this.recent.delete(oldest);
    }
    return stops;
  }

  /** The stops of a span that did not keep them. */
  private readAgain(span: Span): Stop[] {
    const sheet = this.sheets[span.sheet];
    const stops: Stop[] = [];
    for (let row = span.first; row < span.end; row++) {
      const cols = Math.min(sheet.fieldCount(row), span.cols ?? Infinity);
      if (!this.addStops(stops, sheet, row, 0, cols)) {
        break;
      }
    }
    return stops;
  }

  /**
   * Add the stops in some cells of a row that was read before: false when one took
   * too long. That happens only when the document was changed since, and then the
   * changed one is about to be searched anyway.
   */
  private addStops(stops: Stop[], sheet: SearchedSheet, row: number, from: number, end: number): boolean {
    try {
      for (let col = from; col < end; col++) {
        const ranges = matchesInValue(sheet.getValue(row, col), this.query);
        for (const stop of ranges.length > 0 ? stopsAt(sheet, row, col, ranges) : []) {
          stops.push(stop);
        }
      }
      return true;
    } catch (err) {
      if (!(err instanceof PatternTooSlow)) {
        throw err;
      }
      return false;
    }
  }
}

/** Whether two stops, perhaps of different runs, are the same one. */
export function sameStop(a: Stop, b: Stop): boolean {
  return (
    a.sheet.id === b.sheet.id &&
    a.sheet.shown === b.sheet.shown &&
    a.row === b.row &&
    a.col === b.col &&
    (!a.sheet.oneText || a.ranges[0].start === b.ranges[0].start)
  );
}

function stopsAt(sheet: SearchedSheet, row: number, col: number, ranges: ValueMatch[]): Stop[] {
  return sheet.oneText
    ? ranges.map((range) => ({ sheet, row, col, ranges: [range] }))
    : [{ sheet, row, col, ranges }];
}

/** Whether a stop on the worksheet of `from` lies on the way of a move that starts there. */
function isBeyond(stop: Stop, from: Place, direction: Direction): boolean {
  const ahead = (stop.row - from.row || stop.col - from.col) * direction;
  if (ahead !== 0) {
    return ahead > 0;
  }
  if (!stop.sheet.oneText || !from.range) {
    return !from.past;
  }
  const [{ start, end }] = stop.ranges;
  if (from.past) {
    return (start - from.range.start) * direction > 0;
  }
  return direction === 1 ? start >= from.range.end : end <= from.range.start;
}

function holds(span: Span, sheet: number, row: number): boolean {
  return span.sheet === sheet && span.first <= row && row < span.end;
}

function emptyTally(keep: boolean): Tally {
  return { cells: 0, matches: 0, stops: 0, kept: keep ? [] : null };
}

/** Add what a row holds to what the rows above it hold, or going up, those below it. */
function addRow(total: Tally, row: Tally, direction: Direction, mostKept: number): void {
  total.cells += row.cells;
  total.matches += row.matches;
  total.stops += row.stops;
  if (!total.kept || !row.kept || total.matches > mostKept) {
    total.kept = null;
  } else if (direction === 1) {
    total.kept.push(...row.kept);
  } else {
    total.kept = row.kept.concat(total.kept);
  }
}

/** The index of the first item `reached` holds for, in a list where it holds for all that follow; its length when none. */
function firstIndex<T>(items: readonly T[], reached: (item: T) => boolean): number {
  let low = 0;
  let high = items.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (reached(items[middle])) {
      high = middle;
    } else {
      low = middle + 1;
    }
  }
  return low;
}
