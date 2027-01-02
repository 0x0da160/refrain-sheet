// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/** A `.xlsx` file shows as it says itself, whatever this browser sets for other sheets (design system D-119). */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { applyFileFont, SHEET_FONT_SIZE_PROPERTY } from '../../../src/app/cell-fonts';
import { Commands, type ColumnMenuInput, type CommandId } from '../../../src/app/commands';
import { AppState } from '../../../src/app/state';
import { displayedSheetFont } from '../../../src/app/state/view-layers';
import { xlsxViewOf } from '../../../src/app/state/xlsx-view';
import { setBrowserSheetFont, SHEET_FONTS } from '../../../src/app/sheet-font';
import { setBrowserZoom } from '../../../src/app/settings';
import { stubUi } from '../../support/stub-ui';
import { rowsXml, xlsxFile, type TestBook } from '../../support/xlsx-files';

beforeEach(() => localStorage.clear());
afterEach(() => {
  applyFileFont(null);
  localStorage.clear();
});

const ROWS = rowsXml([
  ['<c t="str"><v>item</v></c>', '<c t="str"><v>price</v></c>'],
  ['<c t="str"><v>apple</v></c>', '<c><v>120</v></c>'],
  ['<c t="str"><v>pear</v></c>', '<c><v>80</v></c>'],
]);
const STYLES =
  '<fonts count="1"><font><sz val="9"/><name val="Meiryo"/></font></fonts><cellXfs count="1"><xf fontId="0"/></cellXfs>';

async function openBook(book: TestBook, ui = stubUi()) {
  const state = new AppState();
  const commands = new Commands(state, ui, document);
  const bytes = await xlsxFile(book);
  await commands.openFiles([{ name: 'b.xlsx', bytes, handle: null, size: bytes.length }]);
  const tab = state.activeTab!;
  state.setReadOnly(tab, false);
  state.setSelection(tab, { row: 1, col: 1 });
  return { state, commands, tab, ui };
}

describe('the look of a .xlsx file', () => {
  it('has the font and size of the file, and none of the choices for other sheets', async () => {
    setBrowserSheetFont(SHEET_FONTS[2]);
    setBrowserZoom(150);
    const { commands, tab } = await openBook({ sheets: [{ name: 'S', xml: ROWS }], styles: STYLES });
    expect(xlsxViewOf(tab.doc)).toEqual({ family: 'Meiryo', size: 9 });
    expect(displayedSheetFont(tab.doc)).toBeNull();
    expect(tab.zoom).toBe(100);
    const off: CommandId[] = ['view.bandedRows', 'view.typeColors'];
    for (const id of off) {
      expect(commands.isEnabled(id), id).toBe(false);
      expect(commands.disabledReason(id), id).toBeTruthy();
    }
    applyFileFont(xlsxViewOf(tab.doc));
    expect(document.documentElement.style.getPropertyValue(SHEET_FONT_SIZE_PROPERTY)).toBe('12px');
  });

  it('freezes only what the file freezes, and changes that in the file', async () => {
    const { state, commands, tab } = await openBook({ sheets: [{ name: 'S', xml: ROWS }], styles: STYLES });
    state.stickyFirstRow = true;
    expect(state.stickyFirstRowShown).toBe(false);
    await commands.run('view.stickyFirstRow');
    expect(tab.freeze).toEqual({ rows: 1, cols: 0 });
    expect(state.stickyFirstRow).toBe(true);
  });

  it('lists the values below a filter that names its heading alone', async () => {
    const seen: ColumnMenuInput[] = [];
    const ui = stubUi({
      chooseColumnMenu: async (input) => {
        seen.push(input);
        return null;
      },
    });
    const { commands, tab } = await openBook(
      { sheets: [{ name: 'S', xml: `${ROWS}<autoFilter ref="A1:B1"/>` }], styles: STYLES },
      ui,
    );
    await commands.columnMenu(tab, 0, null);
    expect(JSON.stringify(seen)).toContain('apple');
    expect(JSON.stringify(seen)).toContain('pear');
  });
});
