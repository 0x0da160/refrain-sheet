// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { AppState } from '../../../../src/app/state';
import { Commands, type UiPort } from '../../../../src/app/commands';
import { encodeCsvExport, type CsvExportOptions } from '../../../../src/core/interchange/csv-export';
import { decodeBytes } from '../../../../src/core/csv/encoding';
import { RsfDocument } from '../../../../src/core/rsf/document';
import { stubUi as sharedStubUi } from '../../../support/stub-ui';

const UTF8_LF: CsvExportOptions = {
  encoding: 'utf-8',
  bom: false,
  lineEnding: 'lf',
  delimiter: 'keep',
  quoteStyle: 'minimal',
};

function stubUi(overrides: Partial<UiPort> = {}): UiPort {
  return sharedStubUi({
    chooseExportCsv: vi.fn(async () => UTF8_LF),
    ...overrides,
  });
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

describe('exporting between CSV and TSV', () => {
  /** `text` opened as a file, with what an export of it asked and wrote. */
  async function open(name: string, text: string, ui: UiPort) {
    const state = new AppState();
    const commands = new Commands(state, ui, document);
    const bytes = new TextEncoder().encode(text);
    await commands.openFiles([{ name, bytes, handle: null, size: bytes.length }]);
    return { commands, tab: state.activeTab! };
  }

  it('writes a workbook sheet as TSV, separated by tabs whatever its own delimiter is', async () => {
    const ui = stubUi({ chooseExportTsv: vi.fn(async () => ({ ...UTF8_LF, delimiter: '\t' }) as const) });
    const dl = interceptDownload();
    const { commands } = rcsvSetup([['a,b', '=1+2']], ui);
    await commands.run('sheet.exportTsv');
    expect(await dl.text()).toBe('a,b\t3\n');
    expect(ui.chooseExportCsv).not.toHaveBeenCalled();
    expect(ui.notify).toHaveBeenCalledWith(expect.stringContaining('data.tsv'), 'info');
  });

  it('writes a CSV file as TSV and a TSV file as CSV, edits included, and neither as itself', async () => {
    const ui = stubUi({
      chooseExportTsv: vi.fn(async () => ({ ...UTF8_LF, delimiter: '\t' }) as const),
      chooseExportCsv: vi.fn(async () => ({ ...UTF8_LF, delimiter: ',' }) as const),
    });
    const dl = interceptDownload();
    const csv = await open('list.csv', 'id,note\n1,"a\tb"\n', ui);
    csv.tab.readOnly = false;
    await csv.commands.commitCellEdit(csv.tab, 1, 0, '007');
    expect(csv.commands.isEnabled('sheet.exportTsv')).toBe(true);
    expect(csv.commands.isEnabled('sheet.exportCsv')).toBe(false);
    await csv.commands.run('sheet.exportTsv');
    expect(await dl.text()).toBe('id\tnote\n007\t"a\tb"\n');
    // The file itself keeps its commas and its unsaved edit.
    expect(csv.tab.doc.delimiter).toBe(',');
    expect(csv.tab.doc.isDirty).toBe(true);

    const tsv = await open('list.tsv', 'id\tnote\n1\tx,y\n', ui);
    expect(tsv.commands.isEnabled('sheet.exportCsv')).toBe(true);
    expect(tsv.commands.isEnabled('sheet.exportTsv')).toBe(false);
    expect(await tsv.commands.exportCsv(tsv.tab)).toBe(true);
    expect(await dl.text()).toBe('id,note\n1,"x,y"\n');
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
