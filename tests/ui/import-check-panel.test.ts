// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * Data > Check Values > Check Import…: the side panel that checks the open
 * CSV file against a check sheet, the rules of the system it goes into,
 * and lists what breaks them without changing the file.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppState } from '../../src/app/state';
import { Commands } from '../../src/app/commands';
import { fixImportCells } from '../../src/app/commands/import-fix';
import { getLocale, setLocale, t } from '../../src/app/i18n';
import { getSavedCsvChecks, saveCsvCheck } from '../../src/app/saved-csv-checks';
import { serializeCsvCheckSheet, type CheckColumnRule, type CsvCheckSheet } from '../../src/core/csv/check';
import { checkSheetFromDraft, proposalStartsChosen } from '../../src/core/csv/learn-check';
import type { LosslessDocument } from '../../src/core/csv/lossless-document';
import { RsfDocument } from '../../src/core/rsf/document';
import type { CheckFormInput } from '../../src/ui/dialogs/csv/check-form';
import type { LearnCheckInput } from '../../src/ui/dialogs/csv/check-learn';
import { ImportCheckPanel, type FixCells } from '../../src/ui/import-check-panel';
import type { CheckSheetIo } from '../../src/ui/import-check-sheets';
import { Grid } from '../../src/ui/grid';
import { doc, savedAndRead } from '../support/helpers';
import { stubUi } from '../support/stub-ui';

const locale = getLocale();
beforeEach(() => {
  document.body.textContent = '';
  localStorage.clear();
  setLocale('en');
  vi.stubGlobal('innerWidth', 1000);
  vi.stubGlobal('innerHeight', 800);
});
afterEach(() => {
  setLocale(locale);
  vi.unstubAllGlobals();
});

function rule(column: CheckColumnRule['column'], rules: Partial<CheckColumnRule>): CheckColumnRule {
  return { column, required: false, unique: false, ...rules };
}

/** The check sheet most tests use: a code of 3 digits, given once, and a name of up to 5 characters. */
const PRODUCTS: CsvCheckSheet = {
  name: 'Shop import',
  headerRow: true,
  file: { encoding: 'shift_jis' },
  columns: [
    rule({ heading: 'code' }, { required: true, unique: true, format: { kind: 'digits', length: 3 } }),
    rule({ heading: 'name' }, { required: true, maxChars: 5 }),
  ],
};

const FILE = 'code,name\n001,Apple\n002,\n001,Banana\n12,Kiwi\n';

function setup(text: string, io: Partial<CheckSheetIo> = {}, fix: FixCells | null = null) {
  const state = new AppState();
  const commands = new Commands(state, stubUi(), document);
  const grid = new Grid(state, commands);
  document.body.append(grid.element);
  const csv = doc(text);
  const tab = state.addTab('products.csv', csv, null);
  const panel = new ImportCheckPanel(state, grid, io);
  panel.fixCells = fix;
  document.body.append(panel.element);
  return { state, tab, csv, panel };
}

/** Show only `label`'s rule in the list. */
function showRule(panel: ImportCheckPanel, label: string): void {
  const option = Array.from(panel.ruleSelect.options).find((o) => o.textContent?.startsWith(label))!;
  panel.ruleSelect.value = option.value;
  panel.ruleSelect.dispatchEvent(new Event('change'));
}

/** A picker that hands back the check sheet `sheet` saved as the file `name`. */
function stubOpenPicker(name: string, text: string): void {
  vi.stubGlobal(
    'showOpenFilePicker',
    vi.fn(async () => [{ getFile: async () => new File([text], name) }]),
  );
}

/** Open Check Sheet… and wait until the panel shows what it read. */
async function openSheet(panel: ImportCheckPanel, sheet: CsvCheckSheet = PRODUCTS): Promise<void> {
  stubOpenPicker('shop.check.json', serializeCsvCheckSheet(sheet));
  panel.sheets.openButton.click();
  await vi.waitFor(() => expect(panel.sheets.sheet?.name).toBe(sheet.name));
}

/** The text of the chosen check sheet in the list. */
const chosenText = (panel: ImportCheckPanel) => panel.sheets.select.selectedOptions[0]?.textContent;

const items = (panel: ImportCheckPanel) =>
  Array.from(panel.list.querySelectorAll('.result-row')).map((li) => [
    li.querySelector('.result-row-ref')?.textContent,
    li.querySelector('.result-row-place')?.textContent,
  ]);

const findings = (panel: ImportCheckPanel) =>
  Array.from(panel.findings.querySelectorAll('li')).map((li) => li.textContent);

const ruleLabel = (column: string, kind: string) =>
  t('panel.checkImport.columnRule', { column, rule: t(`panel.checkImport.ruleKind.${kind}`) });

describe('ImportCheckPanel', () => {
  it('asks for a check sheet, then lists the file rules and the failing cells it finds', async () => {
    const { panel } = setup(FILE);
    panel.open();
    expect(panel.message.textContent).toBe(t('panel.checkImport.chooseSheet'));
    // With nothing kept and no file open there is nothing to choose from.
    expect(panel.sheets.select.closest('.form-field')?.hasAttribute('hidden')).toBe(true);
    await openSheet(panel);
    expect(chosenText(panel)).toBe(
      t('panel.checkImport.sheetName', { name: 'Shop import', file: 'shop.check.json' }),
    );
    expect(findings(panel)).toEqual([
      t('panel.checkImport.finding.encoding', { expected: 'Shift_JIS / CP932', actual: 'UTF-8' }),
    ]);
    // The encoding, the format of A5, the duplicate A4, the empty B3 and the long B4.
    expect(panel.message.textContent).toBe(t('panel.checkImport.failedCells', { rules: 5, cells: 4 }));
    expect(items(panel)).toEqual([
      ['B3', ruleLabel('name', 'required')],
      ['A4', ruleLabel('code', 'unique')],
      ['B4', ruleLabel('name', 'maxChars')],
      ['A5', ruleLabel('code', 'format')],
    ]);
    const texts = Array.from(panel.list.querySelectorAll('.result-row-text')).map((n) => n.textContent);
    expect(texts[1]).toBe(
      `${t('panel.checkImport.detail.unique', { row: 2 })}\n${t('panel.checkImport.value', { value: '001' })}`,
    );
    expect(texts[2]).toContain(t('panel.checkImport.detail.maxChars', { count: 6, max: 5 }));
    expect(texts[3]).toContain(
      t('panel.checkImport.detail.format', { format: t('panel.checkImport.format.digitsLength', { n: 3 }) }),
    );
  });

  it('gives a change record its result while it is current for the file', async () => {
    const { state, tab, panel } = setup(FILE);
    expect(panel.summaryFor(tab)).toBeNull();
    panel.open();
    await openSheet(panel);
    expect(panel.summaryFor(tab)).toEqual({ sheet: 'Shop import', rules: 5, cells: 4 });
    // The edit changed the file, which is small enough to be checked again there and then.
    state.editCell(tab, 2, 1, 'Pear');
    expect(panel.summaryFor(tab)).toEqual({ sheet: 'Shop import', rules: 4, cells: 3 });
    // The list of edited cells, where a record is made, shows the result with the panel closed too.
    panel.close();
    state.editCell(tab, 3, 1, 'Fig');
    expect(panel.summaryFor(tab)).toEqual({ sheet: 'Shop import', rules: 3, cells: 2 });
  });

  it('knows what the list of edited cells says of a file, also while it is closed', async () => {
    const { state, tab, panel } = setup('code,name\n001,Apple\n002,Kiwi\n');
    expect(panel.statusFor(tab)).toBeNull();
    panel.open();
    expect(panel.statusFor(tab)).toBeNull();
    await openSheet(panel, { ...PRODUCTS, file: {} });
    const passed = { state: 'checked', sheet: 'Shop import', rules: 0, cells: 0 };
    expect(panel.statusFor(tab)).toEqual(passed);
    const next = state.addTab('next.csv', doc('code,name\n1,Fig\n'), null);
    panel.render();
    expect(panel.statusFor(next)).toEqual({ ...passed, rules: 1, cells: 1 });
    panel.close();
    // The other file's own result, though the panel has shown this one since.
    expect(panel.statusFor(tab)).toEqual(passed);
    state.editCell(tab, 1, 0, '1');
    state.tableSaved(tab, savedAndRead(tab.doc as LosslessDocument).after(null), null);
    expect(panel.statusFor(tab)).toEqual({ ...passed, rules: 1, cells: 1 });

    // A file no one checked is not checked here, and a workbook has no such check.
    const other = state.addTab('other.csv', doc('a,b\n1,2\n'), null);
    expect(panel.statusFor(other)).toEqual({ state: 'unchecked', sheet: 'Shop import' });
    expect(panel.summaryFor(other)).toBeNull();
    expect(
      panel.statusFor(state.addTab('book.rsf', RsfDocument.empty('book.rsf', 2, 2, 'Sheet1'), null)),
    ).toBeNull();
  });

  it('types into the cell after a press on its entry, and keeps the keyboard on the list for a key', async () => {
    const { tab, panel } = setup(FILE);
    panel.open();
    await openSheet(panel);
    const [first, second] = panel.list.querySelectorAll<HTMLElement>('.result-row');
    second.focus();
    second.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    expect(tab.selection).toEqual({ row: 3, col: 0 });
    expect(document.activeElement).toBe(second);
    first.click();
    expect(tab.selection).toEqual({ row: 2, col: 1 });
    expect(document.activeElement?.className).toContain('sink');
  });

  it('says the file passes when every rule is met', async () => {
    const { panel } = setup('code,name\n001,Apple\n');
    panel.open();
    await openSheet(panel, { ...PRODUCTS, file: {} });
    expect(panel.message.textContent).toBe(t('panel.checkImport.passed'));
    expect(items(panel)).toEqual([]);
    expect(findings(panel)).toEqual([]);
  });

  it('shows one rule at a time, keeping the choice while the file changes', async () => {
    const { state, tab, panel } = setup(FILE);
    panel.open();
    await openSheet(panel);
    const labels = Array.from(panel.ruleSelect.options).map((option) => option.textContent);
    expect(labels[0]).toBe(t('panel.checkImport.allRules'));
    expect(labels).toContain(t('panel.checkImport.ruleCount', { rule: ruleLabel('name', 'maxChars'), n: 1 }));
    const option = Array.from(panel.ruleSelect.options).find((o) => o.textContent?.includes('Required'))!;
    panel.ruleSelect.value = option.value;
    panel.ruleSelect.dispatchEvent(new Event('change'));
    expect(items(panel)).toEqual([['B3', ruleLabel('name', 'required')]]);
    // A long name in row 2 fails another rule; the list still shows only the chosen one.
    expect(state.editCell(tab, 1, 1, 'Pineapple')).toBe(true);
    panel.render();
    expect(items(panel)).toEqual([['B3', ruleLabel('name', 'required')]]);
    // Fixing the last empty name leaves nothing for that rule, so every rule shows again.
    expect(state.editCell(tab, 2, 1, 'Fig')).toBe(true);
    panel.render();
    expect(panel.ruleSelect.value).toBe('all');
    expect(items(panel).map(([ref]) => ref)).toEqual(['B2', 'A4', 'B4', 'A5']);
  });

  it('lets the user choose a column the check sheet names that the file has no heading for', async () => {
    const { panel } = setup('code,label\n001,Apple\n002,Strawberry\n');
    panel.open();
    await openSheet(panel, { ...PRODUCTS, file: {} });
    expect(findings(panel)).toEqual([t('panel.checkImport.finding.column', { column: 'name' })]);
    expect(panel.message.textContent).toBe(t('panel.checkImport.failed', { rules: 1 }));
    const select = panel.element.querySelector<HTMLSelectElement>('.import-check-columns select')!;
    expect(select.value).toBe('');
    expect(select.closest('.form-section')?.textContent).toContain(t('panel.checkImport.columnMissing'));
    select.value = '1';
    select.dispatchEvent(new Event('change'));
    expect(findings(panel)).toEqual([]);
    expect(items(panel)).toEqual([['B3', ruleLabel('name', 'maxChars')]]);
  });

  it('says why a file was not read, and keeps the check sheet it had', async () => {
    const { panel } = setup(FILE);
    panel.open();
    stubOpenPicker('notes.json', '{"type":"something-else"}');
    panel.sheets.openButton.click();
    await vi.waitFor(() =>
      expect(panel.sheets.status.textContent).toBe(t('checkImport.file.notCheck', { name: 'notes.json' })),
    );
    await openSheet(panel);
    stubOpenPicker('broken.check.json', 'not json');
    panel.sheets.openButton.click();
    await vi.waitFor(() =>
      expect(panel.sheets.status.textContent).toBe(
        t('checkImport.file.notCheck', { name: 'broken.check.json' }),
      ),
    );
    expect(panel.sheets.sheet?.name).toBe('Shop import');
  });

  it('says when the picker itself fails', async () => {
    const { panel } = setup(FILE, {
      pick: async () => {
        throw new Error('denied');
      },
    });
    panel.open();
    panel.sheets.openButton.click();
    await vi.waitFor(() =>
      expect(panel.sheets.status.textContent).toBe(t('panel.checkImport.openFailed', { error: 'denied' })),
    );
  });

  it('clicking an entry selects its cell without editing anything', async () => {
    const { state, tab, csv, panel } = setup(FILE);
    panel.open();
    await openSheet(panel);
    panel.list.querySelector<HTMLElement>('.result-row')!.click();
    expect(state.activeTab?.selection).toMatchObject({ row: 2, col: 1 });
    expect(tab.doc).toBe(csv);
    expect(csv.isDirty).toBe(false);
  });

  it('says it works on CSV files only on a spreadsheet tab', async () => {
    const { state, panel } = setup(FILE);
    panel.open();
    await openSheet(panel);
    state.addTab('book.rsf', RsfDocument.empty('book.rsf', 2, 2, 'Sheet1'), null);
    panel.render();
    expect(panel.message.textContent).toBe(t('panel.checkImport.csvOnly'));
    expect(items(panel)).toEqual([]);
  });

  it('follows a change of language', async () => {
    const { panel } = setup(FILE);
    panel.open();
    await openSheet(panel);
    setLocale('ja');
    panel.refresh();
    expect(panel.element.getAttribute('aria-label')).toBe('取り込み前の検品');
    expect(panel.sheets.openButton.textContent).toBe('検品表のファイルを開く…');
    expect(items(panel)[0]).toEqual(['B3', ruleLabel('name', 'required')]);
    expect(ruleLabel('name', 'required')).toBe('name: 必須');
  });

  it('checks a large file a slice at a time, then keeps its result until Check Again', async () => {
    const rows = Array.from({ length: 12_000 }, (_, i) =>
      i === 11_998 ? '1,x' : `${String(i).padStart(5, '0')},y`,
    );
    const sheet: CsvCheckSheet = {
      name: 'Large',
      headerRow: true,
      file: {},
      columns: [rule({ heading: 'code' }, { format: { kind: 'digits', length: 5 } })],
    };
    const { state, tab, panel } = setup(`code,name\n${rows.join('\n')}\n`);
    panel.open();
    await openSheet(panel, sheet);
    await vi.waitFor(() => expect(items(panel).map(([ref]) => ref)).toEqual(['A12000']));
    expect(state.editCell(tab, 1, 0, '7')).toBe(true);
    panel.render();
    // Not checked again on its own: the old result stays, marked as out of date.
    expect(items(panel).map(([ref]) => ref)).toEqual(['A12000']);
    expect(panel.recheckButton.parentElement?.hidden).toBe(false);
    panel.recheckButton.click();
    await vi.waitFor(() => expect(items(panel).map(([ref]) => ref)).toEqual(['A2', 'A12000']));
    expect(panel.recheckButton.parentElement?.hidden).toBe(true);

    // Asked for from the list of edited cells, which says that the result is old.
    expect(panel.statusFor(tab)).toEqual({ state: 'checked', sheet: 'Large', rules: 1, cells: 2 });
    panel.close();
    state.editCell(tab, 1, 0, '00000');
    expect(panel.statusFor(tab)).toEqual({ state: 'changed', sheet: 'Large' });
    expect(panel.summaryFor(tab)).toBeNull();
    panel.open('again');
    await vi.waitFor(() => expect(items(panel).map(([ref]) => ref)).toEqual(['A12000']));
    expect(panel.statusFor(tab)).toEqual({ state: 'checked', sheet: 'Large', rules: 1, cells: 1 });
  });

  it('makes a check sheet from this file and keeps it on this device', async () => {
    let shown: LearnCheckInput | null = null;
    const chooseLearned = vi.fn(async (input: LearnCheckInput) => {
      shown = input;
      return {
        to: 'device' as const,
        sheet: checkSheetFromDraft(input.draft(true), 'Monthly', proposalStartsChosen),
      };
    });
    const { panel } = setup(FILE, { chooseLearned });
    panel.open();
    panel.sheets.learnButton.click();
    await vi.waitFor(() => expect(panel.sheets.sheet?.name).toBe('Monthly'));
    expect(shown!.defaultName).toBe('products');
    expect(shown!.columnLabel(0, true)).toBe(t('removeDuplicates.column', { letter: 'A', heading: 'code' }));
    expect(shown!.columnLabel(0, false)).toBe('A');
    expect(panel.sheets.status.textContent).toBe(t('checkImport.keep.saved', { name: 'Monthly' }));
    expect(getSavedCsvChecks().map((sheet) => sheet.name)).toEqual(['Monthly']);
    // Made from this file, so the file passes it.
    expect(panel.message.textContent).toBe(t('panel.checkImport.passed'));
    expect(panel.sheets.deleteButton.hidden).toBe(false);
    expect(panel.sheets.keepButton.hidden).toBe(true);
  });

  it('saves a check sheet made from this file as a file', async () => {
    const saveFile = vi.fn(async () => ({ saved: true, fileName: 'Monthly.check.json', message: 'Saved.' }));
    const { panel } = setup(FILE, {
      chooseLearned: async (input) => ({
        to: 'file',
        sheet: checkSheetFromDraft(input.draft(true), 'Monthly', proposalStartsChosen),
      }),
      saveFile,
    });
    panel.open();
    panel.sheets.learnButton.click();
    await vi.waitFor(() => expect(panel.sheets.sheet?.name).toBe('Monthly'));
    expect(saveFile).toHaveBeenCalledOnce();
    expect(panel.sheets.status.textContent).toBe('Saved.');
    expect(chosenText(panel)).toBe(
      t('panel.checkImport.sheetName', { name: 'Monthly', file: 'Monthly.check.json' }),
    );
    expect(getSavedCsvChecks()).toEqual([]);
  });

  it('keeps a check sheet opened from a file, and deletes it after asking', async () => {
    const confirmDelete = vi.fn(async () => true);
    const { panel } = setup(FILE, { confirmDelete });
    panel.open();
    await openSheet(panel);
    expect(panel.sheets.keepButton.hidden).toBe(false);
    expect(panel.sheets.deleteButton.hidden).toBe(true);
    panel.sheets.keepButton.click();
    expect(getSavedCsvChecks().map((sheet) => sheet.name)).toEqual(['Shop import']);
    expect(chosenText(panel)).toBe('Shop import');
    panel.sheets.deleteButton.click();
    await vi.waitFor(() =>
      expect(panel.sheets.status.textContent).toBe(t('checkImport.delete.done', { name: 'Shop import' })),
    );
    expect(confirmDelete).toHaveBeenCalledWith('Shop import');
    expect(getSavedCsvChecks()).toEqual([]);
    expect(panel.sheets.sheet).toBeNull();
    expect(panel.message.textContent).toBe(t('panel.checkImport.chooseSheet'));
  });

  it('offers the check sheets kept on this device', () => {
    expect(saveCsvCheck(PRODUCTS)).toBe('saved');
    const { panel } = setup(FILE);
    panel.open();
    expect(Array.from(panel.sheets.select.options).map((o) => o.textContent)).toEqual([
      t('panel.checkImport.noSheet'),
      'Shop import',
    ]);
    panel.sheets.select.value = 'device:Shop import';
    panel.sheets.select.dispatchEvent(new Event('change'));
    expect(panel.sheets.sheet?.name).toBe('Shop import');
    expect(items(panel).map(([ref]) => ref)).toEqual(['B3', 'A4', 'B4', 'A5']);
  });
  it('reads a large file a slice at a time before making a check sheet, and stops when it changes', async () => {
    const rows = Array.from({ length: 12_000 }, (_, i) => `${String(i).padStart(5, '0')},y`);
    const chooseLearned = vi.fn(async () => null);
    const { state, tab, panel } = setup(`code,name\n${rows.join('\n')}\n`, { chooseLearned });
    panel.open();
    panel.sheets.learnButton.click();
    expect(panel.sheets.status.textContent).toMatch(/^Reading this file… \d+%$/);
    expect(panel.sheets.learnButton.disabled).toBe(true);
    await vi.waitFor(() => expect(chooseLearned).toHaveBeenCalledOnce());
    const [input] = chooseLearned.mock.calls[0] as unknown as [LearnCheckInput];
    expect(input.draft(true).columns[0].proposals[0]).toEqual({
      kind: 'format',
      format: { kind: 'digits', length: 5 },
    });
    await vi.waitFor(() => expect(panel.sheets.learnButton.disabled).toBe(false));
    panel.sheets.learnButton.click();
    expect(state.editCell(tab, 5, 0, 'x')).toBe(true);
    await vi.waitFor(() => expect(panel.sheets.status.textContent).toBe(t('panel.checkImport.learnChanged')));
    expect(chooseLearned).toHaveBeenCalledOnce();
  });
  it('edits a kept check sheet in the form, renaming it', async () => {
    expect(saveCsvCheck(PRODUCTS)).toBe('saved');
    let shown: CheckFormInput | null = null;
    const editSheet = vi.fn(async (input: CheckFormInput) => {
      shown = input;
      return {
        to: 'device' as const,
        sheet: { ...PRODUCTS, name: 'Shop import v2', columns: [PRODUCTS.columns[0]] },
      };
    });
    const { panel } = setup(FILE, { editSheet });
    panel.open();
    expect(panel.sheets.editButton.hidden).toBe(true);
    panel.sheets.select.value = 'device:Shop import';
    panel.sheets.select.dispatchEvent(new Event('change'));
    expect(panel.sheets.editButton.hidden).toBe(false);
    panel.sheets.editButton.click();
    await vi.waitFor(() => expect(panel.sheets.sheet?.name).toBe('Shop import v2'));
    expect(shown!.sheet).toEqual(PRODUCTS);
    expect(shown!.headings).toEqual(['code', 'name']);
    expect(panel.sheets.status.textContent).toBe(
      t('checkImport.keep.renamed', { old: 'Shop import', name: 'Shop import v2' }),
    );
    expect(getSavedCsvChecks().map((sheet) => sheet.name)).toEqual(['Shop import v2']);
    // The name rule is gone, so only the code column fails.
    expect(items(panel).map(([ref]) => ref)).toEqual(['A4', 'A5']);
  });

  it('makes a check sheet by hand and saves it as a file', async () => {
    const editSheet = vi.fn(async () => ({ to: 'file' as const, sheet: { ...PRODUCTS, name: 'By hand' } }));
    const saveFile = vi.fn(async () => ({ saved: true, fileName: 'By hand.check.json', message: 'Saved.' }));
    const { panel } = setup(FILE, { editSheet, saveFile });
    panel.open();
    panel.sheets.newButton.click();
    await vi.waitFor(() => expect(panel.sheets.sheet?.name).toBe('By hand'));
    expect(editSheet).toHaveBeenCalledWith(expect.objectContaining({ sheet: null, defaultName: 'products' }));
    expect(chosenText(panel)).toBe(
      t('panel.checkImport.sheetName', { name: 'By hand', file: 'By hand.check.json' }),
    );
    expect(getSavedCsvChecks()).toEqual([]);
  });

  it('offers Fix Cells for one shown rule that a Clean Up Values tool can help', async () => {
    const fix = vi.fn(async () => false);
    const { tab, panel } = setup(FILE, {}, fix);
    panel.open();
    await openSheet(panel);
    // With every rule shown, a note says how to fix the ones a tool can help.
    expect(panel.fixButton.hidden).toBe(true);
    expect(panel.fixHint.hidden).toBe(false);
    showRule(panel, ruleLabel('name', 'required'));
    expect(panel.fixButton.hidden).toBe(true);
    expect(panel.fixHint.hidden).toBe(true);
    showRule(panel, ruleLabel('code', 'format'));
    expect(panel.fixButton.hidden).toBe(false);
    panel.fixButton.click();
    await vi.waitFor(() => expect(fix).toHaveBeenCalled());
    expect(fix).toHaveBeenCalledWith(tab, {
      sheet: panel.sheets.sheet,
      columnRule: 0,
      kind: 'format',
      col: 0,
      rule: ruleLabel('code', 'format'),
    });
  });

  it('fixes the cells of the shown rule through the command layer and checks again', async () => {
    const state = new AppState();
    const ui = stubUi({ confirmImportFix: vi.fn(async () => true) });
    const commands = new Commands(state, ui, document);
    const grid = new Grid(state, commands);
    const tab = state.addTab('products.csv', doc(FILE), null);
    const panel = new ImportCheckPanel(state, grid);
    panel.fixCells = (target, request) => fixImportCells(state, ui, target, request);
    document.body.append(grid.element, panel.element);
    panel.open();
    await openSheet(panel);
    showRule(panel, ruleLabel('code', 'format'));
    panel.fixButton.click();
    await vi.waitFor(() => expect(items(panel).map(([ref]) => ref)).toEqual(['B3', 'A4', 'B4']));
    expect(state.activeTab).toBe(tab);
    expect(panel.ruleSelect.value).toBe('all');
  });

  it('has no Fix Cells without a way to fix', async () => {
    const { panel } = setup(FILE);
    panel.open();
    await openSheet(panel);
    showRule(panel, ruleLabel('code', 'format'));
    expect(panel.fixButton.hidden).toBe(true);
    expect(panel.fixHint.hidden).toBe(true);
  });
});
