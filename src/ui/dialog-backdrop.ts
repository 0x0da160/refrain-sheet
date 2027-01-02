// SPDX-License-Identifier: MIT
/**
 * Closing a dialog by a press on the page behind it (design system D-117), and
 * knowing whether something in the dialog was changed since it opened. The
 * backdrop belongs to the `<dialog>` itself, so a press on it is one on the
 * element but outside its box.
 */

const FIELDS = 'input:not([type="search"]), select, textarea';

/** What every field of `body` holds, in one line; a search field is not something to lose. */
function contentsOf(body: HTMLElement): string {
  const fields = body.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>(FIELDS);
  return JSON.stringify(
    [...fields].map((field) =>
      field instanceof HTMLInputElement && (field.type === 'checkbox' || field.type === 'radio')
        ? field.checked
        : field.value,
    ),
  );
}

function isOutside(dialog: HTMLElement, { target, clientX, clientY }: MouseEvent): boolean {
  const box = dialog.getBoundingClientRect();
  return (
    target === dialog &&
    (clientX < box.left || clientX > box.right || clientY < box.top || clientY > box.bottom)
  );
}

/**
 * Calls `close` when the page behind `dialog` is pressed, with whether
 * `body` was changed: by the person, so that fields the dialog fills in itself
 * later do not count, and to something else than it opened with. Both the press
 * and its release have to be outside, so a selection dragged out of a field
 * closes nothing.
 */
export function closeOnBackdrop(
  dialog: HTMLDialogElement,
  body: HTMLElement,
  close: (changed: boolean) => void,
): void {
  const opened = contentsOf(body);
  let touched = false;
  let pressedOutside = false;
  for (const type of ['input', 'change'] as const) {
    body.addEventListener(type, () => (touched = true));
  }
  // A button in the body can change it too: a row added, a list put in order.
  body.addEventListener('click', ({ target }) => {
    touched ||= target instanceof Element && target.closest('button') !== null;
  });
  dialog.addEventListener('pointerdown', (event) => {
    pressedOutside = event.button === 0 && isOutside(dialog, event);
  });
  dialog.addEventListener('click', (event) => {
    if (pressedOutside && isOutside(dialog, event)) {
      close(touched && contentsOf(body) !== opened);
    }
    pressedOutside = false;
  });
}
