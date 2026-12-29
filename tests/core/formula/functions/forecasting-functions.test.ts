// SPDX-License-Identifier: MIT
/**
 * The FORECAST.ETS functions. The published examples used here have the same
 * digits without a season. With one they are close, not equal. How many of all
 * the compared ones agree is in `knowledge/domains/patterns-groups-and-forecasts.md`.
 */
import { describe, expect, it } from 'vitest';
import { RsfDocument } from '../../../../src/core/rsf/document';

/** The results of `formulas` beside a timeline in A2 and below and its values in B2 and below. */
function results(
  times: readonly string[],
  values: readonly (number | string)[],
  formulas: readonly string[],
) {
  const doc = RsfDocument.empty('t.rsf', 80, 40, 'S');
  times.forEach((time, i) => doc.setCell(i + 1, 0, time));
  values.forEach((value, i) => doc.setCell(i + 1, 1, String(value)));
  formulas.forEach((formula, i) => doc.setCell(i, 4, formula));
  return formulas.map((_, i) => doc.getDisplayValue(i, 4));
}

const numbered = (count: number, from = 1): string[] =>
  Array.from({ length: count }, (_, i) => String(from + i));
const monthly = (count: number, day = 1): string[] =>
  Array.from({ length: count }, (_, i) => `=DATE(2023,${i + 1},${day})`);

/** `formula` with its ranges: `V` for the values and `T` for the timeline. */
const withRanges = (formula: string, count: number): string =>
  formula.replace(/\bV\b/g, `B2:B${count + 1}`).replace(/\bT\b/g, `A2:A${count + 1}`);

const seen = (
  values: readonly (number | string)[],
  formulas: readonly string[],
  times = numbered(values.length),
) =>
  results(
    times,
    values,
    formulas.map((formula) => withRanges(formula, values.length)),
  );

const WEEKLY = [118, 131, 122, 127, 140, 129, 136, 147, 134, 150, 141, 153];
const GROWING = [403, 531, 615, 984, 1254, 1520, 1820, 2251, 2612, 3420, 4189, 5469];
const QUARTERS = [140, 310, 395, 180, 152, 334, 418, 193, 165, 352, 441, 207];
const YEARS = [
  ...[128, 132, 138, 145, 154, 162, 168, 164, 158, 151, 143, 138],
  ...[134, 139, 146, 153, 163, 172, 178, 174, 168, 160, 152, 146],
  ...[141, 146, 154, 162, 172, 181, 188, 184, 177, 169, 160, 154],
];

describe('FORECAST.ETS without a season', () => {
  it('gives the results of published examples', () => {
    const at = (steps: number): string => `=ROUND(FORECAST.ETS(${12 + steps},V,T),2)`;
    expect(seen(WEEKLY, [1, 2, 3, 4].map(at))).toEqual(['151.75', '154.34', '156.93', '159.51']);
    expect(seen(GROWING, ['=FORECAST.ETS(13,V,T,0)', '=FORECAST.ETS(14,V,T,0)'])).toEqual([
      expect.stringMatching(/^6696\.40162295/),
      expect.stringMatching(/^7924\.8248271/),
    ]);
    const downloads = [
      1200, 1260, 1310, 1290, 1380, 1420, 1475, 1460, 1540, 1600, 1580, 1660, 1710, 1695, 1780, 1820, 1810,
      1890,
    ];
    expect(seen(downloads, ['=ROUND(FORECAST.ETS(19,V,T),0)', '=ROUND(FORECAST.ETS(24,V,T),0)'])).toEqual([
      '1922',
      '2120',
    ]);
  });

  it('keeps to the overall trend where the values go up and down', () => {
    expect(seen(YEARS, ['=ROUND(FORECAST.ETS(37,V,T,0),4)'])).toEqual(['154.8136']);
  });

  it('goes on along a straight line, and stays at one value', () => {
    expect(seen([10, 20, 30, 40], ['=FORECAST.ETS(6,V,T)', '=FORECAST.ETS.CONFINT(6,V,T)'])).toEqual([
      '60',
      '0',
    ]);
    expect(seen([5, 5, 5, 5, 5, 5], ['=FORECAST.ETS(9,V,T)', '=FORECAST.ETS.STAT(V,T,4)'])).toEqual([
      '5',
      '0',
    ]);
  });
});

describe('FORECAST.ETS with a season', () => {
  it('follows it, whether it is given or found', () => {
    const [found, given, none] = seen(QUARTERS, [
      '=FORECAST.ETS(15,V,T)',
      '=FORECAST.ETS(15,V,T,4)',
      '=FORECAST.ETS(15,V,T,0)',
    ]).map(Number);
    expect(found).toBe(given);
    // A published example gives 449.8 here, and 185.4 and 232 for the first and the last quarter.
    expect(Math.abs(found - 449.8)).toBeLessThan(1);
    expect(none).toBeLessThan(350);
    const others = seen(QUARTERS, ['=FORECAST.ETS(13,V,T)', '=FORECAST.ETS(16,V,T)']).map(Number);
    expect(Math.abs(others[0] - 185.4)).toBeLessThan(2.5);
    expect(Math.abs(others[1] - 232)).toBeLessThan(2.5);
  });

  it('is exact for a season on a straight line', () => {
    const values = Array.from({ length: 14 }, (_, i) => 100 + 2 * i + [30, -10, 5, -25, 0, 10, -10][i % 7]);
    const formulas = ['=ROUND(FORECAST.ETS(15,V,T,7),6)', '=ROUND(FORECAST.ETS(18,V,T,7),6)'];
    expect(seen(values, formulas)).toEqual(['158', '109']);
    // Not twice through it: without a season.
    expect(Number(seen(values.slice(0, 13), ['=FORECAST.ETS(15,V,T,7)'])[0])).not.toBeCloseTo(158, 0);
  });
});

describe('FORECAST.ETS.SEASONALITY', () => {
  const season = (values: readonly (number | string)[]): string =>
    seen(values, ['=FORECAST.ETS.SEASONALITY(V,T)'])[0];

  it('finds after how many values they repeat', () => {
    expect(season(QUARTERS)).toBe('4');
    expect(season(YEARS)).toBe('12');
    expect(season([142, 165, 171, 158, 96, 138, 168, 174, 161, 92, 145, 163, 169, 164, 99])).toBe('5');
    const days = [
      ...[62, 68, 71, 74, 85, 38, 30, 65, 70, 73, 77, 88, 41, 33],
      ...[64, 72, 76, 79, 90, 40, 35],
    ];
    expect(season(days)).toBe('7');
  });

  it('is 0 where nothing repeats, or not three times', () => {
    expect(season(WEEKLY)).toBe('0');
    expect(season(GROWING)).toBe('0');
    expect(season([31, 32, 33, 35, 36, 38, 39, 40, 42, 43, 43, 45, 45, 45, 46, 46, 48, 49, 50, 51, 52])).toBe(
      '0',
    );
    expect(season(YEARS.slice(0, 24))).toBe('0');
    expect(season([7, 7, 7, 7, 7, 7, 7, 7])).toBe('0');
  });
});

describe('FORECAST.ETS.CONFINT and FORECAST.ETS.STAT', () => {
  it('give the margins of published examples', () => {
    const margins = [13, 14, 15, 16].map((time) => `=ROUND(FORECAST.ETS.CONFINT(${time},V,T),2)`);
    expect(seen(WEEKLY, margins)).toEqual(['12.46', '12.56', '12.66', '12.77']);
    expect(seen(YEARS, ['=ROUND(FORECAST.ETS.CONFINT(37,V,T,0.95,0),4)'])).toEqual(['8.4758']);
    const share = '=ROUND(FORECAST.ETS.CONFINT(13,V,T,0.99)/FORECAST.ETS.CONFINT(13,V,T,0.8),4)';
    expect(seen(WEEKLY, [share])).toEqual([String(Math.round((2.5758293 / 1.2815516) * 10000) / 10000)]);
  });

  it('grow by the season too', () => {
    const [near, far] = seen(QUARTERS, [
      '=FORECAST.ETS.CONFINT(16,V,T)/FORECAST.ETS.CONFINT(13,V,T)',
      '=FORECAST.ETS.CONFINT(1012,V,T)/FORECAST.ETS.CONFINT(13,V,T)',
    ]).map(Number);
    // The sum over each step, which is worked out without going through them.
    const [level, trend, season] = seen(QUARTERS, [
      ...['=FORECAST.ETS.STAT(V,T,1)', '=FORECAST.ETS.STAT(V,T,2)', '=FORECAST.ETS.STAT(V,T,3)'],
    ]).map(Number);
    const grown = (steps: number): number => {
      let sum = 1;
      for (let i = 1; i < steps; i++) {
        sum += (level + i * trend + (i % 4 === 0 ? season : 0)) ** 2;
      }
      return Math.sqrt(sum);
    };
    expect(near).toBeCloseTo(grown(4), 10);
    expect(far).toBeCloseTo(grown(1000), 6);
  });

  it('tell the weights, the errors and the step', () => {
    expect(seen(WEEKLY, ['=TEXTJOIN(",",,FORECAST.ETS.STAT(V,T,{1,2,3,8}))'])).toEqual(['0.126,0.001,0,1']);
    const [mase, smape, mae, rmse] = seen(
      WEEKLY,
      [4, 5, 6, 7].map((type) => `=FORECAST.ETS.STAT(V,T,${type})`),
    ).map(Number);
    expect(rmse).toBeCloseTo(12.46 / 1.96, 2);
    expect(mae).toBeLessThan(rmse);
    const steps = WEEKLY.slice(1).map((value, i) => Math.abs(value - WEEKLY[i]));
    expect(mase).toBeCloseTo(mae / (steps.reduce((sum, step) => sum + step) / steps.length), 10);
    expect(smape).toBeCloseTo(mae / 135, 2);
  });
});

describe('the timeline', () => {
  it('can be days, weeks, months, quarters or hours, in any order', () => {
    const step = '=FORECAST.ETS.STAT(V,T,8)';
    const dates = (count: number, dateOf: (i: number) => string): string[] =>
      Array.from({ length: count }, (_, i) => dateOf(i));
    const line = [10, 20, 30, 40, 50, 60];
    expect(
      seen(
        line,
        ['=FORECAST.ETS(DATE(2025,2,16),V,T)', step],
        dates(6, (i) => `=DATE(2025,1,5)+${7 * i}`),
      ),
    ).toEqual(['70', '7']);
    expect(seen(line, ['=FORECAST.ETS(DATE(2023,8,1),V,T)', step], monthly(6))).toEqual(['80', '31']);
    expect(
      seen(
        line,
        ['=FORECAST.ETS(DATE(2026,7,1),V,T)', step],
        dates(6, (i) => `=DATE(2025,${3 * i + 1},1)`),
      ),
    ).toEqual(['70', '90']);
    expect(
      seen(
        line,
        ['=FORECAST.ETS(DATE(2025,1,1)+7/24,V,T)'],
        dates(6, (i) => `=DATE(2025,1,1)+${i}/24`),
      ),
    ).toEqual(['80']);
    expect(seen([30, 10, 20, 40], ['=FORECAST.ETS(5,V,T)'], ['3', '1', '2', '4'])).toEqual(['50']);
  });

  it('can be typed dates', () => {
    const times = ['2025-01-05', '2025-01-12', '2025-01-19', '2025-01-26'];
    expect(seen([10, 20, 30, 40], ['=FORECAST.ETS("2025-02-02",V,T)'], times)).toEqual(['50']);
  });

  it('takes the last day of each month, and days a month does not have', () => {
    const line = [10, 20, 30, 40, 50, 60];
    const ends = Array.from({ length: 6 }, (_, i) => `=DATE(2023,${i + 2},0)`);
    expect(seen(line, ['=FORECAST.ETS(DATE(2023,7,31),V,T)'], ends)).toEqual(['70']);
    const thirtieths = [
      '=DATE(2023,1,30)',
      '=DATE(2023,2,28)',
      ...[3, 4, 5, 6].map((month) => `=DATE(2023,${month},30)`),
    ];
    expect(seen(line, ['=FORECAST.ETS(DATE(2023,7,30),V,T)'], thirtieths)).toEqual(['70']);
  });

  it('gives a value between two steps, and the last one for the last point', () => {
    expect(seen([10, 20, 30, 40], ['=FORECAST.ETS(5.5,V,T)', '=FORECAST.ETS(4,V,T)'])).toEqual(['55', '40']);
  });

  it('completes missing values, or takes them as 0', () => {
    const times = ['1', '2', '3', '5', '6', '7'];
    const line = [10, 20, 30, 50, 60, 70];
    expect(seen(line, ['=FORECAST.ETS(8,V,T)'], times)).toEqual(['80']);
    expect(seen([10, 20, 30, '', 50, 60], ['=FORECAST.ETS(7,V,T)'])).toEqual(['70']);
    expect(seen([10, 20, 30, '', 50, 60], ['=FORECAST.ETS(7,V,T,1,0)=70'])).toEqual(['FALSE']);
    // More than three in ten.
    expect(seen([10, '', '', 40, 50, 60], ['=FORECAST.ETS(7,V,T)'])).toEqual(['#NUM!']);
  });

  it('brings values of one point together', () => {
    const times = ['1', '1', '2', '3', '4'];
    const values = [5, 15, 20, 30, 40];
    expect(seen(values, ['=FORECAST.ETS(5,V,T)', '=FORECAST.ETS(5,V,T,1,1,1)'], times)).toEqual(['50', '50']);
    const [count, most, middle, least, sum] = [2, 4, 5, 6, 7].map(
      (how) => seen(values, [`=FORECAST.ETS.STAT(V,T,6,0,1,${how})=0`], times)[0],
    );
    expect([count, most, middle, least, sum]).toEqual(['FALSE', 'FALSE', 'TRUE', 'FALSE', 'FALSE']);
  });
});

describe('what is an error', () => {
  const VALUES = [10, 20, 30, 40, 50];

  it('is what the settings and the target do not allow', () => {
    const formulas = [
      '=FORECAST.ETS(4,V,T)',
      '=FORECAST.ETS(6,V,T,-1)',
      '=FORECAST.ETS(6,V,T,2.5)',
      '=FORECAST.ETS(6,V,T,8761)',
      '=FORECAST.ETS(6,V,T,1,2)',
      '=FORECAST.ETS(6,V,T,1,1,0)',
      '=FORECAST.ETS(6,V,T,1,1,8)',
      '=FORECAST.ETS.CONFINT(6,V,T,1)',
      '=FORECAST.ETS.CONFINT(6,V,T,0)',
      '=FORECAST.ETS.STAT(V,T,0)',
      '=FORECAST.ETS.STAT(V,T,9)',
    ];
    expect(seen(VALUES, formulas)).toEqual(formulas.map(() => '#NUM!'));
    expect(
      seen(VALUES, ['=FORECAST.ETS("x",V,T)', '=FORECAST.ETS(6,V,A2:A5)', '=FORECAST.ETS(6,V,T,NA())']),
    ).toEqual(['#VALUE!', '#N/A', '#N/A']);
  });

  it('is what the values and the timeline cannot be', () => {
    expect(seen(VALUES, ['=FORECAST.ETS(9,V,T)'], ['1', '2', '4.5', '5', '6'])).toEqual(['#NUM!']);
    expect(seen([10], ['=FORECAST.ETS(9,V,T)'])).toEqual(['#NUM!']);
    expect(seen(VALUES, ['=FORECAST.ETS(9,V,T)'], ['1', '1', '1', '1', '1'])).toEqual(['#NUM!']);
    expect(seen([10, 'x', 30, 40, 50], ['=FORECAST.ETS(9,V,T)'])).toEqual(['#VALUE!']);
    expect(seen([10, '=1/0', 30, 40, 50], ['=FORECAST.ETS(9,V,T)'])).toEqual(['#DIV/0!']);
    expect(seen(VALUES, ['=FORECAST.ETS(9,V,T)'], ['1', '2', '', '4', '5'])).toEqual(['#NUM!']);
  });
});

it('works out a column of forecasts from one long history without taking long', () => {
  const doc = RsfDocument.empty('t.rsf', 20_100, 8, 'S');
  doc.setCell(0, 0, '=SEQUENCE(20000)');
  doc.setCell(0, 1, '=A1:A20000+10*MOD(A1:A20000,24)+MOD(A1:A20000*7919,13)/9');
  const start = performance.now();
  doc.setCell(0, 3, '=FORECAST.ETS(SEQUENCE(300)+20000,B1:B20000,A1:A20000)');
  for (let row = 0; row < 300; row++) {
    doc.setCell(row, 5, `=FORECAST.ETS(20001+${row},B1:B20000,A1:A20000)`);
  }
  expect(doc.getDisplayValue(299, 5)).toBe(doc.getDisplayValue(299, 3));
  expect(performance.now() - start).toBeLessThan(40_000);
}, 60_000);
