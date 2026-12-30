// SPDX-License-Identifier: MIT
/**
 * Edit > Lines > Indentation…, also opened from the status bar: whether a
 * text is indented by tabs or spaces, and how wide, from now on or in the
 * lines it has too. YAML is indented by spaces only.
 */
import type { IndentationChoice, IndentationDialogInput } from '../../app/ports/source-port';
import { t } from '../../app/i18n';
import { getTabWidth } from '../../app/settings';
import { INDENT_WIDTHS } from '../../core/source/indentation';
import { el } from '../dom';
import { checkBox, choiceOf, formCheck, formField, formSection, formSegments } from './form-layout';
import { dialogButton, openDialog } from './shared';

/**
 * Whether the lines can be changed as lines: in Markdown and YAML the columns
 * of a list item's text mean something, whatever the step.
 */
const convertible = (kind: IndentationDialogInput['kind']): boolean => kind === 'text' || kind === 'json';

const note = (key: string): HTMLElement =>
  el('p', { className: 'dialog-note form-field-hint', text: t(key) });

/** Asks how to indent the text, or gives null when cancelled. */
export function chooseIndentation(input: IndentationDialogInput): Promise<IndentationChoice | null> {
  const { current, kind, readOnly } = input;
  return openDialog<IndentationChoice | null>(
    t('indentation.title'),
    null,
    (body, buttons, close) => {
      let { tabs } = current;
      const width = choiceOf('indentation-width', INDENT_WIDTHS.map(String), (value) => value, {
        'data-numbers': 'true',
        'data-autofocus': 'true',
      });
      width.value = String(current.width);
      const widthField = formField(t('indentation.spaceWidth'), width);
      const tabNote = note('indentation.tabWidth.hint');
      const show = (): void => {
        widthField.querySelector('label')!.textContent = t(
          tabs ? 'indentation.tabWidth' : 'indentation.spaceWidth',
        );
        tabNote.hidden = !tabs;
      };
      widthField.append(tabNote);
      show();

      const convert = checkBox('indentation-convert');
      convert.disabled = readOnly;
      const fields = [
        ...(kind === 'yaml'
          ? []
          : [
              el('div', { className: 'form-field' }, [
                el('span', {
                  className: 'form-field-label',
                  text: t('indentation.with'),
                  attrs: { 'aria-hidden': 'true' },
                }),
                formSegments(
                  t('indentation.with'),
                  'indentation-with',
                  (['spaces', 'tabs'] as const).map((value) => [value, t(`indentation.${value}`)] as const),
                  tabs ? 'tabs' : 'spaces',
                  (value) => {
                    tabs = value === 'tabs';
                    // The width of tabs is one for all files: not changed by the way.
                    width.value = String(tabs ? getTabWidth() : current.width);
                    show();
                  },
                ),
              ]),
            ]),
        widthField,
        ...(convertible(kind)
          ? [
              el('div', { className: 'form-field' }, [
                formCheck(convert, t('indentation.convert')),
                note(readOnly ? 'menu.source.readOnlyTooltip' : 'indentation.convert.hint'),
              ]),
            ]
          : []),
        ...(kind === 'json' || kind === 'yaml' ? [note(`indentation.${kind}.hint`)] : []),
      ];
      body.append(formSection(null, fields));
      buttons.append(
        dialogButton(t('indentation.cancel'), false, false, () => close(null)),
        dialogButton(t('indentation.apply'), true, false, () =>
          close({
            indentation: { tabs, width: Number(width.value) },
            convert: convert.checked,
          }),
        ),
      );
    },
    'sm',
  );
}
