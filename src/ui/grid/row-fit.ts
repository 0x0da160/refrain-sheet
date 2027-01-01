// SPDX-License-Identifier: MIT
/**
 * How tall each row of the sheet on screen has to be for its text. All rows of
 * a document are measured one after the other, so what holds for all of them
 * (the widths of the columns, what a look asks for) is worked out once.
 */
import type { Tab } from '../../app/state';
import { shownHeading } from '../../app/state/heading-row';
import { mergesOf } from '../../app/state/merged-cells';
import { shownValue } from '../../app/state/shown-look';
import { isWorkbook } from '../../core/editor-document';
import type { CellStyle } from '../../core/workbook/cell/style';
import { mayNeedHeight, wrapsText } from '../../core/workbook/cell/tall-text';
import { rulesChangeText } from '../../core/workbook/conditional/shown';
import { heightForText, INDENT_WIDTH, lineHeightOf, type TextRoom } from '../../core/workbook/cell/text-fit';
import { countVisualLines, rowHeightForLines } from '../../core/text-wrap';
import { textRoom } from './narrow-columns';
import type { GridCore } from './core';
import { MAX_WRAP_LINES } from './geometry';
import type { GridMeasurer } from './wrap-layout';

/** What a look asks of the row its cells are in. */
interface LookFit {
  room: TextRoom;
  /** The width that is not for the text, px. */
  beside: number;
  /** Whether a number, which never goes on in the next line, may need more than a usual row, too. */
  numbers: boolean;
  /** Whether the row is as tall for any number, so that it need not be written out. */
  anyNumber: boolean;
}

/**
 * Gives the height in px of a row by its text: the tallest of its cells'
 * wrapped heights, each measured against that cell's own column width (a
 * formula cell contributes its displayed result). Only rows whose content
 * genuinely needs more than one visual line exceed the single-line height.
 * Pinned rows wrap like any other row, so the first row looks the same whether
 * or not it currently follows the scroll. Merged cells are measured against
 * all their columns; over several rows they have the room of those, and make
 * no row taller. Good for as long as nothing changes but the rows asked for.
 */
export function rowFitter({ metrics, state }: GridCore, tab: Tab, m: GridMeasurer): (row: number) => number {
  const { doc } = tab;
  const book = isWorkbook(doc) ? doc : null;
  const wraps = state.wrapCells;
  const merges = mergesOf(tab);
  const joins = merges.ranges.length > 0;
  const zoom = metrics.zoomOf(tab);
  const [usual, usualLine, pad] = [metrics.rowH(tab), metrics.wrapLineH(tab), metrics.wrapPad(tab)];

  const isPart = (row: number, col: number): boolean => {
    const block = joins ? merges.at(row, col) : null;
    return block !== null && (block.left !== col || block.bottom > block.top);
  };
  const widths: number[] = [];
  const widthOf = (row: number, col: number): number =>
    joins && merges.at(row, col)
      ? textRoom(m, metrics.cellWidth(tab, row, col), zoom)
      : (widths[col] ??= textRoom(m, metrics.colWidth(tab, col), zoom));
  /** Whether a cell has a number, or null for one with nothing in it. */
  const hasNumber = (row: number, col: number): boolean | null => {
    const type = book?.evaluateCell(row, col).type;
    return type === 'empty' ? null : type === 'number';
  };

  const numbersShown =
    book !== null &&
    !rulesChangeText(book.activeSheet.conditionalFormats) &&
    !book.activeSheet.displayLook.hidesZeros;
  let isNumber = false;
  /** Null for a look that asks for nothing, whatever the text. */
  const fitOf = (style: CellStyle): LookFit | null => {
    const line = lineHeightOf(style, usualLine, (format) => m.size(format));
    const numbers = style.rotation !== undefined || line > usualLine;
    if (!(wraps || mayNeedHeight(style)) || !(numbers || wrapsText(style, wraps))) {
      return null;
    }
    const room = {
      ...{ width: 0, line, usualLine, pad, wraps, maxLines: MAX_WRAP_LINES, zoom },
      ...{ measure: m.for(style), size: m.size(style), isNumber: () => isNumber },
    };
    // Only a format by its code, a rule or the sheet can have a number not shown at all.
    const anyNumber = numbersShown && style.rotation === undefined && !style.numberFormat?.code;
    return { room, beside: (style.indent ?? 0) * INDENT_WIDTH * zoom, numbers, anyNumber };
  };
  const looks = new Map<CellStyle, LookFit | null>();
  const heading = shownHeading(doc)?.row;
  const bold = heading === undefined ? m.measure : m.for({ bold: true });

  return (row) => {
    const styles = book?.activeSheet.rowStyles(row);
    let tallest = 0;
    for (const [col, style] of styles ?? []) {
      let fit = looks.get(style);
      if (fit === undefined) looks.set(style, (fit = fitOf(style)));
      const number = fit && hasNumber(row, col);
      if (!fit || number === null || (number && !fit.numbers) || isPart(row, col)) {
        continue;
      }
      isNumber = number;
      fit.room.width = widthOf(row, col) - fit.beside;
      const text = number && fit.anyNumber ? '0' : shownValue(doc, row, col);
      tallest = Math.max(tallest, heightForText(text, style, fit.room));
    }
    const fields = wraps ? doc.fieldCount(row) : 0;
    let lines = 1;
    for (let col = 0; col < fields && lines < MAX_WRAP_LINES; col++) {
      if (!styles?.has(col) && hasNumber(row, col) === false && !isPart(row, col)) {
        const text = shownValue(doc, row, col);
        const measure = row === heading ? bold : m.measure;
        lines = Math.max(lines, countVisualLines(text, measure, widthOf(row, col), MAX_WRAP_LINES));
      }
    }
    return Math.max(rowHeightForLines(lines, usual, usualLine, pad), tallest);
  };
}
