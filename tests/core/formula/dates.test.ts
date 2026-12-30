// SPDX-License-Identifier: MIT
/**
 * The date serial system: epoch, leap years, overflow normalization, the UTC
 * timezone policy, `DATEDIF` units, and the volatile-function lifecycle.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  dateDif,
  daysInMonth,
  isLeapYear,
  isValidSerial,
  MAX_SERIAL,
  nowSerial,
  partsToSerial,
  serialToParts,
  todaySerial,
  weekdayOf,
} from '../../../src/core/formula/date';
import { RsfDocument } from '../../../src/core/rsf/document';
import { VOLATILE_FUNCTIONS } from '../../../src/core/formula';
import { DEFAULT_TIMEZONE, localTimeZone } from '../../../src/core/workbook/timezone';
import { DEFAULT_DISPLAY_LANGUAGE } from '../../../src/core/workbook/display-language';

function evaluate(formula: string, cells: Record<string, string> = {}): string {
  const doc = RsfDocument.empty('t.rsf', 10, 6);
  for (const [ref, value] of Object.entries(cells)) {
    doc.setCell(Number(ref.slice(1)) - 1, ref.charCodeAt(0) - 65, value);
  }
  doc.setCell(9, 5, formula);
  return doc.getDisplayValue(9, 5);
}

/** The serial for a date, asserted non-null. */
function serial(year: number, month: number, day: number): number {
  const value = partsToSerial(year, month, day);
  expect(value, `${year}-${month}-${day}`).not.toBeNull();
  return value as number;
}

describe('the serial scale', () => {
  it('counts days as spreadsheets do', () => {
    expect(serial(1900, 1, 1)).toBe(1);
    expect(serial(1900, 3, 1)).toBe(61); // the conventional serial for this date
    expect(serial(2026, 7, 25)).toBe(46228);
    expect(serial(2000, 1, 1)).toBe(36526);
  });

  it('has the 29 February 1900 that spreadsheets share, and a day 0 before 1900', () => {
    expect([31, 32, 59, 60, 61].map((n) => serialToParts(n)!)).toMatchObject([
      { year: 1900, month: 1, day: 31 },
      { year: 1900, month: 2, day: 1 },
      { year: 1900, month: 2, day: 28 },
      { year: 1900, month: 2, day: 29 },
      { year: 1900, month: 3, day: 1 },
    ]);
    expect(serial(1900, 2, 29)).toBe(60);
    expect(serial(1900, 3, 0)).toBe(60);
    // An empty cell has the year 1900, and a time of day alone is on day 0 of it.
    expect(serialToParts(0.5)).toMatchObject({ year: 1900, month: 1, day: 0, hours: 12 });
    expect(evaluate('=YEAR(A1)&"/"&MONTH(A1)&"/"&DAY(A1)')).toBe('1900/1/0');
    expect(evaluate('=TEXT(1,"yyyy-mm-dd ddd")')).toBe('1900-01-01 Sun');
    expect(evaluate('=EOMONTH(DATE(1900,1,15),1)')).toBe('60');
    // It is no leap year where years are measured.
    expect(isLeapYear(1900)).toBe(false);
  });

  it('round-trips calendar fields', () => {
    for (const [y, m, d] of [
      [1900, 1, 1],
      [1999, 12, 31],
      [2000, 2, 29],
      [2026, 7, 25],
      [9999, 12, 31],
    ] as const) {
      const parts = serialToParts(serial(y, m, d));
      expect(parts, `${y}-${m}-${d}`).not.toBeNull();
      expect(parts).toMatchObject({ year: y, month: m, day: d });
    }
  });

  it('bounds the representable range', () => {
    expect(isValidSerial(-1)).toBe(false);
    expect(isValidSerial(0)).toBe(true);
    expect(isValidSerial(MAX_SERIAL)).toBe(true);
    expect(isValidSerial(MAX_SERIAL + 1)).toBe(false);
    expect(partsToSerial(1899, 12, 30)).toBeNull();
    expect(partsToSerial(1900, 1, -1)).toBeNull();
    expect(partsToSerial(10000, 1, 1)).toBeNull();
    expect(partsToSerial(-1, 1, 1)).toBeNull();
  });

  it('handles leap years on the proleptic Gregorian calendar', () => {
    expect(isLeapYear(2000)).toBe(true);
    expect(isLeapYear(2024)).toBe(true);
    expect(isLeapYear(2100)).toBe(false);
    expect(daysInMonth(2024, 2)).toBe(29);
    expect(daysInMonth(2023, 2)).toBe(28);
    expect(daysInMonth(2024, 4)).toBe(30);
  });

  it('reads the time of day from the fractional part', () => {
    const noon = serial(2026, 7, 25) + 0.5;
    expect(serialToParts(noon)).toMatchObject({ day: 25, hours: 12, minutes: 0, seconds: 0 });
    const almost = serial(2026, 7, 25) + 0.9999999;
    expect(serialToParts(almost)?.day).toBe(25);
  });

  it('is the calendar of every day from March 1900 to the last one', () => {
    const wrong: number[] = [];
    const date = new Date(Date.UTC(1900, 2, 1));
    for (let day = 61; day <= MAX_SERIAL; day++) {
      const parts = serialToParts(day)!;
      const same =
        parts.day === date.getUTCDate() &&
        parts.month === date.getUTCMonth() + 1 &&
        parts.year === date.getUTCFullYear() &&
        weekdayOf(day) === date.getUTCDay();
      if (!same) wrong.push(day);
      date.setTime(date.getTime() + 86_400_000);
    }
    expect(wrong).toEqual([]);
    expect(date.getUTCFullYear()).toBe(10_000);
  });
});

describe('DATE normalization', () => {
  it('remaps two-digit years into the 1900s', () => {
    expect(evaluate('=YEAR(DATE(24,1,1))')).toBe('1924');
    expect(evaluate('=YEAR(DATE(0,3,1))')).toBe('1900');
    expect(evaluate('=YEAR(DATE(2024,1,1))')).toBe('2024');
  });

  it('rolls month and day overflow into neighbouring months and years', () => {
    expect(evaluate('=YEAR(DATE(2020,13,1))')).toBe('2021');
    expect(evaluate('=MONTH(DATE(2020,13,1))')).toBe('1');
    expect(evaluate('=MONTH(DATE(2020,0,1))')).toBe('12');
    expect(evaluate('=YEAR(DATE(2020,0,1))')).toBe('2019');
    expect(evaluate('=MONTH(DATE(2020,1,32))')).toBe('2');
    // The conventional "last day of the month" idiom.
    expect(evaluate('=DAY(DATE(2020,3,0))')).toBe('29'); // 2020 is a leap year
    expect(evaluate('=DAY(DATE(2021,3,0))')).toBe('28');
  });

  it('reports an out-of-range date as #NUM!', () => {
    // 1899 is inside the two-digit-year window, so DATE(1899,1,1) means the
    // year 3799 — a valid date. A 1899 calendar date cannot be written with
    // DATE at all, which is a property of the function, not of the scale.
    expect(evaluate('=YEAR(DATE(1899,1,1))')).toBe('3799');
    expect(evaluate('=DATE(10000,1,1)')).toBe('#NUM!');
    expect(evaluate('=DATE(-1,1,1)')).toBe('#NUM!');
    expect(evaluate('=DATE(1900,1,-40)')).toBe('#NUM!'); // rolls before the epoch
    expect(evaluate('=YEAR(-1)')).toBe('#NUM!');
    expect(evaluate('=MONTH(99999999)')).toBe('#NUM!');
  });
});

describe('DATEDIF', () => {
  const d = (y: number, m: number, day: number): number => serial(y, m, day);

  it('counts elapsed days', () => {
    expect(dateDif(d(2020, 1, 1), d(2020, 1, 31), 'D')).toBe(30);
    expect(dateDif(d(2020, 1, 1), d(2020, 1, 1), 'D')).toBe(0);
  });

  it('counts complete years and months', () => {
    expect(dateDif(d(2020, 1, 31), d(2021, 1, 30), 'Y')).toBe(0); // one day short
    expect(dateDif(d(2020, 1, 31), d(2021, 1, 31), 'Y')).toBe(1);
    expect(dateDif(d(2020, 1, 31), d(2021, 3, 1), 'Y')).toBe(1);
    expect(dateDif(d(2020, 1, 15), d(2020, 4, 14), 'M')).toBe(2);
    expect(dateDif(d(2020, 1, 15), d(2020, 4, 15), 'M')).toBe(3);
  });

  it('supports YM, YD, and MD', () => {
    expect(dateDif(d(2020, 1, 15), d(2022, 4, 20), 'YM')).toBe(3);
    expect(dateDif(d(2020, 1, 15), d(2022, 4, 20), 'MD')).toBe(5);
    // 2022-01-15 (the last anniversary) to 2022-04-20 is 16 + 28 + 31 + 20.
    expect(dateDif(d(2020, 1, 15), d(2022, 4, 20), 'YD')).toBe(95);
    // Borrowed from a month that is shorter than the first day: 1 + 29 − 31.
    expect(dateDif(d(2020, 1, 31), d(2020, 3, 1), 'MD')).toBe(-1);
    expect(dateDif(d(2012, 3, 29), d(2013, 3, 28), 'MD')).toBe(27);
    expect(dateDif(d(2012, 11, 20), d(2013, 1, 10), 'MD')).toBe(21);
    // The anniversary of a leap day is 1 March.
    expect(dateDif(d(2012, 2, 29), d(2013, 3, 1), 'YD')).toBe(0);
    expect(dateDif(d(2012, 2, 29), d(2013, 2, 28), 'YD')).toBe(365);
  });

  it('rejects reversed ranges and unknown units', () => {
    expect(dateDif(d(2021, 1, 1), d(2020, 1, 1), 'D')).toBeNull();
    expect(evaluate('=DATEDIF(DATE(2021,1,1),DATE(2020,1,1),"D")')).toBe('#NUM!');
    expect(evaluate('=DATEDIF(DATE(2020,1,1),DATE(2021,1,1),"Q")')).toBe('#VALUE!');
    expect(evaluate('=DATEDIF(DATE(2020,1,1),DATE(2021,1,1),"y")')).toBe('1'); // case-insensitive
  });
});

describe('EDATE and EOMONTH', () => {
  it('EDATE moves by whole months, keeping the day or clamping it to the month end', () => {
    expect(evaluate('=EDATE(DATE(2024,1,15),1)')).toBe(String(serial(2024, 2, 15)));
    expect(evaluate('=EDATE(DATE(2024,1,31),1)')).toBe(String(serial(2024, 2, 29)));
    expect(evaluate('=EDATE(DATE(2023,1,31),1)')).toBe(String(serial(2023, 2, 28)));
    expect(evaluate('=EDATE(DATE(2024,3,31),-1)')).toBe(String(serial(2024, 2, 29)));
    expect(evaluate('=EDATE(DATE(2024,11,30),3)')).toBe(String(serial(2025, 2, 28)));
    expect(evaluate('=EDATE(DATE(2024,5,10),-17)')).toBe(String(serial(2022, 12, 10)));
  });

  it('EOMONTH gives the last day of the month', () => {
    expect(evaluate('=EOMONTH(DATE(2024,2,10),0)')).toBe(String(serial(2024, 2, 29)));
    expect(evaluate('=EOMONTH(DATE(2024,1,15),-1)')).toBe(String(serial(2023, 12, 31)));
    expect(evaluate('=EOMONTH(DATE(2024,1,31),1)')).toBe(String(serial(2024, 2, 29)));
    expect(evaluate('=EOMONTH(DATE(2024,12,1),2)')).toBe(String(serial(2025, 2, 28)));
    expect(evaluate('=EOMONTH(DATE(9999,12,1),0)')).toBe(String(serial(9999, 12, 31)));
  });

  it('drop the time of day and truncate months toward zero', () => {
    expect(evaluate('=EDATE(DATE(2024,1,15)+0.5,1)')).toBe(String(serial(2024, 2, 15)));
    expect(evaluate('=EDATE(DATE(2024,1,15),1.9)')).toBe(String(serial(2024, 2, 15)));
    expect(evaluate('=EDATE(DATE(2024,1,15),-1.9)')).toBe(String(serial(2023, 12, 15)));
    expect(evaluate('=EOMONTH(DATE(2024,1,15)+0.75,0)')).toBe(String(serial(2024, 1, 31)));
  });

  it('report a date out of range as #NUM! and a non-number as #VALUE!', () => {
    expect(evaluate('=EDATE(DATE(9999,12,1),1)')).toBe('#NUM!');
    expect(evaluate('=EOMONTH(-1,0)')).toBe('#NUM!');
    expect(evaluate('=EDATE(DATE(2024,1,1),A1)', { A1: '1E+300' })).toBe('#NUM!');
    expect(evaluate('=EDATE("soon",1)')).toBe('#VALUE!');
    expect(evaluate('=EOMONTH(DATE(2024,1,1),"x")')).toBe('#VALUE!');
  });
});

describe('the UTC timezone policy', () => {
  it('computes the same serial regardless of the host timezone', () => {
    // Every conversion goes through Date.UTC / getUTC*, so a serial is a pure
    // function of its calendar fields. Building the same date via two paths
    // that a local-time implementation would disagree on must agree here.
    const viaFields = serial(2026, 7, 25);
    const viaOverflow = serial(2026, 6, 55); // 25 July expressed as 55 June
    expect(viaOverflow).toBe(viaFields);
    const parts = serialToParts(viaFields);
    expect(parts).toMatchObject({ year: 2026, month: 7, day: 25 });
  });

  it('TODAY and NOW read the clock as UTC', () => {
    const noon2026 = Date.UTC(2026, 6, 25, 12, 0, 0);
    expect(todaySerial(noon2026)).toBe(serial(2026, 7, 25));
    expect(nowSerial(noon2026)).toBeCloseTo(serial(2026, 7, 25) + 0.5, 9);
    // Just before UTC midnight is still the same UTC day, whatever the host's
    // local date happens to be.
    expect(todaySerial(Date.UTC(2026, 6, 25, 23, 59, 59))).toBe(serial(2026, 7, 25));
    expect(todaySerial(Date.UTC(2026, 6, 26, 0, 0, 0))).toBe(serial(2026, 7, 26));
  });
});

describe('weekdayOf', () => {
  it('returns 0 (Sunday) through 6 (Saturday), matching a known week', () => {
    // 2026-07-19 through 2026-07-25 is Sunday through Saturday.
    const sunday = serial(2026, 7, 19);
    for (let i = 0; i < 7; i++) {
      expect(weekdayOf(sunday + i)).toBe(i);
    }
  });

  it('truncates a fractional serial (a date-with-time value) to the day', () => {
    expect(weekdayOf(serial(2026, 7, 25) + 0.75)).toBe(weekdayOf(serial(2026, 7, 25)));
  });

  it('returns null outside the representable date range', () => {
    expect(weekdayOf(-1)).toBeNull();
    expect(weekdayOf(MAX_SERIAL + 1)).toBeNull();
  });
});

describe('the workbook timezone', () => {
  afterEach(() => vi.useRealTimers());

  it('defaults a new workbook to the local timezone and a loaded one with none stored to UTC', () => {
    const fresh = RsfDocument.empty('t.rsf', 2, 2);
    expect(fresh.timezone).toBe(localTimeZone());

    const bytes = RsfDocument.empty('t.rsf', 2, 2).toBytes();
    const reloaded = RsfDocument.fromBytes(bytes, 't.rsf');
    expect(reloaded.ok).toBe(true);
    if (reloaded.ok) expect(reloaded.doc.timezone).toBe(DEFAULT_TIMEZONE);
  });

  it('ignores an unresolvable zone name and a no-op change to the current zone', () => {
    const doc = RsfDocument.empty('t.rsf', 2, 2);
    const before = doc.timezone;
    doc.setTimezone('Not/AZone');
    expect(doc.timezone).toBe(before);
    doc.setTimezone(before);
    expect(doc.timezone).toBe(before);
    expect(doc.isDirty).toBe(false);
  });

  it('shifts TODAY()/NOW() to the stored zone, recalculates, and marks the document dirty', () => {
    vi.useFakeTimers();
    // 2026-01-01T23:00:00Z: still Jan 1 in UTC, already Jan 2 in Asia/Tokyo (UTC+9).
    vi.setSystemTime(Date.UTC(2026, 0, 1, 23, 0, 0));
    const doc = RsfDocument.empty('t.rsf', 2, 2);
    doc.setTimezone(DEFAULT_TIMEZONE);
    doc.setCell(0, 0, '=TODAY()');
    const utcToday = partsToSerial(2026, 0 + 1, 1);
    expect(Number(doc.getDisplayValue(0, 0))).toBe(utcToday);

    doc.markSaved();
    doc.setTimezone('Asia/Tokyo');
    expect(doc.timezone).toBe('Asia/Tokyo');
    expect(doc.isDirty).toBe(true); // the zone is stored in the file
    const tokyoToday = partsToSerial(2026, 0 + 1, 2);
    expect(Number(doc.getDisplayValue(0, 0))).toBe(tokyoToday);
  });

  it('round-trips a saved timezone through toBytes()/fromBytes()', () => {
    const doc = RsfDocument.empty('t.rsf', 2, 2);
    doc.setTimezone('Asia/Tokyo');
    const reloaded = RsfDocument.fromBytes(doc.toBytes(), 't.rsf');
    expect(reloaded.ok).toBe(true);
    if (reloaded.ok) expect(reloaded.doc.timezone).toBe('Asia/Tokyo');
  });
});

describe('the workbook display language', () => {
  it('defaults a new workbook (and one loaded with none stored) to English', () => {
    const fresh = RsfDocument.empty('t.rsf', 2, 2);
    expect(fresh.displayLanguage).toBe(DEFAULT_DISPLAY_LANGUAGE);

    const bytes = RsfDocument.empty('t.rsf', 2, 2).toBytes();
    const reloaded = RsfDocument.fromBytes(bytes, 't.rsf');
    expect(reloaded.ok).toBe(true);
    if (reloaded.ok) expect(reloaded.doc.displayLanguage).toBe('en');
  });

  it('honors an explicit display language passed at creation', () => {
    const doc = RsfDocument.empty('t.rsf', 2, 2, undefined, 'ja');
    expect(doc.displayLanguage).toBe('ja');
  });

  it('a no-op change to the current language does not recalculate or dirty the document', () => {
    const doc = RsfDocument.empty('t.rsf', 2, 2);
    doc.setCell(0, 0, '=TEXT(DATE(2026,7,25),"dddd")');
    doc.markSaved();
    doc.setDisplayLanguage(doc.displayLanguage);
    expect(doc.displayLanguage).toBe('en');
    expect(doc.isDirty).toBe(false);
  });

  it("changes TEXT()'s ddd/dddd output, recalculates, and marks the document dirty", () => {
    const doc = RsfDocument.empty('t.rsf', 2, 2);
    doc.setCell(0, 0, '=TEXT(DATE(2026,7,25),"dddd")'); // a Saturday
    expect(doc.getDisplayValue(0, 0)).toBe('Saturday');

    doc.markSaved();
    doc.setDisplayLanguage('ja');
    expect(doc.displayLanguage).toBe('ja');
    expect(doc.isDirty).toBe(true); // the language is stored in the file
    expect(doc.getDisplayValue(0, 0)).toBe('土曜日');
  });

  it('round-trips a saved display language through toBytes()/fromBytes()', () => {
    const doc = RsfDocument.empty('t.rsf', 2, 2);
    doc.setDisplayLanguage('ja');
    const reloaded = RsfDocument.fromBytes(doc.toBytes(), 't.rsf');
    expect(reloaded.ok).toBe(true);
    if (reloaded.ok) expect(reloaded.doc.displayLanguage).toBe('ja');
  });
});

describe('volatile functions', () => {
  it('marks exactly the clock and the random numbers as volatile', () => {
    expect([...VOLATILE_FUNCTIONS].sort()).toEqual(['NOW', 'RAND', 'RANDARRAY', 'RANDBETWEEN', 'TODAY']);
  });

  it('agree with each other within one recalculation', () => {
    const doc = RsfDocument.empty('t.rsf', 5, 5);
    doc.setCell(0, 0, '=TODAY()');
    doc.setCell(0, 1, '=TODAY()');
    doc.setCell(0, 2, '=NOW()');
    expect(doc.getDisplayValue(0, 0)).toBe(doc.getDisplayValue(0, 1));
    expect(Math.floor(Number(doc.getDisplayValue(0, 2)))).toBe(Number(doc.getDisplayValue(0, 0)));
  });

  it('hold still until an edit or an explicit recalculation', () => {
    const doc = RsfDocument.empty('t.rsf', 5, 5);
    doc.setCell(0, 0, '=NOW()');
    const first = doc.getDisplayValue(0, 0);
    // Reading again does not advance the clock: there is no timer.
    expect(doc.getDisplayValue(0, 0)).toBe(first);
    expect(doc.getDisplayValue(0, 0)).toBe(first);
    // recalculate() is the explicit path and must not dirty the document.
    doc.markSaved();
    doc.recalculate();
    expect(doc.isDirty).toBe(false);
    expect(Number(doc.getDisplayValue(0, 0))).toBeGreaterThanOrEqual(Number(first));
  });
});
