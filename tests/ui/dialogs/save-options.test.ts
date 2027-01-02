// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * File > Save with Options… for a text file (`src/ui/dialogs/save-options.ts`):
 * the encoding, BOM and line endings of the file, and what is lost with
 * another encoding. What the dialog tells of a CSV file is in
 * `tests/ui/dialogs/csv/changes.test.ts`.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getLocale, setLocale, t } from '../../../src/app/i18n';
import { AppState } from '../../../src/app/state';
import { decodeTextFile } from '../../../src/core/interchange/text-file';
import { RsfDocument } from '../../../src/core/rsf/document';
import { Dialogs } from '../../../src/ui/dialogs';
import { shimDialogElement } from '../../support/dialog-shim';
import { utf8 } from '../../support/helpers';

function open(bytes: Uint8Array) {
  const { text, format } = decodeTextFile(bytes, 'text');
  const tab = new AppState().addTab(
    'app.txt',
    RsfDocument.fromSourceText('app.txt', 'text', text, 'app', 'en'),
    null,
  );
  tab.textFile = format;
  const choice = new Dialogs().chooseSaveOptions(tab, null);
  const dialog = document.querySelector('dialog')!;
  const [encoding, bom, lineEnding] = dialog.querySelectorAll('select');
  const choose = (select: HTMLSelectElement, value: string): void => {
    select.value = value;
    select.dispatchEvent(new Event('change'));
  };
  const warnings = (): string[] =>
    [...dialog.querySelectorAll<HTMLElement>('.callout-warning')]
      .filter((callout) => !callout.hidden)
      .map((callout) => callout.textContent);
  return { choice, dialog, encoding, bom, lineEnding, choose, warnings };
}

describe('save options of a text file', () => {
  const locale = getLocale();

  beforeEach(() => {
    document.body.textContent = '';
    setLocale('en');
    shimDialogElement();
  });

  afterEach(() => setLocale(locale));

  it('starts from how the file is written, and gives what was chosen', async () => {
    const { choice, dialog, encoding, bom, lineEnding, choose, warnings } = open(utf8('\ufeffa\r\nb'));
    const keep = t('dialog.saveOptions.keep');
    expect(encoding.options[0].text).toBe(`${keep} (UTF-8)`);
    expect(bom.options[0].text).toBe(`${keep} (${t('status.bom.yes')})`);
    expect(lineEnding.options[0].text).toBe(`${keep} (CRLF)`);
    // Nothing about cells, or about values a spreadsheet would run.
    expect(dialog.querySelector('.csv-save-effect-line')).toBeNull();
    expect(dialog.querySelector('details')).toBeNull();
    expect(warnings()).toEqual([]);

    choose(bom, 'remove');
    choose(lineEnding, 'lf');
    choose(encoding, 'shift_jis');
    expect(bom.disabled).toBe(true);
    expect(warnings()).toHaveLength(1);
    expect(warnings()[0]).toContain('unedited lines');
    choose(encoding, 'utf-8');
    expect(warnings()).toEqual([]);

    [...dialog.querySelectorAll('button')]
      .find((button) => button.textContent === t('dialog.saveOptions.save'))!
      .click();
    await expect(choice).resolves.toEqual({ encoding: 'utf-8', bom: 'remove', lineEnding: 'lf' });
  });

  it('warns that another encoding loses the bytes that are no character', () => {
    const { encoding, choose, warnings } = open(Uint8Array.from([...utf8('設定ファイル\n'), 0xff]));
    expect(warnings()).toEqual([]);
    choose(encoding, 'utf-16le');
    expect(warnings()).toHaveLength(2);
    expect(warnings()[1]).toContain('\ufffd');
  });

  it('names the characters another encoding cannot hold, without a cell', () => {
    void new Dialogs().confirmUnrepresentable('Shift_JIS', { chars: ['😀', '𠮷'] });
    const note = document.querySelector('dialog .dialog-note')!;
    expect(note.textContent).toBe('Characters: 😀 𠮷');
  });
});
