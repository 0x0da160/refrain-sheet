// SPDX-License-Identifier: MIT

/**
 * jsdom has no `<dialog>` `showModal()` or `close()`. Stand in for them with
 * what a test needs to see: `showModal()` sets the `open` attribute, so the
 * dialog's content is queryable, and `close()` removes it and fires `close`.
 * Installs once; later calls change nothing.
 */
export function shimDialogElement(): void {
  const proto = HTMLDialogElement.prototype as unknown as { showModal?: () => void; close?: () => void };
  if (typeof proto.showModal !== 'function') {
    proto.showModal = function (this: HTMLDialogElement) {
      this.setAttribute('open', '');
    };
    proto.close = function (this: HTMLDialogElement) {
      this.removeAttribute('open');
      this.dispatchEvent(new Event('close'));
    };
  }
}
