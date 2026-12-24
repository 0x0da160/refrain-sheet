// SPDX-License-Identifier: MIT
/**
 * The formulas an `.xlsx` file has in the rules that ask for a text, a blank
 * cell, an error or a day. Applications go by the formula there, not by the
 * name of the rule beside it, so a rule is read from its formula too.
 */
import { parseRefEx } from '../../../formula';
import type { ContentTest, Period, TextTest } from '../../../workbook/conditional/rule';
import type { Area } from '../area';

/** The rule a text test is written as, and the operator beside it. */
export const TEXT_TYPES: Readonly<Record<TextTest, readonly [type: string, operator: string]>> = {
  contains: ['containsText', 'containsText'],
  notContains: ['notContainsText', 'notContains'],
  beginsWith: ['beginsWith', 'beginsWith'],
  endsWith: ['endsWith', 'endsWith'],
};

export const CONTENT_TYPES: Readonly<Record<ContentTest, string>> = {
  blank: 'containsBlanks',
  notBlank: 'notContainsBlanks',
  error: 'containsErrors',
  notError: 'notContainsErrors',
};

/** The formula that asks whether `cell` holds `text`, which is written as a formula writes it. */
export function textFormula(test: TextTest, cell: string, text: string): string {
  switch (test) {
    case 'contains':
      return `NOT(ISERROR(SEARCH(${text},${cell})))`;
    case 'notContains':
      return `ISERROR(SEARCH(${text},${cell}))`;
    default:
      return `${test === 'beginsWith' ? 'LEFT' : 'RIGHT'}(${cell},LEN(${text}))=${text}`;
  }
}

const CONTENT_FORMULAS: Readonly<Record<ContentTest, (cell: string) => string>> = {
  blank: (cell) => `LEN(TRIM(${cell}))=0`,
  notBlank: (cell) => `LEN(TRIM(${cell}))>0`,
  error: (cell) => `ISERROR(${cell})`,
  notError: (cell) => `NOT(ISERROR(${cell}))`,
};
export const contentFormula = (test: ContentTest, cell: string): string => CONTENT_FORMULAS[test](cell);

const inMonth = (cell: string, month: string): string =>
  `AND(MONTH(${cell})=MONTH(${month}),YEAR(${cell})=YEAR(${month}))`;

/** The formula that asks whether `cell` holds a day of `period`. */
export function periodFormula(period: Period, cell: string): string {
  const day = `FLOOR(${cell},1)`;
  const whole = `ROUNDDOWN(${cell},0)`;
  switch (period) {
    case 'yesterday':
      return `${day}=TODAY()-1`;
    case 'today':
      return `${day}=TODAY()`;
    case 'tomorrow':
      return `${day}=TODAY()+1`;
    case 'last7Days':
      return `AND(TODAY()-${day}<=6,${day}<=TODAY())`;
    case 'lastWeek':
      return `AND(TODAY()-${whole}>=(WEEKDAY(TODAY())),TODAY()-${whole}<(WEEKDAY(TODAY())+7))`;
    case 'thisWeek':
      return `AND(TODAY()-${whole}<=WEEKDAY(TODAY())-1,${whole}-TODAY()<=7-WEEKDAY(TODAY()))`;
    case 'nextWeek':
      return `AND(${whole}-TODAY()>(7-WEEKDAY(TODAY())),${whole}-TODAY()<(15-WEEKDAY(TODAY())))`;
    case 'lastMonth':
      return inMonth(cell, 'EDATE(TODAY(),0-1)');
    case 'nextMonth':
      return inMonth(cell, 'EDATE(TODAY(),0+1)');
    default:
      return inMonth(cell, 'TODAY()');
  }
}

// ----- Reading -----

/** Whether `ref` is the cell each cell of `box` is asked about, itself: `B2` for `B2:D9`, or `$B2` for `B2:B9`. */
export function isOwnCell(ref: string, { top, left, bottom, right }: Area): boolean {
  const at = parseRefEx(ref);
  return (
    at !== null &&
    at.row === top &&
    at.col === left &&
    (!at.absRow || top === bottom) &&
    (!at.absCol || left === right)
  );
}

const CELL = String.raw`(?<cell>\$?[A-Z]{1,3}\$?\d{1,7})`;
/** The text may stand in the formula twice, or only as long as it is (`LEFT(A1,3)="abc"`). */
const TEXT_FORMULAS: ReadonlyArray<readonly [TextTest, RegExp]> = [
  ['contains', new RegExp(String.raw`^=NOT\(ISERROR\(SEARCH\((?<text>.+),${CELL}\)\)\)$`, 'is')],
  ['notContains', new RegExp(String.raw`^=ISERROR\(SEARCH\((?<text>.+),${CELL}\)\)$`, 'is')],
  ['beginsWith', new RegExp(String.raw`^=LEFT\(${CELL},LEN\((?<text>.+)\)\)=\k<text>$`, 'is')],
  ['endsWith', new RegExp(String.raw`^=RIGHT\(${CELL},LEN\((?<text>.+)\)\)=\k<text>$`, 'is')],
  ['beginsWith', new RegExp(String.raw`^=LEFT\(${CELL},(?<length>\d+)\)=(?<text>".*")$`, 'is')],
  ['endsWith', new RegExp(String.raw`^=RIGHT\(${CELL},(?<length>\d+)\)=(?<text>".*")$`, 'is')],
];
/** A longer formula is none of these: a text in one has 255 characters at most, and stands there twice. */
const MAX_TEXT_FORMULA = 1200;

/** What a formula (with its `=`) asks of the text of the cells of `box`; `text` is written as in a formula. */
export function readTextFormula(src: string, box: Area): { test: TextTest; text: string } | null {
  if (src.length > MAX_TEXT_FORMULA) {
    return null;
  }
  for (const [test, pattern] of TEXT_FORMULAS) {
    const { cell, text, length } = pattern.exec(src)?.groups ?? {};
    if (cell === undefined || !isOwnCell(cell, box)) {
      continue;
    }
    if (length === undefined || Number(length) === text.slice(1, -1).replace(/""/g, '"').length) {
      return { test, text };
    }
  }
  return null;
}

/** What a formula asks of the content of the cells of `box`, or null. */
export function readContentFormula(src: string, box: Area): ContentTest | null {
  const own = src.slice(1).replace(/\s/g, '').toUpperCase();
  const known = (Object.keys(CONTENT_FORMULAS) as ContentTest[]).find((test) => {
    const [before, after] = CONTENT_FORMULAS[test]('|').split('|');
    const cell = own.slice(before.length, own.length - after.length);
    return own === CONTENT_FORMULAS[test](cell) && isOwnCell(cell, box);
  });
  return known ?? null;
}
