// SPDX-License-Identifier: MIT
/**
 * The Defined Names panel (Insert > Defined Names…): a form for one name, a
 * new one or one picked from the list of the file's names below it. What the
 * user does counts at once, and the panel stays open.
 */
import { Crosshair, Pencil, Tag, Trash2 } from 'lucide';
import { t } from '../../app/i18n';
import type {
  DefinedNameDraft,
  DefinedNameEntry,
  DefinedNamesInput,
  NamedFrom,
} from '../../app/ports/defined-names-port';
import { cellLabel } from '../../core/formula';
import { MAX_NAME_LENGTH } from '../../core/formula/names';
import { MAX_NAME_COMMENT } from '../../core/workbook/names';
import { iconButton, oneAtATime, textButton } from '../components/button';
import { emptyState } from '../components/empty-state';
import { searchField } from '../components/search-field';
import { el } from '../dom';
import { formField, formFieldWithStatus, formSection, textInput } from './form-layout';
import { dialogButton, submitOnEnter } from './shared';
import { openSidePanel } from './side-panel';

/** Most names that are listed at once: a search finds the others. */
const MOST_LISTED = 200;
/** So few names need no search. */
const SEARCHED_FROM = 10;

const label = (key: string, params?: Record<string, string | number>): string =>
  t(`dialog.names.${key}`, params);

export async function showDefinedNames(input: DefinedNamesInput): Promise<void> {
  let dispose = (): void => {};
  await openSidePanel<null>(
    { title: label('title'), icon: Tag, fallback: null, key: 'defined-names' },
    (body, buttons) => {
      dispose = new NamesPanel(input).build(body, buttons);
    },
  );
  dispose();
}

class NamesPanel {
  private readonly name = textInput('defined-name', {
    autocomplete: 'off',
    spellcheck: 'false',
    maxlength: String(MAX_NAME_LENGTH),
    'data-autofocus': 'true',
  });
  private readonly meaning = textInput('defined-name-meaning', { autocomplete: 'off', spellcheck: 'false' });
  private readonly scope = el('select', { attrs: { id: 'defined-name-scope' } });
  private readonly comment = textInput('defined-name-comment', {
    autocomplete: 'off',
    maxlength: String(MAX_NAME_COMMENT),
  });
  private readonly lead = el('p', { className: 'form-lead' });
  private readonly another = textButton({ label: label('new'), small: true, onClick: () => this.aim(null) });
  private readonly relative = el('p', { className: 'dialog-note', attrs: { role: 'status' } });
  private readonly problem = el('p', {
    className: 'dialog-error',
    attrs: { role: 'status', 'aria-live': 'polite' },
  });
  private readonly submitButton = dialogButton('', true, false, () => this.submit());
  private readonly search = searchField({ label: label('search') });
  private readonly heading = el('h3', { className: 'form-section-title' });
  private readonly items = el('ul', { className: 'choice-list' });
  private readonly rest = el('p', { className: 'dialog-note' });

  /** The name the form is for, or null for a new one. */
  private target: string | null = null;
  /** The cell what the name stands for is shown and entered for. */
  private from: NamedFrom;
  /** The form as it was filled in, to tell whether the user changed it. */
  private filled = '';

  constructor(private readonly input: DefinedNamesInput) {
    this.from = input.from();
  }

  /** Fill the panel; returns what ends its watch over the names. */
  build(body: HTMLElement, buttons: HTMLElement): () => void {
    const select = textButton({
      label: label('useSelection'),
      small: true,
      onClick: () => {
        this.meaning.value = this.input.selected();
        this.refresh();
      },
    });
    const form = el('div', { className: 'form-layout' }, [
      formSection(null, [
        formField(label('name'), this.name),
        formFieldWithStatus(label('meaning'), this.meaning, this.relative, label('meaningHint')),
        el('div', { className: 'form-inline' }, [select]),
        formField(label('scope'), this.scope),
        formField(label('comment'), this.comment),
      ]),
    ]);
    form.addEventListener('input', () => this.refresh());
    form.addEventListener('change', () => this.refresh());
    submitOnEnter(form, () => this.submit());
    this.search.input.addEventListener('input', () => this.drawList());
    body.append(
      el('div', { className: 'form-inline form-inline-spread' }, [this.lead, this.another]),
      form,
      this.problem,
      formSection(null, [this.heading, this.search.element, this.items, this.rest]),
    );
    buttons.append(this.submitButton);
    this.aim(null);
    return this.input.onChange(() => this.follow());
  }

  private draft(): DefinedNameDraft {
    return {
      name: this.name.value,
      meaning: this.meaning.value,
      sheetId: this.scope.value || null,
      comment: this.comment.value,
    };
  }

  /** Turn the form to a name of the list, or to a new one for the selected cells. */
  private aim(id: string | null): void {
    this.from = this.input.from();
    const own = id === null ? null : this.input.entry(id, this.from);
    this.target = own?.id ?? null;
    this.name.value = own?.name ?? '';
    this.meaning.value = own?.meaning ?? this.input.selected();
    this.comment.value = own?.comment ?? '';
    this.drawScopes(own);
    this.lead.textContent = own ? label('editing', { name: own.name }) : label('lead');
    this.another.hidden = own === null;
    this.submitButton.textContent = label(own ? 'save' : 'add');
    this.filled = JSON.stringify(this.draft());
    this.refresh();
    this.drawList();
  }

  /** Where the name counts, which is settled when it is made. */
  private drawScopes(own: DefinedNameEntry | null): void {
    const chosen = own?.sheetId ?? '';
    this.scope.replaceChildren(
      el('option', { text: label('scopeFile'), attrs: { value: '' } }),
      ...this.input.sheets().map(({ id, name }) => el('option', { text: name, attrs: { value: id } })),
    );
    this.scope.value = chosen;
    this.scope.disabled = own !== null;
  }

  private refresh(): void {
    const draft = this.draft();
    const isChanged = JSON.stringify(draft) !== this.filled;
    const problem = this.input.check(draft, this.from, this.target);
    this.problem.textContent = problem && isChanged ? label(`problem.${problem}`) : '';
    this.submitButton.disabled = problem !== null || !isChanged;
    this.relative.textContent = this.input.isRelative(draft.meaning)
      ? label('relative', { cell: cellLabel(this.from.row, this.from.col) })
      : '';
    this.relative.hidden = this.relative.textContent === '';
  }

  private readonly submit = oneAtATime(async () => {
    if (this.submitButton.disabled) {
      return;
    }
    if ((await this.input.save(this.draft(), this.from, this.target)) !== null) {
      this.aim(null);
      this.name.focus();
    }
  });

  /** The names changed, by this panel or not: what the user is entering stays. */
  private follow(): void {
    if (this.target !== null && !this.input.entry(this.target, this.from)) {
      this.aim(null);
      return;
    }
    if (this.target === null) {
      const { value } = this.scope;
      this.drawScopes(null);
      this.scope.value = [...this.scope.options].some((option) => option.value === value) ? value : '';
    }
    this.refresh();
    this.drawList();
  }

  private drawList(): void {
    const { list, count } = this.input.entries(this.from, this.search.input.value, MOST_LISTED);
    const isSearched = this.search.input.value.trim() !== '';
    this.search.element.hidden = !isSearched && count < SEARCHED_FROM;
    this.heading.textContent = label('list', { n: count });
    this.items.replaceChildren(
      ...(count === 0
        ? [emptyState(label(isSearched ? 'noneFound' : 'none'), 'li')]
        : list.map((entry) => this.row(entry))),
    );
    this.rest.textContent = label('rest', { n: count - list.length });
    this.rest.hidden = count === list.length;
  }

  private row({ id, name, meaning, sheetId, comment, isPlace }: DefinedNameEntry): HTMLElement {
    const button = (key: string, icon: typeof Pencil, onClick: () => void): HTMLButtonElement =>
      iconButton({ label: label(key, { name }), icon, small: true, onClick });
    const sheet = this.input.sheets().find((own) => own.id === sheetId);
    const text = el('span', { className: 'choice-text' }, [
      el('span', { className: 'choice-name', text: name }),
      el('span', { className: 'choice-note', text: meaning }),
      ...(comment ? [el('span', { className: 'choice-note', text: comment })] : []),
      ...(sheet
        ? [el('span', { className: 'badge badge-outlined', text: label('ofSheet', { sheet: sheet.name }) })]
        : []),
    ]);
    return el('li', { className: id === this.target ? 'choice current' : 'choice' }, [
      text,
      el('span', { className: 'choice-buttons' }, [
        ...(isPlace ? [button('show', Crosshair, () => this.input.show(id))] : []),
        button('edit', Pencil, () => {
          this.aim(id);
          // The list is below the form, which may be out of sight then.
          this.name.focus();
          this.lead.scrollIntoView?.({ block: 'nearest' });
        }),
        button('remove', Trash2, () => this.input.remove(id)),
      ]),
    ]);
  }
}
