// SPDX-License-Identifier: MIT
/**
 * How the status bar words a file's format (design system D-55): a CSV
 * file's encoding, delimiter and line endings, on its chip and in full for
 * Details, and a text sheet's line and character counts.
 */
import { t } from '../app/i18n';
import type { LosslessDocument } from '../core/csv/lossless-document';
import type { CaretPosition } from '../core/text-editing';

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
    label += ` (${t('status.noFinalNewline')})`;
  }
  return label;
}

/** The CSV format in full, one line each: encoding and BOM, delimiter, line endings. */
export function csvFormatLines(doc: LosslessDocument): string[] {
  const bom =
    doc.encoding === 'utf-8' ? `, ${doc.bomLength > 0 ? t('status.bom.yes') : t('status.bom.no')}` : '';
  return [
    `${t('status.encoding')}: ${t(`encoding.${doc.encoding}`)}${bom}`,
    `${t('status.delimiter')}: ${t(delimiterKey(doc.delimiter))}`,
    `${t('status.lineEndings')}: ${lineEndingLabel(doc, true)}`,
  ];
}
