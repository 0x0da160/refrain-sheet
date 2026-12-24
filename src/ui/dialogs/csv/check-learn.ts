// SPDX-License-Identifier: MIT
/**
 * Check Import > Make from This File…: the rules the open CSV file meets
 * now (`src/core/csv/learn-check.ts`), each with a checkbox, to keep the
 * ones the import target really has as a check sheet on this device or in
 * a file. Limits read from the file start cleared (`proposalStartsChosen`).
 */
import { t } from '../../../app/i18n';
import {
  CSV_CHECK_FILE_MAX_BYTES,
  readCsvCheckSheet,
  serializeCsvCheckSheet,
  type CheckFormat,
  type CsvCheckSheet,
} from '../../../core/csv/check';
import { cleanStepsName, CSV_STEPS_NAME_MAX } from '../../../core/csv/steps';
import type { DelimiterId } from '../../../core/csv/byte-csv-parser';
import { CHAR_ISSUE_KINDS } from '../../../core/csv/char-check';
import {
  checkSheetFromDraft,
  proposalStartsChosen,
  type CheckDraft,
  type ColumnDraft,
  type ColumnProposal,
  type FileProposal,
} from '../../../core/csv/learn-check';
import { callout } from '../../callout';
import { el } from '../../dom';
import { tFormatted } from '../../formatted-text';
import { formField, formSection } from '../form-layout';
import { atStart, dialogButton, helpDetails, openDialog, submitOnEnter } from '../shared';

/** The most values or headings a proposal names before "…". */
const MAX_SHOWN = 10;

/** What the dialog needs: the draft with or without a header row, and how to name things. */
export interface LearnCheckInput {
  draft: (headerRow: boolean) => CheckDraft;
  /** The column at `col` in words, with or without its heading. */
  columnLabel: (col: number, headerRow: boolean) => string;
  defaultName: string;
  savedNames: readonly string[];
  /** False when a kept check sheet lasts only until the app is closed. */
  keptOnDevice: boolean;
}

/** The check sheet made, and where to keep it. */
export interface LearnCheckChoice {
  to: 'device' | 'file';
  sheet: CsvCheckSheet;
}

const DELIMITER_NAMES: Record<DelimiterId, string> = { ',': 'comma', ';': 'semicolon', '\t': 'tab' };

/** A list of names, cut after {@link MAX_SHOWN}. */
function listed(names: readonly string[]): string {
  const separator = t('panel.checkImport.listSeparator');
  const shown = names.slice(0, MAX_SHOWN).join(separator);
  return names.length > MAX_SHOWN
    ? t('checkLearn.andMore', { list: shown, n: names.length - MAX_SHOWN })
    : shown;
}

/** A format in words, as the panel says it. */
export function formatText(format: CheckFormat): string {
  switch (format.kind) {
    case 'digits':
      return format.length !== undefined
        ? t('panel.checkImport.format.digitsLength', { n: format.length })
        : format.maxLength !== undefined
          ? t('panel.checkImport.format.digitsMax', { n: format.maxLength })
          : t('panel.checkImport.format.digits');
    case 'number':
      if (format.decimals === 0) {
        return t(
          format.negative ? 'panel.checkImport.format.integer' : 'panel.checkImport.format.wholeNumber',
        );
      }
      return t(
        format.negative ? 'panel.checkImport.format.decimal' : 'panel.checkImport.format.positiveDecimal',
        { n: format.decimals },
      );
    case 'date':
      return t('panel.checkImport.format.date', { pattern: format.pattern });
  }
}

/** A file proposal in words. */
function fileText(proposal: FileProposal): string {
  switch (proposal.kind) {
    case 'encoding':
      return t('checkLearn.encoding', { encoding: t(`encoding.${proposal.encoding}`) });
    case 'bom':
      return t(proposal.bom ? 'checkLearn.bom' : 'checkLearn.noBom');
    case 'lineEndings':
      return t('checkLearn.lineEndings', { lineEndings: proposal.lineEndings.toUpperCase() });
    case 'delimiter':
      return t('checkLearn.delimiter', {
        delimiter: t(`status.delimiter.${DELIMITER_NAMES[proposal.delimiter]}`),
      });
    case 'headings':
      return t('checkLearn.headings', { names: listed(proposal.names) });
    case 'columnCount':
      return t('checkLearn.columnCount', { n: proposal.columnCount });
  }
}

/** A column proposal in words. */
function columnText(proposal: ColumnProposal): string {
  switch (proposal.kind) {
    case 'format':
      return t('checkLearn.format', { format: formatText(proposal.format) });
    case 'maxChars':
    case 'maxWidth':
    case 'maxBytes':
      return t(`checkLearn.${proposal.kind}`, { n: proposal.max });
    case 'refuse':
      if (CHAR_ISSUE_KINDS.every((kind) => proposal.kinds.includes(kind))) {
        return t('checkLearn.refuseAll');
      }
      return t('checkLearn.refuse', {
        kinds: proposal.kinds
          .map((kind) => t(`panel.checkChars.kind.${kind}`))
          .join(t('panel.checkImport.listSeparator')),
      });
    case 'allowed':
      return t('checkLearn.allowed', { values: listed(proposal.values) });
  }
}

/** A proposal with its checkbox. */
interface Box {
  proposal: FileProposal | ColumnProposal;
  column: ColumnDraft | null;
  input: HTMLInputElement;
}

function proposalItem(text: string, box: HTMLInputElement): HTMLElement {
  return el('li', {}, [el('label', { className: 'form-check' }, [box, el('span', { text })])]);
}

/** The lists of proposals for `draft`, and their checkboxes. */
function proposalLists(draft: CheckDraft, input: LearnCheckInput): { nodes: Node[]; boxes: Box[] } {
  const boxes: Box[] = [];
  const box = (proposal: FileProposal | ColumnProposal, column: ColumnDraft | null): HTMLInputElement => {
    const element = el('input', { attrs: { type: 'checkbox' } });
    element.checked = proposalStartsChosen(proposal);
    boxes.push({ proposal, column, input: element });
    return element;
  };
  const fileList = el(
    'ul',
    { className: 'check-learn-list' },
    draft.file.map((proposal) => proposalItem(fileText(proposal), box(proposal, null))),
  );
  const columns = draft.columns.filter((column) => column.proposals.length > 0);
  const columnList = el(
    'ul',
    { className: 'check-learn-columns' },
    columns.map((column) =>
      el('li', {}, [
        el('span', {
          className: 'form-subtitle check-learn-column',
          text: input.columnLabel(column.col, draft.headerRow),
        }),
        el(
          'ul',
          { className: 'check-learn-list' },
          column.proposals.map((proposal) => proposalItem(columnText(proposal), box(proposal, column))),
        ),
      ]),
    ),
  );
  const nodes: Node[] = [formSection(t('checkLearn.file'), [fileList])];
  nodes.push(
    formSection(t('checkLearn.columns'), [
      columns.length > 0 ? columnList : el('p', { className: 'dialog-note', text: t('checkLearn.noValues') }),
      ...(draft.columnsCut ? [el('p', { className: 'dialog-note', text: t('checkLearn.columnsCut') })] : []),
    ]),
  );
  return { nodes, boxes };
}

/** The check sheet the boxes make, or why it cannot be kept. */
function made(draft: CheckDraft, boxes: readonly Box[], name: string): CsvCheckSheet | string {
  const chosen = new Set(
    boxes.filter((box) => box.input.checked && !box.input.disabled).map((box) => box.proposal),
  );
  const sheet = checkSheetFromDraft(draft, name, (proposal) => chosen.has(proposal));
  if (Object.keys(sheet.file).length === 0 && sheet.columns.length === 0) {
    return t('checkLearn.noRules');
  }
  if (name === '') {
    return t('checkLearn.noName');
  }
  const text = serializeCsvCheckSheet(sheet);
  if (new TextEncoder().encode(text).length > CSV_CHECK_FILE_MAX_BYTES) {
    return t('checkLearn.tooLarge');
  }
  const read = readCsvCheckSheet(JSON.parse(text));
  return 'sheet' in read ? read.sheet : t('checkLearn.tooLarge');
}

/**
 * Make from This File…: choose the proposals to keep and a name. Resolves
 * with the check sheet and where to keep it, or null when cancelled.
 */
export function chooseLearnedCheck(input: LearnCheckInput): Promise<LearnCheckChoice | null> {
  return openDialog<LearnCheckChoice | null>(
    t('checkLearn.title'),
    null,
    (body, buttons, close) => {
      const headerRow = el('input', { attrs: { type: 'checkbox' } });
      headerRow.checked = true;
      const lists = el('div', { className: 'form-section' });
      let draft = input.draft(true);
      let boxes: Box[] = [];
      const name = el('input', {
        attrs: { type: 'text', maxlength: String(CSV_STEPS_NAME_MAX), autocomplete: 'off' },
      });
      name.value = cleanStepsName(input.defaultName);
      const status = el('p', {
        className: 'form-status csv-steps-status',
        attrs: { role: 'status', 'aria-live': 'polite' },
      });
      const toDevice = dialogButton(t('checkLearn.toDevice'), true, false, () => commit('device'));
      const toFile = atStart(dialogButton(t('checkLearn.toFile'), false, false, () => commit('file')));

      const refresh = (): void => {
        // Bytes are counted in the check sheet's encoding, so they need it.
        const encoding = boxes.find((box) => box.proposal.kind === 'encoding');
        for (const box of boxes) {
          if (box.proposal.kind === 'maxBytes') {
            box.input.disabled = encoding !== undefined && !encoding.input.checked;
          }
        }
        const result = made(draft, boxes, cleanStepsName(name.value));
        const problem = typeof result === 'string' ? result : null;
        toDevice.disabled = problem !== null;
        toFile.disabled = problem !== null;
        status.classList.toggle('dialog-error', problem !== null);
        status.textContent =
          problem ?? (input.savedNames.includes(cleanStepsName(name.value)) ? t('checkLearn.replaces') : '');
      };

      const build = (): void => {
        draft = input.draft(headerRow.checked);
        const built = proposalLists(draft, input);
        boxes = built.boxes;
        lists.replaceChildren(...built.nodes);
        for (const box of boxes) {
          box.input.addEventListener('change', refresh);
        }
        refresh();
      };

      const commit = (to: 'device' | 'file'): void => {
        const result = made(draft, boxes, cleanStepsName(name.value));
        if (typeof result !== 'string') {
          close({ to, sheet: result });
        }
      };

      body.append(el('p', { text: t('checkLearn.intro') }));
      if (!input.keptOnDevice) {
        body.append(callout('warning', tFormatted('checkLearn.notKept')));
      }
      body.append(
        el('label', { className: 'form-check' }, [
          headerRow,
          el('span', { text: t('checkLearn.headerRow') }),
        ]),
        lists,
        formField(t('checkLearn.name'), name),
        status,
        el('p', { className: 'dialog-note', text: t('checkLearn.private') }),
        helpDetails(tFormatted('checkLearn.help')),
      );
      headerRow.addEventListener('change', build);
      name.addEventListener('input', refresh);
      submitOnEnter(name, () => commit('device'));
      // The rules first, so the dialog opens at its top; the name comes after them.
      headerRow.setAttribute('data-autofocus', 'true');
      buttons.append(
        toFile,
        dialogButton(t('checkLearn.cancel'), false, false, () => close(null)),
        toDevice,
      );
      build();
    },
    'lg',
  );
}

/** Ask before deleting the check sheet `name` from this device. */
export function confirmDeleteCheck(name: string): Promise<boolean> {
  return openDialog<boolean>(
    t('checkLearn.delete.title', { name }),
    false,
    (body, buttons, close) => {
      body.append(el('p', { text: t('checkLearn.delete.message') }));
      buttons.append(
        dialogButton(t('checkLearn.delete.cancel'), false, true, () => close(false)),
        dialogButton(t('checkLearn.delete.ok'), true, false, () => close(true)),
      );
    },
    'sm',
  );
}
