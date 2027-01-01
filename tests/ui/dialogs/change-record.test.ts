// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * The dialogs of Save and Make Change Record… (`src/ui/dialogs/change-record.ts`)
 * and its button in the edited-cells list (`src/ui/dialogs/csv/changes.ts`).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getLocale, setLocale, t } from '../../../src/app/i18n';
import { AppState } from '../../../src/app/state';
import { CHANGE_RECORD_MAX_CHANGES } from '../../../src/core/csv/change-record';
import { Dialogs } from '../../../src/ui/dialogs';
import { shimDialogElement } from '../../support/dialog-shim';
import { doc } from '../../support/helpers';

function openDialog(): HTMLDialogElement {
  const dialogs = document.querySelectorAll('dialog');
  return dialogs[dialogs.length - 1];
}

function button(root: Element, label: string): HTMLButtonElement {
  const found = Array.from(root.querySelectorAll('button')).find((b) => b.textContent === label);
  if (!found) throw new Error(`button "${label}" not found`);
  return found;
}

function checkbox(root: Element, label: string): HTMLInputElement {
  const found = Array.from(root.querySelectorAll('label.form-check')).find((l) => l.textContent === label);
  if (!found) throw new Error(`checkbox "${label}" not found`);
  return found.querySelector('input')!;
}

const locale = getLocale();
beforeEach(() => {
  document.body.textContent = '';
  setLocale('en');
  shimDialogElement();
});
afterEach(() => setLocale(locale));

describe('Save and Make Change Record… in the edited-cells list', () => {
  it('closes the list with the choice, only when asked from the status bar', async () => {
    const csv = doc('a,b\n1,2\n');
    csv.setValue(1, 1, '3');
    const tab = new AppState().addTab('data.csv', csv, null);
    const choice = new Dialogs().reviewCsvChanges(
      tab,
      vi.fn(async () => null),
    );
    const dialog = openDialog();
    expect(dialog.textContent).toContain(t('csvChanges.recordHint'));
    button(dialog, 'Save and Make Change Record…').click();
    await expect(choice).resolves.toEqual({ kind: 'record' });

    void new Dialogs().reviewCsvChanges(tab);
    expect(Array.from(openDialog().querySelectorAll('button')).map((b) => b.textContent)).not.toContain(
      'Save and Make Change Record…',
    );
  });

  it('turns the button off for a change too large for a record, and says why', () => {
    const rows = CHANGE_RECORD_MAX_CHANGES + 1;
    const csv = doc('x\n'.repeat(rows));
    for (let row = 0; row < rows; row++) csv.setValue(row, 0, 'y');
    const tab = new AppState().addTab('data.csv', csv, null);
    void new Dialogs().reviewCsvChanges(
      tab,
      vi.fn(async () => null),
    );
    const dialog = openDialog();
    expect(button(dialog, 'Save and Make Change Record…').disabled).toBe(true);
    expect(dialog.textContent).toContain('more than 100,000 edited cells, added rows and deleted rows');
  });
});

describe('the change record dialogs', () => {
  it('asks for a note, the heading row and the values, and warns that the values are private', async () => {
    const answer = new Dialogs().askChangeRecord({ of: 'save', name: 'members.csv' });
    const dialog = openDialog();
    expect(dialog.textContent).toContain('members.csv is saved first');
    expect(dialog.textContent).toContain('treat it with the same care as the CSV file');
    expect(dialog.textContent).toContain('It does not show who made it');
    const note = dialog.querySelector('textarea')!;
    expect(note.maxLength).toBe(2000);
    note.value = 'Ticket 42\nchecked by Tanaka';
    button(dialog, 'Save and Make Record').click();
    await expect(answer).resolves.toEqual({
      note: 'Ticket 42\nchecked by Tanaka',
      values: true,
      headingRow: true,
    });
  });

  it('leaves out the values but not the headings, and Cancel saves nothing', async () => {
    const dialogs = new Dialogs();
    const answer = dialogs.askChangeRecord({ of: 'save', name: 'members.csv' });
    const dialog = openDialog();
    checkbox(dialog, 'Leave out the values').click();
    button(dialog, 'Save and Make Record').click();
    await expect(answer).resolves.toEqual({ note: '', values: false, headingRow: true });

    const cancelled = dialogs.askChangeRecord({ of: 'save', name: 'members.csv' });
    button(openDialog(), 'Cancel').click();
    await expect(cancelled).resolves.toBeNull();
  });

  it('asks nothing about headings for two compared files, and says that neither is changed', async () => {
    const answer = new Dialogs().askChangeRecord({ of: 'comparison', before: 'a.csv', after: 'b.csv' });
    const dialog = openDialog();
    expect(dialog.textContent).toContain('The differences between a.csv and b.csv go into one HTML file.');
    expect(() => checkbox(dialog, 'Row 1 holds headings')).toThrow();
    button(dialog, 'Make Record').click();
    await expect(answer).resolves.toMatchObject({ note: '', values: true });
  });

  it('saves the record from its own click and says where it went, staying open', async () => {
    const write = vi.fn(async () => 'Saved the change record as members.change.html.');
    const closed = new Dialogs().offerChangeRecord('members.csv', 'members.change.html', 'checked', write);
    const dialog = openDialog();
    expect(dialog.textContent).toContain(
      'members.csv was saved. Save its change record, members.change.html,',
    );
    button(dialog, 'Save Change Record…').click();
    expect(write).toHaveBeenCalledOnce();
    await vi.waitFor(() =>
      expect(dialog.querySelector('[role="status"]')?.textContent).toBe(
        'Saved the change record as members.change.html.',
      ),
    );
    expect(dialog.open).toBe(true);
    button(dialog, t('dialog.close')).click();
    await expect(closed).resolves.toBeUndefined();
  });

  it.each([
    [
      'downloaded',
      'Started downloading members.csv. Refrain Sheet cannot tell whether the browser saved it.',
      'drop the downloaded file on it',
    ],
    [
      'unchecked',
      'members.csv was saved, but whether the saved file holds what was written could not be checked.',
      'drop the file on it',
    ],
  ] as const)('does not call a file saved that is only %s, and says how to check it', (after, what, how) => {
    void new Dialogs().offerChangeRecord('members.csv', 'members.change.html', after, async () => null);
    const text = openDialog().textContent;
    expect(text).toContain(what);
    expect(text).toContain(`save the change record, members.change.html, open it in a browser and ${how}`);
  });

  it('says nothing was saved for two compared files', () => {
    void new Dialogs().offerChangeRecord('b.csv', 'b.change.html', 'compared', async () => null);
    const text = openDialog().textContent;
    expect(text).toContain(
      'Save the change record, b.change.html, where the person who checks the files can',
    );
    expect(text).not.toContain('was saved');
  });

  it('writes the record once for a double click', async () => {
    let cancel = (): void => {};
    const write = vi.fn(
      () =>
        new Promise<string | null>((resolve) => {
          cancel = () => resolve(null);
        }),
    );
    void new Dialogs().offerChangeRecord('members.csv', 'members.change.html', 'checked', write);
    const save = button(openDialog(), 'Save Change Record…');
    save.click();
    save.click();
    expect(write).toHaveBeenCalledOnce();
    // Closing the browser's save dialog leaves the button for another press.
    cancel();
    await vi.waitFor(() => {
      save.click();
      expect(write).toHaveBeenCalledTimes(2);
    });
  });

  it('is in Japanese with the Japanese catalog', () => {
    setLocale('ja');
    void new Dialogs().askChangeRecord({ of: 'save', name: '会員.csv' });
    const dialog = openDialog();
    expect(dialog.querySelector('.dialog-title')?.textContent).toBe('変更票を作る');
    expect(button(dialog, '保存して変更票を作る')).toBeTruthy();
  });
});
