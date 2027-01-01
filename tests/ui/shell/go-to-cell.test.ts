// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * A cell chosen in the list of edited cells is where the keyboard is
 * afterwards. That list can be opened from the details of a file, which have
 * closed by then, so nothing in the page has the keyboard. The status bar
 * leads to the cells with characters that cannot be read, one after another.
 */
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { Commands } from '../../../src/app/commands';
import { t } from '../../../src/app/i18n';
import { AppState } from '../../../src/app/state';
import { initCsvEngine } from '../../../src/core/csv/engine';
import type { Dialogs } from '../../../src/ui/dialogs';
import { subscribeSurfaces } from '../../../src/ui/shell/refresh';
import { createSurfaces } from '../../../src/ui/shell/surfaces';
import type { Toasts } from '../../../src/ui/toasts';
import { doc } from '../../support/helpers';
import { stubUi } from '../../support/stub-ui';

let grid: ReturnType<typeof createSurfaces>['grid'];
let statusBar: ReturnType<typeof createSurfaces>['statusBar'];
let commands: Commands;
let state: AppState;
const notify = vi.fn();

beforeAll(async () => {
  await initCsvEngine();
});

beforeEach(() => {
  state = new AppState();
  const ui = { ...stubUi(), reviewCsvChanges: async () => ({ kind: 'goTo' as const, row: 2, col: 1 }) };
  commands = new Commands(state, ui, document);
  const stub = new Proxy({}, { get: () => vi.fn() });
  const surfaces = createSurfaces(state, commands, stub as Dialogs, { notify } as unknown as Toasts);
  ({ grid, statusBar } = surfaces);
  document.body.append(grid.element);
  Object.defineProperty(grid.element, 'clientHeight', { value: 400, configurable: true });
  Object.defineProperty(grid.element, 'clientWidth', { value: 800, configurable: true });
  subscribeSurfaces(state, surfaces, document.body)(true);
  const csv = doc('a,b\n1,2\n3,4\n');
  csv.setValue(2, 1, '5');
  state.addTab('a.csv', csv, null);
});

afterEach(() => {
  document.body.replaceChildren();
});

it('takes the keyboard when nothing else has it', async () => {
  (document.activeElement as HTMLElement).blur();
  expect(document.activeElement).toBe(document.body);

  await commands.run('file.reviewChanges');

  expect(grid.element.contains(document.activeElement)).toBe(true);
});

it('leaves the keyboard in a field the user is in', async () => {
  const field = document.body.appendChild(document.createElement('input'));
  field.focus();

  await commands.run('file.reviewChanges');

  expect(document.activeElement).toBe(field);
});

it('leads from one cell with unreadable characters to the next', () => {
  const bytes = new Uint8Array([0x61, 0x2c, 0xff, 0x0a, 0xff, 0x2c, 0x62, 0x0a]);
  const tab = state.addTab('broken.csv', doc(bytes, { encoding: 'utf-8' }), null);
  state.setSelection(tab, { row: 0, col: 0 });
  const press = (): void => statusBar.element.querySelector<HTMLElement>('#status-undecodable')!.click();
  const went = [1, 2, 3].map(() => {
    press();
    return [tab.selection!.row, tab.selection!.col];
  });
  expect(went).toEqual([
    [0, 1],
    [1, 0],
    [0, 1],
  ]);
  state.setReadOnly(tab, false);
  state.editCell(tab, 0, 1, 'x');
  state.editCell(tab, 1, 0, 'x');
  press();
  expect(notify).toHaveBeenCalledWith(t('status.undecodable.none'), 'info');
});
