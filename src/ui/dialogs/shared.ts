// SPDX-License-Identifier: MIT
import { claimModalFocus, el, focusOnOpen } from '../dom';
import { maximizeButton } from '../dialog-maximize';
import { closeOnBackdrop } from '../dialog-backdrop';
import { makeDraggable, makeResizable, type ResizeSide } from '../drag-resize';
import { easeHeightChanges } from '../height-motion';
import { isComposingKey } from '../ime';
import { formattedParagraph } from '../formatted-text';
import { playOpening } from '../opening-motion';
import { t } from '../../app/i18n';
import { joinList, withNote } from '../../app/list-text';
import { cellLabel } from '../../core/formula';
import { textButton } from '../components/button';

/**
 * A safe external hyperlink. The href/text are fixed constants (never CSV or
 * user content), text goes through textContent, and the link opens in a new
 * tab with `rel="noopener noreferrer"` so the opened page cannot reach back
 * through `window.opener`. Keyboard/focus/screen-reader support is native to
 * the anchor; visual styling (incl. light/dark themes and focus ring) is in
 * `.dialog-link`.
 */
export function externalLink(text: string, href: string): HTMLAnchorElement {
  return el('a', {
    className: 'dialog-link',
    text,
    attrs: { href, target: '_blank', rel: 'noopener noreferrer' },
  });
}

/**
 * Background a user does not need in order to decide or act — how a setting
 * is stored, what an export leaves out, how keys are routed — folded behind
 * a closed native `<details>` disclosure so the dialog shows only what the
 * decision needs. Impact a user must see before a save, convert, discard, or
 * encoding change never goes here (`knowledge/ui/ui-writing-and-wording.md`
 * §2-3). `<details>`/`<summary>` are keyboard- and screen-reader-accessible
 * natively; the summary's chevron turns when it opens (D-61). Each paragraph
 * is plain text (its keys and menu locations drawn as such) or formatted
 * text from `tFormatted`.
 */
export function helpDetails(...paragraphs: Array<string | Node>): HTMLDetailsElement {
  return el('details', { className: 'dialog-help' }, [
    el('summary', { text: t('dialog.help.summary') }),
    ...paragraphs.map((paragraph) =>
      typeof paragraph === 'string'
        ? formattedParagraph(paragraph, 'dialog-note')
        : el('p', { className: 'dialog-note' }, [paragraph]),
    ),
  ]);
}

/** The first ten of `cells`, each named as the formula bar names it, and followed by its `note` if any. */
export function cellList(
  cells: ReadonlyArray<{ row: number; col: number }>,
  note?: (i: number) => string,
): string {
  const shown = cells.slice(0, 10).map(({ row, col }, i) => {
    const cell = cellLabel(row, col);
    return note ? withNote(cell, note(i)) : cell;
  });
  return joinList(shown, cells.length);
}

export type DialogBuilder<T> = (body: HTMLElement, buttons: HTMLElement, close: (value: T) => void) => void;

/**
 * A dialog's width (design system D-50): `sm` for a confirmation or one
 * short input, `md` (the default) for a form of a few fields, `lg` for a
 * list, a table or a long form.
 */
export type DialogSize = 'sm' | 'md' | 'lg';

/** The corners and edges a dialog is resized by; the bottom right corner, the usual one, first. */
const RESIZE_SIDES: readonly ResizeSide[] = ['se', 'sw', 'ne', 'nw', 'n', 's', 'e', 'w'];

/**
 * The grips at every corner and along every edge of a dialog (see
 * `makeResizable`, `src/ui/drag-resize.ts`). `aria-hidden` mirrors the grid's
 * pointer-only resize/fill/move handles (`.col-resize-handle` etc. in
 * `src/ui/grid/cell-builder.ts`): a mouse/touch affordance with no keyboard
 * equivalent, so it is not exposed to assistive tech. The pointer says what
 * they do, and the bottom right one has the tooltip.
 */
function resizeGrips(dialog: HTMLElement): HTMLDivElement[] {
  return RESIZE_SIDES.map((side) => {
    const grip = el('div', {
      className: 'dialog-resize-handle',
      attrs: {
        'aria-hidden': 'true',
        'data-side': side,
        ...(side === 'se' ? { 'data-tooltip': t('dialog.resizeHandle'), 'data-tooltip-slow': '' } : {}),
      },
    });
    makeResizable(dialog, grip, side);
    return grip;
  });
}

/**
 * Show a dialog modally. Focus leaves the page first (for the grid, its
 * hidden text field), so the browser keeps nothing to hand back on close:
 * handed back that way, the field had focus but no caret, and typing into a
 * cell entered nothing (after Unlock, for one) until focus moved again.
 * {@link closeModal} gives focus back itself, as a real move with the caret.
 */
export function showModal(dialog: HTMLDialogElement): void {
  if (document.activeElement instanceof HTMLElement) {
    document.activeElement.blur();
  }
  claimModalFocus(dialog.querySelector<HTMLElement>('.dialog-title') ?? dialog);
  dialog.showModal();
  playOpening(dialog, 'fade');
}

/** Close and remove a dialog opened with {@link showModal}, then give focus back to `restoreFocus`. */
export function closeModal(dialog: HTMLDialogElement, restoreFocus: HTMLElement | null): void {
  if (dialog.open) {
    dialog.close();
  }
  dialog.remove();
  if (restoreFocus && restoreFocus.isConnected) {
    restoreFocus.focus();
  }
}

let dialogTitleSeq = 0;

/**
 * Modal dialogs built on the native <dialog> element, which provides the
 * focus trap and Escape handling. All content is added via textContent.
 * The title bar doubles as a drag handle, and every corner and edge makes it
 * larger (`makeDraggable`/`makeResizable`); both are pointer-only and leave the
 * dialog centered until the user first grabs one of them. A press on the page
 * behind it closes it, as Escape does, and asks first when something in it was
 * changed (`closeOnBackdrop`, design system D-117). At the end of the
 * title bar a button maximizes it (`maximizeButton`). The body is laid
 * out like every side panel's (`.form-layout`, design system D-47/D-48), and
 * buttons go in the footer with the one that commits last, Cancel before
 * it, and any other action marked with {@link atStart} (D-49).
 */
export function openDialog<T>(
  title: string,
  fallback: T,
  build: DialogBuilder<T>,
  size: DialogSize = 'md',
): Promise<T> {
  return new Promise((resolve) => {
    // A unique id per dialog: a fixed id made a second open dialog (one opened from another) name itself with the first one's title.
    const titleId = `dialog-title-${++dialogTitleSeq}`;
    const dialog = el('dialog', { attrs: { 'aria-labelledby': titleId, 'data-size': size } });
    const heading = el('h2', {
      className: 'dialog-title',
      text: title,
      attrs: { id: titleId, 'data-tooltip': t('dialog.dragHandle'), 'data-tooltip-slow': '' },
    });
    const body = el('div', { className: 'dialog-body form-layout' });
    const buttons = el('div', { className: 'dialog-buttons' });
    // A confirmation or one short input shows all it has: larger, it would only be emptier.
    const titleBar = el('div', { className: 'dialog-title-bar' }, [
      heading,
      ...(size === 'sm' ? [] : [maximizeButton(dialog)]),
    ]);
    dialog.append(titleBar, body, buttons, ...resizeGrips(dialog));
    makeDraggable(dialog, titleBar);

    const restoreFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    let settled = false;
    const finish = (value: T) => {
      if (settled) {
        return;
      }
      settled = true;
      closeModal(dialog, restoreFocus);
      resolve(value);
    };
    // Escape triggers 'cancel'; some environments never fire 'close', so the
    // promise is settled directly rather than from the 'close' event.
    dialog.addEventListener('cancel', () => finish(fallback));
    dialog.addEventListener('close', () => finish(fallback));
    build(body, buttons, finish);
    closeOnBackdrop(dialog, body, async (changed) => {
      if (!changed || (await confirmDiscard())) finish(fallback);
    });
    document.body.append(dialog);
    showModal(dialog);
    easeHeightChanges(dialog, true);
    const autofocusTarget = dialog.querySelector<HTMLElement>('[data-autofocus]');
    if (autofocusTarget && !focusOnOpen(heading, autofocusTarget)) {
      // The title has the focus instead of the field: Enter on a tablet's keyboard still accepts.
      heading.addEventListener('keydown', (event) => {
        if (event.key === 'Enter') {
          event.preventDefault();
          buttons.querySelector<HTMLButtonElement>('button.primary')?.click();
        }
      });
    }
  });
}

/** One question with two answers: whether to go on. Cancel has the keyboard; nothing but the button goes on. */
export function confirmDialog(text: {
  title: string;
  message: string;
  confirm: string;
  cancel: string;
}): Promise<boolean> {
  return openDialog(
    text.title,
    false,
    (body, buttons, close) => {
      body.append(el('p', { text: text.message }));
      buttons.append(
        dialogButton(text.cancel, false, true, () => close(false)),
        dialogButton(text.confirm, true, false, () => close(true)),
      );
    },
    'sm',
  );
}

/** Asked when a press outside a dialog would lose what was changed in it. */
const confirmDiscard = (): Promise<boolean> =>
  confirmDialog({
    title: t('dialog.discardInput.title'),
    message: t('dialog.discardInput.message'),
    confirm: t('dialog.discardInput.ok'),
    cancel: t('dialog.discardInput.cancel'),
  });

/**
 * Makes Enter submit a single-line dialog input, mirroring how a native
 * `<form>` treats Enter in a text/number field. Ignored while an IME
 * composition is in progress: `isComposingKey` (`src/ui/ime.ts`) checks the
 * tracked `compositionstart`/`compositionend` flag, `isComposing`, and the
 * `keyCode === 229` sentinel. The sentinel is needed because Safari delivers
 * `compositionend` before the Enter keydown that confirms a candidate (WebKit
 * bug 165004), so `isComposing` is already false by then. Committing a Japanese
 * candidate with Enter therefore never submits the dialog by accident.
 */
export function submitOnEnter(input: HTMLElement, submit: () => void): void {
  let composing = false;
  input.addEventListener('compositionstart', () => {
    composing = true;
  });
  input.addEventListener('compositionend', () => {
    composing = false;
  });
  input.addEventListener('keydown', (event) => {
    const keyboardEvent = event as KeyboardEvent;
    const { target } = event;
    // In a whole form, the Enter of a button or a list of choices is its own.
    const isField = target === input || (target instanceof HTMLInputElement && target.type === 'text');
    if (isField && keyboardEvent.key === 'Enter' && !isComposingKey(keyboardEvent, composing)) {
      event.preventDefault();
      // Enter held down since what opened the dialog is not an answer to it.
      if (!keyboardEvent.repeat) {
        submit();
      }
    }
  });
}

export function dialogButton(
  label: string,
  primary: boolean,
  autofocus: boolean,
  onClick: () => void,
): HTMLButtonElement {
  return textButton({ label, primary, onClick, attrs: autofocus ? { 'data-autofocus': 'true' } : {} });
}

/**
 * Puts a footer button that neither commits nor cancels (Clear List,
 * Discard, Overwrite…) at the footer's far left, apart from the two that
 * do (design system D-49). Append it first.
 */
export function atStart(button: HTMLButtonElement): HTMLButtonElement {
  button.classList.add('button-start');
  return button;
}
