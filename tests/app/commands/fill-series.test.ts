// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * AutoFill series: the inference core (numbers, dates and numbered text;
 * precision, fallbacks) and the command-level fill flow (vertical and
 * horizontal continuation, formula reference translation, one-seed copy,
 * ambiguous fallback, undo/redo, and a CSV that stays a CSV).
 */
import { describe, expect, it, vi } from 'vitest';
import { AppState } from '../../../src/app/state';
import { Commands, type UiPort } from '../../../src/app/commands';
import { inferFillSeries, inferLinearSeries, seriesValueAt } from '../../../src/core/fill-series';
import { RsfDocument } from '../../../src/core/rsf/document';
import { doc as csvDoc, saved, utf8 } from '../../support/helpers';
import { editingUi } from '../../support/command-sheet';

function rsfSheet(values: string[][], ui: UiPort = editingUi()) {
  const state = new AppState();
  const commands = new Commands(state, ui, document);
  const doc = RsfDocument.empty('t.rsf', Math.max(values.length, 8), Math.max(values[0].length, 8));
  for (let r = 0; r < values.length; r++) {
    for (let c = 0; c < values[r].length; c++) {
      doc.setCell(r, c, values[r][c]);
    }
  }
  doc.markSaved();
  const tab = state.addTab('t.rsf', doc, null);
  return { state, commands, tab, doc };
}

describe('linear series inference', () => {
  it('infers +1 from 1,2,3 and continues it', () => {
    const spec = inferLinearSeries(['1', '2', '3']);
    expect(spec).not.toBeNull();
    expect(spec!.step).toBe(1);
    expect(seriesValueAt(spec!, 1)).toBe('4');
    expect(seriesValueAt(spec!, 3)).toBe('6');
  });

  it('infers +2 from 2,4 and -3 from 10,7', () => {
    expect(inferLinearSeries(['2', '4'])!.step).toBe(2);
    const down = inferLinearSeries(['10', '7'])!;
    expect(down.step).toBe(-3);
    expect(seriesValueAt(down, 1)).toBe('4');
    expect(seriesValueAt(down, 2)).toBe('1');
    expect(seriesValueAt(down, 3)).toBe('-2');
  });

  it('preserves decimal precision (0.1, 0.2 → 0.3, not float noise)', () => {
    const spec = inferLinearSeries(['0.1', '0.2'])!;
    expect(seriesValueAt(spec, 1)).toBe('0.3');
    expect(seriesValueAt(spec, 8)).toBe('1.0');
  });

  it('requires at least two seeds and a constant step', () => {
    expect(inferLinearSeries(['5'])).toBeNull(); // one seed: no series
    expect(inferLinearSeries(['1', '2', '4'])).toBeNull(); // non-constant step
    expect(inferLinearSeries(['a', 'b'])).toBeNull(); // non-numeric
    expect(inferLinearSeries(['1', 'x'])).toBeNull(); // mixed
  });
});

/** The first `count` values after the seeds; null when the seeds start no series. */
function goesOn(seeds: string[], count = 3): Array<string | null> | null {
  const series = inferFillSeries(seeds);
  return series && Array.from({ length: count }, (_, i) => series(i + 1));
}

describe('date and numbered-text series', () => {
  it.each([
    [
      ['2026-12-30', '2026-12-31'],
      ['2027-01-01', '2027-01-02', '2027-01-03'],
    ],
    [
      ['2026/1/8', '2026/1/15'],
      ['2026/1/22', '2026/1/29', '2026/2/5'],
    ],
    [
      ['2026/01/10', '2026/01/09'],
      ['2026/01/08', '2026/01/07', '2026/01/06'],
    ],
    [
      ['2026年10月30日', '2026年10月31日'],
      ['2026年11月1日', '2026年11月2日', '2026年11月3日'],
    ],
    // One day of the month, months apart: by months, and by years.
    [
      ['2026-11-25', '2026-12-25'],
      ['2027-01-25', '2027-02-25', '2027-03-25'],
    ],
    [
      ['2024-04-01', '2025-04-01'],
      ['2026-04-01', '2027-04-01', '2028-04-01'],
    ],
    // A month too short for the day takes its last one, and the next is not affected.
    [
      ['2025-12-30', '2026-01-30'],
      ['2026-02-28', '2026-03-30', '2026-04-30'],
    ],
    // The last day of each month stays the last day.
    [
      ['2026-01-31', '2026-02-28'],
      ['2026-03-31', '2026-04-30', '2026-05-31'],
    ],
  ])('%j continues %j', (seeds, next) => {
    expect(goesOn(seeds)).toEqual(next);
  });

  it.each([
    [
      ['item-1', 'item-2'],
      ['item-3', 'item-4', 'item-5'],
    ],
    [
      ['No.08', 'No.09'],
      ['No.10', 'No.11', 'No.12'],
    ],
    [
      ['Q1 2', 'Q1 4', 'Q1 6'],
      ['Q1 8', 'Q1 10', 'Q1 12'],
    ],
    [
      ['第1', '第2'],
      ['第3', '第4', '第5'],
    ],
    [
      ['1-1', '1-2'],
      ['1-3', '1-4', '1-5'],
    ],
    [
      ['v1.2.9', 'v1.2.10'],
      ['v1.2.11', 'v1.2.12', 'v1.2.13'],
    ],
    [
      ['0x10', '0x11'],
      ['0x12', '0x13', '0x14'],
    ],
    // Counting down ends at 0.
    [
      ['T-2', 'T-1'],
      ['T-0', null, null],
    ],
  ])('%j continues %j', (seeds, next) => {
    expect(goesOn(seeds)).toEqual(next);
  });

  it.each([
    ['one seed', ['item-1']],
    ['steps that differ', ['item-1', 'item-2', 'item-4']],
    ['another text before the number', ['item-1', 'part-2']],
    ['zeros on some only', ['item-01', 'item-2']],
    ['text without a number', ['Mon', 'Tue']],
    ['a number and a text', ['1', 'item-2']],
    ['times', ['10:55', '10:56']],
    ['a date with a time', ['2026-12-08 10:00', '2026-12-08 10:01']],
    ['short dates', ['12/30', '12/31']],
    ['a year and a month', ['2026-11', '2026-12']],
    ['prices', ['$1,800', '$1,900']],
    ['one decimal', ['v1.8', 'v1.9']],
    ['dates written in two ways', ['2026-12-08', '2026/12/09']],
    ['a day that does not exist', ['2026-02-29', '2026-02-30']],
    ['IDs longer than a number keeps', ['ID1234567890123456', 'ID1234567890123457']],
    ['numbers longer than a number keeps', ['12345678901234567', '12345678901234568']],
  ])('%s start no series', (_what, seeds) => {
    expect(goesOn(seeds)).toBeNull();
  });

  it('keeps the seeds of a long run in step', () => {
    expect(inferFillSeries(['2026-01-31', '2026-03-31'])!(1200)).toBe('2226-03-31');
    expect(inferFillSeries(['9999-12-30', '9999-12-31'])!(1)).toBeNull();
  });
});

describe('AutoFill command (RSF)', () => {
  it('continues a vertical numeric series instead of copying', async () => {
    const { commands, tab, doc } = rsfSheet([['1'], ['2'], ['3']]);
    // Source = the three seeds; destination extends to row 5.
    await commands.applyFill(
      tab,
      { top: 0, left: 0, bottom: 2, right: 0 },
      { top: 0, left: 0, bottom: 5, right: 0 },
    );
    expect(doc.getValue(3, 0)).toBe('4');
    expect(doc.getValue(4, 0)).toBe('5');
    expect(doc.getValue(5, 0)).toBe('6');
  });

  it('continues a horizontal numeric series', async () => {
    const { commands, tab, doc } = rsfSheet([['2', '4']]);
    await commands.applyFill(
      tab,
      { top: 0, left: 0, bottom: 0, right: 1 },
      { top: 0, left: 0, bottom: 0, right: 4 },
    );
    expect(doc.getValue(0, 2)).toBe('6');
    expect(doc.getValue(0, 3)).toBe('8');
    expect(doc.getValue(0, 4)).toBe('10');
  });

  it('one numeric seed copies its value (no implicit series)', async () => {
    const { commands, tab, doc } = rsfSheet([['7']]);
    await commands.applyFill(
      tab,
      { top: 0, left: 0, bottom: 0, right: 0 },
      { top: 0, left: 0, bottom: 3, right: 0 },
    );
    expect(doc.getValue(1, 0)).toBe('7');
    expect(doc.getValue(3, 0)).toBe('7');
  });

  it('formula sequences keep reference translation, never numeric-series inference', async () => {
    const { commands, tab, doc } = rsfSheet([
      ['', '=A1'],
      ['', '=A2'],
    ]);
    await commands.applyFill(
      tab,
      { top: 0, left: 1, bottom: 1, right: 1 },
      { top: 0, left: 1, bottom: 3, right: 1 },
    );
    expect(doc.getValue(2, 1)).toBe('=A3');
    expect(doc.getValue(3, 1)).toBe('=A4');
  });

  it('non-numeric seeds fall back to copy/tile', async () => {
    const { commands, tab, doc } = rsfSheet([['x'], ['y']]);
    await commands.applyFill(
      tab,
      { top: 0, left: 0, bottom: 1, right: 0 },
      { top: 0, left: 0, bottom: 3, right: 0 },
    );
    // The two-row pattern tiles: x, y, x, y.
    expect(doc.getValue(2, 0)).toBe('x');
    expect(doc.getValue(3, 0)).toBe('y');
  });

  it('is a single undoable operation', async () => {
    const { commands, state, tab, doc } = rsfSheet([['1'], ['2']]);
    await commands.applyFill(
      tab,
      { top: 0, left: 0, bottom: 1, right: 0 },
      { top: 0, left: 0, bottom: 4, right: 0 },
    );
    expect(doc.getValue(4, 0)).toBe('5');
    state.undo(tab);
    expect(doc.getValue(2, 0)).toBe('');
    expect(doc.getValue(4, 0)).toBe('');
  });

  it('leaves the cells past the end of a series as they are', async () => {
    const { commands, tab, doc } = rsfSheet([['T-1'], ['T-0'], ['keep']]);
    await commands.applyFill(
      tab,
      { top: 0, left: 0, bottom: 1, right: 0 },
      { top: 0, left: 0, bottom: 3, right: 0 },
    );
    expect([doc.getValue(2, 0), doc.getValue(3, 0)]).toEqual(['keep', '']);
  });

  it('continues a series in a CSV without converting it', async () => {
    const ui = editingUi({ confirmConvert: vi.fn(async () => false) });
    const state = new AppState();
    const commands = new Commands(state, ui, document);
    const source = csvDoc('001;2026-12-30\n002;2026-12-31\n;\n;\n');
    const tab = state.addTab('t.csv', source, null);
    const applied = await commands.applyFill(
      tab,
      { top: 0, left: 0, bottom: 1, right: 1 },
      { top: 0, left: 0, bottom: 3, right: 1 },
    );
    expect(applied).toBe(true);
    expect(ui.confirmConvert).not.toHaveBeenCalled();
    expect(saved(source)).toEqual(utf8('001;2026-12-30\n002;2026-12-31\n003;2027-01-01\n004;2027-01-02\n'));
    expect(state.selectedRange(tab)).toEqual({ top: 0, left: 0, bottom: 3, right: 1 });
  });
});
