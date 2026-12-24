// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * Check Import's Fix Cells (`src/app/commands/import-fix.ts`): the cells
 * that fail one rule, fixed with Clean Up Values tools after the user sees
 * the tools and examples, as one undoable edit that a save writes as only
 * those fields. Each tool is noted as a step Save as Steps can keep.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Commands, type UiPort } from '../../../src/app/commands';
import { fixImportCells, type ImportFixRequest } from '../../../src/app/commands/import-fix';
import { loggedSteps } from '../../../src/app/csv-step-log';
import { getLocale, setLocale, t } from '../../../src/app/i18n';
import { AppState, type Tab } from '../../../src/app/state';
import type { ImportFixDialogInput } from '../../../src/app/ports/ui-port';
import type { CsvCheckSheet } from '../../../src/core/csv/check';
import { KEEP_SAVE_OPTIONS, serializeDocument } from '../../../src/core/csv/serializer';
import { asCsv, utf8 } from '../../support/helpers';
import { stubUi } from '../../support/stub-ui';

const SHEET: CsvCheckSheet = {
  name: 'shop',
  headerRow: true,
  file: {},
  columns: [
    {
      column: { heading: 'code' },
      required: false,
      unique: false,
      format: { kind: 'digits', length: 5 },
    },
    { column: { heading: 'size' }, required: true, unique: false, allowed: ['S', 'M'] },
  ],
};

const FILE = 'code,size\r\n12,S\r\n" 34",M\r\n1x,\r\n00056, L\r\n';

function request(columnRule: number, kind: ImportFixRequest['kind'], col: number): ImportFixRequest {
  return { sheet: SHEET, columnRule, kind, col, rule: 'code: Format' };
}

async function open(ui: UiPort, editable = true, text = FILE) {
  const state = new AppState();
  const commands = new Commands(state, ui, document);
  const bytes = utf8(text);
  await commands.openFiles([{ name: 'shop.csv', bytes, handle: null, size: bytes.length }]);
  const tab = state.activeTab!;
  if (editable) state.setReadOnly(tab, false);
  const fix = (target: Tab, wanted: ImportFixRequest) => fixImportCells(state, ui, target, wanted);
  return { state, tab, fix };
}

function wouldSave(tab: Tab): string {
  const result = serializeDocument(asCsv(tab.doc), KEEP_SAVE_OPTIONS);
  if (!result.ok) throw new Error('unrepresentable');
  return new TextDecoder().decode(result.bytes);
}

const locale = getLocale();
beforeEach(() => setLocale('en'));
afterEach(() => setLocale(locale));

describe('Fix Cells', () => {
  it('shows the tools and examples, then fixes the cells in one undoable edit', async () => {
    const ui = stubUi({ confirmImportFix: vi.fn(async () => true) });
    const { state, tab, fix } = await open(ui);
    expect(await fix(tab, request(0, 'format', 0))).toBe(true);
    const input = vi.mocked(ui.confirmImportFix).mock.calls[0][0] as ImportFixDialogInput;
    expect(input).toEqual({
      rule: 'code: Format',
      steps: [
        { tool: 'trim', columns: [{ heading: 'code' }] },
        { tool: 'zeroPad', digits: 5, columns: [{ heading: 'code' }] },
      ],
      headerRow: true,
      fixed: 2,
      failing: 3,
      sample: [
        { cell: 'A2', before: '12', after: '00012' },
        { cell: 'A3', before: ' 34', after: '00034' },
      ],
    });
    // Only the fixed fields are written again (a quoted one keeps its quotes); every other byte stays.
    expect(wouldSave(tab)).toBe('code,size\r\n00012,S\r\n"00034",M\r\n1x,\r\n00056, L\r\n');
    expect(ui.notify).toHaveBeenCalledWith(t('notify.cellsFixed', { n: '2' }), 'info', tab);
    expect(loggedSteps(tab)).toEqual([
      { step: input.steps[0], headerRow: true, unsavable: null },
      { step: input.steps[1], headerRow: true, unsavable: null },
    ]);
    state.undo(tab);
    expect(wouldSave(tab)).toBe(FILE);
    expect(loggedSteps(tab)).toEqual([]);
  });

  it('notes a fix the whole column would not repeat as not savable', async () => {
    const ui = stubUi({ confirmImportFix: vi.fn(async () => true) });
    const { tab, fix } = await open(ui, true, 'code,size\r\n1,S\r\n2, M\r\n3, Q\r\n');
    // " Q" fails too, and trimming it changes it without making it allowed.
    expect(await fix(tab, request(1, 'allowed', 1))).toBe(true);
    expect(wouldSave(tab)).toBe('code,size\r\n1,S\r\n2,M\r\n3, Q\r\n');
    expect(loggedSteps(tab)).toEqual([
      { step: { tool: 'trim', columns: [{ heading: 'size' }] }, headerRow: true, unsavable: 'fixedCells' },
    ]);
  });

  it('says so when no tool fixes a failing cell', async () => {
    const ui = stubUi({ confirmImportFix: vi.fn(async () => true) });
    const { tab, fix } = await open(ui, true, 'code,size\r\n12,S\r\n" 34",M\r\n');
    const sheet: CsvCheckSheet = {
      ...SHEET,
      columns: [{ ...SHEET.columns[0], format: { kind: 'digits', length: 1 } }, SHEET.columns[1]],
    };
    expect(await fix(tab, { ...request(0, 'format', 0), sheet })).toBe(false);
    expect(ui.confirmImportFix).not.toHaveBeenCalled();
    expect(ui.notify).toHaveBeenCalledWith(t('notify.fixCellsNothing', { n: '2' }), 'info');
  });

  it('changes nothing when the dialog is cancelled', async () => {
    const ui = stubUi();
    const { tab, fix } = await open(ui);
    expect(await fix(tab, request(0, 'format', 0))).toBe(false);
    expect(ui.confirmImportFix).toHaveBeenCalled();
    expect(wouldSave(tab)).toBe(FILE);
    expect(loggedSteps(tab)).toEqual([]);
  });

  it('does nothing for a rule no tool helps', async () => {
    const ui = stubUi();
    const { tab, fix } = await open(ui);
    expect(await fix(tab, request(1, 'required', 1))).toBe(false);
    expect(ui.confirmImportFix).not.toHaveBeenCalled();
    expect(ui.notify).not.toHaveBeenCalled();
  });

  it('asks to start editing a protected file first', async () => {
    const ui = stubUi({
      requestEditing: vi.fn(async () => false),
      confirmImportFix: vi.fn(async () => true),
    });
    const { tab, fix } = await open(ui, false);
    expect(await fix(tab, request(0, 'format', 0))).toBe(false);
    expect(ui.requestEditing).toHaveBeenCalledWith(tab);
    expect(ui.confirmImportFix).not.toHaveBeenCalled();
    expect(wouldSave(tab)).toBe(FILE);
  });

  it('changes nothing when the file changed while the dialog was open', async () => {
    let edit: (() => void) | null = null;
    const ui = stubUi({
      confirmImportFix: vi.fn(async () => {
        edit?.();
        return true;
      }),
    });
    const { state, tab, fix } = await open(ui);
    edit = () => state.editCell(tab, 4, 0, '1');
    expect(await fix(tab, request(0, 'format', 0))).toBe(false);
    expect(asCsv(tab.doc).getValue(1, 0)).toBe('12');
  });
});
