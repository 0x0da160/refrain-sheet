// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/** The picture behind the cells of a worksheet: chosen, taken away, undone, copied with the worksheet, and drawn. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Commands, type UiPort } from '../../../src/app/commands';
import { setLocale } from '../../../src/app/i18n';
import { AppState } from '../../../src/app/state';
import { RsfDocument } from '../../../src/core/rsf/document';
import { Grid } from '../../../src/ui/grid';
import { doc as csv, utf8 } from '../../support/helpers';
import { png } from '../../support/xlsx-drawings';

/** An app with one worksheet, whose file dialog gives `file`. */
function setup(file: Uint8Array | null = png(40)) {
  const state = new AppState();
  const notify = vi.fn();
  const ui = new Proxy({} as UiPort, {
    get: (_target, key) =>
      key === 'notify'
        ? notify
        : key === 'pinnedRowCount'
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
  const tab = state.addTab('t.rsf', doc, null);
  grid.refresh();
  vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(function (this: HTMLInputElement) {
    const files = file ? [new File([file.slice()], 'picture.png')] : [];
    Object.defineProperty(this, 'files', { value: files, configurable: true });
    this.dispatchEvent(new Event(file ? 'change' : 'cancel'));
  });
  return { state, commands, grid, doc, tab, notify };
}
const shownIn = ({ doc }: { doc: RsfDocument }): Uint8Array | undefined =>
  doc.images.get(doc.activeSheet.background ?? '')?.bytes;

beforeEach(() => setLocale('en'));
afterEach(() => {
  document.body.textContent = '';
  vi.restoreAllMocks();
});

describe('the picture behind the cells', () => {
  it('is chosen from the device, taken away, and both can be undone', async () => {
    const app = setup();
    const { commands, state, tab } = app;
    expect(commands.isEnabled('view.removeBackground')).toBe(false);
    await commands.run('view.background');
    expect(shownIn(app)).toEqual(png(40));
    expect(tab.doc.isDirty).toBe(true);
    await commands.run('view.removeBackground');
    expect(shownIn(app)).toBeUndefined();
    state.undo(tab);
    expect(shownIn(app)).toEqual(png(40));
    state.undo(tab);
    expect(shownIn(app)).toBeUndefined();
    state.redo(tab);
    expect(shownIn(app)).toEqual(png(40));
  });

  it('stays as it was when nothing is chosen, or a file that is no picture', async () => {
    const none = setup(null);
    await none.commands.run('view.background');
    expect([shownIn(none), none.tab.history.canUndo]).toEqual([undefined, false]);
    vi.restoreAllMocks();
    const text = setup(utf8('no picture'));
    await text.commands.run('view.background');
    expect(shownIn(text)).toBeUndefined();
    expect(text.notify).toHaveBeenCalledWith(expect.any(String), 'warn');
  });

  it('is kept in the file, and is that of a copy of the worksheet too', async () => {
    const app = setup();
    await app.commands.run('view.background');
    await app.commands.run('worksheet.duplicate');
    expect(app.doc.sheets).toHaveLength(2);
    expect(shownIn(app)).toEqual(png(40));
    const back = RsfDocument.fromBytes(app.doc.toBytes(), 't.rsf');
    expect(back.ok && back.doc.sheets.map(({ background }) => background !== undefined)).toEqual([
      true,
      true,
    ]);
  });

  it('is not for a CSV file, which says why', () => {
    const { commands, state } = setup();
    state.addTab('s.csv', csv('a,b\n'), null);
    expect(commands.isEnabled('view.background')).toBe(false);
    expect(commands.disabledReason('view.background')).toMatch(/spreadsheet cells/);
  });

  it('is drawn at the size it has, from the first cell on, also behind what is over other cells', async () => {
    const app = setup();
    const { grid, commands, state, tab } = app;
    await commands.run('view.background');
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
