// SPDX-License-Identifier: MIT
/**
 * What the user changed about how a cell looks, as far as the file's cell
 * formats have it. Only that is written over the format the cell has in the
 * file, so what the app does not show of it (a named style, a hidden formula, a
 * color of the theme) stays.
 */
import { gradientsEqual } from '../../workbook/cell/fill';
import {
  BORDER_SIDES,
  type BorderSide,
  type BorderSideValue,
  borderSideValue,
  type CellStyle,
  diagonalValue,
  type NumberFormat,
  numberFormatsEqual,
} from '../../workbook/cell/style';
import { RUN_KEYS, type RunFormat } from '../../workbook/rich-text';

/** The keys that say how the text of a cell is laid out, which one element of the format has together. */
const LAYOUT_KEYS = ['horizontalAlign', 'spread', 'indent', 'rotation', 'shrink'] as const;

/** Each key is there only when it changed; null takes it back to a plain cell's. */
export interface FormatChange {
  font?: { [K in keyof RunFormat]?: RunFormat[K] | null };
  /** The cell with its new fill. */
  fill?: Pick<CellStyle, 'backgroundColor' | 'fillPattern' | 'patternColor' | 'fillGradient'>;
  borders?: Partial<Record<BorderSide, BorderSideValue | null>>;
  /** The cell with its new diagonal line. */
  diagonal?: Pick<
    CellStyle,
    'borderDiagonal' | 'borderDiagonalStyle' | 'borderDiagonalWidth' | 'borderDiagonalDash' | 'diagonal'
  >;
  number?: NumberFormat | null;
  /** All of how the text is laid out, as it is now. */
  layout?: Pick<CellStyle, (typeof LAYOUT_KEYS)[number]>;
  /** Null is the bottom, where the format puts text that says nothing. */
  vertical?: 'top' | 'center' | null;
  /** Whether the text wraps; also turned on for text with line breaks, which show only in a cell that wraps. */
  wrap?: boolean;
  unlocked?: boolean;
}

export const WRAPPED: FormatChange = { wrap: true };

const sameLine = (a: BorderSideValue | null, b: BorderSideValue | null): boolean =>
  a === b ||
  (a !== null &&
    b !== null &&
    a.color === b.color &&
    a.lineStyle === b.lineStyle &&
    a.width === b.width &&
    a.dash === b.dash);

const sameFill = (a: CellStyle, b: CellStyle): boolean =>
  a.backgroundColor === b.backgroundColor &&
  a.fillPattern === b.fillPattern &&
  a.patternColor === b.patternColor &&
  gradientsEqual(a.fillGradient, b.fillGradient);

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

/** The properties of `style` named in `keys` that it has. */
function pick<K extends keyof CellStyle>(style: CellStyle, keys: readonly K[]): Pick<CellStyle, K> {
  return Object.fromEntries(
    keys.flatMap((key) => (style[key] === undefined ? [] : [[key, style[key]]])),
  ) as Pick<CellStyle, K>;
}

function differences(before: CellStyle, after: CellStyle, wrap: boolean, added: boolean): FormatChange {
  const out: FormatChange = {};
  const font: Record<string, unknown> = {};
  for (const key of RUN_KEYS) {
    if ((before[key] || undefined) !== (after[key] || undefined)) font[key] = after[key] || null;
  }
  if (Object.keys(font).length > 0) out.font = font;
  if (!sameFill(before, after)) {
    out.fill = pick(after, ['backgroundColor', 'fillPattern', 'patternColor', 'fillGradient']);
  }
  const borders: NonNullable<FormatChange['borders']> = {};
  for (const side of BORDER_SIDES) {
    const now = borderSideValue(after, side);
    if (!sameLine(borderSideValue(before, side), now)) borders[side] = now;
  }
  if (Object.keys(borders).length > 0) out.borders = borders;
  const [line, newLine] = [diagonalValue(before), diagonalValue(after)];
  if (!sameLine(line, newLine) || line?.lines !== newLine?.lines) {
    out.diagonal = pick(after, [
      'borderDiagonal',
      'borderDiagonalStyle',
      'borderDiagonalWidth',
      'borderDiagonalDash',
      'diagonal',
    ]);
  }
  if (!numberFormatsEqual(before.numberFormat, after.numberFormat)) out.number = after.numberFormat ?? null;
  if (LAYOUT_KEYS.some((key) => (before[key] || undefined) !== (after[key] || undefined))) {
    out.layout = pick(after, LAYOUT_KEYS);
  }
  if ((before.wrap ?? false) !== (after.wrap ?? false)) out.wrap = after.wrap ?? false;
  if (!before.unlocked !== !after.unlocked) out.unlocked = after.unlocked === true;
  if (added || before.verticalAlign !== after.verticalAlign) {
    const vertical = after.verticalAlign ?? (wrap ? 'top' : 'middle');
    out.vertical = vertical === 'middle' ? 'center' : vertical === 'top' ? 'top' : null;
  }
  return out;
}
