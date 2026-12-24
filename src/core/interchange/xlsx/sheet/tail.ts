// SPDX-License-Identifier: MIT
/**
 * What stands after the cells of a worksheet part: its elements can be
 * replaced, added and taken out, and everything else stays as the file has it.
 */
import { XmlScanner } from '../xml';

/** The elements after the cells, in the format's order. */
const ORDER = [
  'sheetCalcPr',
  'sheetProtection',
  'protectedRanges',
  'scenarios',
  'autoFilter',
  'sortState',
  'dataConsolidate',
  'customSheetViews',
  'mergeCells',
  'phoneticPr',
  'conditionalFormatting',
  'dataValidations',
  'hyperlinks',
  'printOptions',
  'pageMargins',
  'pageSetup',
  'headerFooter',
  'rowBreaks',
  'colBreaks',
  'customProperties',
  'cellWatches',
  'ignoredErrors',
  'smartTags',
  'drawing',
  'legacyDrawing',
  'legacyDrawingHF',
  'drawingHF',
  'picture',
  'oleObjects',
  'controls',
  'AlternateContent', // around either of the last two
  'webPublishItems',
  'tableParts',
  'extLst',
];

/** An element, or with no name what stands between two of them. */
interface Piece {
  name: string | null;
  xml: string;
}

export class SheetTail {
  private pieces: Piece[] = [];

  constructor(
    src: string,
    /** Where the cells of the part `src` end. */
    readonly from: number,
  ) {
    const scan = new XmlScanner(src, from);
    let at = from;
    while (scan.next() && !scan.closing) {
      const { name, from: start } = scan;
      scan.skipElement();
      this.pieces.push({ name: null, xml: src.slice(at, start) }, { name, xml: src.slice(start, scan.to) });
      at = scan.to;
    }
    this.pieces.push({ name: null, xml: src.slice(at) });
  }

  /** The elements named `name`. */
  all(name: string): string[] {
    return this.pieces.flatMap((piece) => (piece.name === name ? [piece.xml] : []));
  }

  /** Have the part hold `elements` in place of those named `name`. */
  set(name: string, elements: readonly string[]): void {
    const known = this.pieces.findIndex((piece) => piece.name === name);
    const pieces = this.pieces.filter((piece) => piece.name !== name);
    const isBefore = (own: string | null): boolean =>
      own !== null && ORDER.indexOf(own) < ORDER.indexOf(name);
    const after = pieces.reduce((at, piece, i) => (isBefore(piece.name) ? i + 1 : at), 0);
    const at = known >= 0 ? known : after;
    this.pieces = [...pieces.slice(0, at), ...elements.map((xml) => ({ name, xml })), ...pieces.slice(at)];
  }

  text(): string {
    return this.pieces.map(({ xml }) => xml).join('');
  }
}

const CELLS_END = /<(?:\/(?:[\w.-]+:)?sheetData\s*|(?:[\w.-]+:)?sheetData(?:\s[^<>]*)?\/)>/g;

/** Where the cells of the worksheet part `src` end, their element included; 0 when it has none. */
export function endOfCells(src: string): number {
  // Looking after the last row saves going through all of them.
  for (const from of [src.lastIndexOf('row>'), 0]) {
    CELLS_END.lastIndex = Math.max(0, from);
    if (CELLS_END.test(src)) {
      return CELLS_END.lastIndex;
    }
  }
  return 0;
}
