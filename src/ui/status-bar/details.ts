// SPDX-License-Identifier: MIT
/**
 * The tables the status bar opens: Details, everything about the file in one
 * place (design system D-75), and every figure for the selected range. Each
 * row is a name and its value, so a value is found by running down the names;
 * Details gathers its rows under File, Format and Contents. A row that opens
 * something (the encoding, the edited cells) has a button for its value.
 */
import { getLocale, t } from '../../app/i18n';
import type { AppState, Tab } from '../../app/state';
import { isJsonFormat, tableFormatOf } from '../../app/table-format';
import { APP_VERSION_DISPLAY } from '../../app/version';
import { addedColumnCount } from '../../core/csv/file-columns';
import type { LosslessDocument } from '../../core/csv/lossless-document';
import { isCsv, isWorkbook } from '../../core/editor-document';
import type { RsfDocument } from '../../core/rsf/document';
import type { Indentation } from '../../core/source/indentation';
import type { CaretPosition } from '../../core/text-editing';
import { el } from '../dom';
import {
  csvFormatRows,
  formatFileSize,
  lineEndingLabel,
  textLineEndingLabel,
  type WrittenFormat,
} from './format';
import {
  compareSavedAction,
  indentationAction,
  indentationText,
  reviewEditsAction,
  saveOptionsAction,
  type DetailAction,
  type StatusBarCommands,
} from './items';
import { linkButton } from '../components/button';
import { VERSION_COMMAND, versionHint } from '../version-item';

/** A name, its value, and what pressing the value does. */
type DetailRow = readonly [label: string, value: string, action?: DetailAction];

export interface DetailSection {
  /** None for the last few rows, which are not about the file. */
  title: string | null;
  rows: readonly DetailRow[];
}

const count = (n: number): string => n.toLocaleString('en-US');

/** Rows shown of all rows the filter covers. */
export function filteredRows(state: AppState, tab: Tab): { shown: number; total: number } | null {
  const { filter } = tab.doc;
  if (filter === null) {
    return null;
  }
  const dataTop = filter.headerRow ? filter.top + 1 : filter.top;
  const total = Math.max(0, filter.bottom - dataTop + 1);
  return { shown: total - (state.hiddenRows(tab)?.size ?? 0), total };
}

/** Where Save writes the file. */
export function locationText(tab: Tab): string {
  if (tab.drive) return t('status.location.drive');
  if (tab.handle) return t('status.location.local');
  return t(tab.fileSize !== null ? 'status.location.opened' : 'status.location.none');
}

/** The time something was done, with the date once that is no longer today. */
function whenText(ms: number): string {
  const at = new Date(ms);
  const time = at.toLocaleTimeString(getLocale(), { timeStyle: 'short' });
  if (at.toDateString() === new Date().toDateString()) {
    return time;
  }
  return t('status.lastSave.onDate', {
    time,
    date: at.toLocaleDateString(getLocale(), { dateStyle: 'medium' }),
  });
}

/** How the last save ended, which a notification says only for a moment. Null until the tab is saved. */
export function lastSaveText({ lastSave, handle, drive }: Tab): string | null {
  if (!lastSave) {
    return null;
  }
  const when = whenText(lastSave.at);
  if (lastSave.how === 'failed') {
    const { key, params } = lastSave.why;
    return t('status.lastSave.failed', { when, why: t(key, params) });
  }
  // A download leaves the file the tab is saved to, if it has one, as it was.
  const how = lastSave.how === 'downloaded' && (handle || drive) ? 'notOverwritten' : lastSave.how;
  return t(`status.lastSave.${how}`, { when });
}

function lastSaveRows(tab: Tab): DetailRow[] {
  const text = lastSaveText(tab);
  return text === null ? [] : [[t('status.detail.lastSave'), text]];
}

function kindText(tab: Tab): string {
  return t(`status.doc.${tab.textFile?.kind ?? tableFormatOf(tab) ?? (tab.xlsx ? 'xlsx' : 'rsf')}`);
}

/** The format in full. What File > Save with Options… offers, all but a CSV file's delimiter, opens it. */
function writtenRows(file: LosslessDocument | WrittenFormat): DetailRow[] {
  const fixed = t('status.delimiter');
  return csvFormatRows(file).map(([name, value]) =>
    name === fixed ? [name, value] : [name, value, saveOptionsAction()],
  );
}

/** How the file is written: nothing to say for a spreadsheet, which has one format. */
function formatRows(tab: Tab): DetailRow[] {
  if (tab.textFile) {
    // Opened from a text file: Save writes back in this encoding and these line endings.
    const { encoding, bom } = tab.textFile;
    return writtenRows({ encoding, bom, lineEnding: textLineEndingLabel(tab.textFile) });
  }
  if (!isCsv(tab.doc)) {
    return [];
  }
  if (isJsonFormat(tableFormatOf(tab))) {
    const { encoding, bomLength } = tab.doc;
    return csvFormatRows({ encoding, bom: bomLength > 0, lineEnding: lineEndingLabel(tab.doc, true) });
  }
  return [...writtenRows(tab.doc), [t('status.detail.engine'), tab.doc.engineName.toUpperCase()] as const];
}

function indentationRows(indentation: Indentation | null): DetailRow[] {
  return indentation ? [[t('status.indentation'), indentationText(indentation), indentationAction()]] : [];
}

function editRows(doc: LosslessDocument): DetailRow[] {
  const action = reviewEditsAction();
  const counts: Array<[key: string, n: number]> = [
    ['status.detail.edits', doc.editCount],
    ['status.detail.deletedRows', doc.deletedRowCount],
    ['status.detail.restoredRows', doc.restoredRowCount],
    ['csvChanges.addedColumns', addedColumnCount(doc.columns)],
    ['csvChanges.deletedColumns', doc.columns?.deleted.length ?? 0],
  ];
  return counts.filter(([, n]) => n > 0).map(([key, n]) => [t(key), count(n), action]);
}

/** What is in the sheet shown: a text sheet's lines and characters, or a grid's cells and view. */
function contentRows(state: AppState, tab: Tab, caret: CaretPosition | null): DetailRow[] {
  const { doc } = tab;
  const book: RsfDocument | null = isWorkbook(doc) ? doc : null;
  const rows: DetailRow[] = [];
  if (book && !tab.textFile) {
    rows.push([t('status.detail.sheets'), count(book.sheetCount)]);
  }
  if (caret) {
    return [
      ...rows,
      [t('status.detail.lines'), count(caret.lines)],
      [t('status.detail.chars'), count(caret.chars)],
    ];
  }
  rows.push([
    t('status.detail.gridSize'),
    t('status.gridSize', { rows: count(doc.rowCount), cols: count(doc.columnCount) }),
  ]);
  const formulas = book?.countFormulaCells() ?? 0;
  if (formulas > 0) {
    rows.push([t('status.detail.formulas'), count(formulas)]);
  }
  const filtered = filteredRows(state, tab);
  if (filtered) {
    rows.push([
      t('status.detail.filter'),
      t('status.detail.filterValue', { shown: count(filtered.shown), total: count(filtered.total) }),
    ]);
  }
  if (doc.sort !== null) {
    rows.push([t('status.detail.sort'), t('status.detail.sortValue', { keys: doc.sort.keys.length })]);
  }
  return isCsv(doc) ? [...rows, ...editRows(doc)] : rows;
}

/** Everything Details says about `tab`; `caret` and `indentation` are a text sheet's, null for a grid. */
export function fileDetails(
  state: AppState,
  tab: Tab,
  caret: CaretPosition | null,
  indentation: Indentation | null = null,
): DetailSection[] {
  const { doc } = tab;
  const size = isCsv(doc) ? doc.bytes.length : tab.fileSize;
  const sections: DetailSection[] = [
    {
      title: t('status.group.document'),
      rows: [
        [t('status.detail.name'), tab.name],
        [t('status.detail.location'), locationText(tab)],
        ...lastSaveRows(tab),
        [t('status.detail.kind'), kindText(tab)],
        ...(size === null ? [] : [[t('status.detail.size'), formatFileSize(size)] as const]),
        ...(doc.isDirty
          ? [[t('status.detail.changes'), t('status.unsaved'), compareSavedAction()] as const]
          : []),
      ],
    },
    { title: t('status.detail.format'), rows: [...formatRows(tab), ...indentationRows(indentation)] },
    { title: t('status.detail.contents'), rows: contentRows(state, tab, caret) },
    {
      title: null,
      rows: [
        [t('status.detail.version'), APP_VERSION_DISPLAY, { command: VERSION_COMMAND, hint: versionHint() }],
      ],
    },
  ];
  return sections.filter(({ rows }) => rows.length > 0);
}

/** `sections` as one table of two columns, named `label`. Pressing a row's button calls `close` first. */
export function detailTable(
  label: string,
  sections: readonly DetailSection[],
  commands: StatusBarCommands | null = null,
  close: () => void = () => {},
): HTMLTableElement {
  const valueCell = (value: string, action: DetailAction | undefined): HTMLElement => {
    if (!action || !commands?.isEnabled(action.command)) {
      return el('td', { text: value });
    }
    const button = linkButton({
      label: value,
      className: 'status-table-action',
      attrs: { 'data-tooltip': action.hint },
    });
    button.addEventListener('click', () => {
      close();
      void commands.run(action.command);
    });
    return el('td', {}, [button]);
  };
  return el(
    'table',
    { className: 'value-table status-table', attrs: { 'aria-label': label } },
    sections.map(({ title, rows }) =>
      el('tbody', {}, [
        ...(title === null
          ? []
          : [
              el('tr', {}, [
                el('th', {
                  className: 'status-table-heading',
                  text: title,
                  attrs: { colspan: '2', scope: 'rowgroup' },
                }),
              ]),
            ]),
        ...rows.map(([name, value, action]) =>
          el('tr', {}, [el('th', { text: name, attrs: { scope: 'row' } }), valueCell(value, action)]),
        ),
      ]),
    ),
  );
}
