// SPDX-License-Identifier: MIT
/** The app with one worksheet to chart: a grid, its commands and a document, for tests. */
import { vi } from 'vitest';
import { AppState, type Tab } from '../../src/app/state';
import { Commands, type UiPort } from '../../src/app/commands';
import { RsfDocument } from '../../src/core/rsf/document';
import type { ChartSpec } from '../../src/core/workbook/sheet/charts';
import type { SheetObject } from '../../src/core/workbook/sheet/objects';
import { Grid } from '../../src/ui/grid';
import { ObjectsPanel } from '../../src/ui/objects-panel';

export function setup() {
  const state = new AppState();
  const notify = vi.fn();
  const confirmDeleteSheet = vi.fn(async () => true);
  const scrollObjectIntoView = vi.fn();
  const fakes = new Map<string | symbol, unknown>([
    ['notify', notify],
    ['confirmConvert', vi.fn(async () => true)],
    ['confirmDeleteSheet', confirmDeleteSheet],
    ['scrollObjectIntoView', scrollObjectIntoView],
  ]);
  const ui = new Proxy({} as UiPort, {
    get: (_target, key) => {
      if (!fakes.has(key)) {
        fakes.set(
          key,
          vi.fn(async () => null),
        );
      }
      return fakes.get(key);
    },
  });
  const commands = new Commands(state, ui, document);
  const openObjects = vi.fn();
  commands.panelActions = {
    openComments: vi.fn(),
    openChecks: vi.fn(),
    openColumns: vi.fn(),
    openValidationCheck: vi.fn(),
    openCharacterCheck: vi.fn(),
    openValueChanges: vi.fn(),
    openImportCheck: vi.fn(),
    openPrint: vi.fn(),
    customizeToolbar: vi.fn(),
    customizeStatusBar: vi.fn(),
    openObjects,
    openActionSearch: vi.fn(),
  };
  const grid = new Grid(state, commands);
  // The grid's own answer, as the shell's UI port gives it.
  fakes.set('pinnedRowCount', (t: Tab) => grid.pinnedRowCount(t));
  Object.defineProperty(grid.element, 'clientHeight', { value: 400, configurable: true });
  Object.defineProperty(grid.element, 'clientWidth', { value: 800, configurable: true });
  document.body.append(grid.element);
  state.subscribe((e) => (e === 'selection' ? grid.refreshSelection() : grid.refresh()));
  const doc = RsfDocument.empty('t.rsf', 8, 5);
  doc.markSaved();
  const tab = state.addTab('t.rsf', doc, null);
  // Sheet1: a header row, month names down column A, two series.
  const rows = [
    ['', 'East', 'West'],
    ['Jan', '10', '4'],
    ['Feb', '=B2*2', ''],
    ['Mar', '5', '-2'],
  ];
  rows.forEach((row, r) => row.forEach((v, c) => doc.setCell(r, c, v)));
  grid.refresh();
  return { state, grid, commands, tab, doc, notify, confirmDeleteSheet, scrollObjectIntoView, openObjects };
}

export const chartObject = (chart: ChartSpec, overrides: Partial<SheetObject> = {}): SheetObject => ({
  id: 'c1',
  name: 'Chart 1',
  kind: 'chart',
  row: 0,
  col: 4,
  dx: 0,
  dy: 0,
  width: 480,
  height: 300,
  chart,
  ...overrides,
});

/** The app with a chart of its worksheet, whose settings are open in the object list. */
export function openSettings(chart: (sheetId: string) => ChartSpec) {
  const app = setup();
  const { state, commands, grid, tab, doc } = app;
  doc.setObjectsOn(undefined, [chartObject(chart(doc.activeSheetId))]);
  const panel = new ObjectsPanel(state, commands, grid);
  document.body.append(panel.element);
  state.subscribe(() => panel.render());
  panel.open();
  state.objectSelection.select(tab, ['c1']);
  const field = (key: string) => panel.element.querySelector<HTMLInputElement>(`[data-focus-key="${key}"]`)!;
  const set = async (key: string, value: string) => {
    field(key).value = value;
    field(key).dispatchEvent(new Event('change'));
    await new Promise((resolve) => setTimeout(resolve, 0));
  };
  const click = async (key: string) => {
    field(key).click();
    await new Promise((resolve) => setTimeout(resolve, 0));
  };
  const problem = () =>
    [...panel.element.querySelectorAll<HTMLElement>('.dialog-error')].filter((own) => !own.hidden).length;
  return { ...app, id: doc.activeSheetId, field, set, click, problem, now: () => doc.objects[0].chart! };
}
