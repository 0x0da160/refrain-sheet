// SPDX-License-Identifier: MIT
/**
 * The list of the sheet's conditional-formatting rules at the foot of the
 * Conditional Formatting panel: each rule's range, what it looks for, a
 * swatch of what it paints, and a button that removes it. It follows the
 * sheet while the panel is open. Text only, never HTML.
 */
import { Trash2 } from 'lucide';
import { t } from '../../app/i18n';
import type { ConditionalFormatRuleEntry, ConditionalFormatRuleList } from '../../app/ports/ui-port';
import type { ConditionalFormatRule } from '../../core/workbook/conditional-format';
import { el } from '../dom';
import { formSection } from './form-layout';
import { iconButton } from '../components/button';
import { emptyState } from '../components/empty-state';

/** What a rule looks for, in words: "Greater than 1000", "Duplicate values". */
export function describeRule(rule: ConditionalFormatRule): string {
  switch (rule.kind) {
    case 'cellValue':
      return t(`dialog.conditionalFormat.summary.${rule.operator}`, {
        value: rule.value1,
        value1: rule.value1,
        value2: rule.value2 ?? '',
      });
    case 'duplicate':
      return t('dialog.conditionalFormat.kindDuplicate');
    case 'colorScale':
      return t('dialog.conditionalFormat.kindColorScale');
  }
}

/** A small sample of what the rule paints: its colors, or the scale's two ends. */
function swatch(rule: ConditionalFormatRule): HTMLElement {
  const sample = el('span', { className: 'cf-rule-swatch', text: 'Aa', attrs: { 'aria-hidden': 'true' } });
  if (rule.kind === 'colorScale') {
    sample.textContent = '';
    sample.style.backgroundImage = `linear-gradient(to right, ${rule.minColor}, ${rule.maxColor})`;
  } else {
    sample.style.backgroundColor = rule.style.backgroundColor ?? '';
    sample.style.color = rule.style.textColor ?? '';
  }
  return sample;
}

function entryRow(
  entry: ConditionalFormatRuleEntry,
  index: number,
  list: ConditionalFormatRuleList,
): HTMLElement {
  const remove = iconButton({
    label: t('dialog.conditionalFormat.removeRule', { range: entry.rangeLabel }),
    icon: Trash2,
    small: true,
  });
  remove.addEventListener('click', () => list.remove(index));
  const range = el('span', { className: 'choice-name', text: entry.rangeLabel });
  const text = el('span', { className: 'choice-text cf-rule-text' }, [
    range,
    el('span', { className: 'choice-note', text: describeRule(entry.rule) }),
  ]);
  if (entry.current) {
    text.append(
      el('span', { className: 'badge badge-success', text: t('dialog.conditionalFormat.thisRange') }),
    );
  }
  return el('li', { className: entry.current ? 'choice cf-rule current' : 'choice cf-rule' }, [
    swatch(entry.rule),
    text,
    remove,
  ]);
}

/**
 * The rule list's section. It redraws whenever the rules may have changed;
 * call the returned `dispose` when the panel closes.
 */
export function ruleListSection(list: ConditionalFormatRuleList): {
  section: HTMLElement;
  dispose: () => void;
} {
  const items = el('ul', { className: 'choice-list' });
  const empty = emptyState(t('dialog.conditionalFormat.noRules'));
  const heading = el('h3', { className: 'form-section-title' });
  const section = formSection(null, [heading, items, empty]);
  section.classList.add('cf-rules');
  const draw = (): void => {
    const entries = list.entries();
    heading.textContent = t('dialog.conditionalFormat.rulesOnSheet', { n: entries.length });
    items.replaceChildren(...entries.map((entry, index) => entryRow(entry, index, list)));
    items.hidden = entries.length === 0;
    empty.hidden = entries.length > 0;
  };
  draw();
  return { section, dispose: list.onChange(draw) };
}
