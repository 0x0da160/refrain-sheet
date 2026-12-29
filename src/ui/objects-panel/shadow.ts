// SPDX-License-Identifier: MIT
/** The shadow of a selected shape or picture: which way it falls, its color, and how soft and how far it is. */
import { t } from '../../app/i18n';
import {
  MAX_SHADOW_BLUR,
  MAX_SHADOW_DISTANCE,
  type ObjectShadow,
} from '../../core/workbook/sheet/object-shadow';
import { formField } from '../dialogs/form-layout';
import { el } from '../dom';
import { colorOf, numberOf, type ObjectPanelContext, type Option, selectOf, withValue } from './fields';

/** The ways a shadow falls that have a name, in degrees clockwise from the right. */
const WAYS = [45, 90, 135, 180, 225, 270, 315, 0] as const;
/** The shadow an object gets that had none. */
const USUAL: ObjectShadow = { color: '#000000', clear: 60, blur: 6, distance: 4, angle: 45 };

export function shadowFields(ctx: ObjectPanelContext): HTMLElement[] {
  const { o, disabled, apply } = ctx;
  const { shadow } = o;
  const put = (change: Partial<ObjectShadow>): void =>
    apply({ ...o, shadow: { ...(shadow ?? USUAL), ...change } });
  // A shadow that does not fall to a side is around the object.
  const way = !shadow ? 'none' : shadow.distance === 0 ? 'around' : String(shadow.angle);
  const ways: Option[] = [
    ['none', t('panel.objects.shadow.none')],
    ...WAYS.map((angle): Option => [String(angle), t(`panel.objects.shadow.way.${angle}`)]),
    ['around', t('panel.objects.shadow.around')],
  ];
  if (!ways.some(([value]) => value === way)) {
    ways.push([way, t('panel.objects.shadow.angle', { n: way })]);
  }
  const choice = selectOf(ctx, 'shadow', ways, way, (value) => {
    if (value === 'none') apply(withValue(o, 'shadow', undefined));
    else if (value === 'around') put({ distance: 0 });
    else put({ angle: Number(value), distance: shadow?.distance || USUAL.distance });
  });
  const number = (key: 'blur' | 'distance' | 'clear', most: number): HTMLElement => {
    const box = numberOf(ctx, `shadow:${key}`, shadow![key], (value) =>
      put({ [key]: Math.max(0, Math.min(most, value)) }),
    );
    box.min = '0';
    box.max = String(most);
    return formField(t(`panel.objects.shadow.${key}`), box);
  };
  const colorLabel = t('panel.objects.shadow.color');
  return [
    formField(t('panel.objects.shadow'), choice),
    ...(shadow
      ? [
          el('div', { className: 'form-grid form-grid-pair' }, [
            formField(
              colorLabel,
              colorOf('shadow:color', shadow.color, disabled, colorLabel, (color) => put({ color })),
            ),
            number('clear', 100),
            number('blur', MAX_SHADOW_BLUR),
            ...(shadow.distance === 0 ? [] : [number('distance', MAX_SHADOW_DISTANCE)]),
          ]),
        ]
      : []),
  ];
}
