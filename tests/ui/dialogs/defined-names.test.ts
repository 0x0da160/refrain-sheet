// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/** The Defined Names panel: its form, its list, and what it does when the names change. */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getLocale, setLocale, t } from '../../../src/app/i18n';
import type {
  DefinedNameDraft,
  DefinedNameEntry,
  DefinedNamesInput,
} from '../../../src/app/ports/defined-names-port';
import { showDefinedNames } from '../../../src/ui/dialogs/defined-names';

const locale = getLocale();
beforeEach(() => {
  document.body.textContent = '';
  setLocale('en');
});
afterEach(() => setLocale(locale));

const text = (key: string, params?: Record<string, string | number>): string =>
  t(`dialog.names.${key}`, params);

const entry = (name: string, more: Partial<DefinedNameEntry> = {}): DefinedNameEntry => ({
  id: name,
  name,
  meaning: `=Data!$A$1`,
  sheetId: null,
  comment: '',
  isPlace: true,
  ...more,
});

function open(names: DefinedNameEntry[] = []) {
  let list = names;
  let changed = (): void => {};
  let watched = 0;
  const log: string[] = [];
  const saved: Array<[DefinedNameDraft, string | null]> = [];
  const input: DefinedNamesInput = {
    from: () => ({ sheetId: 's1', row: 1, col: 1 }),
    entries: (_, search, most) => {
      const found = list.filter(({ name }) => name.includes(search));
      return { list: found.slice(0, most), count: found.length };
    },
    entry: (id) => list.find((own) => own.id === id) ?? null,
    sheets: () => [
      { id: 's1', name: 'Data' },
      { id: 's2', name: 'Rates' },
    ],
    selected: () => '=Data!$B$2:$B$9',
    isRelative: (meaning) => meaning.startsWith('=') && !meaning.includes('$'),
    check: ({ name, meaning }) => (name === '' ? 'noName' : meaning === '' ? 'noMeaning' : null),
    save: async (draft, _, of) => {
      saved.push([draft, of]);
      list = [...list.filter(({ id }) => id !== of), entry(draft.name, draft)];
      changed();
      return draft.name;
    },
    remove: (id) => log.push(`remove ${id}`),
    show: (id) => log.push(`show ${id}`),
    onChange: (listener) => {
      changed = listener;
      watched += 1;
      return () => (watched -= 1);
    },
  };
  void showDefinedNames(input);
  const panel = document.querySelector<HTMLElement>('.side-panel')!;
  const field = (name: string): HTMLInputElement => panel.querySelector(`#defined-name${name}`)!;
  return {
    panel,
    field,
    log,
    saved,
    watched: () => watched,
    set(name: string, value: string): void {
      field(name).value = value;
      field(name).dispatchEvent(new Event('input', { bubbles: true }));
    },
    button: (label: string): HTMLButtonElement =>
      [...panel.querySelectorAll('button')].find(
        (own) => own.textContent === label || own.getAttribute('aria-label') === label,
      )!,
    error: () => panel.querySelector('.dialog-error')!.textContent,
    rows: () => [...panel.querySelectorAll('.choice-name')].map((own) => own.textContent),
    change(next: DefinedNameEntry[]): void {
      list = next;
      changed();
    },
    settle: () => new Promise((resolve) => setTimeout(resolve)),
  };
}

describe('the Defined Names panel', () => {
  it('starts with a new name for the selected cells, and says nothing before it is touched', () => {
    const panel = open();
    expect([panel.field('').value, panel.field('-meaning').value]).toEqual(['', '=Data!$B$2:$B$9']);
    expect([panel.error(), panel.button(text('add')).disabled]).toEqual(['', true]);
    expect(panel.panel.querySelector('.empty-state')!.textContent).toBe(text('none'));
    expect(panel.button(text('new')).hidden).toBe(true);
    panel.set('-meaning', '');
    expect(panel.error()).toBe(text('problem.noName'));
  });

  it('adds a name and is ready for the next one', async () => {
    const panel = open();
    panel.set('', 'Sales');
    panel.set('-comment', 'by month');
    panel.set('-scope', 's2');
    panel.button(text('add')).click();
    await panel.settle();
    expect(panel.saved).toEqual([
      [{ name: 'Sales', meaning: '=Data!$B$2:$B$9', sheetId: 's2', comment: 'by month' }, null],
    ]);
    expect(panel.rows()).toEqual(['Sales']);
    expect(panel.panel.querySelector('.choice .badge')!.textContent).toBe(
      text('ofSheet', { sheet: 'Rates' }),
    );
    expect([panel.field('').value, panel.field('-scope').value]).toEqual(['', '']);
    expect(document.activeElement).toBe(panel.field(''));
  });

  it('changes one of the list, whose worksheet stays', async () => {
    const panel = open([entry('Rate', { sheetId: 's1', comment: 'tax' }), entry('Sales')]);
    panel.button(text('edit', { name: 'Rate' })).click();
    expect(panel.panel.querySelector('.form-lead')!.textContent).toBe(text('editing', { name: 'Rate' }));
    expect(['', '-meaning', '-comment', '-scope'].map((name) => panel.field(name).value)).toEqual([
      'Rate',
      '=Data!$A$1',
      'tax',
      's1',
    ]);
    expect([panel.field('-scope').disabled, panel.button(text('save')).disabled]).toEqual([true, true]);
    expect(panel.panel.querySelector('.choice.current .choice-name')!.textContent).toBe('Rate');
    panel.set('-meaning', '=0.5');
    panel.button(text('save')).click();
    await panel.settle();
    expect(panel.saved[0]).toEqual([
      { name: 'Rate', meaning: '=0.5', sheetId: 's1', comment: 'tax' },
      'Rate',
    ]);
    expect(panel.field('').value).toBe('');
  });

  it('can turn from a name to a new one', () => {
    const panel = open([entry('Rate')]);
    panel.button(text('edit', { name: 'Rate' })).click();
    panel.button(text('new')).click();
    expect([panel.field('').value, panel.field('-scope').disabled]).toEqual(['', false]);
    expect(panel.button(text('add')).disabled).toBe(true);
  });

  it('says for which cell references without $ are shown', () => {
    const panel = open();
    const note = panel.panel.querySelector<HTMLElement>('.form-layout .dialog-note')!;
    expect(note.hidden).toBe(true);
    panel.set('-meaning', '=B1');
    expect(note.textContent).toBe(text('relative', { cell: 'B2' }));
    panel.button(text('useSelection')).click();
    expect([panel.field('-meaning').value, note.hidden]).toEqual(['=Data!$B$2:$B$9', true]);
  });

  it('shows and deletes names, and only those of cells can be shown', () => {
    const panel = open([entry('Rate', { isPlace: false }), entry('Sales')]);
    expect(panel.button(text('show', { name: 'Rate' }))).toBeUndefined();
    panel.button(text('show', { name: 'Sales' })).click();
    panel.button(text('remove', { name: 'Rate' })).click();
    expect(panel.log).toEqual(['show Sales', 'remove Rate']);
  });

  it('keeps what is being entered when the names change, and lets go of a name that is gone', () => {
    const panel = open([entry('Rate'), entry('Sales')]);
    panel.set('', 'New');
    panel.change([entry('Rate')]);
    expect([panel.field('').value, panel.rows()]).toEqual(['New', ['Rate']]);
    panel.button(text('edit', { name: 'Rate' })).click();
    panel.change([]);
    expect([panel.field('').value, panel.rows()]).toEqual(['', []]);
  });

  it('has a search over many names, and lists only so many', () => {
    const few = open([entry('Rate')]);
    expect(few.panel.querySelector<HTMLElement>('.search-field')!.hidden).toBe(true);
    few.change(Array.from({ length: 250 }, (_, i) => entry(`Name_${i}`)));
    expect(few.rows()).toHaveLength(200);
    expect(few.panel.textContent).toContain(text('rest', { n: 50 }));
    const search = few.panel.querySelector<HTMLInputElement>('.search-field input')!;
    search.value = 'Name_24';
    search.dispatchEvent(new Event('input', { bubbles: true }));
    expect(few.rows()).toHaveLength(11);
    search.value = 'nothing';
    search.dispatchEvent(new Event('input', { bubbles: true }));
    expect(few.panel.querySelector('.empty-state')!.textContent).toBe(text('noneFound'));
  });

  it('stops watching the names when it is closed', async () => {
    const panel = open();
    expect(panel.watched()).toBe(1);
    panel.button(t('dialog.sidePanel.close')).click();
    await panel.settle();
    expect(panel.watched()).toBe(0);
  });
});
