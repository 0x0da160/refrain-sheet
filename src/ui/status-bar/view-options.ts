// SPDX-License-Identifier: MIT
/**
 * How the table looks, changed while it is in view (design system D-113): a
 * button beside the zoom opens the everyday choices of the View menu in one
 * small window. Each runs the menu's own command at once, and the window
 * stays open, so the table beside it shows what the choice does. Only what
 * the file on screen can use is listed; the menu has the rest.
 */
import { Rows3 } from 'lucide';
import type { CommandId } from '../../app/commands';
import { t } from '../../app/i18n';
import { ROW_SPACINGS, type RowSpacing } from '../../app/table-view';
import { openAnchoredPopover } from '../anchored-popover';
import { iconButton } from '../components/button';
import { checkBox, formCheck, formField, formSegments } from '../dialogs/form-layout';
import { el } from '../dom';
import type { MenuChecks } from '../menu-bar/menus';
import { sheetFontItems } from '../menu-bar/view-items';
import { rectOf } from '../popup';
import type { StatusBarCommands } from './items';

/** What can be on or off. The name of each is the View menu's. */
const TOGGLES = [
  'headingRow',
  'stickyFirstRow',
  'stickyFirstColumn',
  'wrap',
  'bandedRows',
  'gridlines',
  'typeColors',
  'alignNumbers',
  'alignDates',
  'alignHeadings',
] as const;

const isOn = (name: (typeof TOGGLES)[number], checks: MenuChecks): boolean => {
  switch (name) {
    case 'alignNumbers':
      return checks.alignedRight('numbers');
    case 'alignDates':
      return checks.alignedRight('dates');
    case 'alignHeadings':
      return checks.alignedRight('headings');
    default:
      return checks[name]();
  }
};

const SPACINGS = Object.keys(ROW_SPACINGS) as RowSpacing[];

/** How far apart the rows are, as three segments side by side. */
function spacingField(checks: MenuChecks, run: (id: CommandId) => void): HTMLElement {
  const label = t('menu.view.rowSpacing');
  return el('div', { className: 'form-field' }, [
    el('div', { className: 'form-field-label', text: label, attrs: { 'aria-hidden': 'true' } }),
    formSegments(
      label,
      'view-spacing',
      SPACINGS.map((spacing) => [spacing, t(`menu.view.rowSpacing.${spacing}`)] as const),
      checks.rowSpacing(),
      (spacing) => run(`view.rowSpacing.${spacing}`),
    ),
  ]);
}

/** The fonts this device has, in the two groups of the View menu. */
function fontField(checks: MenuChecks, run: (id: CommandId) => void): HTMLElement {
  const select = el('select', { attrs: { id: 'view-options-font' } }) as HTMLSelectElement;
  let group: HTMLElement = select;
  for (const item of sheetFontItems(checks)) {
    const name = typeof item.labelKey === 'function' ? item.labelKey() : item.labelKey;
    if (item.heading) {
      group = el('optgroup', { attrs: { label: t(name) } });
      select.append(group);
    } else if (item.command && item.offered?.() !== false) {
      const option = el('option', { text: t(name), attrs: { value: item.command } });
      option.selected = item.checked?.() ?? false;
      group.append(option);
    }
  }
  select.addEventListener('change', () => run(select.value as CommandId));
  return formField(t('menu.view.sheetFont'), select);
}

function openViewOptions(button: HTMLElement, commands: StatusBarCommands, checks: MenuChecks): void {
  // The bar is drawn again after each choice, and this button with it: the place is kept, not the button.
  void openAnchoredPopover({
    placement: { kind: 'below', rect: rectOf(button) },
    label: t('viewOptions.title'),
    className: 'view-options',
    opener: '.status-view-options',
    staysOnScroll: true,
    build: (root) => {
      const hasHeadingRow = commands.isEnabled('view.headingRow');
      const boxes = TOGGLES.filter((name) => commands.isEnabled(`view.${name}`)).map((name) => {
        const box = checkBox(`view-options-${name}`);
        box.addEventListener('change', () => run(`view.${name}`));
        return { name, box, line: formCheck(box, t(`menu.view.${name}`)) };
      });
      const show = (): void => {
        for (const { name, box, line } of boxes) {
          box.checked = isOn(name, checks);
          // A heading row stays in view by itself.
          line.hidden = name === 'stickyFirstRow' && hasHeadingRow && checks.headingRow();
        }
      };
      const run = (id: CommandId): void => void commands.run(id).then(show);
      show();
      root.append(
        el('div', { className: 'floating-title', text: t('viewOptions.title') }),
        el('div', { className: 'form-layout' }, [
          ...(commands.isEnabled('view.rowSpacing.regular') ? [spacingField(checks, run)] : []),
          el(
            'div',
            { className: 'form-choices' },
            boxes.map(({ line }) => line),
          ),
          ...(commands.isEnabled('view.sheetFont.system') ? [fontField(checks, run)] : []),
        ]),
      );
    },
  });
}

/** The button that opens them. */
export function viewOptionsButton(commands: StatusBarCommands, checks: MenuChecks): HTMLElement {
  const button = iconButton({
    label: t('viewOptions.title'),
    icon: Rows3,
    small: true,
    className: 'status-view-options',
    attrs: { 'aria-haspopup': 'dialog' },
  });
  button.addEventListener('click', () => openViewOptions(button, commands, checks));
  return button;
}
