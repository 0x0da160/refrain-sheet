// SPDX-License-Identifier: MIT
/** The settings of a selected shape, line or text box: its form, fill, line, shadow and text. */
import { t } from '../../app/i18n';
import { LINE_DASHES } from '../../core/workbook/chart/lines';
import {
  handlesOf,
  isAngle,
  LINE_FORMS,
  type LineForm,
  SHAPE_GROUPS,
  type ShapeForm,
} from '../../core/workbook/shape';
import {
  MAX_TEXT_INSET,
  TEXT_INSETS,
  type TextInsets,
  withObjectText,
  withTextLook,
} from '../../core/workbook/sheet/object-text';
import {
  canMirror,
  isLineKind,
  LINE_HEADS,
  type LineHead,
  MAX_OBJECT_LINE_WIDTH,
  MAX_OBJECT_TEXT_LENGTH,
  OBJECT_TEXT_ALIGNS,
  OBJECT_TEXT_VALIGNS,
  objectDefaults,
  type SheetObject,
  TEXT_DIRECTIONS,
} from '../../core/workbook/sheet/objects';
import { formCheck, formField, formSection } from '../dialogs/form-layout';
import { el } from '../dom';
import { fontFamilySelect, fontSizeSelect } from '../font-choices';
import { colorOf, numberOf, type ObjectPanelContext, type Option, selectOf, withValue } from './fields';
import { shadowFields } from './shadow';

export function shapeSections(ctx: ObjectPanelContext): HTMLElement[] {
  const { kind } = ctx.o;
  const style = formSection(t('panel.objects.style'), [
    ...(isLineKind(kind) ? lineForm(ctx) : kind === 'text' ? [] : shapeForm(ctx)),
    ...lineAndFill(ctx),
  ]);
  return isLineKind(kind) ? [style] : [style, textSection(ctx)];
}

function checkOf(
  ctx: ObjectPanelContext,
  key: 'bold' | 'italic' | 'underline' | 'strike' | 'flipH' | 'flipV',
) {
  const box = el('input', { attrs: { type: 'checkbox', 'data-focus-key': key } });
  box.checked = ctx.o[key] === true;
  box.disabled = ctx.disabled;
  box.addEventListener('change', () => {
    const value = box.checked ? true : undefined;
    ctx.apply(
      key === 'flipH' || key === 'flipV' ? withValue(ctx.o, key, value) : withTextLook(ctx.o, key, value),
    );
  });
  return formCheck(box, t(`panel.objects.${key}`));
}

// ----- Form -----

/** `o` without the settings `keys`. */
function without(o: SheetObject, ...keys: ReadonlyArray<keyof SheetObject>): SheetObject {
  return keys.reduce((next, key) => withValue(next, key, undefined), o);
}

/** `o` without a form of its own, and what only makes sense with one. */
const plain = (o: SheetObject): SheetObject => without(o, 'shape', 'handles', 'outline');

const FREE = 'free';

/** Which figure a shape is, how its handles are set, and whether it is mirrored. */
function shapeForm(ctx: ObjectPanelContext): HTMLElement[] {
  const { o } = ctx;
  if (o.control) {
    return [];
  }
  const own = (kind: 'rect' | 'ellipse'): Option => [kind, t(`object.kind.${kind}`)];
  const groups = SHAPE_GROUPS.map(({ group, forms }) => ({
    label: t(`shape.group.${group}`),
    options: [
      ...(group === 'rectangles' ? [own('rect')] : group === 'figures' ? [own('ellipse')] : []),
      ...forms.map((form): Option => [form, t(`shape.${form}`)]),
    ],
  }));
  const form = selectOf(
    ctx,
    'shape',
    // An outline drawn by hand is offered only while the shape has it: nothing else could bring it back.
    [...(o.outline ? [[FREE, t('panel.objects.shape.free')] as const] : []), ...groups],
    o.outline ? FREE : (o.shape ?? o.kind),
    (value) => {
      if (value === 'rect' || value === 'ellipse') {
        ctx.apply({ ...without(plain(o), 'flipH', 'flipV'), kind: value });
      } else if (value !== FREE) {
        ctx.apply({ ...plain(o), kind: 'rect', shape: value as ShapeForm });
      }
    },
  );
  return [
    formField(t('panel.objects.shape'), form),
    ...handleFields(ctx),
    ...(canMirror(o) ? [checkOf(ctx, 'flipH'), checkOf(ctx, 'flipV')] : []),
  ];
}

/** A number for each handle of the form: a share of the shape in percent, or an angle. */
function handleFields(ctx: ObjectPanelContext): HTMLElement[] {
  const { o } = ctx;
  const { shape } = o;
  if (shape === undefined) {
    return [];
  }
  const values = handlesOf(shape, o.handles);
  const fields = values.map((value, i) => {
    const unit = isAngle(shape, i) ? 60_000 : 1000;
    const box = numberOf(ctx, `handle:${i}`, Math.round((value / unit) * 10) / 10, (next) => {
      const handles = values.map((own, n) => (n === i ? Math.round(next * unit) : own));
      ctx.apply({ ...o, handles });
    });
    return formField(
      t(isAngle(shape, i) ? 'panel.objects.handle.angle' : 'panel.objects.handle', { n: i + 1 }),
      box,
    );
  });
  return fields.length > 0 ? [el('div', { className: 'form-grid form-grid-pair' }, fields)] : [];
}

/** The way a line takes, and what it has at its ends. */
function lineForm(ctx: ObjectPanelContext): HTMLElement[] {
  const { o } = ctx;
  const straight = 'straight';
  const way = selectOf(
    ctx,
    'shape',
    [
      [straight, t('panel.objects.lineShape.straight')],
      ...LINE_FORMS.map((form): Option => [form, t(`shape.${form}`)]),
    ],
    o.shape ?? straight,
    (value) => ctx.apply(value === straight ? plain(o) : { ...plain(o), shape: value as LineForm }),
  );
  const heads: Record<'startHead' | 'endHead', LineHead | 'none'> = {
    startHead: o.startHead ?? 'none',
    endHead: o.kind === 'arrow' ? (o.endHead ?? 'triangle') : 'none',
  };
  const head = (key: 'startHead' | 'endHead'): HTMLElement =>
    formField(
      t(`panel.objects.${key}`),
      selectOf(
        ctx,
        key,
        ['none' as const, ...LINE_HEADS].map((value): Option => [value, t(`panel.objects.head.${value}`)]),
        heads[key],
        (value) => ctx.apply(withHeads(o, { ...heads, [key]: value as LineHead | 'none' })),
      ),
    );
  return [
    formField(t('panel.objects.lineShape'), way),
    ...handleFields(ctx),
    el('div', { className: 'form-grid form-grid-pair' }, [head('startHead'), head('endHead')]),
  ];
}

/** The line `o` with these heads: an arrow, or a line when it has none. */
function withHeads(
  o: SheetObject,
  { startHead, endHead }: Record<'startHead' | 'endHead', LineHead | 'none'>,
): SheetObject {
  const rest = without(o, 'startHead', 'endHead');
  if (startHead === 'none' && endHead === 'none') {
    return { ...rest, kind: 'line' };
  }
  return {
    ...rest,
    kind: 'arrow',
    ...(startHead === 'none' ? {} : { startHead }),
    ...(endHead === 'triangle' ? {} : { endHead }),
  };
}

// ----- Fill and line -----

export function lineAndFill(ctx: ObjectPanelContext): HTMLElement[] {
  const { o } = ctx;
  const d = objectDefaults(o.kind);
  const width = numberOf(ctx, 'strokeWidth', o.strokeWidth ?? d.strokeWidth, (value) => {
    const px = Math.round(value);
    if (px >= 1 && px <= MAX_OBJECT_LINE_WIDTH) ctx.apply({ ...o, strokeWidth: px });
  });
  // Whole pixels only (see `wholePixels`).
  width.min = '1';
  width.max = String(MAX_OBJECT_LINE_WIDTH);
  width.step = '1';
  const dash = selectOf(
    ctx,
    'dash',
    (['solid', ...LINE_DASHES] as const).map((value): Option => [value, t(`panel.objects.dash.${value}`)]),
    o.dash ?? 'solid',
    (value) =>
      ctx.apply(withValue(o, 'dash', value === 'solid' ? undefined : (value as SheetObject['dash']))),
  );
  return [
    ...(isLineKind(o.kind) || o.kind === 'image' ? [] : paint(ctx, 'fill', o.fill ?? d.fill)),
    ...paint(ctx, 'stroke', o.stroke ?? d.stroke),
    el('div', { className: 'form-grid form-grid-pair' }, [
      formField(t('panel.objects.strokeWidth'), width),
      formField(t('panel.objects.dash'), dash),
    ]),
    ...(o.control ? [] : shadowFields(ctx)),
  ];
}

/** A color picker with a "none" box, for the fill or the line. */
function paint(ctx: ObjectPanelContext, key: 'fill' | 'stroke', value: string): HTMLElement[] {
  const none = el('input', { attrs: { type: 'checkbox', 'data-focus-key': `${key}:none` } });
  none.checked = value === 'none';
  none.disabled = ctx.disabled;
  const apply = (next: string): void => {
    // One color takes the place of a gradient or a pattern.
    const base = key === 'fill' ? without(ctx.o, 'fillGradient', 'fillPattern') : ctx.o;
    ctx.apply({ ...base, [key]: next });
  };
  const color = colorOf(
    key,
    value === 'none' ? '#ffffff' : value,
    ctx.disabled || value === 'none',
    t(`panel.objects.${key}`),
    apply,
  );
  none.addEventListener('change', () => apply(none.checked ? 'none' : color.value.toLowerCase()));
  return [formField(t(`panel.objects.${key}`), color), formCheck(none, t(`panel.objects.${key}.none`))];
}

// ----- Text -----

/** The text on a shape or text box. */
function textSection(ctx: ObjectPanelContext): HTMLElement {
  const { o, disabled, apply } = ctx;
  const d = objectDefaults(o.kind);
  const text = el('textarea', {
    attrs: { rows: '3', 'data-focus-key': 'text', maxlength: String(MAX_OBJECT_TEXT_LENGTH) },
  });
  text.value = o.text ?? '';
  text.disabled = disabled;
  text.addEventListener('change', () => apply(withObjectText(o, text.value)));
  const color = colorOf(
    'textColor',
    o.textColor ?? '#000000',
    disabled,
    t('panel.objects.textColor'),
    (value) => apply(withTextLook(o, 'textColor', value)),
  );
  const size = fontSizeSelect(
    o.fontSize ?? null,
    (points) => apply(withTextLook(o, 'fontSize', points ?? undefined)),
    { 'data-focus-key': 'fontSize' },
    undefined,
    true,
  );
  size.disabled = disabled;
  const family = fontFamilySelect(
    o.fontFamily ?? null,
    (name) => apply(withTextLook(o, 'fontFamily', name ?? undefined)),
    { 'data-focus-key': 'fontFamily' },
  );
  family.disabled = disabled;
  const choice = <K extends 'align' | 'valign'>(
    key: K,
    values: readonly NonNullable<SheetObject[K]>[],
    current: string,
  ): HTMLElement =>
    formField(
      t(`panel.objects.${key}`),
      selectOf(
        ctx,
        key,
        values.map((value): Option => [value, t(`panel.objects.${key}.${value}`)]),
        current,
        (value) => apply({ ...o, [key]: value }),
      ),
    );
  const direction = selectOf(
    ctx,
    'textDirection',
    ['across', ...TEXT_DIRECTIONS].map((value): Option => [value, t(`panel.objects.textDirection.${value}`)]),
    o.textDirection ?? 'across',
    (value) =>
      apply(
        withValue(
          o,
          'textDirection',
          value === 'across' ? undefined : (value as SheetObject['textDirection']),
        ),
      ),
  );
  return formSection(t('panel.objects.text'), [
    formField(t('panel.objects.textContent'), text),
    formField(t('panel.objects.fontFamily'), family),
    el('div', { className: 'form-grid form-grid-pair' }, [
      formField(t('panel.objects.textColor'), color),
      formField(t('panel.objects.fontSize'), size),
      choice('align', OBJECT_TEXT_ALIGNS, o.align ?? d.align),
      choice('valign', OBJECT_TEXT_VALIGNS, o.valign ?? d.valign),
    ]),
    formField(t('panel.objects.textDirection'), direction),
    checkOf(ctx, 'bold'),
    checkOf(ctx, 'italic'),
    checkOf(ctx, 'underline'),
    checkOf(ctx, 'strike'),
    ...textRoom(ctx),
  ]);
}

/** Whether long lines are wrapped, and how far the text stays from the edges. */
function textRoom(ctx: ObjectPanelContext): HTMLElement[] {
  const { o, disabled, apply } = ctx;
  const wrap = el('input', { attrs: { type: 'checkbox', 'data-focus-key': 'wrap' } });
  wrap.checked = o.noWrap !== true;
  wrap.disabled = disabled;
  wrap.addEventListener('change', () => apply(withValue(o, 'noWrap', wrap.checked ? undefined : true)));
  const insets = o.textInsets ?? TEXT_INSETS;
  const side = (name: 'left' | 'top' | 'right' | 'bottom', at: number): HTMLElement =>
    formField(
      t(`panel.objects.inset.${name}`),
      numberOf(ctx, `inset:${name}`, insets[at], (value) => {
        const next = Math.max(0, Math.min(MAX_TEXT_INSET, value));
        const all = insets.map((own, i) => (i === at ? next : own)) as TextInsets;
        const isUsual = all.every((own, i) => own === TEXT_INSETS[i]);
        apply(withValue(o, 'textInsets', isUsual ? undefined : all));
      }),
    );
  return [
    formCheck(wrap, t('panel.objects.wrapText')),
    el('p', { className: 'dialog-note', text: t('panel.objects.inset') }),
    el('div', { className: 'form-grid form-grid-pair' }, [
      side('top', 1),
      side('bottom', 3),
      side('left', 0),
      side('right', 2),
    ]),
  ];
}
