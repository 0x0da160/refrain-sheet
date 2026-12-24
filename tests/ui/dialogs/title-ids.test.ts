// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * Each open dialog is named by its own heading. A fixed id made every
 * `aria-labelledby` resolve to the first heading with that id in the page, so
 * a dialog opened from another one was announced with the first one's title.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDialog } from '../../../src/ui/dialogs/shared';
import { shimDialogElement } from '../../support/dialog-shim';

describe('dialog titles', () => {
  beforeEach(() => {
    shimDialogElement();
  });

  afterEach(() => {
    document.querySelectorAll('dialog').forEach((d) => d.remove());
  });

  it('names each open dialog by its own heading', () => {
    void openDialog('First', null, () => undefined);
    void openDialog('Second', null, () => undefined);
    const dialogs = Array.from(document.querySelectorAll('dialog'));
    expect(dialogs).toHaveLength(2);
    const headings = dialogs.map((dialog) => {
      const heading = dialog.querySelector<HTMLElement>('.dialog-title');
      expect(heading).not.toBeNull();
      expect(dialog.getAttribute('aria-labelledby')).toBe(heading!.id);
      return heading!;
    });
    expect(headings.map((h) => h.textContent)).toEqual(['First', 'Second']);
    expect(headings[0].id).not.toBe(headings[1].id);
  });
});
