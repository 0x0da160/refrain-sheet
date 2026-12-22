// SPDX-License-Identifier: MIT
/**
 * The Markdown sheet's two small choices, each a popover (design system
 * D-53: a choice made once opens under the button that asked for it, and
 * the same popover opens from the menu, under the top of the sheet):
 *
 * - Format > Markdown > Paragraph Type…: the kinds a paragraph can become
 *   (`MARKDOWN_BLOCK_KINDS`). Up and Down move between them; picking one
 *   closes the list.
 * - Insert > Link…: the address for the selected text, with Remove Link when
 *   it is a link already. Only an address the formatted view can show as a
 *   link is taken (`isSafeMarkdownUrl`).
 *
 * Escape or a press outside closes either with no change. The keyboard goes
 * back to where it was, so the caret is in the text again.
 */
import { MARKDOWN_BLOCK_KINDS, type MarkdownBlockKind } from '../core/markdown-block-kinds';
import { isSafeMarkdownUrl } from '../core/markdown';
import { t } from '../app/i18n';
import { openAnchoredPopover, takeInvokerPlacement } from './anchored-popover';
import { dialogButton, submitOnEnter } from './dialogs/shared';
import { formField } from './dialogs/form-layout';
import { el, focusOnOpen } from './dom';
import type { PopupPlacement } from './popup';

/** Where a popover opens when no toolbar button asked: under the top of the Markdown sheet. */
function sheetPlacement(): PopupPlacement {
  const sheet = document.querySelector<HTMLElement>('.markdown-sheet-view:not([hidden])');
  const rect = sheet?.getBoundingClientRect() ?? new DOMRect(16, 96, 0, 0);
  return { kind: 'below', rect: new DOMRect(rect.left + 16, rect.top, 0, 0) };
}

/** A button in the side panels' style (`.panel-button`), the primary one filled. */
function panelButton(label: string, primary: boolean, onClick: () => void): HTMLButtonElement {
  const button = dialogButton(label, primary, false, onClick);
  button.classList.add('panel-button');
  return button;
}

/** Open a Markdown popover and give the keyboard back to where it was once it closes. */
function openMarkdownPopover(
  label: string,
  className: string,
  build: (root: HTMLElement, close: () => void) => void,
): Promise<void> {
  const before = document.activeElement;
  return openAnchoredPopover({
    placement: takeInvokerPlacement() ?? sheetPlacement(),
    label,
    className,
    build,
  }).then(() => {
    if (before instanceof HTMLElement && before.isConnected && before !== document.body) {
      before.focus({ preventScroll: true });
    }
  });
}

export function chooseMarkdownBlockKind(
  current: MarkdownBlockKind | null,
): Promise<MarkdownBlockKind | null> {
  let chosen: MarkdownBlockKind | null = null;
  return openMarkdownPopover(t('menu.markdown.blockKind'), 'markdown-kind-popover', (root, close) => {
    const options = MARKDOWN_BLOCK_KINDS.map((kind) => {
      const option = el('button', {
        className: `markdown-kind-option markdown-kind-${kind}`,
        text: t(`dialog.markdownEditor.kind.${kind}`),
        attrs: { type: 'button', role: 'menuitemradio', 'aria-checked': String(kind === current) },
      }) as HTMLButtonElement;
      option.addEventListener('click', () => {
        chosen = kind;
        close();
      });
      return option;
    });
    const list = el('div', { attrs: { role: 'menu', 'aria-label': t('menu.markdown.blockKind') } }, options);
    list.addEventListener('keydown', (event) => {
      const at = options.indexOf(document.activeElement as HTMLButtonElement);
      const step = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0;
      if (step !== 0 && at >= 0) {
        event.preventDefault();
        options[(at + step + options.length) % options.length].focus();
      }
    });
    root.append(list);
    // The keyboard goes to the current kind (or the first), so Up/Down and Enter work at once.
    queueMicrotask(() =>
      (options.find((o) => o.getAttribute('aria-checked') === 'true') ?? options[0]).focus(),
    );
  }).then(() => chosen);
}

export function chooseMarkdownLink(current: string): Promise<string | null> {
  let chosen: string | null = null;
  return openMarkdownPopover(t('menu.markdown.link'), 'markdown-link-popover', (root, close) => {
    const input = el('input', {
      className: 'markdown-link-address',
      attrs: {
        type: 'text',
        inputmode: 'url',
        autocomplete: 'off',
        spellcheck: 'false',
        placeholder: 'https://',
      },
    }) as HTMLInputElement;
    input.value = current;
    const status = el('p', { className: 'dialog-note markdown-link-status', attrs: { role: 'alert' } });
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
    const buttons = el('div', { className: 'markdown-link-buttons' }, [
      ...(current === '' ? [] : [panelButton(t('menu.markdown.linkRemove'), false, remove)]),
      panelButton(t('menu.markdown.linkApply'), true, apply),
    ]);
    root.append(formField(t('menu.markdown.linkAddress'), input), status, buttons);
    queueMicrotask(() => {
      if (focusOnOpen(root, input)) {
        input.select();
      }
    });
  }).then(() => chosen);
}
