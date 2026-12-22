// SPDX-License-Identifier: MIT
/**
 * The status bar's file items that open something (design system D-55):
 * the CSV format chip, which opens File > Save with Options…, and the count
 * of edited cells, which lists them before and after. Each is a chip while
 * its command can run, and plain text otherwise. Also the Details popover's
 * line for such an item, which runs the same command.
 */
import { Check } from 'lucide';
import type { CommandId } from '../app/commands';
import { t } from '../app/i18n';
import type { LosslessDocument } from '../core/csv/lossless-document';
import { el } from './dom';
import { createIcon } from './icon';
import { csvFormatLines, delimiterKey, lineEndingLabel } from './status-format';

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
  const chip = el('button', {
    className: `status-chip ${className}`,
    text,
    attrs: { type: 'button', title: action.hint },
  });
  chip.addEventListener('click', () => void commands.run(action.command));
  return chip;
}

/**
 * The CSV format as one chip, such as "UTF-8 · Comma · CRLF": a click opens
 * File > Save with Options…, where the encoding, delimiter and line endings
 * for saving are chosen.
 */
export function csvFormatItem(doc: LosslessDocument, commands: StatusBarCommands | null): HTMLElement {
  const encoding = `${t(`encoding.${doc.encoding}`)}${doc.encoding === 'utf-8' && doc.bomLength > 0 ? ` ${t('status.bom.yes')}` : ''}`;
  const text = t('status.format', {
    encoding,
    delimiter: t(delimiterKey(doc.delimiter)),
    lineEndings: lineEndingLabel(doc, false),
  });
  const hint = `${csvFormatLines(doc).join('\n')}\n${t('status.format.change')}`;
  return commandItem(text, 'status-format', { command: 'file.saveOptions', hint }, commands);
}

/** Listing the edited cells, before and after, with what a save keeps. */
export function reviewEditsAction(): DetailAction {
  return { command: 'file.reviewChanges', hint: t('status.edits.review') };
}

/** The count of edited cells and of deleted rows, each only when there are any. */
function editsText(doc: LosslessDocument): string {
  const cells = doc.editCount;
  const rows = doc.deletedRowCount;
  if (rows === 0) {
    return t('status.edits', { n: cells });
  }
  return cells === 0
    ? t('status.deletedRows', { n: rows })
    : t('status.editsAndDeletedRows', { n: cells, rows });
}

/**
 * The count of edited cells (and deleted rows): a chip that lists them. A
 * new CSV has no original to compare with, so there it only counts.
 */
export function editsItem(doc: LosslessDocument, commands: StatusBarCommands | null): HTMLElement {
  return commandItem(editsText(doc), 'status-edits', reviewEditsAction(), commands);
}

/**
 * After a CSV save, how many places of the file it rewrote. It takes the
 * place of "Unsaved changes" for a moment (design system D-68).
 */
export function savedEditsItem(count: number): HTMLElement {
  return el(
    'span',
    { className: 'status-saved', attrs: { role: 'status', title: t('status.savedCells.title') } },
    [
      createIcon(Check, 'status-saved-icon', 12),
      el('span', { text: t('status.savedCells', { n: count.toLocaleString('en-US') }) }),
    ],
  );
}

/** One line of the Details popover: text, or a button that closes the popover and runs its action. */
export function detailLine(
  text: string,
  action: DetailAction | undefined,
  commands: StatusBarCommands | null,
  close: () => void,
): HTMLElement {
  if (!action || !commands?.isEnabled(action.command)) {
    return el('li', { text });
  }
  const button = el('button', {
    className: 'status-details-action',
    text,
    attrs: { type: 'button', title: action.hint },
  });
  button.addEventListener('click', () => {
    close();
    void commands.run(action.command);
  });
  return el('li', {}, [button]);
}
