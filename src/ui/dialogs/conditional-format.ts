// SPDX-License-Identifier: MIT
/**
 * The Conditional Formatting panel: a form for one rule, the one that covers
 * the selected range or any other picked from the list of the sheet's rules
 * below it. Apply waits until the fields make a rule, with a line that says
 * so once something was changed.
 */
import { Sparkles } from 'lucide';
import type {
  ApplyHandler,
  ConditionalFormatDialogInput,
  ConditionalFormatDialogResult,
  ConditionalFormatRuleEntry,
} from '../../app/commands';
import { t } from '../../app/i18n';
import { type ConditionalFormatRule, isStyled } from '../../core/workbook/conditional/rule';
import { isEmptyStyle } from '../../core/workbook/conditional/style';
import { textButton } from '../components/button';
import { el } from '../dom';
import { styledFields, styleFields } from './conditional-format-fields';
import { ruleListSection } from './conditional-format-rules';
import { scaleKinds } from './conditional-format-scales';
import { checkBox, choiceOf, formCheck, formField, formSection } from './form-layout';
import { dialogButton, submitOnEnter } from './shared';
import { openSidePanel } from './side-panel';

const KIND_LABELS: Record<ConditionalFormatRule['kind'], string> = {
  compare: 'kindCellValue',
  text: 'kindText',
  period: 'kindPeriod',
  content: 'kindContent',
  repeat: 'kindRepeat',
  rank: 'kindRank',
  average: 'kindAverage',
  formula: 'kindFormula',
  colorScale: 'kindColorScale',
  dataBar: 'kindDataBar',
  iconSet: 'kindIconSet',
};

interface RuleForm {
  node: HTMLElement;
  /** The first field. */
  kind: HTMLElement;
  show(rule: ConditionalFormatRule | null, stop: boolean): void;
  /** The rule as the fields say, or null while something is missing. */
  read(): { rule: ConditionalFormatRule; stop: boolean } | null;
}

/** The fields of a rule of any kind; the ones of the kind chosen show. */
function ruleForm(): RuleForm {
  const styled = styledFields();
  const kinds = [...styled, ...scaleKinds()];
  const kind = choiceOf(
    'cf-kind',
    kinds.map((own) => own.kind),
    (own) => t(`dialog.conditionalFormat.${KIND_LABELS[own]}`),
    { 'data-autofocus': 'true' },
  );
  const look = styleFields();
  const stop = checkBox('cf-stop');
  const stopRow = formCheck(stop, t('dialog.conditionalFormat.stop'));
  look.section.append(stopRow);
  const refresh = (): void => {
    for (const own of kinds) own.section.hidden = own.kind !== kind.value;
    look.section.hidden = !styled.some((own) => own.kind === kind.value);
  };
  kind.addEventListener('change', refresh);
  return {
    node: el('div', { className: 'form-layout' }, [
      formSection(null, [formField(t('dialog.conditionalFormat.kind'), kind)]),
      ...kinds.map((own) => own.section),
      look.section,
    ]),
    kind,
    show(rule, stops) {
      kind.value = rule?.kind ?? 'compare';
      for (const own of kinds) own.show(own.kind === rule?.kind ? rule : null);
      look.show(rule && isStyled(rule) ? rule.style : null);
      stop.checked = stops;
      refresh();
    },
    read() {
      const rule = kinds.find((own) => own.kind === kind.value)?.read(look.read()) ?? null;
      if (!rule || !isStyled(rule)) {
        return rule && { rule, stop: false };
      }
      // A rule with no look of its own can still keep others from counting.
      return isEmptyStyle(rule.style) && !stop.checked ? null : { rule, stop: stop.checked };
    },
  };
}

/** The rule of the list the form is for. */
interface Target {
  index: number;
  entry: ConditionalFormatRuleEntry;
}

export function chooseConditionalFormat(
  input: ConditionalFormatDialogInput,
  onApply?: ApplyHandler<ConditionalFormatDialogResult>,
): Promise<ConditionalFormatDialogResult | null> {
  let dispose = (): void => {};
  const closed = openSidePanel<ConditionalFormatDialogResult | null>(
    { title: t('dialog.conditionalFormat.title'), icon: Sparkles, fallback: null, onApply },
    (body, buttons, apply) => {
      const entries = (): ConditionalFormatRuleEntry[] => input.rules?.entries() ?? [];
      const form = ruleForm();
      const lead = el('p', { className: 'form-lead' });
      const another = textButton({
        label: t('dialog.conditionalFormat.newRule'),
        small: true,
        onClick: () => aim(null),
      });
      const error = el('p', { className: 'dialog-error', attrs: { role: 'status', 'aria-live': 'polite' } });
      let target: Target | null = null;
      /** The rule applied last, to find it in the list. */
      let applied: ConditionalFormatRule | null = null;
      // What is missing is said only once something was changed: a panel
      // that just opened is not wrong yet, and Apply already waits for a
      // complete rule.
      let touched = false;

      const submit = (): void => {
        const read = form.read();
        if (!read) {
          return;
        }
        applied = read.rule;
        const to = target ? target.index : entries().some((entry) => entry.current) ? 'new' : undefined;
        apply({
          action: 'apply',
          rule: read.rule,
          ...(read.stop ? { stop: true } : {}),
          ...(to === undefined ? {} : { to }),
        });
      };
      const applyButton = dialogButton(t('dialog.conditionalFormat.apply'), true, false, submit);
      const refresh = (): void => {
        const isComplete = form.read() !== null;
        error.textContent = isComplete || !touched ? '' : t('dialog.conditionalFormat.incomplete');
        applyButton.disabled = !isComplete;
      };
      const say = (): void => {
        lead.textContent = target
          ? t('dialog.conditionalFormat.editing', { range: target.entry.rangeLabel })
          : t('dialog.conditionalFormat.range', { range: input.rangeLabel });
        another.hidden = target === null;
      };
      /** Turn the form to a rule of the list, or to a new one for the panel's range. */
      const aim = (next: Target | null): void => {
        target = next;
        touched = false;
        form.show(next?.entry.rule ?? null, next?.entry.stop === true);
        say();
        refresh();
        drawList();
      };
      let drawList = (): void => {};
      /** The rules changed, by this panel or not: find the one the form is for again. */
      const follow = (): void => {
        const now = entries();
        const find = (rule: ConditionalFormatRule | undefined): number =>
          now.findIndex((entry) => entry.rule === rule);
        let index = applied ? find(applied) : -1;
        if (index < 0 && target) {
          index = find(target.entry.rule);
          // Undone or redone, it is another rule at the same place.
          if (index < 0 && now[target.index]?.rangeLabel === target.entry.rangeLabel) index = target.index;
        }
        target = index < 0 ? null : { index, entry: now[index] };
        say();
        drawList();
      };
      const changed = (): void => {
        touched = true;
        refresh();
      };
      form.node.addEventListener('change', changed);
      form.node.addEventListener('input', changed);
      submitOnEnter(form.node, submit);
      body.append(
        el('div', { className: 'form-inline form-inline-spread' }, [lead, another]),
        form.node,
        error,
      );
      buttons.append(
        dialogButton(t('dialog.conditionalFormat.clear'), false, false, () =>
          apply({ action: 'clear', ...(target ? { of: target.index } : {}) }),
        ),
        applyButton,
      );
      if (input.rules) {
        const list = ruleListSection(input.rules, {
          edit(index) {
            aim({ index, entry: entries()[index] });
            // The list is below the form, which may be out of sight then.
            form.kind.focus();
            lead.scrollIntoView?.({ block: 'nearest' });
          },
          isEdited: (index) => target?.index === index,
        });
        drawList = list.draw;
        dispose = input.rules.onChange(follow);
        body.append(list.section);
      }
      const index = entries()
        .map((entry) => entry.current)
        .lastIndexOf(true);
      if (index >= 0) {
        aim({ index, entry: entries()[index] });
      } else {
        form.show(input.existing, input.stop === true);
        say();
        refresh();
      }
    },
  );
  return closed.finally(() => dispose());
}
