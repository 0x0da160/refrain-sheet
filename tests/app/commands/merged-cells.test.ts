// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * Merged cells while a person works on the sheet: merging and unmerging,
 * selecting, writing, copying, pasting, moving, sorting and undoing.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ClipboardController } from '../../../src/app/clipboard-controller';
import { t } from '../../../src/app/i18n';
import { SortCommands } from '../../../src/app/commands/sort';
import type { Tab } from '../../../src/app/state';
import type { CellRange } from '../../../src/core/clipboard';
import { parsePrintArea, printAreaToText } from '../../../src/core/workbook/print-area';
import type { RsfDocument } from '../../../src/core/rsf/document';
import type { SheetSort } from '../../../src/core/workbook/sort';
import { editingUi, openRsfSheet } from '../../support/command-sheet';
import { doc as csvDoc } from '../../support/helpers';

const at = (text: string): CellRange => {
  const range = parsePrintArea(text);
  if (!range) throw new Error(`not a range: ${text}`);
  return range;
};
const corner = (text: string): { row: number; col: number } => ({ row: at(text).top, col: at(text).left });

const empty = (rows: number, cols: number): string[][] =>
  Array.from({ length: rows }, () => Array.from({ length: cols }, () => ''));

/** An open worksheet with `values`, `merged` blocks, and what a person does to it. */
function open(values: string[][], merged = '') {
  const confirm = vi.fn(async (..._texts: string[]) => true);
  const notify = vi.fn();
  const sheet = openRsfSheet(values, editingUi({ confirm, notify }));
  const { state, commands, tab, doc } = sheet;
  const said: string[] = [];
  state.announce = (text) => said.push(text);
  if (merged) {
    doc.setMergesOn(undefined, merged.split(' ').map(at));
    doc.markSaved();
  }
  const select = (text: string): void => {
    const { top, left, bottom, right } = at(text);
    state.setSelection(tab, { row: top, col: left }, { row: bottom, col: right });
  };
  return {
    ...sheet,
    confirm,
    notify,
    said,
    select,
    merges: () => doc.activeSheet.merges.map(printAreaToText).join(' '),
    selected: () => {
      const range = state.selectedRange(tab);
      return range && printAreaToText(range);
    },
    cells: () =>
      Array.from({ length: doc.rowCount }, (_, r) =>
        Array.from({ length: doc.columnCount }, (__, c) => doc.getValue(r, c)).join('|'),
      ),
    async run(id: Parameters<typeof commands.run>[0], text: string) {
      select(text);
      await commands.run(id);
    },
  };
}

describe('Format > Merge Cells', () => {
  it('shows the selected cells as one, in one undo step', async () => {
    const s = open([
      ['Title', '', ''],
      ['a', 'b', 'c'],
    ]);
    await s.run('format.mergeCells', 'A1:C1');
    expect(s.confirm).not.toHaveBeenCalled();
    expect(s.merges()).toBe('A1:C1');
    expect(s.selected()).toBe('A1:C1');
    expect(s.doc.isDirty).toBe(true);
    s.state.undo(s.tab);
    expect(s.merges()).toBe('');
    s.state.redo(s.tab);
    expect(s.merges()).toBe('A1:C1');
  });

  it('asks before other values are deleted, and does nothing when the answer is no', async () => {
    const s = open([
      ['a', 'b'],
      ['c', ''],
    ]);
    s.confirm.mockResolvedValueOnce(false);
    await s.run('format.mergeCells', 'A1:B2');
    expect(s.confirm).toHaveBeenCalledWith(
      t('dialog.mergeCells.title'),
      t('dialog.mergeCells.message', { range: 'A1:B2', cell: 'A1', n: '2' }),
      t('dialog.mergeCells.ok'),
      t('dialog.mergeCells.cancel'),
    );
    expect(s.merges()).toBe('');
    expect(s.doc.isDirty).toBe(false);
    await s.run('format.mergeCells', 'A1:B2');
    expect(s.merges()).toBe('A1:B2');
    expect(s.cells()).toEqual(['a|', '|']);
    s.state.undo(s.tab);
    expect(s.cells()).toEqual(['a|b', 'c|']);
  });

  it('keeps the first value in reading order, with its look and the formulas that read it', async () => {
    const s = open([
      ['', '', '=B2*2'],
      ['', '21', ''],
    ]);
    s.select('B2:B2');
    await s.commands.run('format.bold');
    await s.run('format.mergeCells', 'A1:B2');
    expect(s.confirm).not.toHaveBeenCalled();
    expect(s.cells()).toEqual(['21||=A1*2', '||']);
    expect(s.doc.getStyle(0, 0)?.bold).toBe(true);
    expect(s.doc.getDisplayValue(0, 2)).toBe('42');
    s.state.undo(s.tab);
    expect(s.cells()).toEqual(['||=B2*2', '|21|']);
    expect(s.doc.getStyle(0, 0)?.bold ?? false).toBe(false);
  });

  it('takes in the merged cells it touches', async () => {
    const s = open(empty(5, 4), 'B1:C2 D4:D5');
    await s.run('format.mergeCells', 'A1:B1');
    expect(s.merges()).toBe('A1:C2 D4:D5');
  });

  it('is off for what is one cell already, and Unmerge where nothing is merged', () => {
    const s = open(empty(4, 4), 'A1:B1');
    const blocked = (): string[] =>
      (['format.mergeCells', 'format.unmergeCells'] as const).map((id) =>
        s.commands.isEnabled(id) ? '' : (s.commands.disabledReason(id) ?? '?'),
      );
    s.select('A1:A1');
    expect(blocked()).toEqual([t('menu.format.mergeCellsTooltip'), '']);
    s.select('D4:D4');
    expect(blocked()).toEqual([t('menu.format.mergeCellsTooltip'), t('menu.format.unmergeCellsTooltip')]);
    s.select('A1:C1');
    expect(blocked()).toEqual(['', '']);
  });

  it('is refused among sorted rows and with rows hidden by a filter', async () => {
    const s = open([['n'], ['2'], ['1'], [''], ['']].map((row) => [...row, '']));
    await s.run('format.mergeCells', 'A4:B4');
    expect(s.merges()).toBe('A4:B4');
    s.state.setSort(s.tab, sorted('A1:B3'));
    await s.run('format.mergeCells', 'A2:B2');
    expect(s.notify).toHaveBeenLastCalledWith(t('notify.sortedRangeReadOnly'), 'warn');
    s.state.setSort(s.tab, null);
    vi.spyOn(s.state, 'hiddenRows').mockReturnValue(new Set([2]));
    await s.run('format.mergeCells', 'A2:A4');
    expect(s.notify).toHaveBeenLastCalledWith(t('notify.mergeFiltered'), 'warn');
    await s.run('format.unmergeCells', 'A3:A4');
    expect(s.merges()).toBe('A4:B4');
  });

  it('waits for a protected file or sheet to be unlocked', async () => {
    const s = open(empty(3, 3));
    s.tab.readOnly = true;
    const asked = vi.spyOn(s.ui, 'requestEditing').mockResolvedValueOnce(false);
    await s.run('format.mergeCells', 'A1:B1');
    expect(asked).toHaveBeenCalledOnce();
    expect(s.merges()).toBe('');
    s.tab.readOnly = false;
    s.doc.activeSheet.locked = true;
    s.confirm.mockResolvedValueOnce(false);
    await s.run('format.mergeCells', 'A1:B1');
    expect(s.merges()).toBe('');
    await s.run('format.mergeCells', 'A1:B1');
    expect(s.merges()).toBe('A1:B1');
  });
});

const sorted = (text: string): SheetSort => ({
  ...at(text),
  headerRow: true,
  keys: [{ col: at(text).left, ascending: true }],
});

describe('Format > Unmerge Cells', () => {
  it('shows every cell again, also for a selection over several blocks', async () => {
    const s = open([['a', '', '', ''], ...empty(3, 4)], 'A1:B2 C1:D1 A4:B4');
    await s.run('format.unmergeCells', 'B1:C1');
    expect(s.merges()).toBe('A4:B4');
    expect(s.selected()).toBe('A1:D2');
    s.state.undo(s.tab);
    expect(s.merges()).toBe('A1:B2 C1:D1 A4:B4');
    // From a file, a covered cell can hold a value: it is there again.
    expect(s.cells()[0]).toBe('a|||');
  });
});

describe('selecting merged cells', () => {
  it('makes a covered cell the one that is shown, and grows a range to whole blocks', () => {
    const s = open(empty(6, 5), 'B2:C3 D3:E4');
    s.state.setSelection(s.tab, corner('C3:C3'), null);
    expect(s.tab.selection).toEqual(corner('B2:B2'));
    expect(s.selected()).toBe('B2:C3');
    s.select('A1:B2');
    expect(s.selected()).toBe('A1:C3');
    // One block leads to the next.
    s.select('C1:D3');
    expect(s.selected()).toBe('B1:E4');
  });

  it('takes whole rows and columns as they are', () => {
    const s = open(empty(6, 5), 'B2:C3');
    s.state.setSelection(s.tab, { row: 1, col: 0 }, { row: 1, col: 4 }, 'row');
    expect(s.selected()).toBe('A2:E2');
  });

  it('keeps the selection on a cell that is shown after undo', async () => {
    const s = open(empty(4, 4), 'A1:B2');
    await s.run('format.unmergeCells', 'A1:A1');
    s.state.setSelection(s.tab, corner('B2:B2'), null);
    s.state.undo(s.tab);
    expect(s.selected()).toBe('A1:B2');
  });
});

describe('writing to merged cells', () => {
  let s: ReturnType<typeof open>;
  beforeEach(() => {
    s = open(
      [
        ['a', 'hidden', ''],
        ['', '', ''],
        ['', '', ''],
      ],
      'A1:B1 A2:B3',
    );
  });

  it('refuses a value where it would not be seen, and says which cells', async () => {
    expect(s.state.editCell(s.tab, 1, 1, 'x')).toBe(false);
    expect(s.said).toEqual([t('notify.mergedProtected', { range: 'A2:B3' })]);
    s.select('A2:A2');
    expect(await s.commands.applyPaste(s.tab, [['1', '2']], null)).toBe(false);
    expect(s.cells()).toEqual(['a|hidden|', '||', '||']);
    expect(s.state.editCell(s.tab, 1, 0, 'shown')).toBe(true);
  });

  it('lets a value that is hidden already change or go', () => {
    expect(s.state.editCell(s.tab, 0, 1, 'other')).toBe(true);
    expect(s.state.editCell(s.tab, 0, 1, '')).toBe(true);
    expect(s.state.editCell(s.tab, 0, 1, 'again')).toBe(false);
    s.state.undo(s.tab);
    s.state.undo(s.tab);
    expect(s.cells()[0]).toBe('a|hidden|');
  });

  it('clears everything in them', () => {
    s.select('A1:A1');
    s.commands.clearRange(s.tab);
    expect(s.cells()[0]).toBe('||');
  });

  it('keeps a formula with many results out of them', () => {
    s.state.editCell(s.tab, 0, 2, '=SEQUENCE(1,2)');
    expect(s.doc.evaluateCell(0, 2)).not.toBe('#SPILL!');
    const spill = open(empty(4, 3), 'A2:B2');
    spill.state.editCell(spill.tab, 0, 1, '=SEQUENCE(3)');
    expect(spill.doc.getDisplayValue(0, 1)).toBe('#SPILL!');
    spill.doc.setMergesOn(undefined, []);
    expect(spill.doc.getDisplayValue(0, 1)).toBe('1');
    expect(spill.doc.getDisplayValue(2, 1)).toBe('3');
  });
});

describe('copying and pasting merged cells', () => {
  const clipboard = (s: ReturnType<typeof open>): ClipboardController =>
    new ClipboardController(s.state, s.commands, () => undefined, document);

  it('copies one merged cell as the one value it shows, and pastes one value over one', async () => {
    const s = open([['a', '', 'x', ''], ...empty(2, 4)], 'A1:B1 A2:B3');
    const clip = clipboard(s);
    s.select('A1:A1');
    expect(clip.copyText()).toBe('a');
    s.select('A2:A2');
    await clip.pasteText('a');
    expect(s.cells()).toEqual(['a||x|', 'a|||', '|||']);
    expect(s.selected()).toBe('A2:B3');
  });

  it('fills a selection with one value only where it shows', async () => {
    const s = open([['v', '', ''], ...empty(3, 3)], 'A2:B2 C3:C4');
    const clip = clipboard(s);
    s.select('A1:A1');
    clip.copyText();
    s.select('A2:C4');
    await clip.pasteText('v');
    expect(s.cells()).toEqual(['v||', 'v||v', 'v|v|v', 'v|v|']);
  });

  it('pastes formatting with the merged cells, repeated over a larger selection', async () => {
    const s = open([['a', '', 'b'], ...empty(4, 3)], 'A1:B1');
    s.select('A1:A1');
    await s.commands.run('format.bold');
    s.select('A1:C1');
    const clip = clipboard(s);
    clip.copyText();
    s.select('A2:C3');
    await pasteFormats(clip, 'a\t\tb');
    expect(s.merges()).toBe('A1:B1 A2:B2 A3:B3');
    expect(s.doc.getStyle(2, 0)?.bold).toBe(true);
    s.state.undo(s.tab);
    expect(s.merges()).toBe('A1:B1');
  });

  it('leaves out pasted merged cells that would hide a value, and says so', async () => {
    const s = open(
      [
        ['a', ''],
        ['', 'kept'],
      ],
      'A1:B1',
    );
    s.select('A1:A1');
    const clip = clipboard(s);
    clip.copyText();
    s.select('A2:A2');
    await pasteFormats(clip, 'a');
    expect(s.merges()).toBe('A1:B1');
    expect(s.cells()[1]).toBe('|kept');
  });

  it('refuses pasted formatting that would split merged cells', async () => {
    const s = open(empty(4, 4), 'C2:D3');
    s.select('A1:B1');
    await s.commands.run('format.bold');
    const clip = clipboard(s);
    clip.copyText();
    s.state.setSelection(s.tab, corner('B3:B3'), null);
    await pasteFormats(clip, '\t');
    expect(s.said).toContain(t('notify.mergedApart', { range: 'C2:D3' }));
    expect(s.merges()).toBe('C2:D3');
    expect(s.doc.getStyle(2, 1)?.bold ?? false).toBe(false);
  });
});

async function pasteFormats(clip: ClipboardController, text: string): Promise<void> {
  vi.stubGlobal('navigator', { clipboard: { readText: async () => text } });
  try {
    await clip.pasteFormatsViaApi();
  } finally {
    vi.unstubAllGlobals();
  }
}

describe('rows, columns and ranges on the move', () => {
  it('grows and shrinks a block with the rows inserted and deleted in it', () => {
    const s = open([['a', ''], ...empty(4, 2)], 'A1:B1 A2:A4');
    expect(s.state.insertRows(s.tab, 2, 2)).toBe(true);
    expect(s.merges()).toBe('A1:B1 A2:A6');
    expect(s.state.deleteRows(s.tab, 0, 5)).toBe(true);
    expect(s.merges()).toBe('');
    s.state.undo(s.tab);
    s.state.undo(s.tab);
    expect(s.merges()).toBe('A1:B1 A2:A4');
    expect(s.state.deleteCols(s.tab, 0, 1)).toBe(true);
    expect(s.merges()).toBe('');
    s.state.undo(s.tab);
    expect(s.merges()).toBe('A1:B1 A2:A4');
  });

  it('moves rows with whole blocks, and refuses to split one', () => {
    const s = open([['a'], ['b'], ['c'], ['d'], ['e']], 'A2:A3');
    expect(s.state.moveAxis(s.tab, 'row', 0, 2, 4)).toBe(false);
    expect(s.state.moveAxis(s.tab, 'row', 4, 1, 2)).toBe(false);
    expect(s.said).toEqual(Array(2).fill(t('notify.mergedApart', { range: 'A2:A3' })));
    expect(s.state.moveAxis(s.tab, 'row', 1, 2, 5)).toBe(true);
    expect(s.merges()).toBe('A4:A5');
    expect(s.cells()).toEqual(['a', 'd', 'e', 'b', 'c']);
    s.state.undo(s.tab);
    expect(s.merges()).toBe('A2:A3');
  });

  it('takes merged cells along with a moved range', async () => {
    const s = open([['a', '', '', '', '=A1'], ...empty(3, 5)], 'A1:B1 C3:D4');
    expect(await s.commands.moveRange(s.tab, at('A1:B1'), 2, 0)).toBe(true);
    expect(s.merges()).toBe('A3:B3 C3:D4');
    expect(s.doc.getValue(0, 4)).toBe('=A3');
    expect(await s.commands.moveRange(s.tab, at('A3:B3'), 0, 1)).toBe(false);
    expect(s.said).toEqual([t('notify.mergedApart', { range: 'C3:D4' })]);
    s.state.undo(s.tab);
    expect(s.merges()).toBe('A1:B1 C3:D4');
  });

  it('sorts rows around merged cells in one row, and refuses ones over several rows', async () => {
    const values = [
      ['n', 'x'],
      ['2', ''],
      ['1', ''],
    ];
    const sorter = ({ state, ui }: ReturnType<typeof open>): SortCommands => new SortCommands(state, ui);
    const flat = open(values, 'A1:B1');
    expect(await sorter(flat).applySort(flat.tab, sorted('A1:B3'))).toBe(true);
    const tall = open(values, 'B2:B3');
    expect(await sorter(tall).applySort(tall.tab, sorted('A1:B3'))).toBe(false);
    expect(tall.notify).toHaveBeenCalledWith(t('notify.sortMerged', { range: 'B2:B3' }), 'warn');
    expect(tall.tab.doc.sort).toBeNull();
  });

  it('copies them with the worksheet', () => {
    const s = open(empty(3, 3), 'A1:B1');
    const id = s.state.duplicateSheet(s.tab, s.doc.activeSheetId, 'Copy');
    expect(id).not.toBeNull();
    expect(s.doc.sheets.map((sheet) => sheet.merges.map(printAreaToText))).toEqual([['A1:B1'], ['A1:B1']]);
  });
});

/** Everything a merged-cells change can touch, to compare before and after. */
const snapshot = (tab: Tab): string => {
  const doc = tab.doc as RsfDocument;
  const cells = Array.from({ length: doc.rowCount }, (_, r) =>
    Array.from({ length: doc.columnCount }, (__, c) => [doc.getValue(r, c), doc.getStyle(r, c)]),
  );
  return JSON.stringify([doc.activeSheet.merges, cells]);
};

describe('a long run of changes', () => {
  it('never overlaps blocks, never hides a new value, and undoes to where it began', async () => {
    let seed = 5;
    const next = (n: number): number => {
      seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff;
      return Math.floor((seed / 0x80000000) * n);
    };
    for (let round = 0; round < 25; round++) {
      const s = open(empty(9, 6));
      const trail = [snapshot(s.tab)];
      for (let step = 0; step < 30; step++) {
        const { doc, state, tab } = s;
        const [r, c] = [next(doc.rowCount), next(doc.columnCount)];
        const range = {
          top: r,
          left: c,
          bottom: Math.min(doc.rowCount - 1, r + next(3)),
          right: Math.min(doc.columnCount - 1, c + next(3)),
        };
        const done = tab.history.latest;
        const does = [
          () => s.run('format.mergeCells', printAreaToText(range)),
          () => s.run('format.unmergeCells', printAreaToText(range)),
          () => state.editCell(tab, r, c, `v${step}`),
          () => state.insertRows(tab, r, 1 + next(2)),
          () => doc.rowCount > 3 && state.deleteRows(tab, r, 1),
          () => state.insertCols(tab, c, 1),
          () => doc.columnCount > 3 && state.deleteCols(tab, c, 1),
          () => state.moveAxis(tab, 'row', r, 1, next(doc.rowCount + 1)),
          () => state.moveAxis(tab, 'col', c, 1, next(doc.columnCount + 1)),
          () => s.commands.moveRange(tab, range, next(5) - 2, next(5) - 2),
        ];
        await does[next(does.length)]();
        if (tab.history.latest !== done) trail.push(snapshot(tab));
        const { merges } = doc.activeSheet;
        const seen = new Set<string>();
        for (const block of merges) {
          expect(block.bottom < doc.rowCount && block.right < doc.columnCount).toBe(true);
          for (let row = block.top; row <= block.bottom; row++) {
            for (let col = block.left; col <= block.right; col++) {
              expect(seen.has(`${row},${col}`)).toBe(false);
              seen.add(`${row},${col}`);
              const hides = row !== block.top || col !== block.left;
              expect(hides && doc.getValue(row, col) !== '').toBe(false);
            }
          }
        }
      }
      const last = snapshot(s.tab);
      for (const past of trail.slice(0, -1).reverse()) {
        s.state.undo(s.tab);
        expect(snapshot(s.tab)).toBe(past);
      }
      while (s.tab.history.canRedo) s.state.redo(s.tab);
      expect(snapshot(s.tab)).toBe(last);
    }
  });
});

describe('a CSV table', () => {
  it('has no merged cells', () => {
    const s = open(empty(2, 2));
    const tab = s.state.addTab('t.csv', csvDoc('a,b\n'), null);
    s.state.setSelection(tab, { row: 0, col: 0 }, { row: 0, col: 1 });
    expect(s.commands.isEnabled('format.mergeCells')).toBe(false);
    expect(s.commands.isEnabled('format.unmergeCells')).toBe(false);
  });
});
