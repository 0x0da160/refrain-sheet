// SPDX-License-Identifier: MIT
/**
 * How a table (`src/core/workbook/sheet/tables.ts`) looks: a style for each of its parts (the
 * header, every other row, the first column and so on), and what they come to
 * in one cell. Where two parts meet, the later one of {@link TABLE_PARTS}
 * wins; the cell's own style is put over all of them.
 */
import {
  BORDER_SIDES,
  BORDER_STYLE_KEY,
  BORDER_WIDTH_KEY,
  type BorderSide,
  type CellStyle,
  cellStylesEqual,
} from '../cell/style';

/** The parts a table's look has a style for, each over the ones before it. */
export const TABLE_PARTS = [
  'whole',
  'columnBand',
  'columnBandNext',
  'rowBand',
  'rowBandNext',
  'lastColumn',
  'firstColumn',
  'header',
  'totals',
  'headerFirst',
  'headerLast',
  'totalsFirst',
  'totalsLast',
] as const;
export type TablePartName = (typeof TABLE_PARTS)[number];

/** The parts that are bands of rows or columns, which say how many each band has. */
export const BAND_PARTS: readonly TablePartName[] = [
  'columnBand',
  'columnBandNext',
  'rowBand',
  'rowBandNext',
];
/** Most rows or columns of one band. */
export const MAX_BAND_SIZE = 9;

/** What a part can set: how text is drawn, the background, and borders. */
export type PartStyle = Pick<
  CellStyle,
  | 'bold'
  | 'italic'
  | 'underline'
  | 'textColor'
  | 'backgroundColor'
  | BorderSide
  | `${BorderSide}Style`
  | `${BorderSide}Width`
>;

export interface TablePart {
  /** The borders are those around the part as a whole. */
  readonly style: PartStyle;
  /** The lines between its rows (as `borderTop`) and between its columns (as `borderLeft`). */
  readonly inside?: PartStyle;
  /** Bands only: how many rows or columns one has; absent is one. */
  readonly size?: number;
}

export type TableLook = Readonly<Partial<Record<TablePartName, TablePart>>>;

/** Which of its parts a table shows. */
export interface TableParts {
  /** Its first row names the columns. */
  readonly header: boolean;
  /** Its last row sums them up. */
  readonly totals: boolean;
  readonly rowBands: boolean;
  readonly columnBands: boolean;
  readonly firstColumn: boolean;
  readonly lastColumn: boolean;
}

export function looksEqual(a: TableLook | null, b: TableLook | null): boolean {
  if (a === null || b === null) {
    return a === b;
  }
  return (
    a === b ||
    TABLE_PARTS.every((name) => {
      const [one, other] = [a[name], b[name]];
      return (
        one === other ||
        (one !== undefined &&
          other !== undefined &&
          (one.size ?? 1) === (other.size ?? 1) &&
          cellStylesEqual(one.style, other.style) &&
          cellStylesEqual(one.inside ?? null, other.inside ?? null))
      );
    })
  );
}

/** Put the border `from` has on side `as` on `side` of `style`, when it has one. */
function setBorder(style: CellStyle, side: BorderSide, from: CellStyle | undefined, as: BorderSide): void {
  if (from?.[as] === undefined) {
    return;
  }
  const lines = style as Record<string, unknown>;
  lines[side] = from[as];
  lines[BORDER_STYLE_KEY[side]] = from[BORDER_STYLE_KEY[as]];
  lines[BORDER_WIDTH_KEY[side]] = from[BORDER_WIDTH_KEY[as]];
}

/** `own` over `base`: what it does not set shows through, and a border it has is its own entirely. */
export function styleOver(base: CellStyle | null, own: CellStyle | null): CellStyle | null {
  if (!base || !own) {
    return own ?? base;
  }
  const style = { ...base, ...own };
  for (const side of BORDER_SIDES) {
    setBorder(style, side, own, side);
  }
  return style;
}

/** Where a row (or a column) of a table is among those it shows. */
export interface LinePlace {
  /** What it is: `head` for the header row, `foot` for the totals; a column is always `body`. */
  readonly kind: 'head' | 'body' | 'foot';
  /** Its place among the lines of its kind, and how many there are. */
  readonly at: number;
  readonly count: number;
}

/** Whether a cell is at the start and at the end of the lines a part covers. */
interface Ends {
  readonly first: boolean;
  readonly last: boolean;
}

/** The same in a band, which is of the one kind or the other. */
interface BandEnds extends Ends {
  readonly next: boolean;
}

const ONLY: BandEnds = { first: true, last: true, next: false };

/** The two kinds of bands of one direction: which of them a line is in, and where in it. */
class Bands {
  private readonly sizes: readonly [number, number];

  constructor(
    { size: first = 1 }: Pick<TablePart, 'size'> = {},
    { size: next = 1 }: Pick<TablePart, 'size'> = {},
  ) {
    this.sizes = [first, next];
  }

  of({ at, count }: LinePlace): BandEnds {
    const [size, sizeNext] = this.sizes;
    const within = at % (size + sizeNext);
    const next = within >= size;
    const start = next ? size : 0;
    const end = next ? size + sizeNext : size;
    return { next, first: within === start, last: within === end - 1 || at === count - 1 };
  }
}

/** The look of each cell of one table; cells that look the same share one style. */
export class TablePainter {
  private readonly rowBands: Bands;
  private readonly colBands: Bands;
  private readonly styles = new Map<number, CellStyle | null>();

  constructor(
    private readonly look: TableLook,
    private readonly parts: TableParts,
  ) {
    this.rowBands = new Bands(look.rowBand, look.rowBandNext);
    this.colBands = new Bands(look.columnBand, look.columnBandNext);
  }

  /** What the table makes of the cell in `row` and `col`, or null when it leaves it as it is. */
  at(row: LinePlace, col: LinePlace): CellStyle | null {
    const { parts } = this;
    const body = row.kind === 'body';
    const rowEnds = {
      first: row.kind === 'head' || (body && !parts.header && row.at === 0),
      last: row.kind === 'foot' || (body && !parts.totals && row.at === row.count - 1),
    };
    const colEnds = { first: col.at === 0, last: col.at === col.count - 1 };
    const rowBand = body ? this.rowBands.of(row) : ONLY;
    const colBand = this.colBands.of(col);
    const flags = [
      row.kind === 'head',
      row.kind === 'foot',
      rowEnds.first,
      rowEnds.last,
      colEnds.first,
      colEnds.last,
      rowBand.first,
      rowBand.last,
      rowBand.next,
      body && row.at === 0,
      body && row.at === row.count - 1,
      colBand.first,
      colBand.last,
      colBand.next,
    ];
    const key = flags.reduce((sum, flag, bit) => (flag ? sum | (1 << bit) : sum), 0);
    let style = this.styles.get(key);
    if (style === undefined) {
      style = this.make(row, rowEnds, colEnds, rowBand, colBand);
      this.styles.set(key, style);
    }
    return style;
  }

  private make(
    row: LinePlace,
    rowEnds: Ends,
    colEnds: Ends,
    rowBand: BandEnds,
    colBand: BandEnds,
  ): CellStyle | null {
    const { parts } = this;
    const style: CellStyle = {};
    this.put(style, 'whole', rowEnds, colEnds);
    if (row.kind === 'body') {
      const dataEnds = { first: row.at === 0, last: row.at === row.count - 1 };
      if (parts.columnBands) {
        this.put(style, colBand.next ? 'columnBandNext' : 'columnBand', dataEnds, colBand);
      }
      if (parts.rowBands) {
        this.put(style, rowBand.next ? 'rowBandNext' : 'rowBand', rowBand, colEnds);
      }
    }
    const isFirst = parts.firstColumn && colEnds.first;
    const isLast = parts.lastColumn && colEnds.last;
    if (isLast) this.put(style, 'lastColumn', rowEnds, ONLY);
    if (isFirst) this.put(style, 'firstColumn', rowEnds, ONLY);
    if (row.kind !== 'body') {
      const edge = row.kind === 'head' ? 'header' : 'totals';
      this.put(style, edge, ONLY, colEnds);
      if (isFirst) this.put(style, `${edge}First`, ONLY, ONLY);
      if (isLast) this.put(style, `${edge}Last`, ONLY, ONLY);
    }
    return Object.keys(style).length > 0 ? style : null;
  }

  /** Put the part `name` on `style`, for a cell that is where `rows` and `cols` say in it. */
  private put(style: CellStyle, name: TablePartName, rows: Ends, cols: Ends): void {
    const part = this.look[name];
    if (!part) {
      return;
    }
    const { bold, italic, underline, textColor, backgroundColor } = part.style;
    if (bold) style.bold = true;
    if (italic) style.italic = true;
    if (underline) style.underline = true;
    if (textColor !== undefined) style.textColor = textColor;
    if (backgroundColor !== undefined) style.backgroundColor = backgroundColor;
    const line = (side: BorderSide, isEdge: boolean, between: BorderSide): void =>
      isEdge ? setBorder(style, side, part.style, side) : setBorder(style, side, part.inside, between);
    line('borderTop', rows.first, 'borderTop');
    line('borderBottom', rows.last, 'borderTop');
    line('borderLeft', cols.first, 'borderLeft');
    line('borderRight', cols.last, 'borderLeft');
  }
}
