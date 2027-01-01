// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/** Opening and exporting `.xlsx` files through the commands: what is asked, written, and told. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Commands } from '../../../src/app/commands';
import { getLocale, setLocale, t } from '../../../src/app/i18n';
import { AppState } from '../../../src/app/state';
import type { LossReport, UiPort } from '../../../src/app/ports/ui-port';
import { LosslessDocument } from '../../../src/core/csv/lossless-document';
import { importXlsx } from '../../../src/core/interchange/xlsx/import';
import { RsfDocument } from '../../../src/core/rsf/document';
import { stubUi } from '../../support/stub-ui';
import { opened, type ReadBook, rowsXml, xlsxFile } from '../../support/xlsx-files';

function setup(ui: UiPort = stubUi()) {
  const state = new AppState();
  return { state, ui, commands: new Commands(state, ui, document) };
}

/** The bytes of the last download. */
function downloads(): () => Promise<ReadBook | null> {
  let last: Blob | null = null;
  URL.createObjectURL = vi.fn((blob: Blob) => {
    last = blob;
    return 'blob:fake';
  }) as unknown as typeof URL.createObjectURL;
  URL.revokeObjectURL = vi.fn();
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
  return async () => {
    if (!last) return null;
    const reader = new FileReader();
    const bytes = await new Promise<ArrayBuffer>((resolve, reject) => {
      reader.onload = () => resolve(reader.result as ArrayBuffer);
      reader.onerror = () => reject(reader.error!);
      reader.readAsArrayBuffer(last!);
    });
    return opened(await importXlsx(new Uint8Array(bytes), 'back.rsf', 'ja'));
  };
}

const report = (ui: UiPort): LossReport | undefined => vi.mocked(ui.showLossReport).mock.calls[0]?.[0];

describe('XLSX commands', () => {
  const locale = getLocale();
  beforeEach(() => setLocale('ja'));
  afterEach(() => {
    setLocale(locale);
    vi.restoreAllMocks();
  });

  it('exports a workbook with its formulas, as the tab shows it', async () => {
    const { state, ui, commands } = setup();
    const download = downloads();
    const doc = RsfDocument.fromValues(
      'book.rsf',
      ',',
      [
        ['2', '=A1*10'],
        ['3', ''],
      ],
      2,
    );
    const tab = state.addTab('book.rsf', doc, null);
    tab.colWidths = [180, 104];
    state.setTabFreeze(tab, { rows: 1, cols: 0 });
    doc.markSaved();
    expect(await commands.exportXlsx(tab)).toBe(true);
    expect(ui.chooseExportXlsx).toHaveBeenCalledWith('book.rsf', true);
    const back = (await download())!;
    expect(back.input('B1')).toBe('=A1*10');
    expect(back.first.displayColWidths[0]).toBe(180);
    expect(back.first.view.freeze).toEqual({ rows: 1, cols: 0 });
    expect(ui.showLossReport).not.toHaveBeenCalled();
    expect(ui.notify).toHaveBeenCalledWith(t('notify.exportedXlsxDownload', { name: 'book.xlsx' }), 'info');
    expect(doc.isDirty).toBe(false);
  });

  it('writes results where asked to, and nothing when cancelled', async () => {
    const chooseExportXlsx = vi.fn<UiPort['chooseExportXlsx']>(async () => ({ values: true }));
    const { state, commands } = setup(stubUi({ chooseExportXlsx }));
    const download = downloads();
    const tab = state.addTab('book.rsf', RsfDocument.fromValues('book.rsf', ',', [['2', '=A1*10']], 2), null);
    chooseExportXlsx.mockResolvedValueOnce(null);
    expect(await commands.exportXlsx(tab)).toBe(false);
    expect(await download()).toBeNull();
    expect(await commands.exportXlsx(tab)).toBe(true);
    expect((await download())!.input('B1')).toBe('20');
  });

  it('tells what an export could not hold, once the file is written', async () => {
    const { state, ui, commands } = setup();
    downloads();
    const doc = RsfDocument.fromValues('book.rsf', ',', [['2', '=COUNTIF(SORT(A1:A1),2)']], 2, '売上');
    const tab = state.addTab('book.rsf', doc, null);
    await commands.exportXlsx(tab);
    expect(report(ui)).toEqual({
      title: t('dialog.xlsxExportLosses.title'),
      message: t('dialog.xlsxExportLosses.message', { name: 'book.xlsx' }),
      rows: [{ what: t('xlsxExportLoss.formula'), count: 1, where: "'売上'!B1" }],
    });
  });

  it('exports a CSV file as one worksheet whose text stays as it is written', async () => {
    const { state, ui, commands } = setup();
    const download = downloads();
    const doc = LosslessDocument.fromBytes(new TextEncoder().encode('id,n\n007,1.0\n8,=1+1\n'));
    const tab = state.addTab('data.csv', doc, null);
    expect(await commands.exportXlsx(tab)).toBe(true);
    expect(ui.chooseExportXlsx).toHaveBeenCalledWith('data.csv', false);
    const back = (await download())!;
    expect(back.first.name).toBe('data');
    expect(['A2', 'B2', 'A3', 'B3'].map(back.shown)).toEqual(['007', '1.0', '8', '=1+1']);
    expect(back.input('A3')).toBe('8');
  });

  it('opens a file, and tells what could not be taken over', async () => {
    const { state, ui, commands } = setup();
    const bytes = await xlsxFile({
      sheets: [
        {
          name: '集計',
          xml: `${rowsXml([['<c><f>EASTERSUNDAY(2026)</f><v>5</v></c>', '<c><v>5</v></c>']])}<mergeCells><mergeCell ref="A1:B2"/><mergeCell ref="A2:B2"/></mergeCells>`,
        },
      ],
      styles:
        '<fonts><font><sz val="11"/><name val="ＭＳ Ｐゴシック"/></font></fonts><cellXfs><xf/></cellXfs>',
    });
    await commands.openFiles([{ name: 'book.xlsx', bytes, handle: null, size: bytes.length }]);
    const doc = state.activeTab?.doc as RsfDocument;
    expect(doc.getValue(0, 0)).toBe('5');
    expect(doc.fileFont).toBe('ms-p');
    // The file keeps what is not shown here, so nothing stands between it and the work on it.
    expect(report(ui)).toBeUndefined();
    const [[text, { label, run, applies }]] = vi.mocked(ui.offer).mock.calls;
    expect([text, label]).toEqual([
      t('notify.xlsxMissed', { name: 'book.xlsx' }),
      t('notify.xlsxMissed.show'),
    ]);
    expect(applies()).toBe(true);
    run();
    expect(report(ui)?.rows).toEqual([
      { what: t('xlsxLoss.formulaUnsupported'), count: 1, where: "'集計'!A1" },
      { what: t('xlsxLoss.mergedCells'), count: 1, where: "'集計'!A2" },
    ]);
  });
});
