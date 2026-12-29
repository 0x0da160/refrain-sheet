// SPDX-License-Identifier: MIT
/**
 * How wide the columns of a Markdown table are in the formatted view.
 *
 * A browser shares a table's width by how long each column's longest line is.
 * That suits English, where no column gets narrower than its longest word, but
 * Japanese breaks between any two characters: beside one long column, a column
 * of short labels ends up one character wide.
 *
 * Finding the widths that make a table shortest is NP-hard once its cells hold
 * text (Anderson and Sobti, 1999), so this uses the area approximation of
 * Hurst, Marriott and Moulder ("Toward Tighter Tables", 2005): a cell takes the
 * same area however wide it is, so a column with `amount` of text is about
 * `amount / width` tall. For a given total width, the sum of those heights is
 * smallest when each width is in proportion to the square root of its amount.
 * Columns are shared out by that rule between two bounds: a width that can
 * still be read, and the width at which nothing in the column wraps.
 *
 * It is a formula rather than a search, so a letter typed in a cell or a pixel
 * of the view's width moves the columns a little and never makes them jump.
 */

/** What decides a column's width, all in the same unit (pixels in the view) and without the cells' padding. */
export interface ColumnText {
  /** Its longest line, with no line broken to fit. */
  natural: number;
  /** Its longest word: text with nowhere to break. */
  word: number;
  /** How much text it holds: the lengths of all its lines added up. */
  amount: number;
}

/** Bounds, in em of the cells' text. */
const READABLE_WIDTH = 8;
const LEAST_WIDTH = 5;
/** The widest a column's least width gets for its text: a long word, or a lot of text. */
const LONGEST_KEPT_WORD = 14;
const LEAST_WIDTH_OF_LONG_TEXT = 12;
/** A cell of a single paragraph is not made taller than about this many lines while there is room elsewhere. */
const TALLEST_CELL_LINES = 12;
/** How much more room than the readable widths take is needed before every column is sure of its own. */
const READABLE_FROM = 1.4;
/** The widest column of a table that scrolls sideways: a comfortable line of text. */
const WIDEST_SCROLLED = 30;

const sum = (values: readonly number[]): number => values.reduce((total, value) => total + value, 0);

const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value));

/** The narrowest `column` may get: it keeps a whole word and never becomes a tall ribbon of text. */
function leastWidth({ natural, word }: ColumnText, em: number): number {
  const forText = clamp(natural / TALLEST_CELL_LINES, LEAST_WIDTH * em, LEAST_WIDTH_OF_LONG_TEXT * em);
  return Math.min(natural, Math.max(forText, Math.min(word, LONGEST_KEPT_WORD * em)));
}

/**
 * Share `available` out in proportion to `weights`, no width going under its
 * `floors` or over its `caps`. Whichever bound is broken by more in total is
 * settled first and the rest is shared again, as CSS does for flexible items.
 */
function share(
  weights: readonly number[],
  floors: readonly number[],
  caps: readonly number[],
  available: number,
): number[] {
  const widths = floors.slice();
  let open = weights.map((_, i) => i);
  while (open.length > 0) {
    const settled = sum(widths.filter((_, i) => !open.includes(i)));
    const weight = sum(open.map((i) => weights[i]));
    let missing = 0;
    for (const i of open) {
      const wanted = ((available - settled) * weights[i]) / weight;
      widths[i] = clamp(wanted, floors[i], caps[i]);
      missing += widths[i] - wanted;
    }
    const rest = open.filter((i) => {
      const wanted = ((available - settled) * weights[i]) / weight;
      return missing >= 0 ? wanted > floors[i] : wanted < caps[i];
    });
    if (rest.length === open.length || missing === 0) {
      break;
    }
    open = rest;
  }
  return widths;
}

/**
 * Widths for `columns` in a room of `available`, `em` being the size of the
 * cells' text. A table that fits as it is keeps its natural widths. When even
 * the least widths do not fit, the widths are readable ones and their sum is
 * more than `available`: the table then scrolls sideways.
 */
export function balancedColumns(columns: readonly ColumnText[], available: number, em: number): number[] {
  const natural = columns.map((column) => column.natural);
  if (sum(natural) <= available) {
    return natural;
  }
  const least = columns.map((column) => leastWidth(column, em));
  const readable = natural.map((width, i) => Math.max(least[i], Math.min(width, READABLE_WIDTH * em)));
  const spare = available - sum(least);
  if (spare < 0) {
    return readable;
  }
  // In a narrow room the columns with little text give way first, by degrees.
  const ease = Math.min(1, spare / (READABLE_FROM * sum(readable) - sum(least)));
  const floors = least.map((width, i) => width + (readable[i] - width) * ease);
  // A column with no text has no weight of its own; a hair keeps the shares defined.
  const weights = columns.map((column) => Math.sqrt(Math.max(column.amount, column.natural, 1)));
  return share(weights, floors, natural, available);
}

/**
 * Widths for a table that is let run on sideways: every column is as wide as
 * its text, up to a comfortable line. One that fits in `available` that way is
 * balanced in it like any other.
 */
export function unfoldedColumns(columns: readonly ColumnText[], available: number, em: number): number[] {
  const widths = columns.map(({ natural }) => Math.min(natural, WIDEST_SCROLLED * em));
  return sum(widths) <= available ? balancedColumns(columns, available, em) : widths;
}
