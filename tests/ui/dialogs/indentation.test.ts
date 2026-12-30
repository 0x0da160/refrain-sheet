// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * The dialog of Edit > Lines > Indentation… (`src/ui/dialogs/indentation.ts`):
 * what it offers for each kind of text, and what it answers. What the editor
 * does with the answer is in `tests/ui/source/line-edits.test.ts`.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getLocale, setLocale, t } from '../../../src/app/i18n';
import type { IndentationDialogInput } from '../../../src/app/ports/source-port';
import { Dialogs } from '../../../src/ui/dialogs';
import { shimDialogElement } from '../../support/dialog-shim';

function open(input: Partial<IndentationDialogInput> = {}) {
  const choice = new Dialogs().chooseIndentation({
    current: { tabs: false, width: 2 },
    kind: 'text',
    readOnly: false,
    ...input,
  });
  const dialog = document.querySelector('dialog')!;
  const segment = (key: string): HTMLElement | undefined =>
    [...dialog.querySelectorAll<HTMLElement>('label, button')].find((each) => each.textContent === t(key));
  const press = (key: string): void => segment(key)!.click();
  const notes = (): string[] =>
    [...dialog.querySelectorAll<HTMLElement>('.dialog-note')]
      .filter((note) => !note.hidden)
      .map((note) => note.textContent);
  const width = dialog.querySelector('select')!;
  const convert = dialog.querySelector<HTMLInputElement>('input[type="checkbox"]');
  return { choice, dialog, segment, press, notes, width, convert };
}

describe('the Indentation dialog', () => {
  const locale = getLocale();

  beforeEach(() => {
    document.body.textContent = '';
    setLocale('en');
    shimDialogElement();
  });

  afterEach(() => setLocale(locale));

  it('starts with what the text has, and answers what was chosen', async () => {
    const { choice, dialog, press, notes, width, convert } = open();
    expect(width.value).toBe('2');
    expect(dialog.textContent).toContain(t('indentation.spaceWidth'));
    expect(notes()).not.toContain(t('indentation.tabWidth.hint'));

    press('indentation.tabs');
    expect(dialog.textContent).toContain(t('indentation.tabWidth'));
    expect(notes()).toContain(t('indentation.tabWidth.hint'));
    expect(width.value).toBe('4'); // the width tabs have in every file
    width.value = '8';
    convert!.click();
    press('indentation.apply');
    expect(await choice).toEqual({ indentation: { tabs: true, width: 8 }, convert: true });
  });

  it('leaves the lines alone unless asked, and answers nothing when cancelled', async () => {
    const first = open({ current: { tabs: true, width: 4 } });
    first.press('indentation.apply');
    expect(await first.choice).toEqual({ indentation: { tabs: true, width: 4 }, convert: false });
    document.body.textContent = '';
    const second = open();
    second.press('indentation.cancel');
    expect(await second.choice).toBeNull();
  });

  it('cannot change the lines of a protected text, and says why', () => {
    const { convert, notes } = open({ readOnly: true });
    expect(convert!.disabled).toBe(true);
    expect(notes()).toContain(t('menu.source.readOnlyTooltip'));
  });

  it('offers no tabs in YAML, and leaves its lines and those of Markdown to their own ways', () => {
    const yaml = open({ kind: 'yaml' });
    expect(yaml.segment('indentation.tabs')).toBeUndefined();
    expect(yaml.convert).toBeNull();
    expect(yaml.notes()).toEqual([t('indentation.yaml.hint')]);
    document.body.textContent = '';
    const markdown = open({ kind: 'markdown' });
    expect(markdown.segment('indentation.tabs')).toBeDefined();
    expect(markdown.convert).toBeNull();
    document.body.textContent = '';
    expect(open({ kind: 'json' }).notes()).toContain(t('indentation.json.hint'));
  });
});
