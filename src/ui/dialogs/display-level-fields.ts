// SPDX-License-Identifier: MIT
/**
 * The pickers for one level of File > Settings…'s layered display settings
 * (this browser, the RSF file, or its sheet; `settings-display.ts` puts them
 * together): zoom, wrap, font, and the grid look. Each picker's first option
 * is "not chosen here", and reads as the value that then applies and where
 * it comes from ("100% (default)"): for this browser, the default (or, for
 * zoom and wrap, the value last used); for the file, this browser's; for the
 * sheet, the file's or this browser's. Only a picker with a value of its own
 * is outlined, so what was changed stands out (design system D-65).
 */
import { t } from '../../app/i18n';
import { getSheetZoom, getWrapCells, SHEET_ZOOM_LEVELS, type DisplayLevelSettings } from '../../app/settings';
import { DEFAULT_SHEET_FONT, isSheetFontId } from '../../app/sheet-font';
import {
  BAND_LEVELS,
  DEFAULT_GRID_LOOK,
  isBandLevel,
  type GridLook,
  type GridLookLayer,
} from '../../core/grid-look';
import { offeredSheetFonts, sheetFontName } from '../device-fonts';
import { el } from '../dom';
import { formField } from './form-layout';

/** Option values and labels of each grid-look picker; `''` (not chosen here) comes first. */
const LOOK_OPTIONS: Array<{
  key: keyof GridLook;
  labelKey: string;
  options: Array<[string, string]>;
}> = [
  {
    key: 'bands',
    labelKey: 'dialog.settings.bands',
    options: [
      ['on', 'dialog.settings.show'],
      ['off', 'dialog.settings.hide'],
    ],
  },
  {
    key: 'bandLevel',
    labelKey: 'dialog.settings.bandLevel',
    options: BAND_LEVELS.map((level) => [String(level), `dialog.settings.bandLevel.${level}`]),
  },
  {
    key: 'gridlines',
    labelKey: 'dialog.settings.gridlines',
    options: [
      ['on', 'dialog.settings.show'],
      ['off', 'dialog.settings.hide'],
    ],
  },
  {
    key: 'rowHighlight',
    labelKey: 'dialog.settings.rowHighlight',
    options: [
      ['on', 'dialog.settings.highlightOn'],
      ['off', 'dialog.settings.highlightOff'],
    ],
  },
  {
    key: 'colHighlight',
    labelKey: 'dialog.settings.colHighlight',
    options: [
      ['on', 'dialog.settings.highlightOn'],
      ['off', 'dialog.settings.highlightOff'],
    ],
  },
];

/** The pickers of one level, keyed `zoom`, `wrap`, `font`, or a grid-look key. */
export interface LevelFields {
  rows: HTMLElement[];
  selects: Map<string, HTMLSelectElement>;
  read: () => DisplayLevelSettings;
}

const onOff = (value: boolean | undefined): string => (value === undefined ? '' : value ? 'on' : 'off');

/** A picker's options: value and text, or a named group of them. */
type PickerOption = [string, string] | { group: string; options: Array<[string, string]> };

function picker(
  id: string,
  label: string,
  options: PickerOption[],
  value: string,
): { row: HTMLElement; select: HTMLSelectElement } {
  const select = el('select', { attrs: { id } }) as HTMLSelectElement;
  select.append(el('option', { attrs: { value: '' } }));
  const option = ([optionValue, text]: [string, string]): HTMLElement =>
    el('option', { text, attrs: { value: optionValue } });
  for (const entry of options) {
    select.append(
      Array.isArray(entry)
        ? option(entry)
        : el('optgroup', { attrs: { label: entry.group } }, entry.options.map(option)),
    );
  }
  select.value = value;
  return { row: formField(label, select), select };
}

/** Build one level's pickers. Call {@link labelUnset} afterwards to name what "not chosen here" gives. */
export function displayLevelFields(idPrefix: string, current: DisplayLevelSettings): LevelFields {
  const levels: number[] = [...SHEET_ZOOM_LEVELS];
  if (current.zoom !== undefined && !levels.includes(current.zoom)) {
    levels.push(current.zoom);
    levels.sort((a, b) => a - b);
  }
  const specs: Array<[string, string, PickerOption[], string]> = [
    [
      'zoom',
      t('dialog.settings.zoom'),
      levels.map((level) => [String(level), `${level}%`]),
      current.zoom === undefined ? '' : String(current.zoom),
    ],
    [
      'wrap',
      t('dialog.settings.wrap'),
      [
        ['on', t('dialog.settings.wrapOn')],
        ['off', t('dialog.settings.wrapOff')],
      ],
      onOff(current.wrap),
    ],
    [
      'font',
      t('dialog.settings.font'),
      offeredSheetFonts([current.font]).map(({ labelKey, fonts }) => ({
        group: t(labelKey),
        options: fonts.map((font): [string, string] => [font, sheetFontName(font)]),
      })),
      current.font ?? '',
    ],
    ...LOOK_OPTIONS.map(({ key, labelKey, options }): [string, string, PickerOption[], string] => {
      const value = current.look[key];
      return [
        key,
        t(labelKey),
        options.map(([optionValue, textKey]): [string, string] => [optionValue, t(textKey)]),
        typeof value === 'boolean' ? onOff(value) : value === undefined ? '' : String(value),
      ];
    }),
  ];
  const rows: HTMLElement[] = [];
  const selects = new Map<string, HTMLSelectElement>();
  for (const [key, label, options, value] of specs) {
    const { row, select } = picker(`${idPrefix}-${key}`, label, options, value);
    rows.push(row);
    selects.set(key, select);
  }
  const value = (key: string): string => selects.get(key)!.value;
  return {
    rows,
    selects,
    read: () => {
      const look: GridLookLayer = {};
      for (const { key } of LOOK_OPTIONS) {
        if (value(key) === '') continue;
        if (key === 'bandLevel') {
          const level = Number(value(key));
          if (isBandLevel(level)) look.bandLevel = level;
        } else {
          look[key] = value(key) === 'on';
        }
      }
      const font = value('font');
      return {
        zoom: value('zoom') === '' ? undefined : Number(value('zoom')),
        wrap: value('wrap') === '' ? undefined : value('wrap') === 'on',
        font: isSheetFontId(font) ? font : undefined,
        look,
      };
    },
  };
}

/** What applies in this browser when its own level specifies nothing, as an option value. */
export function browserFallback(key: string): string {
  if (key === 'zoom') return String(getSheetZoom());
  if (key === 'wrap') return onOff(getWrapCells());
  if (key === 'font') return DEFAULT_SHEET_FONT;
  const value = DEFAULT_GRID_LOOK[key as keyof GridLook];
  return typeof value === 'boolean' ? onOff(value) : String(value);
}

/**
 * The text an option value shows in `select`. Another level may use a value
 * this one does not list: a zoom that is not a preset, or a font this device lacks.
 */
export function optionText(select: HTMLSelectElement, value: string): string {
  const option = [...select.options].find((o) => o.value === value && value !== '');
  return option?.textContent ?? (isSheetFontId(value) ? sheetFontName(value) : `${value}%`);
}

/**
 * Label each picker's "not chosen here" option with the value that then
 * applies: `inherited(key)` gives it as an option value, and `templateKey(key)`
 * the message that wraps it (`{value}`). A picker on that option is marked
 * (`data-unset`), so it shows as a value rather than as a choice made.
 */
export function labelUnset(
  fields: LevelFields,
  inherited: (key: string) => string,
  templateKey: (key: string) => string,
): void {
  for (const [key, select] of fields.selects) {
    select.options[0].textContent = t(templateKey(key), { value: optionText(select, inherited(key)) });
    select.toggleAttribute('data-unset', select.value === '');
  }
}
