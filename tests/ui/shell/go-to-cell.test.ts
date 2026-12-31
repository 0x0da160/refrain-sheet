// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * A cell chosen in the list of edited cells is where the keyboard is
 * afterwards. That list can be opened from the details of a file, which have
 * closed by then, so nothing in the page has the keyboard.
 */
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { Commands } from '../../../src/app/commands';
import { AppState } from '../../../src/app/state';
import { initCsvEngine } from '../../../src/core/csv/engine';
import type { Dialogs } from '../../../src/ui/dialogs';
import { subscribeSurfaces } from '../../../src/ui/shell/refresh';
import { createSurfaces } from '../../../src/ui/shell/surfaces';
import type { Toasts } from '../../../src/ui/toasts';
import { doc } from '../../support/helpers';
import { stubUi } from '../../support/stub-ui';

let grid: ReturnType<typeof createSurfaces>['grid'];
let commands: Commands;

beforeAll(async () => {
  await initCsvEngine();
});

beforeEach(() => {
  const state = new AppState();
  const ui = { ...stubUi(), reviewCsvChanges: async () => ({ kind: 'goTo' as const, row: 2, col: 1 }) };
  commands = new Commands(state, ui, document);
  const stub = new Proxy({}, { get: () => vi.fn() });
  const surfaces = createSurfaces(state, commands, stub as Dialogs, stub as Toasts);
  grid = surfaces.grid;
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
