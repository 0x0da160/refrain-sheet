// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * Links of cells while a person works: setting, following and removing them,
 * and what editing, copying, moving and undoing do to them.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ClipboardController } from '../../../src/app/clipboard-controller';
import type { LinkDialogInput, LinkDialogResult } from '../../../src/app/ports/ui-port';
import { goalAt, linkAt, LINK_LOOK } from '../../../src/app/state/links';
import type { CellRange } from '../../../src/core/clipboard';
import { parsePrintArea, printAreaToText } from '../../../src/core/workbook/print-area';
import { RsfDocument } from '../../../src/core/rsf/document';
import { linksToJson } from '../../../src/core/rsf/links';
import { type LinkGoal, tidyLinks } from '../../../src/core/workbook/sheet/links';
import { editingUi, openRsfSheet } from '../../support/command-sheet';
import { doc as csvDoc } from '../../support/helpers';

const at = (text: string): CellRange => {
  const range = parsePrintArea(text);
  if (!range) throw new Error(`not a range: ${text}`);
  return range;
};
const WEB = 'https://example.com/';

/** An open worksheet whose cells hold their own names; `B2:C2=https://…` has a link. */
function open(rows: number, cols: number, links = '') {
  const notify = vi.fn();
  let answer: LinkDialogResult | null = null;
  const chooseLink = vi.fn(async (_input: LinkDialogInput) => answer);
  const values = Array.from({ length: rows }, (_, r) =>
    Array.from({ length: cols }, (__, c) => `${String.fromCharCode(97 + c)}${r + 1}`),
  );
  const sheet = openRsfSheet(values, editingUi({ notify, chooseLink, confirm: vi.fn(async () => true) }));
  const { state, commands, tab, doc } = sheet;
  doc.setLinksOn(
    undefined,
    tidyLinks(
      (links === '' ? [] : links.split(' ')).map((part) => {
        const [range, target] = part.split(/=(.*)/);
        return { ...at(range), target };
      }),
      rows,
      cols,
    ),
  );
  doc.markSaved();
  const goToCell = vi.fn((row: number, col: number) => state.setSelection(tab, { row, col }));
  commands.gridActions = { goToCell } as unknown as typeof commands.gridActions;
  const select = (text: string): void => {
    const { top, left, bottom, right } = at(text);
    state.setSelection(tab, { row: top, col: left }, { row: bottom, col: right });
  };
  return {
    ...sheet,
    notify,
    chooseLink,
    goToCell,
    select,
    links: () =>
      doc.activeSheet.links.map(
        (link) => `${printAreaToText(link).replace(/^(\w+):\1$/, '$1')}=${link.target}`,
      ),
    look: (cell: string) => doc.getStyle(at(cell).top, at(cell).left),
    selected: () => printAreaToText(state.selectedRange(tab)!),
    /** Run Set Link… on a cell and answer it. */
    async set(cell: string, goal: LinkGoal | string | null): Promise<void> {
      select(cell);
      answer =
        goal === null
          ? { action: 'remove' }
          : { action: 'set', goal: typeof goal === 'string' ? { target: goal } : goal };
      await commands.run('insert.link');
    },
    async run(id: Parameters<typeof commands.run>[0], text = ''): Promise<void> {
      if (text) select(text);
      await commands.run(id);
    },
    /** Copy a range; what is returned pastes it at another one. */
    copy(range: string): (to: string) => Promise<void> {
      const clipboard = new ClipboardController(state, commands, () => undefined, document);
      select(range);
      const text = clipboard.copyText()!;
      return async (to) => {
        select(to);
        await clipboard.pasteText(text);
      };
    },
  };
}

beforeEach(() => {
  document.body.textContent = '';
  localStorage.clear();
});

describe('setting a link', () => {
  it('gives the cell the link and the look of one, as one undo step', async () => {
    const sheet = open(4, 3);
    await sheet.set('B2', { target: WEB, tip: 'Note' });
    expect(sheet.links()).toEqual([`B2=${WEB}`]);
    expect(linkAt(sheet.tab, 1, 1)?.tip).toBe('Note');
    expect([sheet.look('B2'), sheet.doc.getValue(1, 1)]).toEqual([LINK_LOOK, 'b2']);
    expect(sheet.doc.isDirty).toBe(true);
    sheet.state.undo(sheet.tab);
    expect([sheet.links(), sheet.look('B2')]).toEqual([[], null]);
    sheet.state.redo(sheet.tab);
    expect([sheet.links(), sheet.look('B2')]).toEqual([[`B2=${WEB}`], LINK_LOOK]);
    // The same link again is no change.
    const steps = sheet.tab.history.entries.length;
    await sheet.set('B2', { target: WEB, tip: 'Note' });
    expect(sheet.tab.history.entries.length).toBe(steps);
  });

  it('asks with what the cell has, and starts from an address in its text', async () => {
    const sheet = open(4, 3, `B2=${WEB}`);
    sheet.state.addSheet(sheet.tab, 'Two');
    sheet.state.setActiveSheet(sheet.tab, sheet.doc.sheets[0].id);
    await sheet.set('B2', WEB);
    const input = sheet.chooseLink.mock.lastCall![0];
    expect(input).toMatchObject({ cellLabel: 'B2', link: { target: WEB }, suggested: '', sheet: 'Sheet1' });
    expect(input.sheets.map(({ name }) => name)).toEqual(['Sheet1', 'Two']);
    expect(input.sheets[0]).toMatchObject({ rows: 4, cols: 3 });
    sheet.state.editCell(sheet.tab, 2, 2, 'example.com/a');
    await sheet.set('C3', WEB);
    expect(sheet.chooseLink.mock.lastCall![0]).toMatchObject({
      link: null,
      suggested: 'https://example.com/a',
    });
  });

  it('puts the address into a cell without text', async () => {
    const sheet = open(4, 3);
    sheet.state.editCell(sheet.tab, 0, 0, '');
    sheet.state.editCell(sheet.tab, 0, 1, '');
    await sheet.set('A1', 'mailto:a@example.com');
    await sheet.set('B1', "#'Sheet1'!C3");
    expect([sheet.doc.getValue(0, 0), sheet.doc.getValue(0, 1)]).toEqual(['a@example.com', "'Sheet1'!C3"]);
    sheet.state.undo(sheet.tab);
    expect([sheet.doc.getValue(0, 1), sheet.links()]).toEqual(['', ['A1=mailto:a@example.com']]);
  });

  it('is for the whole of merged cells, and for the one cell of a larger selection', async () => {
    const sheet = open(5, 4);
    sheet.doc.setMergesOn(undefined, [at('B2:C3')]);
    await sheet.set('C3', WEB);
    expect(sheet.links()).toEqual([`B2:C3=${WEB}`]);
    expect(linkAt(sheet.tab, 2, 2)?.target).toBe(WEB);
    // Its hidden cells get no look of their own.
    expect([sheet.look('B2'), sheet.look('C3')]).toEqual([LINK_LOOK, null]);
    await sheet.set('D1:D4', WEB);
    expect(sheet.links()).toEqual([`D1=${WEB}`, `B2:C3=${WEB}`]);
  });

  it('leaves text that has a color or an underline as it looks', async () => {
    const sheet = open(3, 3);
    await sheet.run('format.underline', 'A1');
    await sheet.set('A1', WEB);
    expect(sheet.look('A1')).toEqual({ underline: true });
    await sheet.set('A1', null);
    expect([sheet.look('A1'), sheet.links()]).toEqual([{ underline: true }, []]);
  });

  it('does nothing once the question is closed or another sheet is shown', async () => {
    const sheet = open(3, 3);
    await sheet.run('insert.link', 'A1');
    expect([sheet.links(), sheet.tab.history.entries.length]).toEqual([[], 0]);
    sheet.chooseLink.mockImplementationOnce(async () => {
      sheet.state.addSheet(sheet.tab, 'Two');
      return { action: 'set', goal: { target: WEB } };
    });
    await sheet.run('insert.link', 'A1');
    expect(sheet.doc.sheets.map(({ links }) => links.length)).toEqual([0, 0]);
  });

  it('asks to convert a CSV file first, and leaves it alone when that is declined', async () => {
    const confirmConvert = vi.fn(async () => false);
    const chooseLink = vi.fn(async () => null);
    const { state, commands } = openRsfSheet([['a']], editingUi({ confirmConvert, chooseLink }));
    const tab = state.addTab('a.csv', csvDoc('a,b\r\n1,2\r\n'), null);
    state.setSelection(tab, { row: 0, col: 0 });
    expect(commands.isEnabled('insert.link')).toBe(true);
    expect([commands.isEnabled('insert.openLink'), commands.isEnabled('insert.removeLink')]).toEqual([
      false,
      false,
    ]);
    await commands.run('insert.link');
    expect(confirmConvert).toHaveBeenCalledWith('link', 'a.csv');
    expect(chooseLink).not.toHaveBeenCalled();
  });
});

describe('removing links', () => {
  it('takes them off every selected cell and leaves the text', async () => {
    const sheet = open(5, 4, `A1=${WEB} B2:C4=${WEB}a D5=${WEB}b`);
    sheet.select('A5:C5');
    expect(sheet.commands.isEnabled('insert.removeLink')).toBe(false);
    sheet.select('A1:B3');
    expect(sheet.commands.isEnabled('insert.removeLink')).toBe(true);
    await sheet.run('insert.removeLink');
    expect(sheet.links()).toEqual([`C2:C3=${WEB}a`, `B4:C4=${WEB}a`, `D5=${WEB}b`]);
    expect(sheet.doc.getValue(0, 0)).toBe('a1');
    sheet.state.undo(sheet.tab);
    expect(sheet.links()).toEqual([`A1=${WEB}`, `B2:C4=${WEB}a`, `D5=${WEB}b`]);
  });

  it('is refused on a protected file', async () => {
    const sheet = open(3, 3, `A1=${WEB}`);
    sheet.tab.readOnly = true;
    await sheet.run('insert.removeLink', 'A1');
    expect(sheet.links()).toEqual([`A1=${WEB}`]);
  });
});

describe('following a link', () => {
  const clicked: HTMLAnchorElement[] = [];
  beforeEach(() => {
    clicked.length = 0;
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      clicked.push(this);
    });
  });

  it('opens an address in a tab that learns nothing of this one', async () => {
    const sheet = open(3, 3, `B2:C3=${WEB}a`);
    await sheet.run('insert.openLink', 'C3');
    expect(clicked).toHaveLength(1);
    expect([clicked[0].href, clicked[0].target, clicked[0].rel]).toEqual([
      `${WEB}a`,
      '_blank',
      'noopener noreferrer',
    ]);
    sheet.select('A1');
    expect(sheet.commands.isEnabled('insert.openLink')).toBe(false);
  });

  it('opens nothing that could run or start something', async () => {
    for (const target of ['javascript:alert(1)', 'data:text/html,x', 'file:///C:/a.exe', 'a.xlsx', '#Name']) {
      const sheet = open(3, 3, `A1=${target}`);
      await sheet.run('insert.openLink', 'A1');
      expect(clicked).toEqual([]);
      expect(sheet.notify).toHaveBeenCalledWith(expect.stringContaining(target), 'warn');
    }
  });

  it('goes to a place in the file, on a hidden sheet too', async () => {
    const sheet = open(4, 3, "A1=#B2:C3 A2=#'two'!B2 A3=#Two!A:A");
    const first = sheet.doc.sheets[0].id;
    sheet.state.addSheet(sheet.tab, 'Two');
    sheet.doc.setSheetHidden(sheet.doc.sheets[1].id, true);
    sheet.state.setActiveSheet(sheet.tab, first);
    await sheet.run('insert.openLink', 'A1');
    expect([sheet.doc.activeSheet.name, sheet.selected()]).toEqual(['Sheet1', 'B2:C3']);
    await sheet.run('insert.openLink', 'A2');
    expect([sheet.doc.activeSheet.name, sheet.selected()]).toEqual(['Two', 'B2:B2']);
    sheet.state.setActiveSheet(sheet.tab, first);
    await sheet.run('insert.openLink', 'A3');
    expect(sheet.selected()).toBe(`A1:A${sheet.doc.rowCount}`);
    expect(clicked).toEqual([]);
  });

  it('says when the place is not there', async () => {
    const sheet = open(4, 3, 'A1=#Gone!B2 A2=#A9');
    await sheet.run('insert.openLink', 'A1');
    expect(sheet.notify).toHaveBeenLastCalledWith(expect.stringContaining('Gone'), 'warn');
    await sheet.run('insert.openLink', 'A2');
    expect(sheet.notify).toHaveBeenLastCalledWith(expect.stringContaining('C4'), 'warn');
    expect([sheet.goToCell.mock.calls, sheet.selected()]).toEqual([[], 'A2:A2']);
  });
});

describe('what other changes do to links', () => {
  it('goes with the text of a cell, and stays when the text becomes another', async () => {
    const sheet = open(4, 3, `A1=${WEB} B1:B3=${WEB}b`);
    await sheet.commands.commitCellEdit(sheet.tab, 0, 0, 'other');
    expect(sheet.links()).toContain(`A1=${WEB}`);
    await sheet.commands.commitCellEdit(sheet.tab, 0, 0, '');
    await sheet.commands.commitCellEdit(sheet.tab, 1, 1, '');
    expect(sheet.links()).toEqual([`B1=${WEB}b`, `B3=${WEB}b`]);
    sheet.state.undo(sheet.tab);
    expect(sheet.links()).toEqual([`B1:B3=${WEB}b`]);
    sheet.select('A1:C4');
    sheet.commands.clearRange(sheet.tab);
    expect(sheet.links()).toEqual([]);
    sheet.state.undo(sheet.tab);
    expect(sheet.links()).toEqual([`B1:B3=${WEB}b`]);
  });

  it('follows rows, columns, sheet names and the places it leads to', async () => {
    const sheet = open(6, 3, `B2=${WEB} A3=#B5 C6=#Sheet1!A2:B3`);
    const { state, tab } = sheet;
    state.insertRows(tab, 1, 2);
    expect(sheet.links()).toEqual([`B4=${WEB}`, 'A5=#B7', 'C8=#Sheet1!A4:B5']);
    state.deleteCols(tab, 0, 1);
    expect(sheet.links()).toEqual([`A4=${WEB}`, 'B8=#Sheet1!A4:A5']);
    state.renameSheet(tab, sheet.doc.sheets[0].id, 'My Sheet');
    expect(sheet.links()).toEqual([`A4=${WEB}`, "B8=#'My Sheet'!A4:A5"]);
    state.undo(tab);
    state.undo(tab);
    state.undo(tab);
    expect(sheet.links()).toEqual([`B2=${WEB}`, 'A3=#B5', 'C6=#Sheet1!A2:B3']);
  });

  it('is copied with its cells, over and over into a larger range', async () => {
    const sheet = open(8, 4, `A1=${WEB}`);
    await sheet.copy('A1:A2')('C1:C6');
    expect(sheet.links()).toEqual([`A1=${WEB}`, `C1=${WEB}`, `C3=${WEB}`, `C5=${WEB}`]);
    // A cell without a link takes the one it is put on away.
    await sheet.copy('A2:A2')('C1:C1');
    expect(sheet.links()).toEqual([`A1=${WEB}`, `C3=${WEB}`, `C5=${WEB}`]);
    sheet.state.undo(sheet.tab);
    // Text from elsewhere has nothing to say about links.
    sheet.select('C1:C1');
    await new ClipboardController(sheet.state, sheet.commands, () => undefined, document).pasteText('x');
    expect([sheet.doc.getValue(0, 2), sheet.links()]).toEqual([
      'x',
      [`A1=${WEB}`, `C1=${WEB}`, `C3=${WEB}`, `C5=${WEB}`],
    ]);
    sheet.state.undo(sheet.tab);
    sheet.state.undo(sheet.tab);
    expect(sheet.links()).toEqual([`A1=${WEB}`]);
  });

  it('stays on rows a filter hides', async () => {
    const sheet = open(5, 2, `A2:A5=${WEB}`);
    const { top, left, bottom, right } = at('A1:B5');
    sheet.state.setFilter(sheet.tab, {
      ...{ top, left, bottom, right, headerRow: true },
      columns: [{ col: 0, conditions: [], join: 'and', values: ['a2', 'a4'] }],
    });
    await sheet.run('insert.removeLink', 'A2:A5');
    expect(sheet.links()).toEqual([`A3=${WEB}`, `A5=${WEB}`]);
  });

  it('is saved in an .rsf file and read back', async () => {
    const sheet = open(3, 3);
    await sheet.set('B2', { target: WEB, tip: 'Note' });
    const back = RsfDocument.fromBytes(sheet.doc.toBytes(), 't.rsf');
    expect(back.ok && linksToJson(back.doc.activeSheet.links)).toEqual([
      { range: 'B2:B2', target: WEB, tip: 'Note' },
    ]);
  });
});

describe('a formula with HYPERLINK', () => {
  const FORMULA = `=HYPERLINK("${WEB}?q="&A1, "Search")`;

  it('gets the look of a link when it is typed, as one undo step, and loses it with the formula', () => {
    const { state, tab, look, doc } = open(4, 3);
    state.editCell(tab, 1, 1, FORMULA);
    expect(look('B2')).toEqual(LINK_LOOK);
    state.editCell(tab, 1, 1, FORMULA.replace('Search', 'Find'));
    expect(look('B2')).toEqual(LINK_LOOK);
    state.editCell(tab, 1, 1, 'text');
    expect(look('B2')).toBeNull();
    state.undo(tab);
    expect(look('B2')).toEqual(LINK_LOOK);
    state.undo(tab);
    state.undo(tab);
    expect([look('B2'), doc.getValue(1, 1)]).toEqual([null, 'b2']);
  });

  it('keeps the look a cell has of its own, and that of its own link', () => {
    const { state, tab, look, doc } = open(4, 3, `C3=${WEB}`);
    doc.setCellStyleOn(undefined, 1, 1, { textColor: '#ff0000' });
    state.editCell(tab, 1, 1, FORMULA);
    expect(look('B2')).toEqual({ textColor: '#ff0000' });
    state.editCell(tab, 2, 2, FORMULA);
    expect(look('C3')).toBeNull();
  });

  it('leads where it says, by the command for links', async () => {
    const sheet = open(4, 3);
    const opened: string[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      opened.push(this.href);
    });
    sheet.state.editCell(sheet.tab, 1, 1, FORMULA);
    await sheet.run('insert.openLink', 'B2');
    expect(opened).toEqual([`${WEB}?q=a1`]);
    for (const target of ['#A4:B4', '[T.RSF]Sheet1!A4:B4']) {
      sheet.state.editCell(sheet.tab, 1, 1, `=HYPERLINK("${target}", "Down")`);
      await sheet.run('insert.openLink', 'B2');
      expect(sheet.selected()).toBe('A4:B4');
    }
    sheet.state.editCell(sheet.tab, 1, 1, '=HYPERLINK("javascript:alert(1)", "Press")');
    await sheet.run('insert.openLink', 'B2');
    expect(opened).toHaveLength(1);
    expect(sheet.notify).toHaveBeenCalledOnce();
    vi.restoreAllMocks();
  });

  it('gives way to a link of the cell', async () => {
    const sheet = open(4, 3);
    sheet.state.editCell(sheet.tab, 1, 1, FORMULA);
    expect(goalAt(sheet.tab, 1, 1)).toEqual({ target: `${WEB}?q=a1` });
    await sheet.set('B2', `${WEB}own`);
    expect(goalAt(sheet.tab, 1, 1)?.target).toBe(`${WEB}own`);
    expect(sheet.doc.getValue(1, 1)).toBe(FORMULA);
  });
});
