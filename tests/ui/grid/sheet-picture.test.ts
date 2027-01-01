// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/** The picture behind the cells of a worksheet, which a file may have: shown, taken away, undone and copied with the worksheet. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Commands, type UiPort } from '../../../src/app/commands';
import { setLocale } from '../../../src/app/i18n';
import { AppState } from '../../../src/app/state';
import { RsfDocument } from '../../../src/core/rsf/document';
import { Grid } from '../../../src/ui/grid';
import { doc as csv } from '../../support/helpers';
import { png } from '../../support/xlsx-drawings';

/** An app with a file of one worksheet that has a picture. */
function setup() {
  const state = new AppState();
  const ui = new Proxy({} as UiPort, {
    get: (_target, key) =>
      key === 'pinnedRowCount'
        ? () => 1
        : vi.fn(async () => (key === 'promptSheetName' ? { name: 'Copy', kind: 'grid' } : null)),
  });
  const commands = new Commands(state, ui, document);
  const grid = new Grid(state, commands);
  Object.defineProperty(grid.element, 'clientHeight', { value: 400, configurable: true });
  Object.defineProperty(grid.element, 'clientWidth', { value: 800, configurable: true });
  document.body.append(grid.element);
  state.subscribe(() => grid.refresh());
  const doc = RsfDocument.empty('t.rsf', 12, 6);
  doc.activeSheet.background = doc.images.add({ type: 'image/png', bytes: png(40) });
  const tab = state.addTab('t.rsf', doc, null);
  grid.refresh();
  return { state, commands, grid, doc, tab };
}
const shownIn = ({ doc }: { doc: RsfDocument }): Uint8Array | undefined =>
  doc.images.get(doc.activeSheet.background ?? '')?.bytes;

beforeEach(() => setLocale('en'));
afterEach(() => {
  document.body.textContent = '';
  vi.restoreAllMocks();
});

describe('the picture behind the cells', () => {
  it('is taken away, which can be undone', async () => {
    const app = setup();
    const { commands, state, tab } = app;
    expect(shownIn(app)).toEqual(png(40));
    await commands.run('view.removeBackground');
    expect(shownIn(app)).toBeUndefined();
    expect(tab.doc.isDirty).toBe(true);
    expect(commands.isEnabled('view.removeBackground')).toBe(false);
    state.undo(tab);
    expect(shownIn(app)).toEqual(png(40));
    state.redo(tab);
    expect(shownIn(app)).toBeUndefined();
  });

  it('is kept in the file, and is that of a copy of the worksheet too', async () => {
    const app = setup();
    await app.commands.run('worksheet.duplicate');
    expect(app.doc.sheets).toHaveLength(2);
    expect(shownIn(app)).toEqual(png(40));
    const back = RsfDocument.fromBytes(app.doc.toBytes(), 't.rsf');
    expect(back.ok && back.doc.sheets.map(({ background }) => background !== undefined)).toEqual([
      true,
      true,
    ]);
  });

  it('is not in a CSV file, so there is none to take away', () => {
    const { commands, state } = setup();
    state.addTab('s.csv', csv('a,b\n'), null);
    expect(commands.isEnabled('view.removeBackground')).toBe(false);
    expect(commands.disabledReason('view.removeBackground')).toMatch(/no background picture/);
  });

  it('is drawn at the size it has, from the first cell on, also behind what is over other cells', async () => {
    const app = setup();
    const { grid, commands, state, tab } = app;
    const { element } = grid;
    expect(element.classList.contains('has-picture')).toBe(true);
    expect(element.style.getPropertyValue('--picture-size')).toBe('40px 20px');
    const canvas = element.querySelector<HTMLElement>('.vgrid-canvas')!;
    const [x, y] = ['--picture-x', '--picture-y'].map((name) =>
      parseFloat(canvas.style.getPropertyValue(name)),
    );
    expect(x).toBeGreaterThan(0);
    expect(y).toBeGreaterThan(0);
    const rows = [...element.querySelectorAll<HTMLElement>('.vgrid-rows [data-row]')].filter((row) =>
      row.style.getPropertyValue('--picture-y'),
    );
    const tops = rows.map((row) => parseFloat(row.style.getPropertyValue('--picture-y')));
    // Each row takes the part of the picture that is where the row is.
    expect(tops.length).toBeGreaterThan(3);
    expect(tops.every((top, i) => i === 0 || top < tops[i - 1])).toBe(true);
    state.setTabZoom(tab, 200);
    expect(element.style.getPropertyValue('--picture-size')).toBe('80px 40px');
    await commands.run('view.removeBackground');
    expect(element.classList.contains('has-picture')).toBe(false);
  });
});
