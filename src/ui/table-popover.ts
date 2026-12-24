// SPDX-License-Identifier: MIT
/**
 * Insert > Table…: the cells of a table, which of its parts it shows, and how
 * it looks, in a popover (design system D-53). A look is a pattern in one of
 * the hues of the color picker, and a sample shows what it comes to with the
 * parts that are on. A table of an opened file can have a look of its own,
 * which stays until another one is chosen.
 */
import { t } from '../app/i18n';
import type { TableDialogInput, TableDialogResult } from '../app/ports/ui-port';
import { cellLabel } from '../core/formula';
import { isLightFill } from '../core/markdown/theme';
import { borderSideValue } from '../core/workbook/cell/style';
import { parsePrintArea, printAreaToText } from '../core/workbook/print-area';
import { type SheetTable, type ShownLines, tablePainter } from '../core/workbook/sheet/tables';
import { tableProblem } from '../core/workbook/table/edit';
import { looksEqual, type TableLook, type TableParts } from '../core/workbook/table/look';
import { patternLook, TABLE_PATTERNS, type TablePattern } from '../core/workbook/table/patterns';
import { openFormPopover, popoverPlacement } from './anchored-popover';
import { CheckedField } from './checked-field';
import { textButton } from './components/button';
import { formCheck, formField } from './dialogs/form-layout';
import { atStart, submitOnEnter } from './dialogs/shared';
import { el, focusOnOpen } from './dom';
import { cssBorder } from './grid/cell-paint';
import { SWATCH_HUES, swatchColor, type SwatchHue } from './swatch-palettes';

const PARTS = ['header', 'totals', 'rowBands', 'columnBands', 'firstColumn', 'lastColumn'] as const;

const lookOf = (pattern: TablePattern, hue: SwatchHue): TableLook => {
  const tone = (step: number): string => swatchColor('standard', hue, step);
  return patternLook(pattern, { deep: tone(6), line: tone(4), soft: tone(2), pale: tone(1) });
};

/** The pattern and the hue that make `look`, or null when none do. */
function madeOf(look: TableLook | null): { pattern: TablePattern; hue: SwatchHue } | null {
  for (const pattern of TABLE_PATTERNS) {
    const hue = SWATCH_HUES.find((own) => looksEqual(look, lookOf(pattern, own)));
    if (hue) return { pattern, hue };
  }
  return null;
}

/** A row of colors to choose one of, by hue. */
function hueField(current: SwatchHue, onChoose: (hue: SwatchHue) => void): HTMLElement {
  const swatches = SWATCH_HUES.map((hue) => {
    const name = t(`colorPicker.hue.${hue}`);
    const radio = el('input', {
      attrs: { type: 'radio', name: 'table-hue', value: hue, 'aria-label': name },
    }) as HTMLInputElement;
    radio.checked = hue === current;
    radio.addEventListener('change', () => onChoose(hue));
    const swatch = el('label', { className: 'color-swatch', attrs: { 'data-tooltip': name } }, [radio]);
    swatch.style.backgroundColor = swatchColor('standard', hue, 6);
    return swatch;
  });
  const label = t('dialog.table.color');
  return el('div', { className: 'form-field' }, [
    el('div', { className: 'form-field-label', text: label, attrs: { 'aria-hidden': 'true' } }),
    el(
      'div',
      { className: 'color-picker-swatches', attrs: { role: 'radiogroup', 'aria-label': label } },
      swatches,
    ),
  ]);
}

const SAMPLE = [
  ['Aa', 'Aa', 'Aa', 'Aa'],
  ['Aa', '12', '34', '46'],
  ['Aa', '56', '78', '134'],
  ['Aa', '90', '12', '102'],
  ['Aa', '158', '124', '282'],
];
const ALL_SHOWN: ShownLines = { hidden: null, order: null };

/** What a table of a few cells looks like with `parts` on. */
function sampleOf(parts: TableParts, look: TableLook | null): HTMLElement {
  const area = { top: 0, left: 0, bottom: SAMPLE.length - 1, right: SAMPLE[0].length - 1 };
  const styleAt = tablePainter({ ...parts, ...area, look }, ALL_SHOWN, ALL_SHOWN);
  const cell = (text: string, row: number, col: number): HTMLElement => {
    const style = styleAt(row, col);
    const fill = style?.backgroundColor ?? '';
    const td = el('td', { text });
    td.classList.toggle('cell-bold', !!style?.bold);
    td.classList.toggle('light-fill', fill !== '' && isLightFill(fill));
    Object.assign(td.style, {
      color: style?.textColor ?? '',
      backgroundColor: fill,
      borderTop: cssBorder(borderSideValue(style, 'borderTop')),
      borderRight: cssBorder(borderSideValue(style, 'borderRight')),
      borderBottom: cssBorder(borderSideValue(style, 'borderBottom')),
      borderLeft: cssBorder(borderSideValue(style, 'borderLeft')),
    });
    return td;
  };
  const rows = SAMPLE.map((texts, row) =>
    el(
      'tr',
      {},
      texts.map((text, col) => cell(text, row, col)),
    ),
  );
  return el('table', { className: 'table-sample', attrs: { 'aria-hidden': 'true' } }, [
    el('tbody', {}, rows),
  ]);
}

export function chooseTable(input: TableDialogInput): Promise<TableDialogResult | null> {
  const { table, isNew, others, rows, cols } = input;
  const made = isNew ? null : madeOf(table.look);
  let pattern: TablePattern | null = isNew ? TABLE_PATTERNS[0] : (made?.pattern ?? null);
  let hue: SwatchHue = made?.hue ?? 'blue';
  const parts = Object.fromEntries(PARTS.map((part) => [part, table[part]])) as Record<
    (typeof PARTS)[number],
    boolean
  >;
  const look = (): TableLook | null => (pattern ? lookOf(pattern, hue) : table.look);

  return openFormPopover<TableDialogResult>({
    placement: popoverPlacement(),
    title: t(isNew ? 'dialog.table.titleNew' : 'dialog.table.title'),
    className: 'table-popover',
    build: (body, buttons, done) => {
      const range = new CheckedField(t('dialog.table.range'), printAreaToText(table), {
        attrs: { autocapitalize: 'characters' },
      });
      const sample = el('div', { className: 'table-sample-frame' });
      const show = (): void => {
        sample.replaceChildren(sampleOf(parts, look()));
        colors.hidden = pattern === null;
      };
      const colors = hueField(hue, (chosen) => {
        hue = chosen;
        show();
      });
      const kept = pattern === null ? [['', t('dialog.table.look.current')]] : [];
      const patterns = el(
        'select',
        {},
        [...kept, ...TABLE_PATTERNS.map((id) => [id, t(`dialog.table.look.${id}`)])].map(([value, text]) =>
          el('option', { text, attrs: { value } }),
        ),
      ) as HTMLSelectElement;
      patterns.value = pattern ?? '';
      patterns.addEventListener('change', () => {
        pattern = TABLE_PATTERNS.find((id) => id === patterns.value) ?? null;
        show();
      });
      const checks = PARTS.map((part) => {
        const box = el('input', { attrs: { type: 'checkbox', 'data-part': part } }) as HTMLInputElement;
        box.checked = parts[part];
        box.addEventListener('change', () => {
          parts[part] = box.checked;
          range.say('');
          show();
        });
        return formCheck(box, t(`dialog.table.${part}`));
      });

      const apply = (): void => {
        const area = parsePrintArea(range.input.value);
        if (!area) {
          range.say(t('dialog.table.rangeError'));
          return;
        }
        const now: SheetTable = { ...table, ...area, ...parts, look: look() };
        const problem = tableProblem(now, others, rows, cols);
        if (problem) {
          range.say(t(`dialog.table.problem.${problem}`, { cell: cellLabel(rows - 1, cols - 1) }));
        } else {
          done({ action: 'set', table: now });
        }
      };
      submitOnEnter(range.input, apply);

      body.append(
        range.field,
        el('div', { className: 'form-grid form-grid-pair' }, checks),
        formField(t('dialog.table.look'), patterns),
        colors,
        sample,
        el('p', { className: 'dialog-note', text: t('dialog.table.note') }),
      );
      show();
      if (!isNew) {
        const remove = (): void => done({ action: 'remove' });
        buttons.append(atStart(textButton({ label: t('dialog.table.remove'), onClick: remove })));
      }
      const label = t(isNew ? 'dialog.table.make' : 'dialog.table.apply');
      buttons.append(textButton({ label, primary: true, onClick: apply }));
      queueMicrotask(() => {
        if (focusOnOpen(body, range.input)) range.input.select();
      });
    },
  });
}
