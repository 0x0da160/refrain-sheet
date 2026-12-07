// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { AppState } from '../../src/app/state';
import { Commands, type UiPort } from '../../src/app/commands';
import { encodeCsvExport, type CsvExportOptions } from '../../src/core/interchange/csv-export';
import { decodeBytes } from '../../src/core/csv/encoding';
import { RsfDocument } from '../../src/core/workbook/rsf-document';

const UTF8_LF: CsvExportOptions = {
  encoding: 'utf-8',
  bom: false,
  lineEnding: 'lf',
  delimiter: 'keep',
  quoteStyle: 'minimal',
};

function stubUi(overrides: Partial<UiPort> = {}): UiPort {
  return {
    confirmValidation: vi.fn(async () => true),
    confirmUnsaved: vi.fn(async () => 'discard' as const),
    confirmChangedOnDisk: vi.fn(async () => 'overwrite' as const),
    chooseSaveOptions: vi.fn(async () => null),
    promptDriveName: async () => null,
    promptRsfPassword: async () => null,
    promptNewRsfPassword: async () => null,
    confirmUnrepresentable: vi.fn(async () => false),
    notifyNcr: vi.fn(async () => undefined),
    confirmUndecodableEdit: vi.fn(async () => true),
    chooseReopen: vi.fn(async () => null),
    chooseFileType: async () => null,
    confirmConvert: vi.fn(async () => true),
    explainRsfSave: vi.fn(async () => true),
    chooseExportCsv: vi.fn(async () => UTF8_LF),
    confirmExportXlsx: vi.fn(async () => true),
    confirmExportJson: vi.fn(async () => true),
    chooseInsertShift: vi.fn(async () => null),
    confirmFlashFill: vi.fn(async () => false),
    chooseFilter: vi.fn(async () => null),
    chooseColumnMenu: vi.fn(async () => null),
    chooseSort: vi.fn(async () => null),
    chooseDataValidation: vi.fn(async () => null),
    chooseConditionalFormat: vi.fn(async () => null),
    chooseCellComment: vi.fn(async () => null),
    promptSheetName: vi.fn(async () => null),
    chooseSheetTabColor: vi.fn(async () => null),
    promptFolderName: vi.fn(async () => null),
    chooseFolder: vi.fn(async () => null),
    confirmDeleteSheet: vi.fn(async () => true),
    chooseExportSheet: vi.fn(async () => null),
    confirmReplaceAllWorkbook: vi.fn(async () => true),
    confirmRangeMoveOverwrite: vi.fn(async () => true),
    promptMoveTarget: vi.fn(async () => null),
    promptGoToCell: vi.fn(async () => null),
    promptRowHeight: vi.fn(async () => null),
    confirm: vi.fn(async () => true),
    requestEditing: vi.fn(async () => true),
    showMessage: vi.fn(async () => undefined),
    notify: vi.fn(),
    openFindBar: vi.fn(),
    findNext: vi.fn(),
    showAbout: vi.fn(),
    showFormulaHelp: vi.fn(),
    showSqlQuery: vi.fn(async () => undefined),
    showAiAssistant: vi.fn(),
    showDiff: vi.fn(async () => undefined),
    showPivot: vi.fn(async () => undefined),
    chooseSettings: vi.fn(async () => null),
    chooseTimezone: vi.fn(async () => null),
    chooseDisplayLanguage: vi.fn(async () => null),
    chooseVersionHistory: vi.fn(async () => null),
    confirmHistoryCapExceeded: vi.fn(async () => true),
    chooseTextColor: vi.fn(async () => null),
    chooseBackgroundColor: vi.fn(async () => null),
    chooseBorders: vi.fn(async () => null),
    chooseNumberFormat: vi.fn(async () => null),
    chooseFont: vi.fn(async () => null),
    chooseMarkdownBlockKind: vi.fn(async () => null),
    chooseMarkdownLink: vi.fn(async () => null),
    chooseRecentFile: vi.fn(async () => null),
    setBusy: vi.fn(),
    ...overrides,
  };
}

/** An RSF tab prepopulated from a value matrix. */
function rcsvSetup(values: string[][], ui: UiPort = stubUi()) {
  const state = new AppState();
  const commands = new Commands(state, ui, document);
  const doc = RsfDocument.empty('data.rcsv', values.length, values[0].length);
  for (let r = 0; r < values.length; r++) {
    for (let c = 0; c < values[r].length; c++) {
      doc.setCell(r, c, values[r][c]);
    }
  }
  doc.markSaved();
  const tab = state.addTab('data.rcsv', doc, null);
  return { state, commands, tab, doc, ui };
}

function interceptDownload(): { text: () => Promise<string | null> } {
  let captured: Blob | null = null;
  URL.createObjectURL = vi.fn((b: Blob) => {
    captured = b;
    return 'blob:fake';
  }) as unknown as typeof URL.createObjectURL;
  URL.revokeObjectURL = vi.fn();
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function () {});
  return {
    text: async () => {
      if (!captured) return null;
      return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(reader.error);
        reader.readAsText(captured as unknown as Blob);
      });
    },
  };
}

describe('encodeCsvExport (pure)', () => {
  it('applies the selected line-ending style exactly, terminating every record', () => {
    const values = [
      ['a', 'b'],
      ['c', 'd'],
    ];
    for (const [lineEnding, eol] of [
      ['crlf', '\r\n'],
      ['lf', '\n'],
      ['cr', '\r'],
    ] as const) {
      const result = encodeCsvExport(values, ',', { ...UTF8_LF, lineEnding });
      expect(result.ok).toBe(true);
      if (result.ok) {
        expect(decodeBytes(result.bytes, 'utf-8')).toBe(`a,b${eol}c,d${eol}`);
      }
    }
  });

  it('includes or omits the UTF-8 BOM exactly as requested', () => {
    const withBom = encodeCsvExport([['x']], ',', { ...UTF8_LF, bom: true });
    const without = encodeCsvExport([['x']], ',', UTF8_LF);
    expect(withBom.ok && without.ok).toBe(true);
    if (withBom.ok && without.ok) {
      expect([...withBom.bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
      expect(without.bytes[0]).not.toBe(0xef);
    }
  });

  it('ignores the BOM flag for non-UTF-8 encodings', () => {
    const result = encodeCsvExport([['abc']], ',', { ...UTF8_LF, encoding: 'shift_jis', bom: true });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect([...result.bytes.slice(0, 3)]).not.toEqual([0xef, 0xbb, 0xbf]);
    }
  });

  it('quotes fields containing the delimiter, quotes, or line breaks', () => {
    const result = encodeCsvExport([['a,b', 'he said "hi"', 'two\nlines']], ',', UTF8_LF);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(decodeBytes(result.bytes, 'utf-8')).toBe('"a,b","he said ""hi""","two\nlines"\n');
    }
  });

  it('reports unrepresentable characters per cell and produces nothing', () => {
    const result = encodeCsvExport(
      [
        ['ok', '😀emoji'],
        ['ĝ', 'fine'],
      ],
      ',',
      { ...UTF8_LF, encoding: 'shift_jis' },
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.unrepresentable).toHaveLength(2);
      expect(result.unrepresentable[0]).toMatchObject({ row: 0, col: 1 });
      expect(result.unrepresentable[0].chars).toContain('😀');
      expect(result.unrepresentable[1]).toMatchObject({ row: 1, col: 0 });
    }
  });

  it('with explicit consent replaces unrepresentable characters with NCRs and reports counts', () => {
    const result = encodeCsvExport([['a😀b']], ',', { ...UTF8_LF, encoding: 'shift_jis' }, true);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.ncrReplacements).toEqual([{ row: 0, col: 0, count: 1 }]);
      expect(decodeBytes(result.bytes, 'shift_jis')).toBe('a&#128512;b\n');
    }
  });

  it('exports Shift_JIS bytes for representable Japanese text', () => {
    const result = encodeCsvExport([['日本語']], ',', {
      ...UTF8_LF,
      encoding: 'shift_jis',
      lineEnding: 'crlf',
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(decodeBytes(result.bytes, 'shift_jis')).toBe('日本語\r\n');
    }
  });

  it('keeps the document delimiter by default and overrides it when requested', () => {
    const kept = encodeCsvExport([['a', 'b']], ';', UTF8_LF);
    const overridden = encodeCsvExport([['a', 'b']], ';', { ...UTF8_LF, delimiter: '\t' });
    expect(kept.ok && overridden.ok).toBe(true);
    if (kept.ok && overridden.ok) {
      expect(decodeBytes(kept.bytes, 'utf-8')).toBe('a;b\n');
      expect(decodeBytes(overridden.bytes, 'utf-8')).toBe('a\tb\n');
    }
  });

  it('quotes every field when quoteStyle is "always"', () => {
    const result = encodeCsvExport([['a', 'b']], ',', { ...UTF8_LF, quoteStyle: 'always' });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(decodeBytes(result.bytes, 'utf-8')).toBe('"a","b"\n');
    }
  });
});

describe('exportCsv command flow', () => {
  it('cancelling the options dialog exports nothing and touches nothing', async () => {
    const ui = stubUi({ chooseExportCsv: vi.fn(async () => null) });
    const dl = interceptDownload();
    const { commands, tab, doc } = rcsvSetup([['1', '2']], ui);
    expect(await commands.exportCsv(tab)).toBe(false);
    expect(await dl.text()).toBeNull();
    expect(doc.isDirty).toBe(false);
    void tab;
  });

  it('exports formulas as calculated display values with the chosen line ending', async () => {
    const ui = stubUi({
      chooseExportCsv: vi.fn(async () => ({ ...UTF8_LF, lineEnding: 'crlf' }) as const),
    });
    const dl = interceptDownload();
    const { commands, tab, doc } = rcsvSetup(
      [
        ['2', '=A1*10'],
        ['3', '=SUM(A1:A2)'],
      ],
      ui,
    );
    expect(await commands.exportCsv(tab)).toBe(true);
    expect(await dl.text()).toBe('2,20\r\n3,5\r\n');
    // The source document still holds the formulas and is not marked saved.
    expect(doc.getValue(0, 1)).toBe('=A1*10');
    expect(doc.isDirty).toBe(false);
  });

  it('cancels by default when the encoding cannot represent some characters', async () => {
    const ui = stubUi({
      chooseExportCsv: vi.fn(async () => ({ ...UTF8_LF, encoding: 'shift_jis' }) as const),
      confirmUnrepresentable: vi.fn(async () => false),
    });
    const dl = interceptDownload();
    const { commands, tab } = rcsvSetup([['😀']], ui);
    expect(await commands.exportCsv(tab)).toBe(false);
    expect(ui.confirmUnrepresentable).toHaveBeenCalledTimes(1);
    // Affected-cell details were passed to the dialog.
    const cells = (ui.confirmUnrepresentable as ReturnType<typeof vi.fn>).mock.calls[0][1] as Array<{
      row: number;
      col: number;
    }>;
    expect(cells).toMatchObject([{ row: 0, col: 0 }]);
    expect(await dl.text()).toBeNull();
  });

  it('continues with NCR replacement only after explicit confirmation, then reports it', async () => {
    const ui = stubUi({
      chooseExportCsv: vi.fn(async () => ({ ...UTF8_LF, encoding: 'shift_jis' }) as const),
      confirmUnrepresentable: vi.fn(async () => true),
    });
    const dl = interceptDownload();
    const { commands, tab, doc } = rcsvSetup([['a😀']], ui);
    expect(await commands.exportCsv(tab)).toBe(true);
    expect(await dl.text()).toBe('a&#128512;\n');
    expect(ui.notifyNcr).toHaveBeenCalledTimes(1);
    // The replacement happened only in the export, never in the document.
    expect(doc.getValue(0, 0)).toBe('a😀');
  });

  it('passes the document delimiter to the options dialog and honors an overridden delimiter', async () => {
    const ui = stubUi({
      chooseExportCsv: vi.fn(async () => ({ ...UTF8_LF, delimiter: ';' }) as const),
    });
    const dl = interceptDownload();
    const { commands, tab, doc } = rcsvSetup([['1', '2']], ui);
    expect(await commands.exportCsv(tab)).toBe(true);
    expect(ui.chooseExportCsv).toHaveBeenCalledWith(tab.name, doc.delimiter);
    expect(await dl.text()).toBe('1;2\n');
  });

  it('quotes every field when the dialog resolves quoteStyle "always"', async () => {
    const ui = stubUi({
      chooseExportCsv: vi.fn(async () => ({ ...UTF8_LF, quoteStyle: 'always' }) as const),
    });
    const dl = interceptDownload();
    const { commands, tab } = rcsvSetup([['1', '2']], ui);
    expect(await commands.exportCsv(tab)).toBe(true);
    expect(await dl.text()).toBe('"1","2"\n');
  });

  it('exports a small sheet with no loading-indicator flicker', async () => {
    const ui = stubUi();
    interceptDownload();
    const { commands, tab } = rcsvSetup([['1']], ui);
    await commands.exportCsv(tab);
    expect(ui.setBusy).not.toHaveBeenCalled();
  });

  it('shows the loading indicator while exporting a large sheet', async () => {
    const ui = stubUi();
    interceptDownload();
    const state = new AppState();
    const commands = new Commands(state, ui, document);
    // Cell count alone (LARGE_OP_CELLS) drives the busy gate; empty cells
    // are enough, no need to populate every one of them.
    const doc = RsfDocument.empty('data.rcsv', 200, 101);
    doc.markSaved();
    const tab = state.addTab('data.rcsv', doc, null);
    await commands.exportCsv(tab);
    const busyCalls = (ui.setBusy as ReturnType<typeof vi.fn>).mock.calls.map((c) => c[0]);
    expect(busyCalls.some((label) => typeof label === 'string')).toBe(true);
    expect(busyCalls[busyCalls.length - 1]).toBeNull();
  });

  it('derives the default filename by replacing .rcsv with .csv', async () => {
    const ui = stubUi();
    interceptDownload();
    const notifySpy = ui.notify as ReturnType<typeof vi.fn>;
    const { commands, tab } = rcsvSetup([['1']], ui);
    expect(await commands.exportCsv(tab)).toBe(true);
    const downloadName = String(notifySpy.mock.calls[0][0]);
    expect(downloadName).toContain('data.csv');
  });
});
