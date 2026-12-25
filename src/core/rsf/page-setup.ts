// SPDX-License-Identifier: MIT
/**
 * How a worksheet's pages are made (`src/core/workbook/page-setup.ts`) in the
 * `.rsf` file: the worksheet's optional key `pageSetup`, an object of the
 * settings that are not the usual ones, such as
 * `{ "paper": "A4", "landscape": true, "fit": { "across": 1 }, "titleRows": "1:2" }`.
 */
import { columnIndex, columnLabel } from '../formula';
import { type HiddenSpan, spanToText } from '../workbook/hidden-lines';
import {
  MAX_PAGE_TEXT,
  type PageSetup,
  type PageSide,
  type PageTexts,
  PAPER_SIZES,
  type PaperSize,
  tidyPageSetup,
  USUAL_MARGINS,
} from '../workbook/page-setup';

type Fail = (reason?: 'too-large') => never;
type Json = string | number | boolean | null | Json[] | { [key: string]: Json };
type Raw = { [key: string]: unknown };

/** Most places a page has to end that one worksheet may list, in one direction. */
const MAX_BREAKS = 1_000_000;

export function pageSetupToJson(setup: PageSetup): { [key: string]: Json } {
  const { titleRows, titleCols, rowBreaks, colBreaks, first, even, fit, margins, ...plain } =
    tidyPageSetup(setup);
  return {
    ...plain,
    ...(fit && { fit: { ...fit } }),
    ...(margins && { margins: { ...margins } }),
    ...(titleRows && { titleRows: spanToText(titleRows, 'row') }),
    ...(titleCols && { titleColumns: spanToText(titleCols, 'col') }),
    ...(rowBreaks && { rowBreaks: rowBreaks.map((row) => row + 1) }),
    ...(colBreaks && { columnBreaks: colBreaks.map(columnLabel) }),
    ...(first && { first: { ...first } }),
    ...(even && { even: { ...even } }),
  };
}

/** Reads the settings of a worksheet of `rows` × `cols`; a number out of its range is brought into it. */
export function pageSetupFromJson(value: unknown, rows: number, cols: number, fail: Fail): PageSetup {
  const raw = object(value, fail);
  const flag = (key: string): true | undefined =>
    raw[key] === undefined ? undefined : raw[key] === true || fail();
  const count = (from: Raw, key: string): number | undefined => number(from[key], fail);
  const own = <T>(key: string, read: (known: unknown) => T): T | undefined =>
    raw[key] === undefined ? undefined : read(raw[key]);
  const spanOf = (axis: 'row' | 'col') => (text: unknown) => span(text, axis, fail);
  return tidyPageSetup(
    {
      paper: own('paper', (paper) =>
        PAPER_SIZES.includes(paper as PaperSize) ? (paper as PaperSize) : fail(),
      ),
      landscape: flag('landscape'),
      scale: count(raw, 'scale'),
      fit: own('fit', (fit) => {
        const pages = object(fit, fail);
        return { across: count(pages, 'across'), down: count(pages, 'down') };
      }),
      margins: own('margins', (margins) => {
        const sides = object(margins, fail);
        const known = (Object.keys(USUAL_MARGINS) as PageSide[]).filter((side) => sides[side] !== undefined);
        return Object.fromEntries(known.map((side) => [side, count(sides, side)]));
      }),
      gridlines: flag('gridlines'),
      headings: flag('headings'),
      centerAcross: flag('centerAcross'),
      centerDown: flag('centerDown'),
      acrossFirst: flag('acrossFirst'),
      titleRows: own('titleRows', spanOf('row')),
      titleCols: own('titleColumns', spanOf('col')),
      rowBreaks: own('rowBreaks', (list) =>
        breaks(list, (row) => (typeof row === 'number' && Number.isInteger(row) ? row - 1 : -1), fail),
      ),
      colBreaks: own('columnBreaks', (list) =>
        breaks(list, (col) => (typeof col === 'string' ? columnIndex(col) : -1), fail),
      ),
      rowsPerPage: count(raw, 'rowsPerPage'),
      header: own('header', (own) => text(own, fail)),
      footer: own('footer', (own) => text(own, fail)),
      first: own('first', (own) => textsOf(own, fail)),
      even: own('even', (own) => textsOf(own, fail)),
      textsKeepSize: flag('textsKeepSize'),
      textsKeepPlace: flag('textsKeepPlace'),
      firstPage: count(raw, 'firstPage'),
      rowHeight: count(raw, 'rowHeight'),
    },
    rows,
    cols,
  );
}

const object = (value: unknown, fail: Fail): Raw =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Raw) : fail();

const number = (value: unknown, fail: Fail): number | undefined =>
  value === undefined || (typeof value === 'number' && Number.isFinite(value)) ? value : fail();

const text = (value: unknown, fail: Fail): string =>
  typeof value !== 'string' ? fail() : value.length > MAX_PAGE_TEXT ? fail('too-large') : value;

function textsOf(value: unknown, fail: Fail): PageTexts {
  const { header = '', footer = '' } = object(value, fail);
  return { header: text(header, fail), footer: text(footer, fail) };
}

function span(value: unknown, axis: 'row' | 'col', fail: Fail): HiddenSpan {
  const [from, to] = (typeof value === 'string' ? value.split(':') : []).map((name) =>
    axis === 'row' ? Number(name) - 1 : columnIndex(name),
  );
  const own = { from, to };
  return from >= 0 && from <= to && to < Number.MAX_SAFE_INTEGER && spanToText(own, axis) === value
    ? own
    : fail();
}

function breaks(value: unknown, line: (own: unknown) => number, fail: Fail): number[] {
  if (!Array.isArray(value)) {
    return fail();
  }
  if (value.length > MAX_BREAKS) {
    return fail('too-large');
  }
  return value.map((own: unknown) => {
    const at = line(own);
    return at >= 0 ? at : fail();
  });
}
