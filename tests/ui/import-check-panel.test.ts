// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * Data > Validation > Check Import…: the side panel that checks the open
 * CSV file against a check sheet, the rules of the system it goes into,
 * and lists what breaks them without changing the file.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppState } from '../../src/app/state';
import { Commands } from '../../src/app/commands';
import { getLocale, setLocale, t } from '../../src/app/i18n';
import type { PickedCheckSheet } from '../../src/app/csv-check-file';
import { serializeCsvCheckSheet, type CheckColumnRule, type CsvCheckSheet } from '../../src/core/csv-check';
import { RsfDocument } from '../../src/core/workbook/rsf-document';
import { ImportCheckPanel } from '../../src/ui/import-check-panel';
import { Grid } from '../../src/ui/grid';
import { doc } from '../helpers';
import { stubUi } from '../stub-ui';

const locale = getLocale();
beforeEach(() => {
  document.body.textContent = '';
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

function setup(text: string, pick?: () => Promise<PickedCheckSheet | null>) {
  const state = new AppState();
  const commands = new Commands(state, stubUi(), document);
  const grid = new Grid(state, commands);
  document.body.append(grid.element);
  const csv = doc(text);
  const tab = state.addTab('products.csv', csv, null);
  const panel = new ImportCheckPanel(state, grid, pick);
  document.body.append(panel.element);
  return { state, tab, csv, panel };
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
  panel.openButton.click();
  await vi.waitFor(() => expect(panel.sheetName.textContent).toContain(sheet.name));
}

const items = (panel: ImportCheckPanel) =>
  Array.from(panel.list.querySelectorAll('.comment-item')).map((li) => [
    li.querySelector('.comment-item-ref')?.textContent,
    li.querySelector('.comment-item-sheet')?.textContent,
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
    expect(panel.sheetName.textContent).toBe(t('panel.checkImport.noSheet'));
    await openSheet(panel);
    expect(panel.sheetName.textContent).toBe(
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
    const texts = Array.from(panel.list.querySelectorAll('.comment-item-text')).map((n) => n.textContent);
    expect(texts[1]).toBe(
      `${t('panel.checkImport.detail.unique', { row: 2 })}\n${t('panel.checkImport.value', { value: '001' })}`,
    );
    expect(texts[2]).toContain(t('panel.checkImport.detail.maxChars', { count: 6, max: 5 }));
    expect(texts[3]).toContain(
      t('panel.checkImport.detail.format', { format: t('panel.checkImport.format.digitsLength', { n: 3 }) }),
    );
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
    const select = panel.element.querySelector<HTMLSelectElement>('.form-section:not([hidden]) select')!;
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
    panel.openButton.click();
    await vi.waitFor(() =>
      expect(panel.message.textContent).toBe(t('checkImport.file.notCheck', { name: 'notes.json' })),
    );
    await openSheet(panel);
    stubOpenPicker('broken.check.json', 'not json');
    panel.openButton.click();
    await vi.waitFor(() =>
      expect(panel.message.textContent).toBe(t('checkImport.file.notCheck', { name: 'broken.check.json' })),
    );
    expect(panel.sheetName.textContent).toContain('Shop import');
  });

  it('says when the picker itself fails', async () => {
    const { panel } = setup(FILE, async () => {
      throw new Error('denied');
    });
    panel.open();
    panel.openButton.click();
    await vi.waitFor(() =>
      expect(panel.message.textContent).toBe(t('panel.checkImport.openFailed', { error: 'denied' })),
    );
  });

  it('clicking an entry selects its cell without editing anything', async () => {
    const { state, tab, csv, panel } = setup(FILE);
    panel.open();
    await openSheet(panel);
    panel.list.querySelector<HTMLElement>('.comment-item')!.click();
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
    expect(panel.openButton.textContent).toBe('検品表を開く…');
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
  });
});
