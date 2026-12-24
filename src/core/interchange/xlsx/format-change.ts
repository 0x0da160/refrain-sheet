// SPDX-License-Identifier: MIT
/**
 * What the user changed about how a cell looks, as far as the file's cell
 * formats have it. Only that is written over the format the cell has in the
 * file, so what the app does not show of it (strikethrough, an indent, a
 * diagonal border) stays.
 */
import {
  BORDER_SIDES,
  type BorderSide,
  type BorderSideValue,
  borderSideValue,
  type CellStyle,
  type HorizontalAlign,
  type NumberFormat,
  numberFormatsEqual,
} from '../../workbook/cell/style';

/** Each key is there only when it changed; null takes it back to a plain cell's. */
export interface FormatChange {
  font?: {
    bold?: boolean;
    italic?: boolean;
    underline?: boolean;
    textColor?: string | null;
    fontFamily?: string | null;
    fontSize?: number | null;
  };
  fill?: string | null;
  borders?: Partial<Record<BorderSide, BorderSideValue | null>>;
  number?: NumberFormat | null;
  horizontal?: HorizontalAlign | null;
  /** Null is the bottom, where the format puts text that says nothing. */
  vertical?: 'top' | 'center' | null;
  /** The text has line breaks, which show only in a cell that wraps. */
  wrap?: true;
}

export const WRAPPED: FormatChange = { wrap: true };

const bordersEqual = (a: BorderSideValue | null, b: BorderSideValue | null): boolean =>
  a === b ||
  (a !== null && b !== null && a.color === b.color && a.lineStyle === b.lineStyle && a.width === b.width);

/** Makes {@link FormatChange}s, the same object for the same change, so that each is worked out once. */
export class FormatChanges {
  private readonly known = new Map<string, FormatChange>();
  private last: {
    before: CellStyle | null;
    after: CellStyle | null;
    wrap: boolean;
    added: boolean;
    change: FormatChange | null;
  } | null = null;

  /**
   * What makes a cell look like `after` that looked like `before`; null when
   * that is nothing. `wrap`: the worksheet wraps its text, which then stands
   * at the top of its row where a style does not say. `added`: the file does
   * not have the cell, which would stand where its usual format puts it.
   */
  between(
    before: CellStyle | null,
    after: CellStyle | null,
    wrap: boolean,
    added = false,
  ): FormatChange | null {
    const { last } = this;
    if (
      last &&
      last.before === before &&
      last.after === after &&
      last.wrap === wrap &&
      last.added === added
    ) {
      return last.change;
    }
    const change = this.shared(differences(before ?? {}, after ?? {}, wrap, added));
    this.last = { before, after, wrap, added, change };
    return change;
  }

  /** `change` and the wrapping that line breaks need. */
  wrapped(change: FormatChange | null): FormatChange {
    return change ? this.shared({ ...change, wrap: true })! : WRAPPED;
  }

  private shared(change: FormatChange): FormatChange | null {
    const key = JSON.stringify(change);
    if (key === '{}') {
      return null;
    }
    const known = this.known.get(key);
    if (!known) {
      this.known.set(key, change);
    }
    return known ?? change;
  }
}

function differences(before: CellStyle, after: CellStyle, wrap: boolean, added: boolean): FormatChange {
  const out: FormatChange = {};
  const font: NonNullable<FormatChange['font']> = {};
  for (const key of ['bold', 'italic', 'underline'] as const) {
    if ((before[key] ?? false) !== (after[key] ?? false)) font[key] = after[key] ?? false;
  }
  if (before.textColor !== after.textColor) font.textColor = after.textColor ?? null;
  if (before.fontFamily !== after.fontFamily) font.fontFamily = after.fontFamily ?? null;
  if (before.fontSize !== after.fontSize) font.fontSize = after.fontSize ?? null;
  if (Object.keys(font).length > 0) out.font = font;
  if (before.backgroundColor !== after.backgroundColor) out.fill = after.backgroundColor ?? null;
  const borders: NonNullable<FormatChange['borders']> = {};
  for (const side of BORDER_SIDES) {
    const now = borderSideValue(after, side);
    if (!bordersEqual(borderSideValue(before, side), now)) borders[side] = now;
  }
  if (Object.keys(borders).length > 0) out.borders = borders;
  if (!numberFormatsEqual(before.numberFormat, after.numberFormat)) out.number = after.numberFormat ?? null;
  if (before.horizontalAlign !== after.horizontalAlign) out.horizontal = after.horizontalAlign ?? null;
  if (added || before.verticalAlign !== after.verticalAlign) {
    const vertical = after.verticalAlign ?? (wrap ? 'top' : 'middle');
    out.vertical = vertical === 'middle' ? 'center' : vertical === 'top' ? 'top' : null;
  }
  return out;
}
