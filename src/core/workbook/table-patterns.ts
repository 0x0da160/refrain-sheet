// SPDX-License-Identifier: MIT
/**
 * The looks the app offers for a table (Insert > Table…): a pattern, which
 * says what lines and fills tell its parts apart, in the tones of one color.
 */
import type { TableLook } from './table-look';

export const TABLE_PATTERNS = ['header', 'lines', 'grid', 'filled'] as const;
export type TablePattern = (typeof TABLE_PATTERNS)[number];

/**
 * Four tones of a color, as `#rrggbb`: white text can be read on `deep`, and
 * `deep` on `soft` and `pale`. Text on no fill has no color of its own, since
 * the sheet under it is dark in the dark look.
 */
export interface TableTones {
  readonly deep: string;
  readonly line: string;
  readonly soft: string;
  readonly pale: string;
}

const WHITE = '#ffffff';

const PATTERNS: Readonly<Record<TablePattern, (tones: TableTones) => TableLook>> = {
  /** A filled header over rows in turns of a plain and a pale one. */
  header: ({ deep, pale }) => ({
    whole: { style: { borderBottom: deep } },
    columnBandNext: { style: { backgroundColor: pale } },
    rowBandNext: { style: { backgroundColor: pale } },
    lastColumn: { style: { bold: true } },
    firstColumn: { style: { bold: true } },
    header: { style: { bold: true, textColor: WHITE, backgroundColor: deep } },
    totals: { style: { bold: true, borderTop: deep } },
  }),
  /** A line under each row, and heavier ones around the data. */
  lines: ({ deep, line, pale }) => ({
    whole: { style: { borderBottom: deep }, inside: { borderTop: line } },
    columnBandNext: { style: { backgroundColor: pale } },
    rowBandNext: { style: { backgroundColor: pale } },
    lastColumn: { style: { bold: true } },
    firstColumn: { style: { bold: true } },
    header: { style: { bold: true, borderBottom: deep, borderBottomWidth: 'medium' } },
    totals: { style: { bold: true, borderTop: deep, borderTopWidth: 'medium' } },
  }),
  /** Lines around every cell. */
  grid: ({ deep, line, soft, pale }) => ({
    whole: {
      style: { borderTop: line, borderRight: line, borderBottom: line, borderLeft: line },
      inside: { borderTop: line, borderLeft: line },
    },
    columnBandNext: { style: { backgroundColor: pale } },
    rowBandNext: { style: { backgroundColor: pale } },
    lastColumn: { style: { bold: true } },
    firstColumn: { style: { bold: true } },
    header: { style: { bold: true, textColor: deep, backgroundColor: soft } },
    totals: { style: { bold: true, textColor: deep, backgroundColor: soft } },
  }),
  /** A fill under all of it, without lines. */
  filled: ({ deep, soft, pale }) => ({
    whole: { style: { backgroundColor: pale } },
    columnBandNext: { style: { backgroundColor: soft } },
    rowBandNext: { style: { backgroundColor: soft } },
    lastColumn: { style: { bold: true, textColor: deep } },
    firstColumn: { style: { bold: true, textColor: deep } },
    header: { style: { bold: true, textColor: WHITE, backgroundColor: deep } },
    totals: { style: { bold: true, textColor: WHITE, backgroundColor: deep } },
  }),
};

export const patternLook = (pattern: TablePattern, tones: TableTones): TableLook => PATTERNS[pattern](tones);
