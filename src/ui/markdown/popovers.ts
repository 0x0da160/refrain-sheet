// SPDX-License-Identifier: MIT
/**
 * The Markdown sheet's small choices, each a popover (design system
 * D-53: a choice made once opens under the button that asked for it, and
 * the same popover opens from the menu, under the top of the sheet):
 *
 * - Format > Markdown > Paragraph Type…: the kinds a paragraph can become
 *   (`MARKDOWN_BLOCK_KINDS`). Up and Down move between them; picking one
 *   closes the list.
 * - View > Markdown > Line Spacing…: narrow, standard or wide
 *   (`MARKDOWN_LINE_SPACINGS`), in the same kind of list. Text Width… is one
 *   too, with the width that was set by dragging, when there is one.
 * - View > Markdown > Table View…: whether wide tables are fitted or scrolled,
 *   and one of them in a window of its own.
 * - Edit > Copy As > Copy Table or Document As…, also a block's own tool: what
 *   to copy, and as what.
 * - Format > Markdown > Table Rows & Columns…, also a table's own tool: what
 *   can be added beside the caret's cell, or deleted.
 * - Insert > Link…: the address for the selected text, with Remove Link when
 *   it is a link already. Only an address the formatted view can show as a
 *   link is taken (`isSafeMarkdownUrl`).
 *
 * Escape or a press outside closes any of them with no change. The keyboard goes
 * back to where it was, so the caret is in the text again.
 */
import { MARKDOWN_BLOCK_KINDS, type MarkdownBlockKind } from '../../core/markdown/block-kinds';
import { isSafeMarkdownUrl } from '../../core/markdown';
import {
  MARKDOWN_LINE_SPACINGS,
  MARKDOWN_TABLE_VIEWS,
  MARKDOWN_TEXT_WIDTHS,
  type MarkdownLineSpacing,
  type MarkdownTableView,
  type MarkdownTextWidth,
} from '../../core/markdown/theme';
import type { TableChoice } from '../../app/ports/format-port';
import type { MarkdownCopyChoice } from '../../app/ports/ui-port';
import type { CommandId } from '../../app/commands';
import {
  canEditTable,
  type MarkdownTableEdit,
  type MarkdownTablePlace,
} from '../../core/markdown/table-edit';
import { t } from '../../app/i18n';
import { displayShortcut, isMacPlatform } from '../../app/shortcuts';
import { openAnchoredPopover, takeInvokerPlacement } from '../anchored-popover';
import { dialogButton, submitOnEnter } from '../dialogs/shared';
import { formField } from '../dialogs/form-layout';
import { el, focusOnOpen } from '../dom';
import { ICON_BY_COMMAND } from '../command-icons';
import { createIcon } from '../icon';
import type { PopupPlacement } from '../popup';
import { partButton } from '../components/button';
import { setTooltip } from '../tooltip';

/** Where a popover opens when no toolbar button asked: under the top of the Markdown sheet. */
function sheetPlacement(): PopupPlacement {
  const sheet = document.querySelector<HTMLElement>('.markdown-sheet-view:not([hidden])');
  const rect = sheet?.getBoundingClientRect() ?? new DOMRect(16, 96, 0, 0);
  return { kind: 'below', rect: new DOMRect(rect.left + 16, rect.top, 0, 0) };
}

/** Open a Markdown popover and give the keyboard back to where it was once it closes. */
function openMarkdownPopover(
  label: string,
  className: string,
  build: (root: HTMLElement, close: () => void) => void,
  surface: 'card' | 'list' = 'card',
): Promise<void> {
  const before = document.activeElement;
  return openAnchoredPopover({
    placement: takeInvokerPlacement() ?? sheetPlacement(),
    label,
    className,
    surface,
    build,
  }).then(() => {
    if (before instanceof HTMLElement && before.isConnected && before !== document.body) {
      before.focus({ preventScroll: true });
    }
  });
}

/** The name of a command, without the dots that say it opens this list. */
function withoutDots(labelKey: string): string {
  return t(labelKey).replace('…', '');
}

/** Up and Down move among the `options` of `list` that can be chosen. */
function moveWithArrows(list: HTMLElement, options: HTMLButtonElement[]): void {
  list.addEventListener('keydown', (event) => {
    const usable = options.filter((option) => !option.disabled);
    const at = usable.indexOf(document.activeElement as HTMLButtonElement);
    const step = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0;
    if (step !== 0 && at >= 0) {
      event.preventDefault();
      usable[(at + step + usable.length) % usable.length].focus();
    }
  });
}

/** One of a list that {@link chooseFromList} offers; `className` is for one that looks like what it makes. */
interface ListChoice<T> {
  value: T;
  label: string;
  className?: string;
  /** Something to do rather than one of the choices: it is never marked as the current one. */
  action?: boolean;
  /** Why it cannot be picked now: it is greyed, and says so on hover. */
  refused?: string | null;
}

/** Choices set apart from the ones before them, under a name of their own when they have one. */
interface ListGroup<T> {
  heading?: string;
  choices: ReadonlyArray<ListChoice<T>>;
}

/** A small list with the current choice marked; picking one closes it. Null: closed with no choice. */
function chooseFromGroups<T>(
  label: string,
  className: string,
  groups: ReadonlyArray<ListGroup<T>>,
  current: T | null,
): Promise<T | null> {
  let chosen: T | null = null;
  return openMarkdownPopover(
    label,
    className,
    (root, close) => {
      const options: HTMLButtonElement[] = [];
      const optionOf = (choice: ListChoice<T>): HTMLButtonElement => {
        const option = partButton('item', {
          className: choice.className,
          text: choice.label,
          attrs: choice.action
            ? { role: 'menuitem' }
            : { role: 'menuitemradio', 'aria-checked': String(choice.value === current) },
        });
        if (choice.refused) {
          option.disabled = true;
          setTooltip(option, choice.refused);
        }
        option.addEventListener('click', () => {
          chosen = choice.value;
          close();
        });
        options.push(option);
        return option;
      };
      const list = el('div', { attrs: { role: 'menu', 'aria-label': label } });
      groups.forEach(({ heading, choices }, i) => {
        if (i > 0) {
          list.append(el('hr', { className: 'menu-separator' }));
        }
        list.append(
          el('div', { attrs: { role: 'group', ...(heading ? { 'aria-label': heading } : {}) } }, [
            ...(heading
              ? [el('div', { className: 'menu-heading', text: heading, attrs: { 'aria-hidden': 'true' } })]
              : []),
            ...choices.map(optionOf),
          ]),
        );
      });
      moveWithArrows(list, options);
      root.append(list);
      // The keyboard goes to the current choice (or the first), so Up/Down and Enter work at once.
      queueMicrotask(() =>
        (
          options.find((o) => o.getAttribute('aria-checked') === 'true') ?? options.find((o) => !o.disabled)
        )?.focus(),
      );
    },
    'list',
  ).then(() => chosen);
}

/** {@link chooseFromGroups} for a list in one piece. */
function chooseFromList<T>(
  label: string,
  className: string,
  choices: ReadonlyArray<ListChoice<T>>,
  current: T | null,
): Promise<T | null> {
  return chooseFromGroups(label, className, [{ choices }], current);
}

export function chooseMarkdownBlockKind(
  current: MarkdownBlockKind | null,
): Promise<MarkdownBlockKind | null> {
  return chooseFromList(
    t('menu.markdown.blockKind'),
    'markdown-kind-popover',
    MARKDOWN_BLOCK_KINDS.map((kind) => ({
      value: kind,
      label: t(`dialog.markdownEditor.kind.${kind}`),
      className: `markdown-kind-${kind}`,
    })),
    current,
  );
}

export function chooseMarkdownLineSpacing(current: MarkdownLineSpacing): Promise<MarkdownLineSpacing | null> {
  return chooseFromList(
    t('menu.markdown.lineSpacing'),
    'markdown-spacing-popover',
    MARKDOWN_LINE_SPACINGS.map((spacing) => ({
      value: spacing,
      label: t(`menu.markdown.lineSpacing.${spacing}`),
    })),
    current,
  );
}

/** Sheet > Convert > To Table…: what to open the records of a JSON or YAML text as. */
export function chooseTableFormat(canEditHere: boolean): Promise<TableChoice | null> {
  return chooseFromGroups<TableChoice>(
    t('convert.table.title'),
    'table-format-popover',
    [
      ...(canEditHere
        ? [{ choices: [{ value: 'here' as const, label: t('menu.source.editAsTable'), action: true }] }]
        : []),
      {
        heading: t('convert.table.newTab'),
        choices: [
          { value: 'sheet', label: t('convert.table.sheet'), action: true },
          { value: 'csv', label: 'CSV', action: true },
          { value: 'tsv', label: 'TSV', action: true },
          { value: 'jsonl', label: 'JSON Lines', action: true },
        ],
      },
    ],
    null,
  );
}

/** The name of a text width: the length of one set by dragging, in characters. */
export function markdownTextWidthName(width: MarkdownTextWidth): string {
  return typeof width === 'number'
    ? t('dialog.markdownTheme.measureValue', { count: width })
    : t(`menu.markdown.textWidth.${width}`);
}

export function chooseMarkdownTextWidth(current: MarkdownTextWidth): Promise<MarkdownTextWidth | null> {
  return chooseFromGroups<MarkdownTextWidth | 'reset'>(
    withoutDots('menu.markdown.textWidth'),
    'markdown-width-popover',
    [
      {
        choices: [
          ...MARKDOWN_TEXT_WIDTHS.map((width) => ({ value: width, label: markdownTextWidthName(width) })),
          ...(typeof current === 'number'
            ? [
                {
                  value: current,
                  label: t('menu.markdown.textWidth.own', { width: markdownTextWidthName(current) }),
                },
              ]
            : []),
        ],
      },
      {
        choices: [
          {
            value: 'reset',
            label: t('menu.markdown.textWidth.reset'),
            action: true,
            refused: current === 'standard' ? t('menu.markdown.textWidth.isStandard') : null,
          },
        ],
      },
    ],
    current,
  ).then((chosen) => (chosen === 'reset' ? 'standard' : chosen));
}

export function chooseMarkdownTableView(
  current: MarkdownTableView,
  canEnlarge: boolean,
): Promise<MarkdownTableView | 'enlarge' | null> {
  return chooseFromGroups<MarkdownTableView | 'enlarge'>(
    withoutDots('menu.markdown.tableView'),
    'markdown-table-view-popover',
    [
      {
        heading: t('menu.markdown.tableView.wide'),
        choices: MARKDOWN_TABLE_VIEWS.map((view) => ({
          value: view,
          label: t(`menu.markdown.tableView.${view}`),
        })),
      },
      {
        heading: t('menu.markdown.copyAs.table'),
        choices: [
          {
            value: 'enlarge',
            label: t('menu.markdown.tableView.enlarge'),
            action: true,
            refused: canEnlarge ? null : t('menu.markdown.noTableTooltip'),
          },
        ],
      },
    ],
    current,
  );
}

const COPY_FORMATS = ['formatted', 'markdown', 'backlog'] as const;

export function chooseMarkdownCopy(picked: 'table' | 'text' | null): Promise<MarkdownCopyChoice | null> {
  const group = (
    scope: MarkdownCopyChoice['scope'],
    what: 'table' | 'text' | 'document',
  ): ListGroup<MarkdownCopyChoice> => ({
    heading: t(`menu.markdown.copyAs.${what}`),
    choices: COPY_FORMATS.map((format) => ({
      value: { scope, format },
      label: t(
        format === 'formatted' && what === 'table'
          ? 'menu.markdown.copyAs.cells'
          : `menu.markdown.copyAs.${format}`,
      ),
      action: true,
    })),
  });
  return chooseFromGroups(
    withoutDots('menu.markdown.copyAs'),
    'markdown-copy-popover',
    [...(picked === null ? [] : [group('block', picked)]), group('document', 'document')],
    null,
  );
}

/** What can be done beside a cell of a table, with the names and icons of the same commands of a sheet. */
const TABLE_EDITS: ReadonlyArray<{ edit: MarkdownTableEdit; command: CommandId; labelKey: string }> = [
  { edit: 'rowAbove', command: 'sheet.insertRowAbove', labelKey: 'menu.sheet.insertRowAbove' },
  { edit: 'rowBelow', command: 'sheet.insertRowBelow', labelKey: 'menu.sheet.insertRowBelow' },
  { edit: 'deleteRow', command: 'sheet.deleteRows', labelKey: 'menu.sheet.deleteRows' },
  { edit: 'columnLeft', command: 'sheet.insertColLeft', labelKey: 'menu.sheet.insertColLeft' },
  { edit: 'columnRight', command: 'sheet.insertColRight', labelKey: 'menu.sheet.insertColRight' },
  { edit: 'deleteColumn', command: 'sheet.deleteCols', labelKey: 'menu.sheet.deleteCols' },
];

export function chooseMarkdownTableEdit(place: MarkdownTablePlace): Promise<MarkdownTableEdit | null> {
  let chosen: MarkdownTableEdit | null = null;
  const label = withoutDots('menu.markdown.rowsAndColumns');
  return openMarkdownPopover(
    label,
    'markdown-table-popover',
    (root, close) => {
      const options = TABLE_EDITS.map(({ edit, command, labelKey }) => {
        const icon = ICON_BY_COMMAND[command];
        const option = partButton('menu-item', { attrs: { role: 'menuitem' } }, [
          el('span', { className: 'check', attrs: { 'aria-hidden': 'true' } }, [
            ...(icon ? [createIcon(icon, 'item-icon', 14)] : []),
          ]),
          el('span', { className: 'label', text: t(labelKey) }),
          el('span', {
            className: 'shortcut',
            text: edit === 'rowBelow' ? displayShortcut('Ctrl+Enter', isMacPlatform()) : '',
          }),
        ]);
        option.disabled = !canEditTable(edit, place);
        option.addEventListener('click', () => {
          chosen = edit;
          close();
        });
        return option;
      });
      const list = el('div', { attrs: { role: 'menu', 'aria-label': label } }, [
        ...options.slice(0, 3),
        el('hr', { className: 'menu-separator' }),
        ...options.slice(3),
      ]);
      moveWithArrows(list, options);
      root.append(list);
      queueMicrotask(() => options[0].focus());
    },
    'list',
  ).then(() => chosen);
}

export function chooseMarkdownLink(current: string): Promise<string | null> {
  let chosen: string | null = null;
  return openMarkdownPopover(t('menu.markdown.link'), 'markdown-link-popover', (root, close) => {
    const input = el('input', {
      attrs: {
        type: 'text',
        inputmode: 'url',
        autocomplete: 'off',
        spellcheck: 'false',
        placeholder: 'https://',
      },
    }) as HTMLInputElement;
    input.value = current;
    const status = el('p', { className: 'dialog-error markdown-link-status', attrs: { role: 'alert' } });
    status.hidden = true;
    const apply = (): void => {
      const href = input.value.trim();
      if (href !== '' && !isSafeMarkdownUrl(href)) {
        status.textContent = t('menu.markdown.linkUnsafe');
        status.hidden = false;
        input.setAttribute('aria-invalid', 'true');
        return;
      }
      // An empty address takes an existing link off, and adds nothing otherwise.
      chosen = href === '' && current === '' ? null : href;
      close();
    };
    submitOnEnter(input, apply);
    input.addEventListener('input', () => {
      status.hidden = true;
      input.removeAttribute('aria-invalid');
    });
    const remove = (): void => {
      chosen = '';
      close();
    };
    const buttons = el('div', { className: 'button-row button-row-end button-footer' }, [
      ...(current === '' ? [] : [dialogButton(t('menu.markdown.linkRemove'), false, false, remove)]),
      dialogButton(t('menu.markdown.linkApply'), true, false, apply),
    ]);
    root.append(formField(t('menu.markdown.linkAddress'), input), status, buttons);
    queueMicrotask(() => {
      if (focusOnOpen(root, input)) {
        input.select();
      }
    });
  }).then(() => chosen);
}
