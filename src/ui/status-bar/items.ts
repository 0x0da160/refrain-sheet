// SPDX-License-Identifier: MIT
/**
 * The status bar's file items that open something (design system D-55):
 * the CSV format chip, which opens File > Save with Options…, and the count
 * of edited cells, which lists them before and after. Each is a chip while
 * its command can run, and plain text otherwise.
 */
import { Check, FileDiff } from 'lucide';
import type { CommandId } from '../../app/commands';
import { t } from '../../app/i18n';
import type { LosslessDocument } from '../../core/csv/lossless-document';
import { el } from '../dom';
import { createIcon } from '../icon';
import { csvFormatRows, delimiterKey, lineEndingLabel } from './format';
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

/**
 * The CSV format as one chip, such as "UTF-8 · Comma · CRLF": a click opens
 * File > Save with Options…, where the encoding, delimiter and line endings
 * for saving are chosen. A JSONL or JSON file (`json`) has no such choice, and no delimiter.
 */
export function csvFormatItem(
  doc: LosslessDocument,
  json: boolean,
  commands: StatusBarCommands | null,
): HTMLElement {
  const encoding = `${t(`encoding.${doc.encoding}`)}${doc.encoding === 'utf-8' && doc.bomLength > 0 ? ` ${t('status.bom.yes')}` : ''}`;
  if (json) {
    return el('span', {
      className: 'status-format',
      text: t('status.formatText', { encoding, lineEndings: lineEndingLabel(doc, false) }),
    });
  }
  const text = t('status.format', {
    encoding,
    delimiter: t(delimiterKey(doc.delimiter)),
    lineEndings: lineEndingLabel(doc, false),
  });
  const hint = `${csvFormatRows(doc)
    .map(([name, value]) => `${name}: ${value}`)
    .join('\n')}\n${t('status.format.change')}`;
  return commandItem(text, 'status-format', { command: 'file.saveOptions', hint }, commands);
}

/** Listing the edited cells, before and after, with what a save keeps. */
export function reviewEditsAction(): DetailAction {
  return { command: 'file.reviewChanges', hint: t('status.edits.review') };
}

/** The count of edited cells, of deleted rows and of rows Undo brought back, each only when there are any. */
function editsText(doc: LosslessDocument): string {
  const counts: Array<[key: string, n: number]> = [
    ['status.edits', doc.editCount],
    ['status.deletedRows', doc.deletedRowCount],
    ['status.restoredRows', doc.restoredRowCount],
  ];
  return counts
    .filter(([, n]) => n > 0)
    .map(([key, n]) => t(key, { n }))
    .join(t('status.editsSeparator'));
}

/**
 * The count of edited cells (and deleted rows): a chip that lists them. A
 * new CSV has no original to compare with, so there it only counts.
 */
export function editsItem(doc: LosslessDocument, commands: StatusBarCommands | null): HTMLElement {
  return commandItem(editsText(doc), 'status-edits', reviewEditsAction(), commands);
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

/** Says that some bytes of the file are no character in its encoding. */
export function undecodableNote(): HTMLElement {
  return el('span', { className: 'warn', text: t('status.undecodable') });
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
