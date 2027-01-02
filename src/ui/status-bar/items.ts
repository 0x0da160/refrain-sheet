// SPDX-License-Identifier: MIT
/**
 * The status bar's file items that open something (design system D-55):
 * the chip with a file's format, which opens File > Save with Options…, and the count
 * of edited cells, which lists them before and after. Each is a chip while
 * its command can run, and plain text otherwise.
 */
import { Check, FileDiff, ShieldCheck, TriangleAlert } from 'lucide';
import type { CommandId } from '../../app/commands';
import { t } from '../../app/i18n';
import type { Tab } from '../../app/state';
import type { EncodingId } from '../../core/csv/encoding';
import { addedColumnCount } from '../../core/csv/file-columns';
import type { LosslessDocument } from '../../core/csv/lossless-document';
import type { TextFileFormat } from '../../core/interchange/text-file';
import type { Indentation } from '../../core/source/indentation';
import { el } from '../dom';
import { createIcon } from '../icon';
import {
  csvFormat,
  csvFormatRows,
  formatToWrite,
  delimiterKey,
  textLineEndingLabel,
  type WrittenFormat,
} from './format';
import { barButton, iconButton } from '../components/button';
import { tooltipAttrs } from '../tooltip';

/** What the status bar's own controls (format, zoom, full screen, Details) run. */
export interface StatusBarCommands {
  run(id: CommandId): Promise<void>;
  isEnabled(id: CommandId): boolean;
}

/** What pressing an item runs, and the tooltip that says so. */
export interface DetailAction {
  command: CommandId;
  hint: string;
}

/** A chip that runs `command`, or the same text unpressable while it cannot run. */
function commandItem(
  text: string,
  className: string,
  action: DetailAction,
  commands: StatusBarCommands | null,
): HTMLElement {
  if (!commands?.isEnabled(action.command)) {
    return el('span', { className, text });
  }
  const chip = barButton({
    label: text,
    className: `status-chip ${className}`,
    attrs: { 'data-tooltip': action.hint },
  });
  chip.addEventListener('click', () => void commands.run(action.command));
  return chip;
}

/** An encoding as the status bar gives it: a UTF-8 file's BOM is worth a word. */
function encodingLabel(encoding: EncodingId, bom: boolean): string {
  const mark = encoding === 'utf-8' && bom ? ` ${t('status.bom.yes')}` : '';
  return `${t(`encoding.${encoding}`)}${mark}`;
}

/** Choosing the encoding and line endings the next save writes. */
export function writtenFormatAction(): DetailAction {
  return { command: 'file.writtenFormat', hint: t('status.format.change') };
}

/** The format of a file as a chip that opens the choice of another one for the next save. */
function formatChip(text: string, format: WrittenFormat, commands: StatusBarCommands | null): HTMLElement {
  const { command, hint } = writtenFormatAction();
  const rows = csvFormatRows(format).map(([name, value]) => `${name}: ${value}`);
  return commandItem(text, 'status-format', { command, hint: [...rows, hint].join('\n') }, commands);
}

/**
 * The CSV format as one chip, such as "UTF-8 · Comma · CRLF". A JSONL or JSON
 * file (`json`) has no choice of format, and no delimiter.
 */
export function csvFormatItem(
  tab: Tab,
  doc: LosslessDocument,
  json: boolean,
  commands: StatusBarCommands | null,
): HTMLElement {
  const { encoding, bom, lineEnding } = formatToWrite(csvFormat(doc, false), tab);
  const words = { encoding: encodingLabel(encoding, bom), lineEndings: lineEnding };
  if (json) {
    return el('span', { className: 'status-format', text: t('status.formatText', words) });
  }
  const text = t('status.format', { ...words, delimiter: t(delimiterKey(doc.delimiter)) });
  return formatChip(text, formatToWrite(csvFormat(doc, true), tab), commands);
}

/** The format of a text file as one chip, such as "UTF-8 · LF"; plain text where Save no longer writes that file. */
export function textFormatItem(
  tab: Tab,
  file: TextFileFormat,
  commands: StatusBarCommands | null,
): HTMLElement {
  const format = formatToWrite({ ...file, lineEnding: textLineEndingLabel(file) }, tab);
  const text = t('status.formatText', {
    encoding: encodingLabel(format.encoding, format.bom),
    lineEndings: format.lineEnding,
  });
  return formatChip(text, format, commands);
}

/** Changing how a text is indented. */
export function indentationAction(): DetailAction {
  return { command: 'lines.indentation', hint: t('status.indentation.change') };
}

/** How a text is indented: "Spaces: 4". */
export function indentationText({ tabs, width }: Indentation): string {
  return t(tabs ? 'status.indentation.tabs' : 'status.indentation.spaces', { n: width });
}

/** How a text is indented, as a chip that changes it. */
export function indentationItem(indentation: Indentation, commands: StatusBarCommands | null): HTMLElement {
  return commandItem(indentationText(indentation), 'status-indentation', indentationAction(), commands);
}

/** Listing the edited cells, before and after, with what a save keeps. */
export function reviewEditsAction(): DetailAction {
  return { command: 'file.reviewChanges', hint: t('status.edits.review') };
}

/** The count of edited cells, and of deleted and added rows and columns, each only when there are any. */
export function editsText(doc: LosslessDocument): string {
  const counts: Array<[key: string, n: number]> = [
    ['status.edits', doc.editCount],
    ['status.deletedRows', doc.deletedRowCount],
    ['status.addedRows', doc.addedRowCount],
    ['status.addedColumns', addedColumnCount(doc.columns)],
    ['status.deletedColumns', doc.columns?.deleted.length ?? 0],
  ];
  return counts
    .filter(([, n]) => n > 0)
    .map(([key, n]) => t(key, { n }))
    .join(t('status.editsSeparator'));
}

/**
 * The count of edited cells (and deleted rows, and so on): a chip that lists them. A
 * new CSV has no original to compare with, so there it only counts.
 */
export function editsItem(doc: LosslessDocument, commands: StatusBarCommands | null): HTMLElement {
  return commandItem(editsText(doc), 'status-edits', reviewEditsAction(), commands);
}

/** Looking through the file before it goes to somebody else, as a chip that opens the list of it. */
export function checkItem(commands: StatusBarCommands | null): HTMLElement | null {
  const command = 'file.check';
  if (!commands?.isEnabled(command)) {
    return null;
  }
  return barButton({
    label: t('status.check'),
    icon: ShieldCheck,
    className: 'status-chip status-check',
    attrs: { 'data-tooltip': t('status.check.hint') },
    onClick: () => void commands.run(command),
  });
}

/** Showing a text file's unsaved changes beside the saved file. */
export function compareSavedAction(): DetailAction {
  return { command: 'file.compareSaved', hint: t('status.unsaved.compare') };
}

/**
 * An icon that shows a text file's unsaved changes, or null while there are
 * none to show. The file's tab says that there are some (design system D-98).
 */
export function unsavedItem(commands: StatusBarCommands | null): HTMLElement | null {
  const { command, hint } = compareSavedAction();
  if (!commands?.isEnabled(command)) {
    return null;
  }
  const label = t('menu.file.compareSaved');
  return iconButton({
    label,
    icon: FileDiff,
    small: true,
    className: 'status-unsaved',
    tooltip: `${label}\n${hint}`,
    onClick: () => void commands.run(command),
  });
}

/** Says that some bytes of the file are no character in its encoding. In a table, a press goes to the next of them. */
export function undecodableNote(onNext: (() => void) | null = null): HTMLElement {
  const label = t('status.undecodable');
  if (!onNext) {
    return el('span', { className: 'warn', text: label });
  }
  return barButton({
    label,
    icon: TriangleAlert,
    className: 'status-chip status-problems',
    attrs: { id: 'status-undecodable', 'data-tooltip': t('status.undecodable.next') },
    onClick: onNext,
  });
}

/**
 * After a CSV save, how many places of the file it rewrote. It takes the
 * place of "Unsaved changes" for a moment (design system D-68).
 */
export function savedEditsItem(count: number): HTMLElement {
  return el(
    'span',
    { className: 'status-saved', attrs: { role: 'status', ...tooltipAttrs(t('status.savedCells.title')) } },
    [
      createIcon(Check, 'status-saved-icon', 12),
      el('span', { text: t('status.savedCells', { n: count.toLocaleString('en-US') }) }),
    ],
  );
}
