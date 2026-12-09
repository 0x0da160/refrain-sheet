// SPDX-License-Identifier: MIT
/**
 * View > Markdown > Edit Display Themes…: a panel beside the Markdown sheet
 * where the display theme is chosen, changed, copied, renamed, deleted,
 * exported and imported (design system D-46, D-53: a setting adjusted while
 * looking at the result is a panel). Every change shows in the sheet at once
 * and is kept in this browser (`app/markdown-theme.ts`).
 *
 * The built-in themes never change: the first change to one makes a copy of
 * it among the user's own themes, and the change goes there, so a built-in
 * theme is always there to go back to. Export and import are the
 * `markdown.exportTheme` and `markdown.importTheme` commands.
 */
import { Palette } from 'lucide';
import type { CommandId } from '../../app/commands';
import { t } from '../../app/i18n';
import {
  addUserMarkdownTheme,
  deleteUserMarkdownTheme,
  findMarkdownTheme,
  getMarkdownTheme,
  getMarkdownThemeId,
  listMarkdownThemes,
  setMarkdownThemeId,
  updateUserMarkdownTheme,
  type MarkdownThemeEntry,
} from '../../app/markdown-theme';
import {
  lowContrastPairs,
  MARKDOWN_APPEARANCES,
  MARKDOWN_COLOR_ROLES,
  MARKDOWN_EMPHASIS_STYLES,
  MARKDOWN_HEADING_SCALES,
  MARKDOWN_HEADING_STYLES,
  MARKDOWN_LINK_STYLES,
  MARKDOWN_TABLE_STYLES,
  MARKDOWN_THEME_FONTS,
  MARKDOWN_THEME_NAME_MAX,
  MARKDOWN_THEME_RANGES,
  readThemeSettings,
  type MarkdownThemeNumber,
  type MarkdownThemeSettings,
} from '../../core/markdown-theme';
import { colorField } from '../color-picker';
import { el } from '../dom';
import { formCheck, formField, formGrid, formSection } from './form-layout';
import { dialogButton, openDialog } from './shared';
import { openSidePanel } from './side-panel';

/** What the editor needs from the app: commands to run, the views to show a theme in, and theme changes made elsewhere. */
export interface MarkdownThemeEditorHost {
  run(id: CommandId): Promise<void>;
  /** Show theme `id` in the Markdown sheet's views (it is already chosen and stored). */
  show(id: string, theme: MarkdownThemeSettings): void;
  /** Call `listener` whenever the display may have changed (a theme chosen from the menu); returns the unsubscribe. */
  subscribe(listener: () => void): () => void;
}

type Mode = 'light' | 'dark';

/** A control the editor sets from the theme shown, and reads back into a change. */
interface Control {
  readonly element: HTMLElement;
  sync(settings: MarkdownThemeSettings): void;
}

/** The app's light or dark look now, so the colours edited first are the ones on screen. */
function appMode(): Mode {
  return document.documentElement.dataset.theme === 'light' ? 'light' : 'dark';
}

let seq = 0;

/** A slider with its value beside it, labelled like any form field. */
function rangeControl(
  key: MarkdownThemeNumber,
  label: string,
  format: (value: number) => string,
  onInput: (value: number) => void,
): { element: HTMLElement; input: HTMLInputElement; output: HTMLOutputElement } {
  const { min, max, step } = MARKDOWN_THEME_RANGES[key];
  const id = `md-theme-${key}-${++seq}`;
  const input = el('input', {
    className: 'md-theme-range-input',
    attrs: { type: 'range', id, min: String(min), max: String(max), step: String(step) },
  }) as HTMLInputElement;
  const output = el('output', { className: 'md-theme-range-value', attrs: { for: id } }) as HTMLOutputElement;
  input.addEventListener('input', () => {
    const value = Number(input.value);
    output.value = format(value);
    input.setAttribute('aria-valuetext', output.value);
    onInput(value);
  });
  const element = el('div', { className: 'form-field' }, [
    el('label', { className: 'form-field-label', text: label, attrs: { for: id } }),
    el('div', { className: 'md-theme-range' }, [input, output]),
  ]);
  return { element, input, output };
}

/** A short choice as a row of radio buttons under a legend. */
function choiceControl<T extends string>(
  key: string,
  label: string,
  choices: readonly T[],
  onPick: (choice: T) => void,
): { element: HTMLElement; set(choice: T): void } {
  const name = `md-theme-${key}-${++seq}`;
  const radios = choices.map((choice) => {
    const radio = el('input', { attrs: { type: 'radio', name, value: choice } }) as HTMLInputElement;
    radio.addEventListener('change', () => {
      if (radio.checked) {
        onPick(choice);
      }
    });
    return radio;
  });
  const element = el('fieldset', { className: 'form-field md-theme-choice' }, [
    el('legend', { className: 'form-field-label', text: label }),
    el(
      'div',
      { className: 'form-choices form-choices-inline' },
      radios.map((radio) => formCheck(radio, t(`dialog.markdownTheme.${key}.${radio.value}`))),
    ),
  ]);
  return {
    element,
    set: (choice) => {
      for (const radio of radios) {
        radio.checked = radio.value === choice;
      }
    },
  };
}

/** A font list. */
function fontControl(
  label: string,
  onPick: (font: MarkdownThemeSettings['font']) => void,
): { element: HTMLElement; select: HTMLSelectElement } {
  const select = el(
    'select',
    {},
    MARKDOWN_THEME_FONTS.map((font) =>
      el('option', { text: t(`dialog.markdownTheme.font.${font}`), attrs: { value: font } }),
    ),
  ) as HTMLSelectElement;
  select.addEventListener('change', () => onPick(select.value as MarkdownThemeSettings['font']));
  return { element: formField(label, select), select };
}

/**
 * The editor's state and controls: the theme shown, the colours being
 * changed (light or dark), and every control, which `syncAll` sets from the
 * theme and `edit` reads a change from.
 */
class MarkdownThemeEditor {
  private entry: MarkdownThemeEntry = getMarkdownTheme();
  private settings = readThemeSettings(this.entry);
  private mode: Mode = appMode();
  private readonly controls: Control[] = [];
  private readonly status = el('p', { className: 'dialog-note md-theme-status', attrs: { role: 'status' } });
  private readonly select = el('select', { attrs: { 'data-autofocus': 'true' } }) as HTMLSelectElement;
  private readonly nameInput = el('input', {
    attrs: {
      type: 'text',
      maxlength: String(MARKDOWN_THEME_NAME_MAX),
      autocomplete: 'off',
      spellcheck: 'false',
    },
  }) as HTMLInputElement;
  private readonly builtInNote = el('p', {
    className: 'dialog-note form-field-hint',
    text: t('dialog.markdownTheme.builtInNote'),
  });
  private readonly deleteButton = panelButton(
    t('dialog.markdownTheme.delete'),
    () => void this.deleteTheme(),
  );
  private readonly contrastNote = el('ul', {
    className: 'md-theme-contrast',
    attrs: { 'aria-live': 'polite' },
  });

  constructor(private readonly host: MarkdownThemeEditorHost) {
    this.select.addEventListener('change', () => {
      this.say('');
      this.choose(this.select.value);
    });
    this.nameInput.addEventListener('change', () => this.rename());
  }

  /** Fill the panel: the theme and its name, then each group of settings, then the file buttons. */
  build(body: HTMLElement, buttons: HTMLElement): void {
    body.classList.add('md-theme-editor');
    body.append(
      formSection(null, [
        formField(t('dialog.markdownTheme.theme'), this.select),
        el('div', { className: 'form-inline' }, [
          panelButton(t('dialog.markdownTheme.copy'), () => this.copyTheme()),
          this.deleteButton,
        ]),
        formField(t('dialog.markdownTheme.name'), this.nameInput),
        this.builtInNote,
        this.status,
      ]),
      this.textSection(),
      this.layoutSection(),
      formSection(t('dialog.markdownTheme.headings'), [
        this.choice('headingScale', MARKDOWN_HEADING_SCALES),
        this.choice('headingStyle', MARKDOWN_HEADING_STYLES),
      ]),
      formSection(t('dialog.markdownTheme.elements'), [
        this.choice('table', MARKDOWN_TABLE_STYLES),
        this.choice('emphasis', MARKDOWN_EMPHASIS_STYLES),
        this.choice('links', MARKDOWN_LINK_STYLES),
      ]),
      this.colorSection(),
    );
    buttons.append(
      dialogButton(t('dialog.markdownTheme.import'), false, false, () => {
        void this.host.run('markdown.importTheme').then(() => this.showChosen());
      }),
      dialogButton(
        t('dialog.markdownTheme.export'),
        false,
        false,
        () => void this.host.run('markdown.exportTheme'),
      ),
    );
    this.syncAll();
  }

  /** Show the chosen theme when it is not the one shown (chosen from the menu, or imported). */
  showChosen(): void {
    if (getMarkdownThemeId() !== this.entry.id) {
      this.entry = getMarkdownTheme();
      this.settings = readThemeSettings(this.entry);
      this.say('');
      this.syncAll();
    }
  }

  private say(text: string): void {
    this.status.textContent = text;
  }

  private fillList(): void {
    const themes = listMarkdownThemes();
    const group = (label: string, items: MarkdownThemeEntry[]): HTMLElement =>
      el(
        'optgroup',
        { attrs: { label } },
        items.map((theme) => el('option', { text: theme.name, attrs: { value: theme.id } })),
      );
    const own = themes.filter((theme) => !theme.builtIn);
    this.select.replaceChildren(
      group(
        t('dialog.markdownTheme.builtIn'),
        themes.filter((theme) => theme.builtIn),
      ),
      ...(own.length > 0 ? [group(t('dialog.markdownTheme.own'), own)] : []),
    );
    this.select.value = this.entry.id;
  }

  /** Set every control from the theme shown, and the name and buttons from what kind of theme it is. */
  private syncAll(): void {
    this.fillList();
    this.nameInput.value = this.entry.name;
    this.nameInput.disabled = this.entry.builtIn;
    this.builtInNote.hidden = !this.entry.builtIn;
    this.deleteButton.disabled = this.entry.builtIn;
    for (const control of this.controls) {
      control.sync(this.settings);
    }
    this.syncContrast();
  }

  private syncContrast(): void {
    const low = lowContrastPairs(this.settings.colors[this.mode]);
    this.contrastNote.replaceChildren(
      ...low.map((pair) =>
        el('li', {
          text: t('dialog.markdownTheme.lowContrast', {
            fg: t(`dialog.markdownTheme.color.${pair.fg}`),
            bg: t(`dialog.markdownTheme.color.${pair.bg}`),
            ratio: pair.ratio.toFixed(1),
            min: pair.min,
          }),
        }),
      ),
    );
    this.contrastNote.hidden = low.length === 0;
  }

  /** Choose theme `id` and show it. */
  private choose(id: string): void {
    const found = findMarkdownTheme(id) ?? getMarkdownTheme();
    setMarkdownThemeId(found.id);
    this.entry = found;
    this.settings = readThemeSettings(found);
    this.host.show(this.entry.id, this.settings);
    this.syncAll();
  }

  /** Add a copy of the theme shown with `settings`, and choose it; false when the user has too many themes. */
  private addCopy(settings: MarkdownThemeSettings): boolean {
    const copy = addUserMarkdownTheme(
      t('dialog.markdownTheme.copyName', { name: this.entry.name }),
      settings,
    );
    if (!copy) {
      this.say(t('notify.markdownTheme.tooMany'));
      return false;
    }
    this.say(t('dialog.markdownTheme.copied', { from: this.entry.name, name: copy.name }));
    this.choose(copy.id);
    return true;
  }

  /**
   * Change the theme shown. A built-in theme is copied first, and the copy
   * chosen, so the built-in one stays as it is.
   */
  private edit(change: (next: MarkdownThemeSettings) => void): void {
    const next = readThemeSettings(this.settings);
    change(next);
    if (this.entry.builtIn) {
      if (!this.addCopy(next)) {
        this.syncAll();
      }
      return;
    }
    updateUserMarkdownTheme(this.entry.id, next);
    this.settings = next;
    this.entry = { ...this.entry, ...next };
    this.host.show(this.entry.id, this.settings);
    this.syncContrast();
  }

  private copyTheme(): void {
    if (this.addCopy(this.settings)) {
      this.nameInput.focus();
      this.nameInput.select();
    }
  }

  private rename(): void {
    if (this.entry.builtIn) {
      return;
    }
    updateUserMarkdownTheme(this.entry.id, this.settings, this.nameInput.value);
    this.entry = findMarkdownTheme(this.entry.id) ?? this.entry;
    this.syncAll();
  }

  private async deleteTheme(): Promise<void> {
    if (this.entry.builtIn) {
      return;
    }
    const name = this.entry.name;
    const sure = await openDialog<boolean>(
      t('dialog.markdownTheme.deleteTitle'),
      false,
      (dialogBody, dialogButtons, close) => {
        dialogBody.append(el('p', { text: t('dialog.markdownTheme.deleteMessage', { name }) }));
        dialogButtons.append(
          dialogButton(t('dialog.markdownTheme.deleteCancel'), false, true, () => close(false)),
          dialogButton(t('dialog.markdownTheme.deleteConfirm'), true, false, () => close(true)),
        );
      },
      'sm',
    );
    if (!sure) {
      return;
    }
    deleteUserMarkdownTheme(this.entry.id);
    this.say(t('dialog.markdownTheme.deleted', { name }));
    this.choose('standard');
    this.select.focus();
  }

  // ----- The controls -----

  private range(key: MarkdownThemeNumber, label: string, format: (value: number) => string): HTMLElement {
    const made = rangeControl(key, label, format, (value) =>
      this.edit((next) => {
        next[key] = value;
      }),
    );
    this.controls.push({
      element: made.element,
      sync: (shown) => {
        made.input.value = String(shown[key]);
        made.output.value = format(shown[key]);
        made.input.setAttribute('aria-valuetext', made.output.value);
      },
    });
    return made.element;
  }

  private font(key: 'font' | 'headingFont', label: string): HTMLElement {
    const made = fontControl(label, (value) =>
      this.edit((next) => {
        next[key] = value;
      }),
    );
    this.controls.push({ element: made.element, sync: (shown) => (made.select.value = shown[key]) });
    return made.element;
  }

  private choice<K extends keyof MarkdownThemeSettings>(
    key: K,
    choices: readonly Extract<MarkdownThemeSettings[K], string>[],
  ): HTMLElement {
    const made = choiceControl(key, t(`dialog.markdownTheme.${key}`), choices, (value) =>
      this.edit((next) => {
        (next as unknown as Record<K, string>)[key] = value;
      }),
    );
    this.controls.push({
      element: made.element,
      sync: (shown) => made.set(shown[key] as Extract<MarkdownThemeSettings[K], string>),
    });
    return made.element;
  }

  private textSection(): HTMLElement {
    return formSection(t('dialog.markdownTheme.text'), [
      formGrid([
        this.font('font', t('dialog.markdownTheme.bodyFont')),
        this.font('headingFont', t('dialog.markdownTheme.headingFontLabel')),
      ]),
      this.range('size', t('dialog.markdownTheme.size'), (value) => `${value}%`),
      this.range('lineHeight', t('dialog.markdownTheme.lineHeight'), (value) => value.toFixed(2)),
      this.range(
        'letterSpacing',
        t('dialog.markdownTheme.letterSpacing'),
        (value) => `${value.toFixed(2)} em`,
      ),
    ]);
  }

  /** The line length (a number of characters, or the whole view) and the space between paragraphs. */
  private layoutSection(): HTMLElement {
    const measure = rangeControl(
      'measure',
      t('dialog.markdownTheme.measure'),
      (value) => t('dialog.markdownTheme.measureValue', { count: value }),
      (value) =>
        this.edit((next) => {
          next.measure = value;
        }),
    );
    const fullWidth = el('input', { attrs: { type: 'checkbox' } }) as HTMLInputElement;
    fullWidth.addEventListener('change', () =>
      this.edit((next) => {
        next.measure = fullWidth.checked ? 0 : Number(measure.input.value);
      }),
    );
    this.controls.push({
      element: measure.element,
      sync: (shown) => {
        const full = shown.measure === 0;
        fullWidth.checked = full;
        measure.input.disabled = full;
        measure.input.value = String(full ? MARKDOWN_THEME_RANGES.measure.max : shown.measure);
        measure.output.value = full
          ? t('dialog.markdownTheme.fullWidth')
          : t('dialog.markdownTheme.measureValue', { count: shown.measure });
      },
    });
    return formSection(t('dialog.markdownTheme.layout'), [
      measure.element,
      formCheck(fullWidth, t('dialog.markdownTheme.fullWidthCheck')),
      this.range('spacing', t('dialog.markdownTheme.spacing'), (value) => value.toFixed(2)),
    ]);
  }

  /** Light or dark, which colours are being changed, a warning for any pair that is hard to read, and the colours. */
  private colorSection(): HTMLElement {
    const modeChoice = choiceControl(
      'mode',
      t('dialog.markdownTheme.mode'),
      ['light', 'dark'] as const,
      (value) => {
        this.mode = value;
        for (const control of this.controls) {
          control.sync(this.settings);
        }
        this.syncContrast();
      },
    );
    this.controls.push({ element: modeChoice.element, sync: () => modeChoice.set(this.mode) });
    const swatches = MARKDOWN_COLOR_ROLES.map((role) => {
      const label = t(`dialog.markdownTheme.color.${role}`);
      const field = colorField(null, this.settings.colors[this.mode][role], label);
      field.addEventListener('change', () =>
        this.edit((next) => {
          next.colors[this.mode][role] = field.value.toUpperCase();
        }),
      );
      this.controls.push({ element: field, sync: (shown) => (field.value = shown.colors[this.mode][role]) });
      return formField(label, field);
    });
    return formSection(t('dialog.markdownTheme.colors'), [
      this.choice('appearance', MARKDOWN_APPEARANCES),
      modeChoice.element,
      this.contrastNote,
      el('div', { className: 'md-theme-swatches' }, swatches),
    ]);
  }
}

function panelButton(label: string, onClick: () => void): HTMLButtonElement {
  const button = el('button', { className: 'panel-button', text: label, attrs: { type: 'button' } });
  button.addEventListener('click', onClick);
  return button as HTMLButtonElement;
}

/**
 * Open the editor (once: asking again brings the open one forward). The
 * panel's × closes it; changes are already kept.
 */
export function openMarkdownThemeEditor(host: MarkdownThemeEditorHost): void {
  let unsubscribe = (): void => {};
  void openSidePanel<null>(
    { title: t('dialog.markdownTheme.title'), icon: Palette, fallback: null, key: 'markdown-themes' },
    (body, buttons) => {
      const editor = new MarkdownThemeEditor(host);
      editor.build(body, buttons);
      // A theme chosen from the menu while the panel is open shows here too.
      unsubscribe = host.subscribe(() => editor.showChosen());
    },
  ).then(() => unsubscribe());
}
