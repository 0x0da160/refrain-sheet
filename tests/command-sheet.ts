// SPDX-License-Identifier: MIT
import { vi } from 'vitest';
import { AppState } from '../src/app/state';
import { Commands, type UiPort } from '../src/app/commands';
import { RsfDocument } from '../src/core/workbook/rsf-document';
import { stubUi } from './stub-ui';

/**
 * The `UiPort` of the command tests that edit cells: `stubUi`'s answers,
 * except that inserting cells shifts them down and a Flash Fill preview is
 * accepted, so those commands run to the end.
 */
export function editingUi(overrides: Partial<UiPort> = {}): UiPort {
  return stubUi({
    chooseInsertShift: vi.fn(async () => 'down' as const),
    confirmFlashFill: vi.fn(async () => true),
    ...overrides,
  });
}

/**
 * One saved `.rsf` tab, `t.rsf`, whose only sheet is exactly as large as
 * `values` and holds them, open in a fresh `AppState` with `Commands`
 * answering through `ui`.
 */
export function openRsfSheet(values: string[][], ui: UiPort = editingUi()) {
  const state = new AppState();
  const commands = new Commands(state, ui, document);
  const doc = RsfDocument.empty('t.rsf', values.length, values[0].length);
  for (let r = 0; r < values.length; r++) {
    for (let c = 0; c < values[r].length; c++) {
      doc.setCell(r, c, values[r][c]);
    }
  }
  doc.markSaved();
  const tab = state.addTab('t.rsf', doc, null);
  return { state, commands, tab, doc, ui };
}
