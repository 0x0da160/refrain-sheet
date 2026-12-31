// SPDX-License-Identifier: MIT
/**
 * The edited cells of a CSV file before it is saved: each edited cell's
 * value before and after, and what a save keeps (the encoding, the line
 * endings and the bytes of every other cell). It opens only when asked, from
 * the status bar's edited-cells count, and shows in File > Save with
 * Options…; a save never stops to show it. The facts come from
 * `src/core/csv/save-preview.ts`; nothing here changes the file. From the
 * status bar it also says what Check Import knows of the file and how the
 * last save ended, for whoever hands the file over, and the list can be
 * written to a CSV file of its own.
 */
import type { Tab } from '../../../app/state';
import type { CsvChangesChoice } from '../../../app/ports/ui-port';
import { t } from '../../../app/i18n';
import { joinList } from '../../../app/list-text';
import { isCsv } from '../../../core/editor-document';
import type { EncodingId } from '../../../core/csv/encoding';
import type { DeletedColumn } from '../../../core/csv/file-columns';
import type { LosslessDocument } from '../../../core/csv/lossless-document';
import {
  CHANGE_RECORD_MAX_CHANGES,
  tooManyChangesForRecord,
  type ChangeRecordCheck,
} from '../../../core/csv/change-record';
import { listCellChanges, saveEffect } from '../../../core/csv/save-preview';
import { KEEP_SAVE_OPTIONS, type SaveOptions } from '../../../core/csv/serializer';
import { cellLabel, columnLabel } from '../../../core/formula';
import { CircleArrowRight, CircleCheck, TriangleAlert } from 'lucide';
import { columnName } from '../../column-name';
import { el } from '../../dom';
import { createIcon } from '../../icon';
import { lastSaveText } from '../../status-bar/details';
import { lineEndingLabel } from '../../status-bar/format';
import { formSection } from '../form-layout';
import { dialogButton, openDialog } from '../shared';
import { linkButton, oneAtATime, textButton } from '../../components/button';
import { tooltipAttrs } from '../../tooltip';

/** At most this many edited cells are listed; the count above the list is always the full one. */
const CHANGE_LIST_LIMIT = 1000;

/** A value longer than this shows its start and an ellipsis; the cell's tooltip has all of it. */
const VALUE_PREVIEW_CHARS = 300;

function count(n: number): string {
  return n.toLocaleString('en-US');
}

function encodingName(encoding: EncodingId, bom: boolean): string {
  return `${t(`encoding.${encoding}`)}${encoding === 'utf-8' && bom ? ` ${t('status.bom.yes')}` : ''}`;
}

/** Whether a line of what a save changes stays as it was or changes, or says what to look at first. */
type EffectState = 'kept' | 'changed' | 'attention';

const EFFECT_ICONS = { kept: CircleCheck, changed: CircleArrowRight, attention: TriangleAlert };

/** What Check Import knows of a file, against the check sheet chosen there. */
export type ImportCheckStatus =
  { state: 'unchecked' | 'changed'; sheet: string } | ({ state: 'checked' } & ChangeRecordCheck);

/** At most this many deleted columns are named. */
const NAMED_COLUMNS = 5;

/** `columns` by their letter in the file and their heading, the first of them when there are many. */
function columnNames(columns: readonly DeletedColumn[]): string {
  const named = columns.slice(0, NAMED_COLUMNS);
  return joinList(
    named.map(({ col, heading }) => columnName({ letter: columnLabel(col), heading })),
    columns.length,
  );
}

/**
 * The label, value and state of each line of what a save with `options`
 * changes. The value says it in words; the state adds an icon and a colour
 * (D-61).
 */
function effectLines(doc: LosslessDocument, options: SaveOptions): Array<[string, string, EffectState]> {
  const effect = saveEffect(doc, options);
  const from = encodingName(effect.encoding.from, effect.bom.from);
  const to = encodingName(effect.encoding.to, effect.bom.to);
  const endings = lineEndingLabel(doc, false);
  const counted = (n: number, key: string, more = {}): Array<[string, string, EffectState]> =>
    n > 0 ? [[t(key), t(`${key}Value`, { n: count(n), ...more }), 'changed']] : [];
  return [
    [
      t('csvChanges.editedCells'),
      effect.editedCells === 0
        ? t('csvChanges.editedCellsNone')
        : t('csvChanges.editedCellsValue', { n: count(effect.editedCells) }),
      effect.editedCells === 0 ? 'kept' : 'changed',
    ],
    ...counted(effect.deletedRows, 'csvChanges.deletedRows'),
    ...counted(effect.restoredRows, 'csvChanges.restoredRows'),
    ...counted(effect.addedColumns, 'csvChanges.addedColumns'),
    ...counted(effect.deletedColumns.length, 'csvChanges.deletedColumns', {
      names: columnNames(effect.deletedColumns),
    }),
    [
      t('status.encoding'),
      from === to ? t('csvChanges.unchanged', { value: from }) : t('csvChanges.changed', { from, to }),
      from === to ? 'kept' : 'changed',
    ],
    [
      t('status.lineEndings'),
      effect.lineEndingsTo === null
        ? t('csvChanges.unchanged', { value: endings })
        : t('csvChanges.changed', { from: endings, to: effect.lineEndingsTo.toUpperCase() }),
      effect.lineEndingsTo === null ? 'kept' : 'changed',
    ],
    [
      t('csvChanges.otherCells'),
      t(effect.uneditedBytesKept ? 'csvChanges.otherCells.kept' : 'csvChanges.otherCells.rewritten'),
      effect.uneditedBytesKept ? 'kept' : 'changed',
    ],
  ];
}

function effectLine(label: string, value: string, state: EffectState, action?: HTMLElement): HTMLElement {
  return el('div', { className: `csv-save-effect-line csv-save-effect-${state}` }, [
    el('dt', { text: label }),
    el('dd', {}, [
      createIcon(EFFECT_ICONS[state], 'csv-save-effect-icon', 14),
      el('span', { text: value }),
      ...(action ? [action] : []),
    ]),
  ]);
}

/** What a save changes, as a list that `update` redraws for other options. */
export function saveEffectList(
  doc: LosslessDocument,
  options: SaveOptions,
): { element: HTMLElement; update: (next: SaveOptions) => void } {
  const element = el('dl', { className: 'csv-save-effect' });
  const update = (next: SaveOptions): void => {
    element.replaceChildren(...effectLines(doc, next).map((line) => effectLine(...line)));
  };
  update(options);
  return { element, update };
}

/** What Check Import knows, and a button that opens it unless there is nothing more to see there. */
function checkLine(check: ImportCheckStatus, openCheck: () => void): HTMLElement {
  const { sheet } = check;
  const line = (key: string, params: Record<string, string | number>, button: string): HTMLElement =>
    effectLine(
      t('csvChanges.check'),
      t(key, { sheet, ...params }),
      'attention',
      textButton({ label: t(button), small: true, onClick: openCheck }),
    );
  if (check.state !== 'checked') {
    return check.state === 'changed'
      ? line('csvChanges.check.changed', {}, 'panel.checkImport.recheck')
      : line('csvChanges.check.unchecked', {}, 'csvChanges.check.start');
  }
  const { rules, cells } = check;
  if (rules === 0) {
    return effectLine(t('csvChanges.check'), t('csvChanges.check.passed', { sheet }), 'kept');
  }
  const key = cells === 0 ? 'csvChanges.check.failed' : 'csvChanges.check.failedCells';
  return line(key, { rules, cells }, 'csvChanges.check.show');
}

/** For whoever hands the file over: what Check Import knows of it, and how its last save ended. */
function handOverLines(tab: Tab, check: ImportCheckStatus | null, openCheck: () => void): HTMLElement[] {
  const lastSave = lastSaveText(tab);
  return [
    ...(check ? [checkLine(check, openCheck)] : []),
    ...(lastSave === null
      ? []
      : [
          effectLine(
            t('status.detail.lastSave'),
            lastSave,
            tab.lastSave?.how === 'written' ? 'kept' : 'attention',
          ),
        ]),
  ];
}

/** One value, exactly as stored; an empty one says so, apart from any text. */
export function valueCell(value: string): HTMLElement {
  if (value === '') {
    return el('td', {}, [el('span', { className: 'csv-changes-empty', text: t('csvChanges.empty') })]);
  }
  const chars = Array.from(value);
  if (chars.length <= VALUE_PREVIEW_CHARS) {
    return el('td', { className: 'csv-changes-value', text: value });
  }
  return el('td', {
    className: 'csv-changes-value',
    text: `${chars.slice(0, VALUE_PREVIEW_CHARS).join('')}…`,
    attrs: { 'data-tooltip': value },
  });
}

/**
 * The edited cells of `doc` in reading order, each with its value before and
 * after, and a note when only the first ones are listed. With `onGoTo`, each
 * cell's position is a button that goes to it.
 */
export function changeList(
  doc: LosslessDocument,
  onGoTo: ((row: number, col: number) => void) | null,
): HTMLElement[] {
  const { total, changes } = listCellChanges(doc, CHANGE_LIST_LIMIT);
  const body = el('tbody');
  for (const change of changes) {
    const label = cellLabel(change.row, change.col);
    const where = el('th', { attrs: { scope: 'row' } });
    if (onGoTo) {
      const button = linkButton({
        label: label,
        className: 'csv-changes-goto',
        attrs: tooltipAttrs(t('csvChanges.goTo', { cell: label })),
      });
      button.addEventListener('click', () => onGoTo(change.row, change.col));
      where.append(button);
    } else {
      where.textContent = label;
    }
    body.append(el('tr', {}, [where, valueCell(change.before), valueCell(change.after)]));
  }
  const table = el('table', { className: 'data-table csv-changes-table' }, [
    el('caption', { className: 'visually-hidden', text: t('csvChanges.caption') }),
    el('thead', {}, [
      el('tr', {}, [
        el('th', { text: t('csvChanges.cell'), attrs: { scope: 'col' } }),
        el('th', { text: t('csvChanges.before'), attrs: { scope: 'col' } }),
        el('th', { text: t('csvChanges.after'), attrs: { scope: 'col' } }),
      ]),
    ]),
    body,
  ]);
  const out: HTMLElement[] = [
    el(
      'div',
      {
        className: 'table-frame csv-changes-list',
        attrs: { tabindex: '0', role: 'region', 'aria-label': t('csvChanges.caption') },
      },
      [table],
    ),
  ];
  if (total > changes.length) {
    out.push(
      el('p', {
        className: 'dialog-note',
        text: t('csvChanges.limited', { shown: count(changes.length), total: count(total) }),
      }),
    );
  }
  if (onGoTo) {
    out.push(el('p', { className: 'dialog-note', text: t('csvChanges.goToHint') }));
  }
  return out;
}

/**
 * Export List as CSV under the list: every edited cell, not only the ones
 * shown, written by `exportList` to a new file. The dialog stays open, and
 * the line under the button says where the list went (or why it did not).
 */
function exportListRow(doc: LosslessDocument, exportList: () => Promise<string | null>): HTMLElement[] {
  const status = el('p', { className: 'dialog-note', attrs: { role: 'status' } });
  const button = textButton({ label: t('csvChanges.export') });
  button.addEventListener(
    'click',
    // Called inside the click: the browser's save picker needs it.
    oneAtATime(async () => {
      const line = await exportList();
      if (line !== null) {
        status.textContent = line;
      }
    }),
  );
  const notListed = (n: number, key: string): string[] => (n > 0 ? [t(key, { n: count(n) })] : []);
  const hint = [
    t('csvChanges.exportHint'),
    ...notListed(doc.deletedRowCount, 'csvChanges.exportNoDeleted'),
    ...notListed(doc.restoredRowCount, 'csvChanges.exportNoRestored'),
    ...(doc.columns ? [t('csvChanges.exportNoColumns')] : []),
  ].join(' ');
  return [
    el('div', { className: 'button-row' }, [button]),
    el('p', { className: 'dialog-note', text: hint }),
    status,
  ];
}

/**
 * Save and Make Change Record… under the list: closes it with the choice,
 * or, for a change a record cannot hold, says so with the button off.
 */
function recordRow(doc: LosslessDocument, choose: () => void): HTMLElement[] {
  const tooMany = tooManyChangesForRecord(doc);
  const button = textButton({ label: t('csvChanges.record') });
  const hasRestored = doc.restoredRowCount > 0;
  button.disabled = tooMany || hasRestored || doc.columns !== null;
  button.addEventListener('click', choose);
  const hint = hasRestored
    ? t('csvChanges.recordRestoredRows')
    : doc.columns
      ? t('csvChanges.recordColumns')
      : tooMany
        ? t('csvChanges.recordTooMany', { n: count(CHANGE_RECORD_MAX_CHANGES) })
        : t('csvChanges.recordHint');
  return [
    el('div', { className: 'button-row' }, [button]),
    el('p', { className: 'dialog-note', text: hint }),
  ];
}

/**
 * The edited-cells list on its own, from the status bar: what a plain save
 * keeps, `check` (what Check Import knows of the file) and the last save,
 * then every edited cell before and after. Close, go to a cell, open Check
 * Import, or save the file as it is listed; with `exportList`, also write
 * the list to a CSV file of its own and stay open, or save it and make a
 * change record of the save.
 */
export function reviewCsvChanges(
  tab: Tab,
  exportList?: () => Promise<string | null>,
  check: ImportCheckStatus | null = null,
): Promise<CsvChangesChoice | null> {
  const doc = tab.doc;
  if (!isCsv(doc)) {
    return Promise.resolve(null);
  }
  return openDialog<CsvChangesChoice | null>(
    t('csvChanges.title'),
    null,
    (body, buttons, close) => {
      const effect = saveEffectList(doc, KEEP_SAVE_OPTIONS).element;
      effect.append(...handOverLines(tab, check, () => close({ kind: 'check' })));
      body.append(
        formSection(t('csvChanges.effectTitle'), [effect]),
        formSection(t('csvChanges.listTitle'), [
          ...changeList(doc, (row, col) => close({ kind: 'goTo', row, col })),
          ...(exportList ? exportListRow(doc, exportList) : []),
          ...(exportList ? recordRow(doc, () => close({ kind: 'record' })) : []),
        ]),
      );
      buttons.append(
        dialogButton(t('dialog.close'), false, true, () => close(null)),
        dialogButton(t('csvChanges.save'), true, false, () => close({ kind: 'save' })),
      );
    },
    'lg',
  );
}
