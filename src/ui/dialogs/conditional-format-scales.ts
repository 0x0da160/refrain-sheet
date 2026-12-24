// SPDX-License-Identifier: MIT
/**
 * The fields of the Conditional Formatting panel (`./conditional-format.ts`)
 * for the rules that show every number by its size: color scales, data bars
 * and icon sets. What a rule from a file has beyond them stays as it is.
 */
import { t } from '../../app/i18n';
import { isFormula } from '../../core/formula';
import { ICON_SET_NAMES, type IconSetName } from '../../core/workbook/conditional/icons';
import { operandValue } from '../../core/workbook/conditional/operand';
import {
  type ColorScaleRule,
  type DataBarRule,
  type IconChoice,
  iconCount,
  type IconLimit,
  type IconSetRule,
  type Limit,
  type LimitType,
  type ScaleStop,
} from '../../core/workbook/conditional/rule';
import { colorField } from '../color-picker';
import {
  CF_DEFAULT_BAR_COLOR,
  CF_DEFAULT_NEGATIVE_BAR_COLOR,
  CF_DEFAULT_SCALE_MAX_COLOR,
  CF_DEFAULT_SCALE_MID_COLOR,
  CF_DEFAULT_SCALE_MIN_COLOR,
} from '../document-colors';
import { el } from '../dom';
import { iconPicture } from '../cell/layers';
import { checkBox, choiceOf, colorRow, type RuleFields, textInput } from './conditional-format-fields';
import { formCheck, formField, formGrid, formSection } from './form-layout';

const label = (key: string, params?: Record<string, string | number>): string =>
  t(`dialog.conditionalFormat.${key}`, params);

/** Whether a limit of this type is followed by a value. */
const needsValue = (type: LimitType): boolean => type !== 'min' && type !== 'max' && type !== 'auto';

/** The fields of a limit: what it goes by, and its value where it needs one. */
function limitFields(
  id: string,
  types: readonly LimitType[],
  names: { type: string; value: string },
): { type: HTMLSelectElement; value: HTMLInputElement; show(limit: Limit): void; read(): Limit | null } {
  const type = choiceOf(`${id}-type`, types, (own) => label(`limit.${own}`), { 'aria-label': names.type });
  const value = textInput(`${id}-value`, { 'aria-label': names.value });
  const chosen = (): LimitType => type.value as LimitType;
  const refresh = (): void => {
    value.disabled = !needsValue(chosen());
    if (value.disabled) value.value = '';
  };
  type.addEventListener('change', refresh);
  return {
    type,
    value,
    show(limit) {
      type.value = limit.type;
      value.value = limit.value ?? '';
      refresh();
    },
    read() {
      const typed = value.value.trim();
      if (!needsValue(chosen())) {
        return { type: chosen() };
      }
      if (chosen() === 'formula') {
        const formula = typed.startsWith('=') ? typed : `=${typed}`;
        return isFormula(formula) && formula.length > 1 ? { type: 'formula', value: formula } : null;
      }
      return typed !== '' && (isFormula(typed) || operandValue(typed).type === 'number')
        ? { type: chosen(), value: typed }
        : null;
    },
  };
}

const OWN_LIMITS = ['number', 'percent', 'percentile', 'formula'] as const;

function scaleFields(): RuleFields {
  const ends = [
    { key: 'min', types: ['min', ...OWN_LIMITS], color: CF_DEFAULT_SCALE_MIN_COLOR },
    { key: 'mid', types: OWN_LIMITS, color: CF_DEFAULT_SCALE_MID_COLOR },
    { key: 'max', types: ['max', ...OWN_LIMITS], color: CF_DEFAULT_SCALE_MAX_COLOR },
  ] as const;
  const middle = checkBox('cf-mid-enable');
  const stops = ends.map(({ key, types, color }) => {
    const name = label(`scale.${key}`);
    const limit = limitFields(`cf-${key}`, types, { type: name, value: label('valueOf', { name }) });
    const swatch = colorField(`cf-${key}-color`, color, label(`${key}Color`));
    const section = el('div', { className: 'form-stack' }, [
      el('div', { className: 'form-inline form-inline-spread' }, [
        key === 'mid' ? formCheck(middle, name) : el('span', { className: 'form-field-label', text: name }),
        swatch,
      ]),
      formGrid([limit.type, limit.value]),
    ]);
    return { limit, swatch, section, usual: color };
  });
  const fields = stops[1].section.lastElementChild as HTMLElement;
  const refresh = (): void => {
    fields.hidden = !middle.checked;
    stops[1].swatch.hidden = !middle.checked;
  };
  middle.addEventListener('change', refresh);
  return {
    kind: 'colorScale',
    section: formSection(
      null,
      stops.map(({ section }) => section),
    ),
    show(rule) {
      const own = rule?.kind === 'colorScale' ? rule.stops : [];
      const middleOne: Limit = { type: 'percentile', value: '50' };
      const shown: ReadonlyArray<Partial<ScaleStop> & Limit> = [
        own[0] ?? { type: 'min' },
        own.length === 3 ? own[1] : middleOne,
        own[own.length - 1] ?? { type: 'max' },
      ];
      middle.checked = own.length === 3;
      stops.forEach(({ limit, swatch, usual }, i) => {
        limit.show(shown[i]);
        swatch.value = shown[i].color ?? usual;
      });
      refresh();
    },
    read(): ColorScaleRule | null {
      const read = stops
        .filter((_, i) => i !== 1 || middle.checked)
        .map(({ limit, swatch }) => {
          const own = limit.read();
          return own && { ...own, color: swatch.value.toLowerCase() };
        });
      return read.every((stop) => stop !== null) ? { kind: 'colorScale', stops: read } : null;
    },
  };
}

/** `rule` without the settings that are not there. */
const withoutBlanks = <R extends object>(rule: R): R =>
  Object.fromEntries(Object.entries(rule).filter(([, value]) => value !== undefined)) as R;

/** What a new data bar is like. */
const NEW_BAR: DataBarRule = {
  kind: 'dataBar',
  min: { type: 'auto' },
  max: { type: 'auto' },
  color: CF_DEFAULT_BAR_COLOR,
  gradient: true,
  negativeColor: CF_DEFAULT_NEGATIVE_BAR_COLOR,
};

function barFields(): RuleFields {
  let shown = NEW_BAR;
  const color = colorField('cf-bar-color', NEW_BAR.color, label('bar.color'));
  const negative = colorRow('cf-bar-negative', label('bar.negativeColor'));
  const border = colorRow('cf-bar-border', label('bar.border'));
  const gradient = checkBox('cf-bar-gradient');
  const barOnly = checkBox('cf-bar-only');
  const ends = (['min', 'max'] as const).map((key) => {
    const name = label(`bar.${key}`);
    const types = ['auto', key, ...OWN_LIMITS] as const;
    const limit = limitFields(`cf-bar-${key}`, types, { type: name, value: label('valueOf', { name }) });
    const field = formField(name, limit.type);
    field.append(limit.value);
    return { limit, field };
  });
  return {
    kind: 'dataBar',
    section: formSection(null, [
      el('div', { className: 'form-stack' }, [
        el('div', { className: 'form-inline form-inline-spread' }, [
          el('span', { className: 'form-field-label', text: label('bar.color') }),
          color,
        ]),
        negative.row,
        border.row,
        formCheck(gradient, label('bar.gradient')),
        formCheck(barOnly, label('bar.only')),
      ]),
      formGrid(ends.map(({ field }) => field)),
    ]),
    show(rule) {
      shown = rule?.kind === 'dataBar' ? rule : NEW_BAR;
      color.value = shown.color;
      negative.box.checked = shown.negativeColor !== undefined;
      negative.color.value = shown.negativeColor ?? CF_DEFAULT_NEGATIVE_BAR_COLOR;
      border.box.checked = shown.border !== undefined;
      border.color.value = shown.border ?? shown.color;
      gradient.checked = shown.gradient === true;
      barOnly.checked = shown.barOnly === true;
      ends[0].limit.show(shown.min);
      ends[1].limit.show(shown.max);
    },
    read(): DataBarRule | null {
      const [min, max] = ends.map(({ limit }) => limit.read());
      if (!min || !max) {
        return null;
      }
      const chosen = ({ box, color: own }: typeof border): string | undefined =>
        box.checked ? own.value.toLowerCase() : undefined;
      return withoutBlanks({
        ...shown,
        min,
        max,
        color: color.value.toLowerCase(),
        gradient: gradient.checked || undefined,
        border: chosen(border),
        negativeBorder: border.box.checked ? shown.negativeBorder : undefined,
        negativeColor: chosen(negative),
        barOnly: barOnly.checked || undefined,
      } as DataBarRule);
    },
  };
}

/** Where the icons of a new set begin: the numbers' span in as many equal parts. */
const evenLimits = (count: number): IconLimit[] =>
  Array.from({ length: count - 1 }, (_, i) => ({
    type: 'percent',
    value: String(Math.round(((i + 1) * 100) / count)),
  }));

/** The icon beside the numbers from limit `at` on; 0 is the one for the lowest. */
const iconAt = ({ set, icons, reverse }: IconSetRule, at: number): IconChoice | null => {
  const index = reverse ? iconCount(set) - 1 - at : at;
  return icons ? icons[index] : { set, index };
};

function iconFields(): RuleFields {
  const usual = (set: IconSetName): IconSetRule => ({
    kind: 'iconSet',
    set,
    limits: evenLimits(iconCount(set)),
  });
  let shown = usual('3TrafficLights1');
  const set = choiceOf('cf-icon-set', ICON_SET_NAMES, (own) => label(`icons.${own}`));
  const reverse = checkBox('cf-icon-reverse');
  const iconOnly = checkBox('cf-icon-only');
  const list = el('div', { className: 'form-stack' });
  type Row = { limit: ReturnType<typeof limitFields>; above: HTMLSelectElement };
  /** The limits from the lowest on; the list has the highest at the top. */
  let rows: Row[] = [];
  const picture = (at: number): Node => {
    const icon = iconAt({ ...shown, reverse: reverse.checked ? true : undefined }, at);
    return el('span', { className: 'cf-icon-picture' }, icon ? [iconPicture(icon)] : []);
  };
  const draw = (): void => {
    rows = shown.limits.map((own, i) => {
      const n = shown.limits.length - i;
      const above = choiceOf(`cf-icon-${n}-above`, ['from', 'above'] as const, (way) =>
        way === 'from' ? '≥' : '>',
      );
      above.setAttribute('aria-label', label('iconComparison', { n }));
      above.value = own.above ? 'above' : 'from';
      const limit = limitFields(`cf-icon-${n}`, OWN_LIMITS, {
        type: label('iconLimitType', { n }),
        value: label('iconLimitValue', { n }),
      });
      limit.show(own);
      return { limit, above };
    });
    list.replaceChildren(
      ...rows
        .map(({ limit, above }, i) =>
          el('div', { className: 'cf-icon-row' }, [picture(i + 1), above, limit.value, limit.type]),
        )
        .reverse(),
      el('div', { className: 'cf-icon-row' }, [picture(0), el('span', { text: label('iconRest') })]),
    );
  };
  const readLimits = (): IconLimit[] | null => {
    const read = rows.map(({ limit, above }): IconLimit | null => {
      const own = limit.read();
      return own && (above.value === 'above' ? { ...own, above: true } : own);
    });
    return read.every((limit) => limit !== null) ? read : null;
  };
  /** Draw the icons again; limits typed so far stay. */
  const redraw = (): void => {
    shown = { ...shown, limits: readLimits() ?? shown.limits };
    draw();
  };
  set.addEventListener('change', () => {
    const name = set.value as IconSetName;
    // As many icons as before keep their limits.
    const limits = iconCount(name) === iconCount(shown.set) ? readLimits() : null;
    shown = { ...usual(name), ...(limits ? { limits } : {}) };
    draw();
  });
  reverse.addEventListener('change', redraw);
  return {
    kind: 'iconSet',
    section: formSection(null, [
      formField(label('iconSet'), set),
      list,
      formCheck(reverse, label('iconReverse')),
      formCheck(iconOnly, label('iconOnly')),
    ]),
    show(rule) {
      shown = rule?.kind === 'iconSet' ? rule : usual('3TrafficLights1');
      set.value = shown.set;
      reverse.checked = shown.reverse === true;
      iconOnly.checked = shown.iconOnly === true;
      draw();
    },
    read(): IconSetRule | null {
      const limits = readLimits();
      return (
        limits && {
          kind: 'iconSet',
          set: shown.set,
          limits,
          ...(reverse.checked ? { reverse: true as const } : {}),
          ...(iconOnly.checked ? { iconOnly: true as const } : {}),
          ...(shown.icons ? { icons: shown.icons } : {}),
        }
      );
    },
  };
}

/** The fields of the kinds that show every number by its size. */
export const scaleKinds = (): RuleFields[] => [scaleFields(), barFields(), iconFields()];
