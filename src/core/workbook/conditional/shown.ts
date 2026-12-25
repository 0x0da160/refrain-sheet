// SPDX-License-Identifier: MIT
/** A cell as the sheet shows it once its conditional formats have their say: its look and its text. */
import { formatCellValue } from '../cell/number-format';
import type { CellStyle } from '../cell/style';
import type { Workbook } from '../workbook';
import type { Worksheet } from '../worksheet';
import { type CellConditionalFormat, type IconChoice, isStyled } from './rule';
import type { CellBar } from './scale';
import type { SparklinePicture } from '../sparkline/picture';
import { styleUnder } from './style';

/** The style of a cell with what the rules make of it on top, and what they put beside its value. */
export interface ShownStyle extends CellStyle {
  /** The text color a rule gives, which also wins over the one of a number format. */
  ruleTextColor?: string;
  bar?: CellBar;
  icon?: IconChoice;
  /** The bar or the icon stands in place of the value. */
  hidesValue?: true;
  /** The small chart in the cell, behind its text; null when it has no values to show. */
  sparkline?: () => SparklinePicture | null;
}

/** How each cell of a sheet looks. */
export type ShownLook = (row: number, col: number) => ShownStyle | null;

/** A cell's own style, or `own` where a table gives it one, with what the rules make of it on top. */
export function shownStyle(
  doc: Workbook,
  sheet: Worksheet,
  row: number,
  col: number,
  own: CellStyle | null = sheet.getStyle(row, col),
): ShownStyle | null {
  const look = doc.getConditionalLook(row, col, sheet);
  if (!look) {
    return own;
  }
  const { style, bar, icon, hidesValue } = look;
  const under = styleUnder(own, style);
  if (!bar && !icon && !hidesValue && style.textColor === undefined) {
    return under;
  }
  const out: ShownStyle = { ...under };
  if (style.textColor !== undefined) out.ruleTextColor = style.textColor;
  if (bar) out.bar = bar;
  if (icon) out.icon = icon;
  if (hidesValue) out.hidesValue = true;
  return out;
}

const changingText = new WeakMap<readonly CellConditionalFormat[], boolean>();

/** Whether one of the rules of a worksheet can have a cell show its value otherwise, or not at all. */
export function rulesChangeText(rules: readonly CellConditionalFormat[]): boolean {
  let changes = changingText.get(rules);
  if (changes === undefined) {
    changes = rules.some(({ rule }) =>
      isStyled(rule)
        ? rule.style.numberFormat !== undefined
        : (rule.kind === 'dataBar' && rule.barOnly) || (rule.kind === 'iconSet' && rule.iconOnly),
    );
    changingText.set(rules, changes);
  }
  return changes;
}

/**
 * A cell's text: in the number format a rule gives it, and none where a bar
 * or an icon stands alone or the sheet does not show zeros.
 */
export function shownText(doc: Workbook, sheet: Worksheet, row: number, col: number): string {
  const look = rulesChangeText(sheet.conditionalFormats) ? doc.getConditionalLook(row, col, sheet) : null;
  const value = doc.evaluateInSheet(sheet, row, col);
  const isHiddenZero = sheet.displayLook.hidesZeros && value.type === 'number' && value.value === 0;
  return look?.hidesValue || isHiddenZero
    ? ''
    : formatCellValue(
        value,
        look?.style.numberFormat ?? sheet.getStyle(row, col)?.numberFormat,
        doc.displayLanguage,
      );
}
