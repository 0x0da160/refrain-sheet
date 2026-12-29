// SPDX-License-Identifier: MIT
/**
 * The year of a date that was typed without one (`12/24`): the days it can
 * name, the same day in another year, and the format that shows the year.
 */
import { formatSerialAsDate } from '../formula/text-format';
import { dateFromText, momentFromText } from '../formula/text-number';
import type { NumberFormat } from './cell/style';

/** A day in one of the years it can be in, as a serial. */
export interface DayInYear {
  year: number;
  serial: number;
}

/** The years a day can be in, the likeliest first: this one, the next and the last. */
export const nearbyYears = (year: number): number[] => [year, year + 1, year - 1];

/** The formats a day without a year gets (`entered-day.ts`), and where the year goes in each. */
const WITH_YEAR: ReadonlyArray<readonly [RegExp, string]> = [
  [/^mm?\/dd?(?![/d])/, 'yyyy/$&'],
  [/^mm?月/, 'yyyy年$&'],
  [/^d([- ])mmmm?(?![-m]| y)/, '$&$1yyyy'],
  [/^mmmm? d(?!,)/, '$&, yyyy'],
];

/** `format` with the year too, or null when it is not one that a day without a year gets. */
export function withYear(format: NumberFormat): NumberFormat | null {
  const { code, dateFormat = '' } = format;
  const found = code === undefined ? WITH_YEAR.find(([short]) => short.test(dateFormat)) : undefined;
  return found ? { ...format, dateFormat: dateFormat.replace(...found) } : null;
}

/** The input of a date moved to `year`, written as it was; null when that year has no such day. */
export function inputInYear(input: string, year: number): string | null {
  if (/^\d{4}[-/年]/.test(input)) {
    const moved = `${year}${input.slice(4)}`;
    return momentFromText(moved) === null ? null : moved;
  }
  if (!/^\d+(\.\d+)?$/.test(input)) {
    return null;
  }
  const [day, time] = input.split('.');
  const written = formatSerialAsDate(Number(day), 'yyyy/m/d');
  const moved = written === null ? null : dateFromText(`${year}${written.slice(4)}`);
  return moved === null ? null : [moved, ...(time === undefined ? [] : [time])].join('.');
}
