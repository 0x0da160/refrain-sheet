// SPDX-License-Identifier: MIT
import type { ApplyHandler, BordersDialogResult, ColorDialogResult } from '../../app/commands';
import { t } from '../../app/i18n';
import {
  BORDER_DASHES,
  BORDER_SIDES,
  BORDER_WIDTHS,
  DEFAULT_BORDER_LINE_STYLE,
  DEFAULT_BORDER_WIDTH,
  isHexColor,
  type BorderDash,
  type BorderLineStyle,
  type BorderSide,
  type BorderWidth,
} from '../../core/workbook/cell/style';
import { el } from '../dom';
import { openFormPopover, popoverPlacement } from '../anchored-popover';
import { buildColorPicker, colorField } from '../color-picker';
import { BORDER_PRESETS, type BorderPreset } from '../../core/workbook/border-presets';
import { formField } from './form-layout';
import { svgNode } from '../svg';
import { iconButton } from '../components/button';

const DEFAULT_COLOR = '#000000';

const BORDER_PRESET_LABEL_KEY: Record<BorderPreset, string> = {
  all: 'dialog.borders.preset.all',
  outside: 'dialog.borders.preset.outside',
  inside: 'dialog.borders.preset.inside',
  top: 'dialog.borders.preset.top',
  bottom: 'dialog.borders.preset.bottom',
  left: 'dialog.borders.preset.left',
  right: 'dialog.borders.preset.right',
  diagonalDown: 'dialog.borders.preset.diagonalDown',
  diagonalUp: 'dialog.borders.preset.diagonalUp',
  none: 'dialog.borders.preset.none',
};

/** The lines of a 2×2 block of cells, as [x1, y1, x2, y2] on a 16px square. */
const PRESET_ICON_LINES = {
  top: [2, 2, 14, 2],
  bottom: [2, 14, 14, 14],
  left: [2, 2, 2, 14],
  right: [14, 2, 14, 14],
  midH: [2, 8, 14, 8],
  midV: [8, 2, 8, 14],
};
/** The lines from corner to corner, which only their own presets have. */
const PRESET_ICON_DIAGONALS = { diagonalDown: [2, 2, 14, 14], diagonalUp: [2, 14, 14, 2] };

const PRESET_ICON_DRAWN: Record<BorderPreset, Array<keyof typeof PRESET_ICON_LINES>> = {
  all: ['top', 'bottom', 'left', 'right', 'midH', 'midV'],
  outside: ['top', 'bottom', 'left', 'right'],
  inside: ['midH', 'midV'],
  top: ['top'],
  bottom: ['bottom'],
  left: ['left'],
  right: ['right'],
  diagonalDown: [],
  diagonalUp: [],
  none: [],
};

/**
 * A preset's icon: a 2×2 block of cells whose every line is shown faint and
 * dotted, with the lines the preset draws solid on top.
 */
function borderPresetIcon(preset: BorderPreset): SVGSVGElement {
  const svg = svgNode('svg', {
    viewBox: '0 0 16 16',
    width: 16,
    height: 16,
    'aria-hidden': 'true',
  }) as SVGSVGElement;
  svg.classList.add('format-borders-preset-icon');
  const drawn = new Set<string>(PRESET_ICON_DRAWN[preset]);
  const addLine = ([x1, y1, x2, y2]: number[], className: string): void => {
    const line = svgNode('line', { x1, y1, x2, y2 });
    line.classList.add(className);
    svg.append(line);
  };
  if (preset === 'diagonalDown' || preset === 'diagonalUp') {
    // One cell, as the line runs through each: the block's middle lines would cross it.
    for (const side of ['top', 'bottom', 'left', 'right'] as const) addLine(PRESET_ICON_LINES[side], 'faint');
    addLine(PRESET_ICON_DIAGONALS[preset], 'drawn');
    return svg;
  }
  for (const [name, line] of Object.entries(PRESET_ICON_LINES)) {
    addLine(line, drawn.has(name) ? 'drawn' : 'faint');
  }
  return svg;
}

/** The line styles the Borders dialog offers, each with the plain one nearest to it. */
const BORDER_LINES: Readonly<Record<BorderLineStyle | BorderDash, BorderLineStyle>> = {
  solid: 'solid',
  dashed: 'dashed',
  dotted: 'dotted',
  double: 'double',
  dashDot: 'dashed',
  dashDotDot: 'dashed',
  slantDashDot: 'dashed',
  hair: 'dotted',
};

const BORDER_WIDTH_LABEL_KEY: Record<BorderWidth, string> = {
  thin: 'dialog.borders.width.thin',
  medium: 'dialog.borders.width.medium',
  thick: 'dialog.borders.width.thick',
};

/**
 * The Text Color, Background Color, Borders and Conditional Formatting dialogs
 * for cell formatting (Format menu).
 */
export class FormatDialogs {
  /**
   * Text Color and Background Color: the shared color picker (see
   * color-picker.ts) in a popover (design system D-53) beside the toolbar
   * button or right-click menu that chose it, or under the active cell when
   * chosen from the menu bar, a shortcut or Search Actions. Picking a color
   * closes it and resolves with the choice; "No color" removes the color.
   * `current` preselects the selection's color.
   */
  private chooseColor(title: string, current: string | null): Promise<ColorDialogResult | null> {
    return openFormPopover<ColorDialogResult>({
      placement: popoverPlacement(),
      title,
      className: 'color-popover',
      build: (body, _buttons, done) => {
        const picker = buildColorPicker({
          current,
          noneLabel: t('colorPicker.none'),
          onPick: (color) => done(color === null ? { action: 'clear' } : { action: 'apply', color }),
        });
        picker.id = 'format-color-picker';
        body.append(picker);
      },
    });
  }

  chooseTextColor(current: string | null): Promise<ColorDialogResult | null> {
    return this.chooseColor(t('dialog.color.title.text'), current);
  }

  chooseBackgroundColor(current: string | null): Promise<ColorDialogResult | null> {
    return this.chooseColor(t('dialog.color.title.background'), current);
  }

  /**
   * Borders: a row of presets (all lines, outline, inside lines, one edge,
   * none) drawn across the selection as soon as one is pressed, with the
   * line's color, style and width chosen first. `current`/`currentLineStyle`/
   * `currentWidth` preselect the line from the selection's existing borders.
   * Opens as a popover (design system D-53), like the colors, and stays open
   * so presets combine (outline, then inside lines).
   */
  chooseBorders(
    current: Partial<Record<BorderSide, string>>,
    currentLineStyle: BorderLineStyle | BorderDash | null,
    currentWidth: BorderWidth | null,
    onApply?: ApplyHandler<BordersDialogResult>,
  ): Promise<BordersDialogResult | null> {
    const initialColor = BORDER_SIDES.map((side) => current[side]).find((c): c is string => c !== undefined);
    const build = (container: HTMLElement, apply: (result: BordersDialogResult) => void): void => {
      const colorInput = colorField(
        'format-borders-color',
        initialColor ?? DEFAULT_COLOR,
        t('dialog.borders.color'),
      );
      const lineStyleSelect = el('select', {
        attrs: { id: 'format-borders-line-style' },
      }) as HTMLSelectElement;
      for (const lineStyle of Object.keys(BORDER_LINES)) {
        const option = el('option', {
          text: t(`dialog.borders.lineStyle.${lineStyle}`),
          attrs: { value: lineStyle },
        }) as HTMLOptionElement;
        option.selected = lineStyle === (currentLineStyle ?? DEFAULT_BORDER_LINE_STYLE);
        lineStyleSelect.append(option);
      }
      const widthSelect = el('select', { attrs: { id: 'format-borders-width' } }) as HTMLSelectElement;
      for (const width of BORDER_WIDTHS) {
        const option = el('option', {
          text: t(BORDER_WIDTH_LABEL_KEY[width]),
          attrs: { value: width },
        }) as HTMLOptionElement;
        option.selected = width === (currentWidth ?? DEFAULT_BORDER_WIDTH);
        widthSelect.append(option);
      }
      const presets = el(
        'div',
        {
          className: 'format-borders-presets',
          attrs: { role: 'group', 'aria-label': t('dialog.borders.presets') },
        },
        BORDER_PRESETS.map((preset) => {
          const label = t(BORDER_PRESET_LABEL_KEY[preset]);
          const button = iconButton({
            label,
            icon: borderPresetIcon(preset),
            attrs: { id: `format-borders-preset-${preset}` },
          });
          button.addEventListener('click', () => {
            const line = lineStyleSelect.value as BorderLineStyle | BorderDash;
            const dash = BORDER_DASHES.find((name) => name === line);
            apply({
              action: 'preset',
              preset,
              color: isHexColor(colorInput.value) ? colorInput.value.toLowerCase() : DEFAULT_COLOR,
              lineStyle: BORDER_LINES[line],
              width: widthSelect.value as BorderWidth,
              ...(dash ? { dash } : {}),
            });
          });
          return button;
        }),
      );
      container.append(
        presets,
        el('div', { className: 'format-borders-line' }, [
          formField(t('dialog.borders.color'), colorInput),
          formField(t('dialog.borders.style'), lineStyleSelect),
          formField(t('dialog.borders.width'), widthSelect),
        ]),
        el('p', { className: 'dialog-note', text: t('dialog.borders.note') }),
      );
    };
    return openFormPopover<BordersDialogResult>({
      placement: popoverPlacement(),
      title: t('dialog.borders.title'),
      className: 'borders-popover',
      build: (body, _buttons, done) => {
        // With an in-place handler each preset is drawn at once and the
        // popover stays open, so presets combine (outline, then inside lines).
        build(body, (result) => (onApply ? void onApply(result) : done(result)));
      },
    });
  }
}
