// SPDX-License-Identifier: MIT
/**
 * Sheet > Convert: the sheet in front as another format, in a new tab that is
 * in no file yet. The sheet it is made from is never changed. A spreadsheet
 * or CSV gives its values as shown; a JSON or YAML text, or a table of JSON
 * records, its records; a Markdown document its first table
 * (`src/core/interchange/convert.ts`).
 */
import type { DelimiterId } from '../../core/csv/byte-csv-parser';
import { LosslessDocument } from '../../core/csv/lossless-document';
import { KEEP_SAVE_OPTIONS } from '../../core/csv/serializer';
import { markdownTable } from '../../core/clipboard';
import { isCsv, isWorkbook } from '../../core/editor-document';
import {
  jsonInputs,
  jsonRows,
  jsonToYaml,
  looksTabular,
  markdownTables,
  usedRows,
  yamlToJson,
} from '../../core/interchange/convert';
import { buildCsvExportBytes, DEFAULT_CSV_EXPORT_OPTIONS } from '../../core/interchange/csv-export';
import { buildJsonExport } from '../../core/interchange/json-export';
import { buildJsonlExport, jsonlToJson, jsonToJsonl } from '../../core/interchange/jsonl-export';
import { tableFileBaseName, workbookFileBaseName } from '../../core/interchange/open-kind';
import { textFileBaseName } from '../../core/interchange/text-file';
import { tableInput } from '../../core/interchange/xlsx/cell-input';
import { RsfDocument, RSF_EXTENSION } from '../../core/rsf/document';
import type { SheetFileFormat } from '../../core/workbook/sheet/file-form';
import { getLocale, t } from '../i18n';
import type { Tab } from '../state';
import { defaultSheetName } from '../state/defaults';
import { tableFormatOf } from '../table-format';
import type { FileIoCommands } from './file-io';
import { withBusyIfLarge } from './shared';
import { serializeTable } from './table-encoding';

export type ConvertTarget = 'sheet' | Exclude<SheetFileFormat, 'text'>;

const utf8 = (text: string): Uint8Array => new TextEncoder().encode(text);
const textOf = (bytes: Uint8Array): string => new TextDecoder().decode(bytes);

/** Text longer than this is turned into another format behind the progress indicator. */
const LONG_TEXT = 1_000_000;

/** What the sheet in front of `tab` is now. */
function formatOf(tab: Tab): ConvertTarget | 'text' {
  const { doc } = tab;
  if (!isWorkbook(doc)) {
    return tableFormatOf(tab) ?? 'csv';
  }
  const { kind } = doc.activeSheet;
  return kind === 'grid' ? 'sheet' : kind;
}

/** Why `tab` cannot be turned into `target`, or null when it can be tried. */
export function convertBlocked(tab: Tab, target: ConvertTarget): string | null {
  const from = formatOf(tab);
  if (from === 'text') {
    return t('convert.noTable');
  }
  // A table of JSON records is not JSON text, which it can be turned into.
  return from === target && !(target === 'json' && isCsv(tab.doc)) ? t('convert.already') : null;
}

/** A YAML text longer than this is not read a second time only to offer a table. */
const LONG_YAML = 200_000;

/** The text last looked at, and whether a table can show it: menus and the toolbar ask at every change. */
let lastLook = { text: '', holds: false };

/**
 * Whether the JSON or YAML text in front of `tab` is an array of objects,
 * which a table can show; null when it is neither.
 */
export function holdsTable(tab: Tab): boolean | null {
  const kind = formatOf(tab);
  if (!isWorkbook(tab.doc) || (kind !== 'json' && kind !== 'yaml')) {
    return null;
  }
  const text = tab.doc.activeSheet.getValue(0, 0);
  if (text !== lastLook.text) {
    lastLook = { text, holds: kind === 'json' ? looksTabular(text) : yamlHoldsTable(text) };
  }
  return lastLook.holds;
}

function yamlHoldsTable(text: string): boolean {
  if (!/^\s*(?:-\s|\[)/m.test(text.slice(0, 2000)) || text.length > LONG_YAML) {
    return false;
  }
  const json = yamlToJson(text);
  return json !== null && looksTabular(json);
}

/** What is converted: records as JSON text, or the rows of a table with its headings first. */
type Source = { json: string } | { rows: string[][] };

/** Say why `tab` is not converted. */
async function refuse(io: FileIoCommands, tab: Tab, reasonKey: string): Promise<null> {
  await io.ui.showMessage(
    t('convert.refused.title'),
    t('convert.refused.message', { name: tab.name, reason: t(reasonKey) }),
    'jsonTable',
  );
  return null;
}

async function readSource(io: FileIoCommands, tab: Tab): Promise<Source | null> {
  const { doc } = tab;
  if (isCsv(doc) && doc.jsonl !== null) {
    const file = serializeTable(io.ui, tab, doc, KEEP_SAVE_OPTIONS, false);
    if (!file?.ok) {
      return null;
    }
    return { json: textOf(doc.jsonl.format === 'json' ? file.bytes : jsonlToJson(file.bytes)) };
  }
  if (!isWorkbook(doc) || doc.activeSheet.kind === 'grid') {
    const rows = await io.exporting.readActiveTable(tab);
    return rows && { rows: usedRows(rows) };
  }
  const text = doc.activeSheet.getValue(0, 0);
  switch (doc.activeSheet.kind) {
    case 'json':
      return { json: text };
    case 'yaml': {
      const json = yamlToJson(text);
      return json === null ? refuse(io, tab, 'convert.refused.invalidYaml') : { json };
    }
    default: {
      const tables = markdownTables(text);
      if (tables.length === 0) {
        return refuse(io, tab, 'convert.refused.noMarkdownTable');
      }
      if (tables.length > 1) {
        io.ui.notify(t('notify.convertFirstTable', { n: tables.length }), 'info');
      }
      return { rows: tables[0] };
    }
  }
}

/** The document `source` becomes: a table or spreadsheet as it is, or the text of a text document. */
function converted(
  source: Source,
  target: ConvertTarget,
  name: string,
): RsfDocument | LosslessDocument | null {
  const rows = (): string[][] | null => ('rows' in source ? source.rows : jsonRows(source.json));
  const json = (): string => ('json' in source ? source.json : textOf(buildJsonExport(source.rows)));
  const separated = (delimiter: DelimiterId): LosslessDocument | null => {
    const table = rows();
    return (
      table &&
      LosslessDocument.fromBytes(buildCsvExportBytes(table, delimiter, DEFAULT_CSV_EXPORT_OPTIONS), {
        encoding: 'utf-8',
        delimiter,
      })
    );
  };
  const document = (kind: 'json' | 'yaml' | 'markdown', text: string | null): RsfDocument | null =>
    text === null ? null : RsfDocument.fromSourceText(name, kind, text, defaultSheetName(), getLocale());
  switch (target) {
    case 'sheet': {
      const inputs =
        'rows' in source ? source.rows.map((row) => row.map(tableInput)) : jsonInputs(source.json);
      const width = Math.max(1, inputs?.[0]?.length ?? 0);
      return inputs && RsfDocument.fromValues(name, ',', inputs, width, defaultSheetName(), getLocale());
    }
    case 'csv':
      return separated(',');
    case 'tsv':
      return separated('\t');
    case 'jsonl': {
      if ('json' in source && jsonRows(source.json) === null) {
        return null;
      }
      const bytes = 'rows' in source ? buildJsonlExport(source.rows).bytes : jsonToJsonl(utf8(source.json));
      const read = LosslessDocument.fromRecords(bytes, 'jsonl');
      return read.ok ? read.doc : null;
    }
    case 'json':
      return document('json', json());
    case 'yaml':
      return document('yaml', jsonToYaml(json()));
    case 'markdown': {
      const table = rows();
      return document('markdown', table && `${markdownTable(table)}\n`);
    }
  }
}

const EXTENSIONS: Record<ConvertTarget, string> = {
  sheet: RSF_EXTENSION,
  csv: '.csv',
  tsv: '.tsv',
  jsonl: '.jsonl',
  json: '.json',
  yaml: '.yaml',
  markdown: '.md',
};

/** The new document's name: that of the file, and of the sheet where the file has several. */
function nameFor(tab: Tab, target: ConvertTarget): string {
  const { doc } = tab;
  const base = tableFileBaseName(textFileBaseName(workbookFileBaseName(tab.name)));
  const sheet = isWorkbook(doc) && doc.sheetCount > 1 ? `-${doc.activeSheet.name}` : '';
  return `${base}${sheet}${EXTENSIONS[target]}`;
}

/** Open the sheet in front of `tab` as `target` in a new tab. Resolves false when it cannot be, with the reason shown. */
export async function convertActive(io: FileIoCommands, tab: Tab, target: ConvertTarget): Promise<boolean> {
  if (convertBlocked(tab, target) !== null) {
    return false;
  }
  const source = await readSource(io, tab);
  if (!source) {
    return false;
  }
  const name = nameFor(tab, target);
  const isLong = 'json' in source ? source.json.length > LONG_TEXT : source.rows.length > LONG_TEXT / 100;
  const doc = await withBusyIfLarge(isLong, io.ui, t('loading.exporting', { name }), () =>
    converted(source, target, name),
  );
  if (!doc) {
    await refuse(io, tab, 'json' in source ? 'convert.refused.notRecords' : 'convert.noTable');
    return false;
  }
  doc.markUnsaved();
  const isText = target === 'json' || target === 'yaml' || target === 'markdown';
  if (isText) {
    io.creating.showText(name, target, doc as RsfDocument);
  } else {
    const made = io.state.addTab(name, doc, null, false, { rsfSaveExplained: true });
    await io.opening.autoFitOnOpen(made);
  }
  io.ui.notify(t('notify.convertedTo', { name, from: tab.name }), 'info');
  return true;
}
