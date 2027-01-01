// SPDX-License-Identifier: MIT
import { CircleDashed, Columns3, Ellipsis } from 'lucide';
import { pct } from '../app/commands/shared';
import { t } from '../app/i18n';
import type { AppState, Tab } from '../app/state';
import { columnNames, profileColumns, type ColumnProfile, type TableProfile } from '../core/column-profile';
import { isCsv } from '../core/editor-document';
import { columnLabel } from '../core/formula';
import { CELL_TYPE_ICONS, cellTypeName } from './cell/type-icons';
import { textButton } from './components/button';
import { findingRow } from './components/finding-row';
import { searchField } from './components/search-field';
import {
  buildSidePanelChrome,
  hideDockedPanel,
  showDockedPanel,
  uncoverSheet,
  type SidePanelChrome,
} from './dialogs/side-panel';
import { clearChildren, el, focusOnOpen } from './dom';
import { FileLook } from './file-look';
import type { Grid } from './grid';
import { createIcon } from './icon';
import { foldForSearch } from './search-text';

/** Rows drawn at once; a wider table is looked through with the search. */
const MAX_SHOWN = 300;
/** A longer value is cut. */
const MAX_VALUE_CHARS = 24;
/** A column of numbers or dates with no more different values than this is a code or a flag: its values are named. */
const FEW_VALUES = 12;

const number = (n: number): string => n.toLocaleString('en-US');
const joined = (parts: readonly string[]): string => parts.join(t('panel.checkChars.listSeparator'));
const counted = (kind: string, n: number): string => t('panel.checkChars.kindCount', { kind, n: number(n) });

function cut(text: string): string {
  const line = text.replace(/\s+/g, ' ').trim();
  const chars = [...line];
  return chars.length > MAX_VALUE_CHARS ? `${chars.slice(0, MAX_VALUE_CHARS).join('')}…` : line;
}

/** What is in a column: its type, how far its values go, how many differ and how many are blank; then those that come up most. */
function detailOf({ types, blank, distinct, isMore, top, range }: ColumnProfile): string {
  if (types.length === 0) {
    return t('panel.columns.empty');
  }
  const filled = types.reduce((sum, { count }) => sum + count, 0);
  const isUnique = !isMore && distinct === filled;
  const kinds = t(isMore ? 'panel.columns.kindsMore' : 'panel.columns.kinds', { n: number(distinct) });
  const about = [
    ...(types.length === 1
      ? [cellTypeName(types[0].type)]
      : types.map(({ type, count }) => counted(cellTypeName(type), count))),
    ...(range && range.from !== range.to
      ? [t('panel.columns.range', { from: cut(range.from), to: cut(range.to) })]
      : []),
    isUnique && filled > 1 ? t('panel.columns.allDifferent') : kinds,
    ...(blank > 0 ? [counted(t('panel.columns.blank'), blank)] : []),
  ];
  const named = range && distinct > FEW_VALUES ? [] : top;
  return [joined(about), joined(named.map(({ text, count }) => counted(cut(text), count)))]
    .filter((line) => line !== '')
    .join('\n');
}

/**
 * Data > Column List…: every column of the table in front, what it is called
 * and what is in it (`core/column-profile.ts`, design system D-114). A press
 * selects the column and brings it into view, and the field on top finds one
 * by its name, so a table of a hundred columns is as easy to move about in as
 * one of ten. The names are there at once, and what is in the columns follows.
 *
 * It only reads the file, so it works on a protected one too. A filter or a
 * hidden row changes nothing here: the list is about the whole table.
 */
export class ColumnsPanel {
  readonly element: HTMLElement;
  readonly search = searchField({ label: '' });
  readonly message = el('p', { className: 'check-message', attrs: { role: 'status' } });
  readonly list = el('ul', { className: 'result-list check-list-rows' });
  readonly againButton = textButton({ label: '' });
  private readonly note = el('p', { className: 'dialog-note' });
  private readonly staleBox = el('div', { className: 'form-section' });
  private readonly chrome: SidePanelChrome;
  private readonly look = new FileLook<TableProfile>(
    (done) => (this.message.textContent = t('panel.columns.looking', { pct: pct(done, 1) })),
    () => this.render(),
  );

  constructor(
    private readonly state: AppState,
    private readonly grid: Grid,
  ) {
    this.element = el('div', { className: 'side-panel columns-panel', attrs: { role: 'complementary' } });
    this.chrome = buildSidePanelChrome(this.element, {
      icon: Columns3,
      title: t('panel.columns.title'),
      closeLabel: t('panel.columns.close'),
      onClose: () => this.close(),
    });
    this.againButton.addEventListener('click', () => {
      this.look.forget();
      this.render();
    });
    this.search.input.addEventListener('input', () => this.render());
    // What is typed after a press goes into the sheet; after a key, the keyboard stays on the list.
    this.list.addEventListener('click', ({ detail }) => {
      if (detail > 0) this.grid.focusGridSilently();
    });
    const head = el('div', { className: 'form-layout' }, [
      this.search.element,
      this.message,
      this.note,
      this.staleBox,
    ]);
    const body = el('div', { className: 'dialog-body dialog-body-flush' }, [head, this.list]);
    body.addEventListener('keydown', (event) => this.moveByKey(event));
    this.element.append(this.chrome.heading, body, this.chrome.resizeHandle);
    this.element.hidden = true;
    this.relabel();
  }

  get isOpen(): boolean {
    return !this.element.hidden;
  }

  open(): void {
    // Also when it is open: another panel may be the one that is unfolded.
    showDockedPanel(this.element);
    this.render();
    if (focusOnOpen(this.element, this.search.input)) {
      this.search.input.select();
    }
  }

  close(): void {
    hideDockedPanel(this.element);
    this.look.stop();
  }

  /** Re-translate labels (locale change) and show the list again. */
  refresh(): void {
    this.relabel();
    this.render();
  }

  private relabel(): void {
    this.chrome.relabel(t('panel.columns.title'), t('panel.columns.close'));
    this.element.setAttribute('aria-label', t('panel.columns.title'));
    this.search.input.placeholder = t('panel.columns.find');
    this.search.input.setAttribute('aria-label', t('panel.columns.find'));
    this.note.textContent = t('panel.columns.note');
    this.againButton.textContent = t('panel.columns.again');
    this.staleBox.replaceChildren(
      el('p', { className: 'dialog-note', text: t('panel.columns.stale') }),
      this.againButton,
    );
  }

  /** Show the columns of the table in front, reading them first when they are not known. */
  render(): void {
    if (!this.isOpen) {
      return;
    }
    const tab = this.state.activeTab;
    const hasCells = tab !== null && (isCsv(tab.doc) || tab.doc.activeSheet.kind === 'grid');
    this.search.element.hidden = !hasCells;
    this.note.hidden = !hasCells;
    if (!hasCells) {
      this.look.stop();
      this.look.forget();
      this.message.textContent = t('panel.columns.noTable');
      this.staleBox.hidden = true;
      clearChildren(this.list);
      return;
    }
    const { doc } = tab;
    const table = isCsv(doc) ? doc : doc.activeSheet;
    const cells = table.rowCount * table.columnCount;
    const { seen, isLooking, isStale } = this.look.at(doc, table, cells, () => profileColumns(doc));
    this.staleBox.hidden = !isStale;
    this.show(tab, seen, isLooking);
  }

  /** Mark the column that is selected. Called for every move in the sheet, so the rows are not drawn anew. */
  refreshSelection(): void {
    if (!this.isOpen) {
      return;
    }
    const id = rowId(this.selectedCol());
    for (const row of this.list.querySelectorAll('[aria-pressed="true"]')) {
      row.setAttribute('aria-pressed', String(row.id === id));
    }
    this.list.querySelector(`#${id}`)?.setAttribute('aria-pressed', 'true');
  }

  private goTo(col: number): void {
    uncoverSheet();
    this.grid.revealColumn(col);
  }

  private selectedCol(): number {
    return this.state.activeTab?.selection?.col ?? -1;
  }

  private show(tab: Tab, seen: TableProfile | null, isLooking: boolean): void {
    const names = seen ? seen.columns.map(({ name }) => name) : columnNames(tab.doc);
    const words = foldForSearch(this.search.input.value);
    const cols = names.flatMap((name, col) => (matches(name, col, words) ? [col] : []));
    this.message.textContent = this.messageOf(names.length, cols.length, seen, isLooking);
    const held = this.list.contains(document.activeElement) ? document.activeElement!.id : '';
    const selected = this.selectedCol();
    const rows = cols.slice(0, MAX_SHOWN).map((col) =>
      findingRow({
        id: rowId(col),
        sign: signOf(seen?.columns[col] ?? null),
        name: names[col] === '' ? t('panel.columns.unnamed') : names[col],
        amount: columnLabel(col),
        detail: seen ? detailOf(seen.columns[col]) : '',
        isPressed: col === selected,
        onPress: () => this.goTo(col),
      }),
    );
    if (cols.length > MAX_SHOWN) {
      const text = t('panel.columns.more', { n: number(cols.length - MAX_SHOWN) });
      rows.push(el('li', { className: 'dialog-note', text }));
    }
    this.list.replaceChildren(...rows);
    // The list is drawn anew at every change; the keyboard stays on its row.
    if (held !== '') {
      this.list.querySelector<HTMLElement>(`#${held}`)?.focus();
    }
  }

  private messageOf(all: number, found: number, seen: TableProfile | null, isLooking: boolean): string {
    if (isLooking) {
      return t('panel.columns.looking', { pct: 0 });
    }
    if (found === 0 && all > 0) {
      return t('panel.columns.none');
    }
    return found < all
      ? t('panel.columns.found', { n: number(found), cols: number(all) })
      : t('panel.columns.count', { cols: number(all), rows: number(seen?.rows ?? 0) });
  }

  /** Enter in the field goes to the first column found; the arrow keys go through the list, from the field on. */
  private moveByKey(event: KeyboardEvent): void {
    const rows = [...this.list.querySelectorAll<HTMLElement>('.finding-row')];
    const isSearch = event.target === this.search.input;
    if (event.isComposing || rows.length === 0) {
      return;
    }
    if (isSearch && event.key === 'Enter') {
      event.preventDefault();
      rows[0].click();
      return;
    }
    const step = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0;
    const at = rows.indexOf(event.target as HTMLElement);
    if (step === 0 || (at < 0 && !isSearch)) {
      return;
    }
    event.preventDefault();
    const next = at + step;
    (next < 0 ? this.search.input : rows[Math.min(next, rows.length - 1)]).focus();
  }
}

const rowId = (col: number): string => `column-${col}`;

/** Whether a column has all of the words in its name, or is the one the text is the letters of. */
const matches = (name: string, col: number, words: string): boolean =>
  words === '' ||
  columnLabel(col).toLowerCase() === words ||
  words.split(' ').every((word) => foldForSearch(name).includes(word));

/** The icon of most of a column's values. */
function signOf(column: ColumnProfile | null): SVGElement {
  const [main] = column?.types ?? [];
  const icon = main ? CELL_TYPE_ICONS[main.type] : column ? CircleDashed : Ellipsis;
  return createIcon(icon, 'check-sign');
}
