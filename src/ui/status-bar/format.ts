// SPDX-License-Identifier: MIT
/**
 * How the status bar words a file's format (design system D-55): a CSV
 * file's encoding, delimiter and line endings, on its chip and in full for
 * Details, and a text sheet's line and character counts.
 */
import { t } from '../../app/i18n';
import { withNote } from '../../app/list-text';
import type { Tab } from '../../app/state';
import type { LosslessDocument } from '../../core/csv/lossless-document';
import type { TextFileFormat } from '../../core/interchange/text-file';
import type { CaretPosition } from '../../core/text-editing';

/** "12 lines, 340 characters". */
export function editorSizeText(caret: CaretPosition): string {
  return t('status.editorSize', {
    lines: caret.lines.toLocaleString('en-US'),
    chars: caret.chars.toLocaleString('en-US'),
  });
}

export function delimiterKey(delimiter: string): string {
  return delimiter === ','
    ? 'status.delimiter.comma'
    : delimiter === ';'
      ? 'status.delimiter.semicolon'
      : 'status.delimiter.tab';
}

/** CRLF, LF, CR, Mixed or None, and with `full`, a missing final newline. */
export function lineEndingLabel(doc: LosslessDocument, full: boolean): string {
  const { crlf, lf, cr } = doc.lineEndings;
  const kinds = [crlf > 0, lf > 0, cr > 0].filter(Boolean).length;
  let label: string;
  if (kinds === 0) label = t('status.lineEndings.none');
  else if (kinds > 1) label = t('status.lineEndings.mixed');
  else label = crlf > 0 ? 'CRLF' : lf > 0 ? 'LF' : 'CR';
  if (full && doc.rowCount > 0 && !doc.hasFinalNewline && kinds > 0) {
    label = withNote(label, t('status.noFinalNewline'));
  }
  return label;
}

/** CRLF, LF, CR or Mixed, for a text file. */
export function textLineEndingLabel(file: TextFileFormat): string {
  return file.mixedLineEndings ? t('status.lineEndings.mixed') : file.lineEnding.toUpperCase();
}

/** How a file is written, as far as {@link csvFormatRows} tells: a CSV file has a delimiter too. */
export interface WrittenFormat {
  encoding: LosslessDocument['encoding'];
  bom: boolean;
  lineEnding: string;
  /** Of a CSV file. */
  delimiter?: LosslessDocument['delimiter'];
}

/** The format the next save writes `file` in: its own, but for what was chosen since (`Tab.saveAs`). */
export function formatToWrite(file: WrittenFormat, { saveAs }: Tab): WrittenFormat {
  if (!saveAs) {
    return file;
  }
  return {
    ...file,
    encoding: saveAs.encoding === 'keep' ? file.encoding : saveAs.encoding,
    bom: saveAs.bom === 'keep' ? file.bom : saveAs.bom === 'add',
    lineEnding: saveAs.lineEnding === 'keep' ? file.lineEnding : saveAs.lineEnding.toUpperCase(),
  };
}

/** How a CSV file is written. `full`: also whether its last line has an ending. */
export function csvFormat(doc: LosslessDocument, full: boolean): WrittenFormat {
  const { encoding, bomLength, delimiter } = doc;
  return { encoding, bom: bomLength > 0, delimiter, lineEnding: lineEndingLabel(doc, full) };
}

/** The format in full, as names and values: encoding and BOM, a CSV file's delimiter, line endings. */
export function csvFormatRows(file: WrittenFormat): Array<readonly [string, string]> {
  const encoding = t(`encoding.${file.encoding}`);
  return [
    [
      t('status.encoding'),
      file.encoding === 'utf-8'
        ? t('status.detail.encodingValue', {
            encoding,
            bom: t(file.bom ? 'status.bom.yes' : 'status.bom.no'),
          })
        : encoding,
    ],
    ...(file.delimiter ? [[t('status.delimiter'), t(delimiterKey(file.delimiter))] as const] : []),
    [t('status.lineEndings'), file.lineEnding],
  ];
}

/** A file size in round figures: bytes below 1 KB, then KB, then MB. */
export function shortFileSize(bytes: number): string {
  if (bytes < 1024) {
    return t('status.size', { size: bytes });
  }
  const [value, unit] = bytes < 1024 * 1024 ? [bytes / 1024, 'KB'] : [bytes / (1024 * 1024), 'MB'];
  return `${value.toFixed(1)} ${unit}`;
}

/** A file size: the exact byte count, and a rounded KB/MB figure once it is 1 KB or more. */
export function formatFileSize(bytes: number): string {
  const exact = t('status.size', { size: bytes.toLocaleString('en-US') });
  return bytes < 1024 ? exact : t('status.sizeRounded', { exact, rounded: shortFileSize(bytes) });
}
