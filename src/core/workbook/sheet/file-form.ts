// SPDX-License-Identifier: MIT
/**
 * The file a worksheet came from, or is saved as on its own: its format and
 * how that file is written. A sheet taken from a CSV, TSV, JSON, YAML,
 * Markdown or text file keeps it, so File > Export > Save This Sheet as a File
 * writes the same kind of file again, whatever the sheets beside it are.
 * Persisted as the worksheet's `file` (knowledge/formats/rsf/json-document.md).
 */
import type { DelimiterId } from '../../csv/byte-csv-parser';
import { ENCODING_IDS, type EncodingId } from '../../csv/encoding';

const FORMATS = ['csv', 'tsv', 'jsonl', 'json', 'yaml', 'markdown', 'text'] as const;
/** A file format that holds one sheet. */
export type SheetFileFormat = (typeof FORMATS)[number];

const LINE_ENDINGS = ['lf', 'crlf', 'cr'] as const;
const DELIMITERS: readonly DelimiterId[] = [',', ';', '\t'];

export interface SheetFileForm {
  readonly format: SheetFileFormat;
  readonly encoding: EncodingId;
  /** Whether a UTF-8 file starts with a BOM; UTF-16 always does. */
  readonly bom: boolean;
  readonly lineEnding: (typeof LINE_ENDINGS)[number];
  /** What separates the cells of a CSV file. */
  readonly delimiter?: DelimiterId;
  /** The file's extension where the format has several (`yml`, `sql`), without its dot. */
  readonly extension?: string;
}

const EXTENSION = /^[a-z0-9]{1,12}$/;

/** The extension a file of `form` gets, without its dot. */
export function extensionOf({ format, extension }: SheetFileForm): string {
  return extension ?? (format === 'markdown' ? 'md' : format === 'text' ? 'txt' : format);
}

/** The extension of `name`, when a form can keep it. */
export function keptExtension(name: string): string | undefined {
  const extension = name.slice(name.lastIndexOf('.') + 1).toLowerCase();
  return name.includes('.') && EXTENSION.test(extension) ? extension : undefined;
}

const isOneOf = <T>(list: readonly T[], value: unknown): value is T =>
  (list as readonly unknown[]).includes(value);

/** A worksheet's `file` as read from an RSF file; null when it is not one. */
export function sheetFileFormOf(value: unknown): SheetFileForm | null {
  if (typeof value !== 'object' || value === null) {
    return null;
  }
  const { format, encoding, bom, lineEnding, delimiter, extension } = value as Record<string, unknown>;
  if (!isOneOf(FORMATS, format) || !isOneOf(ENCODING_IDS, encoding) || !isOneOf(LINE_ENDINGS, lineEnding)) {
    return null;
  }
  if (typeof bom !== 'boolean' || (delimiter !== undefined && !isOneOf(DELIMITERS, delimiter))) {
    return null;
  }
  if (extension !== undefined && (typeof extension !== 'string' || !EXTENSION.test(extension))) {
    return null;
  }
  return {
    format,
    encoding,
    bom,
    lineEnding,
    ...(delimiter !== undefined ? { delimiter } : {}),
    ...(extension !== undefined ? { extension } : {}),
  };
}
