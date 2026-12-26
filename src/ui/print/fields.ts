// SPDX-License-Identifier: MIT
/** The fields of the print panel (`../dialogs/print.ts`) that say how pages are made (`PageSetup`). */
import { t } from '../../app/i18n';
import { columnIndex, columnLabel } from '../../core/formula';
import { pageBox } from '../../core/print-layout';
import type { HiddenSpan } from '../../core/workbook/hidden-lines';
import {
  marginOf,
  MAX_FIRST_PAGE,
  MAX_FIT_PAGES,
  MAX_MARGIN,
  MAX_PAGE_TEXT,
  MAX_PRINT_SCALE,
  MAX_ROWS_PER_PAGE,
  MIN_PRINT_SCALE,
  type PageSetup,
  type PageSide,
  type PageTexts,
  PAPER_SIZES,
  type PaperSize,
  tidyPageSetup,
} from '../../core/workbook/page-setup';
import { PAGE_PARTS, pageTextOf, partsOfPageText } from '../../core/workbook/page-text';
import { disclosure } from '../components/disclosure';
import { formCheck, formField, formGrid, formSection } from '../dialogs/form-layout';
import { el } from '../dom';

/** Why the fields say nothing that could be printed, for the user. */
class FieldProblem extends Error {}

export interface PageFields {
  sections: HTMLElement[];
  /** What the fields say, or what is wrong with one of them. */
  read: () => PageSetup | { problem: string };
}

const MARGIN_SIDES: readonly PageSide[] = ['top', 'bottom', 'left', 'right', 'header', 'footer'];

/** Fields that start from `setup`. */
export function pageFields(setup: PageSetup): PageFields {
  const groups = [sheetOfPaper(setup), shownFields(setup), margins(setup), breaks(setup), texts(setup)];
  return {
    sections: groups.map(({ section }) => section),
    read: () => {
      try {
        const read = tidyPageSetup(Object.assign({}, ...groups.map((group) => group.read())) as PageSetup);
        const { mm } = pageBox(read);
        const [across, down] = [
          marginOf(read, 'left') + marginOf(read, 'right'),
          marginOf(read, 'top') + marginOf(read, 'bottom'),
        ];
        return across >= mm.width || down >= mm.height
          ? { problem: t('dialog.print.marginsTooLarge') }
          : read;
      } catch (error) {
        if (error instanceof FieldProblem) {
          return { problem: error.message };
        }
        throw error;
      }
    },
  };
}

/** Some of the fields, and the settings they make. */
interface Group {
  section: HTMLElement;
  read: () => PageSetup;
}

// ----- Controls -----

function choice<T extends string>(options: ReadonlyArray<readonly [T, string]>, value: T): HTMLSelectElement {
  const select = el(
    'select',
    {},
    options.map(([key, label]) => el('option', { text: label, attrs: { value: key } })),
  );
  select.value = value;
  return select;
}

/** A box to check, and what it says: true, or nothing. */
function check(
  label: string,
  checked = false,
): { row: HTMLElement; box: HTMLInputElement; read: () => true | undefined } {
  const box = el('input', { attrs: { type: 'checkbox' } });
  box.checked = checked;
  return { row: formCheck(box, label), box, read: () => box.checked || undefined };
}

interface Field<T> {
  row: HTMLElement;
  read: () => T;
}

/** A number from `min` to `max`; a blank field is no number, if `isOptional`. */
function numberField(
  label: string,
  value: number | undefined,
  { min, max, step = 1, hint }: { min: number; max: number; step?: number; hint?: string },
  isOptional = false,
): Field<number | undefined> {
  const input = el('input', {
    attrs: { type: 'number', min: String(min), max: String(max), step: String(step) },
  });
  input.value = value === undefined ? '' : String(value);
  return {
    row: formField(label, input, hint),
    read: () => {
      const text = input.value.trim();
      const read = Number(text);
      if (text === '' && isOptional) {
        return undefined;
      }
      if (text === '' || !(read >= min && read <= max) || (step === 1 && !Number.isInteger(read))) {
        throw new FieldProblem(t('dialog.print.badNumber', { field: label, min, max }));
      }
      return read;
    },
  };
}

/** A line of text that `parse` reads; blank for nothing. `parse` gives null for what it cannot read. */
function textField<T>(
  label: string,
  value: string,
  example: string,
  parse: (text: string) => T | null,
  hint?: string,
): Field<T | undefined> {
  const input = el('input', {
    attrs: { type: 'text', spellcheck: 'false', autocomplete: 'off', placeholder: example },
  });
  input.value = value;
  return {
    row: formField(label, input, hint),
    read: () => {
      const text = input.value.trim();
      const read = text === '' ? undefined : parse(text);
      if (read === null) {
        throw new FieldProblem(t('dialog.print.badText', { field: label, example }));
      }
      return read;
    },
  };
}

const fold = (title: string, children: HTMLElement[], open: boolean): HTMLElement =>
  disclosure(title, { open, children }).element;

const pair = (children: HTMLElement[]): HTMLElement => {
  const grid = formGrid(children);
  grid.classList.add('form-grid-pair');
  return grid;
};

// ----- Rows and columns as text -----

const rowOf = (text: string): number => (/^[1-9]\d{0,8}$/.test(text) ? Number(text) - 1 : -1);
const colOf = (text: string): number => columnIndex(text.toUpperCase());

/** `1:2`, or `1` alone. */
const spanOf =
  (lineOf: (text: string) => number) =>
  (text: string): HiddenSpan | null => {
    const ends = text.replace(/[$\s]/g, '').split(':').map(lineOf);
    const [from, to] = [Math.min(...ends), Math.max(...ends)];
    return ends.length <= 2 && from >= 0 ? { from, to } : null;
  };

/** `41, 81` */
const linesOf =
  (lineOf: (text: string) => number) =>
  (text: string): number[] | null => {
    const lines = text.split(/[\s,、，]+/).filter((line) => line !== '');
    const read = lines.map(lineOf);
    return read.every((line) => line > 0) ? read : null;
  };

const spanText = (span: HiddenSpan | undefined, name: (line: number) => string): string =>
  span ? `${name(span.from)}:${name(span.to)}` : '';
const rowName = (row: number): string => String(row + 1);

// ----- Groups -----

function sheetOfPaper({ paper = 'A4', landscape, scale, fit, rowsPerPage }: PageSetup): Group {
  const papers = choice(
    PAPER_SIZES.map((size) => [size, t(`dialog.print.paper.${size}`)] as const),
    paper,
  );
  const orientation = choice(
    [
      ['portrait', t('dialog.print.portrait')],
      ['landscape', t('dialog.print.landscape')],
    ],
    landscape ? 'landscape' : 'portrait',
  );
  const way = choice(
    [
      ['fit', t('dialog.print.scaling.fit')],
      ['percent', t('dialog.print.scaling.percent')],
    ],
    fit ? 'fit' : 'percent',
  );
  const percent = numberField(t('dialog.print.scale'), scale ?? 100, {
    min: MIN_PRINT_SCALE,
    max: MAX_PRINT_SCALE,
  });
  const pages = { min: 1, max: MAX_FIT_PAGES };
  const across = numberField(t('dialog.print.pagesAcross'), fit ? fit.across : 1, pages, true);
  const down = numberField(t('dialog.print.pagesDown'), fit?.down, pages, true);
  const fitted = el('div', { className: 'form-field' }, [
    pair([across.row, down.row]),
    el('p', { className: 'dialog-note', text: t('dialog.print.pagesHint') }),
  ]);
  const show = (): void => {
    percent.row.hidden = way.value !== 'percent';
    fitted.hidden = way.value !== 'fit';
  };
  way.addEventListener('change', show);
  show();
  const rows = numberField(t('dialog.print.rowsPerPage'), rowsPerPage ?? 0, {
    min: 0,
    max: MAX_ROWS_PER_PAGE,
    hint: t('dialog.print.rowsPerPageHint'),
  });
  return {
    section: formSection(t('dialog.print.page'), [
      formGrid([
        formField(t('dialog.print.paper'), papers),
        formField(t('dialog.print.orientation'), orientation),
      ]),
      formField(t('dialog.print.scaling'), way),
      percent.row,
      fitted,
      rows.row,
    ]),
    read: () => ({
      paper: papers.value as PaperSize,
      landscape: orientation.value === 'landscape' || undefined,
      ...(way.value === 'fit'
        ? { fit: { across: across.read(), down: down.read() } }
        : { scale: percent.read() }),
      rowsPerPage: rows.read(),
    }),
  };
}

function shownFields({ gridlines, headings, titleRows, titleCols }: PageSetup): Group {
  const lines = check(t('dialog.print.gridlines'), gridlines);
  const names = check(t('dialog.print.headings'), headings);
  const rows = textField(t('dialog.print.titleRows'), spanText(titleRows, rowName), '1:2', spanOf(rowOf));
  const cols = textField(t('dialog.print.titleCols'), spanText(titleCols, columnLabel), 'A:B', spanOf(colOf));
  return {
    section: formSection(t('dialog.print.show'), [lines.row, names.row, pair([rows.row, cols.row])]),
    read: () => ({
      gridlines: lines.read(),
      headings: names.read(),
      titleRows: rows.read(),
      titleCols: cols.read(),
    }),
  };
}

function margins(setup: PageSetup): Group {
  const sides = MARGIN_SIDES.map((side) => ({
    side,
    field: numberField(t(`dialog.print.margin.${side}`), marginOf(setup, side), {
      min: 0,
      max: MAX_MARGIN,
      step: 0.1,
    }),
  }));
  const across = check(t('dialog.print.centerAcross'), setup.centerAcross);
  const down = check(t('dialog.print.centerDown'), setup.centerDown);
  return {
    section: fold(
      t('dialog.print.margins'),
      [pair(sides.map(({ field }) => field.row)), across.row, down.row],
      setup.centerAcross === true || setup.centerDown === true,
    ),
    read: () => ({
      margins: Object.fromEntries(sides.map(({ side, field }) => [side, field.read()])),
      centerAcross: across.read(),
      centerDown: down.read(),
    }),
  };
}

function breaks({ rowBreaks = [], colBreaks = [], acrossFirst }: PageSetup): Group {
  const rows = textField(
    t('dialog.print.rowBreaks'),
    rowBreaks.map(rowName).join(', '),
    '41, 81',
    linesOf(rowOf),
  );
  const cols = textField(
    t('dialog.print.colBreaks'),
    colBreaks.map(columnLabel).join(', '),
    'F, K',
    linesOf(colOf),
  );
  const order = choice(
    [
      ['down', t('dialog.print.order.down')],
      ['across', t('dialog.print.order.across')],
    ],
    acrossFirst ? 'across' : 'down',
  );
  return {
    section: fold(
      t('dialog.print.breaks'),
      [
        rows.row,
        cols.row,
        el('p', { className: 'dialog-note', text: t('dialog.print.breaksHint') }),
        formField(t('dialog.print.order'), order),
      ],
      rowBreaks.length > 0 || colBreaks.length > 0,
    ),
    read: () => ({
      rowBreaks: rows.read(),
      colBreaks: cols.read(),
      acrossFirst: order.value === 'across' || undefined,
    }),
  };
}

/** The left, center and right of the texts above and below the cells. */
function textFields(texts: PageTexts): { rows: HTMLElement[]; read: () => PageTexts } {
  const sides = (['header', 'footer'] as const).map((side) => {
    const parts = partsOfPageText(texts[side]);
    const inputs = PAGE_PARTS.map((part) => {
      const input = el('input', { attrs: { type: 'text', autocomplete: 'off' } });
      input.value = parts[part];
      return { part, input, row: formField(t(`dialog.print.${side}.${part}`), input) };
    });
    return { side, inputs };
  });
  const read = (at: number): string => {
    const { side, inputs } = sides[at];
    const known = partsOfPageText(texts[side]);
    if (inputs.every(({ part, input }) => input.value === known[part])) {
      return texts[side];
    }
    const [left, center, right] = inputs.map(({ input }) => input.value);
    const text = pageTextOf({ left, center, right });
    if (text.length > MAX_PAGE_TEXT) {
      throw new FieldProblem(t('dialog.print.textTooLong', { max: MAX_PAGE_TEXT }));
    }
    return text;
  };
  return {
    rows: sides.flatMap(({ inputs }) => inputs.map(({ row }) => row)),
    read: () => ({ header: read(0), footer: read(1) }),
  };
}

/** Other texts for some pages, behind a box that says so. */
function otherTexts(label: string, texts: PageTexts | undefined): Field<PageTexts | undefined> {
  const box = check(label, texts !== undefined);
  const fields = textFields(texts ?? { header: '', footer: '' });
  const group = el(
    'div',
    { className: 'form-section', attrs: { role: 'group', 'aria-label': label } },
    fields.rows,
  );
  const show = (): void => {
    group.hidden = !box.box.checked;
  };
  box.box.addEventListener('change', show);
  show();
  return {
    row: el('div', { className: 'form-section' }, [box.row, group]),
    read: () => (box.box.checked ? fields.read() : undefined),
  };
}

function texts(setup: PageSetup): Group {
  const { header = '', footer = '', first, even, textsKeepSize, textsKeepPlace, firstPage } = setup;
  const usual = textFields({ header, footer });
  const onFirst = otherTexts(t('dialog.print.firstTexts'), first);
  const onEven = otherTexts(t('dialog.print.evenTexts'), even);
  const scaled = check(t('dialog.print.textsScale'), !textsKeepSize);
  const aligned = check(t('dialog.print.textsAlign'), !textsKeepPlace);
  const number = numberField(
    t('dialog.print.firstPage'),
    firstPage,
    { min: 0, max: MAX_FIRST_PAGE, hint: t('dialog.print.firstPageHint') },
    true,
  );
  return {
    section: fold(
      t('dialog.print.texts'),
      [
        el('p', { className: 'dialog-note', text: t('dialog.print.textsHint') }),
        ...usual.rows,
        onFirst.row,
        onEven.row,
        scaled.row,
        aligned.row,
        number.row,
      ],
      [header, footer].some((text) => text !== '') || first !== undefined || even !== undefined,
    ),
    read: () => ({
      ...usual.read(),
      first: onFirst.read(),
      even: onEven.read(),
      pictures: setup.pictures,
      textsKeepSize: scaled.box.checked ? undefined : true,
      textsKeepPlace: aligned.box.checked ? undefined : true,
      firstPage: number.read(),
      rowHeight: setup.rowHeight,
    }),
  };
}
