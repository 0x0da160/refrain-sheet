// SPDX-License-Identifier: MIT
/**
 * The list of the sheet's conditional-formatting rules at the foot of the
 * Conditional Formatting panel, the one that counts first at the top: each
 * rule's ranges, what it looks for, a swatch of what it paints, and buttons
 * to change, reorder and remove it. Text only, never HTML.
 */
import { ArrowDown, ArrowUp, Pencil, Trash2 } from 'lucide';
import { t } from '../../app/i18n';
import type { ConditionalFormatRuleEntry, ConditionalFormatRuleList } from '../../app/ports/ui-port';
import { isLightFill } from '../../core/markdown/theme';
import { BORDER_SIDES, borderSideValue } from '../../core/workbook/cell/style';
import {
  type ConditionalFormatRule,
  iconCount,
  isStyled,
  type StyledRule,
} from '../../core/workbook/conditional/rule';
import { iconPicture } from '../cell/layers';
import { cssBorder, paintTextLook } from '../grid/cell-paint';
import { el } from '../dom';
import { formSection } from './form-layout';
import { iconButton } from '../components/button';
import { emptyState } from '../components/empty-state';
import { averageSide, operatorKey } from './conditional-format-fields';

const label = (key: string, params?: Record<string, string | number>): string =>
  t(`dialog.conditionalFormat.${key}`, params);

/** What a rule looks for, in words: "Greater than 1000", "Duplicate values". */
export function describeRule(rule: ConditionalFormatRule): string {
  switch (rule.kind) {
    case 'compare':
      return label(`summary.${rule.operator}`, {
        value: rule.value1,
        value1: rule.value1,
        value2: rule.value2 ?? '',
      });
    case 'text':
      return label(`summary.${operatorKey(rule.operator)}`, { value: rule.text });
    case 'content':
      return label(`content.${rule.holds}`);
    case 'period':
      return label('summary.period', { period: label(`period.${rule.period}`) });
    case 'repeat':
      return label(rule.which === 'duplicate' ? 'kindDuplicate' : 'kindUnique');
    case 'rank':
      return label(`summary.${rule.from}${rule.percent ? 'Percent' : ''}`, { n: rule.count });
    case 'average':
      return rule.deviations === undefined
        ? label(`average.${averageSide(rule)}`)
        : label(`summary.${rule.side}Deviations`, { n: rule.deviations });
    case 'formula':
      return label('summary.formula', { formula: rule.formula });
    case 'colorScale':
      return label('kindColorScale');
    case 'dataBar':
      return label('kindDataBar');
    case 'iconSet':
      return label('kindIconSet');
  }
}

/** A cell that a rule matches. */
function paintSample(sample: HTMLElement, { style }: StyledRule): void {
  const fill = style.backgroundColor ?? style.patternColor ?? '';
  sample.textContent = 'Aa';
  sample.style.backgroundColor = fill;
  sample.style.color = style.textColor ?? '';
  sample.classList.toggle('light-fill', fill !== '' && isLightFill(fill));
  paintTextLook(sample, style);
  for (const side of BORDER_SIDES) {
    const line = borderSideValue(style, side);
    if (line) sample.style[side] = cssBorder(line);
  }
}

/** A small sample of what the rule paints. */
function swatch(rule: ConditionalFormatRule): HTMLElement {
  const sample = el('span', { className: 'cf-rule-swatch', attrs: { 'aria-hidden': 'true' } });
  if (isStyled(rule)) {
    paintSample(sample, rule);
  } else if (rule.kind === 'colorScale') {
    sample.style.backgroundImage = `linear-gradient(to right, ${rule.stops.map(({ color }) => color).join(', ')})`;
  } else if (rule.kind === 'dataBar') {
    sample.style.backgroundImage = `linear-gradient(to right, ${rule.color} 70%, transparent 70%)`;
  } else {
    const [low, high] = [0, iconCount(rule.set) - 1];
    sample.append(...[low, high].map((index) => iconPicture({ set: rule.set, index })));
  }
  return sample;
}

/** What a press in the list does beyond changing the list itself. */
interface ListActions {
  edit(index: number): void;
  /** Whether the form is for this rule. */
  isEdited(index: number): boolean;
}

function entryRow(
  entry: ConditionalFormatRuleEntry,
  [index, count]: readonly [number, number],
  list: ConditionalFormatRuleList,
  { edit, isEdited }: ListActions,
): HTMLElement {
  const button = (key: string, icon: typeof Pencil, onClick: () => void): HTMLButtonElement =>
    iconButton({ label: label(key, { range: entry.rangeLabel }), icon, small: true, onClick });
  const up = button('raiseRule', ArrowUp, () => list.move(index, 1));
  up.disabled = index === count - 1;
  const down = button('lowerRule', ArrowDown, () => list.move(index, -1));
  down.disabled = index === 0;
  const text = el('span', { className: 'choice-text cf-rule-text' }, [
    el('span', { className: 'choice-name', text: entry.rangeLabel }),
    el('span', { className: 'choice-note', text: describeRule(entry.rule) }),
  ]);
  if (entry.current) {
    text.append(el('span', { className: 'badge badge-success', text: label('thisRange') }));
  }
  return el('li', { className: isEdited(index) ? 'choice cf-rule current' : 'choice cf-rule' }, [
    swatch(entry.rule),
    text,
    el('span', { className: 'cf-rule-buttons' }, [
      button('editRule', Pencil, () => edit(index)),
      ...(count > 1 ? [up, down] : []),
      button('removeRule', Trash2, () => list.remove(index)),
    ]),
  ]);
}

/** The rule list's section; `draw` it again whenever the rules may have changed. */
export function ruleListSection(
  list: ConditionalFormatRuleList,
  actions: ListActions,
): { section: HTMLElement; draw: () => void } {
  const items = el('ul', { className: 'choice-list' });
  const empty = emptyState(label('noRules'));
  const heading = el('h3', { className: 'form-section-title' });
  const order = el('p', { className: 'dialog-note', text: label('ruleOrder') });
  const section = formSection(null, [heading, order, items, empty]);
  section.classList.add('cf-rules');
  const draw = (): void => {
    const entries = list.entries();
    heading.textContent = label('rulesOnSheet', { n: entries.length });
    items.replaceChildren(
      ...entries.map((entry, index) => entryRow(entry, [index, entries.length], list, actions)).reverse(),
    );
    items.hidden = entries.length === 0;
    order.hidden = entries.length < 2;
    empty.hidden = entries.length > 0;
  };
  draw();
  return { section, draw };
}
