// SPDX-License-Identifier: MIT
/**
 * The Data > Clean Up Values dialogs: one per tool, all laid out the same.
 * What the tool does, which cells it works on, its options, and then a live
 * count and a short before-and-after list of the cells the options would
 * change. Nothing is written until the button that names the count is
 * pressed; the command layer counts (`CleanUpDialogInput.preview`) and
 * applies. On a text sheet the dialog counts lines instead of cells. Every
 * value is shown as text, never as HTML.
 */
import type { CleanUpChoice, CleanUpDialogInput, CleanUpPreview } from '../../app/ports/ui-port';
import { t } from '../../app/i18n';
import { MAX_PAD_DIGITS, MIN_PAD_DIGITS, type CleanUpOptions, type WidthChange } from '../../core/clean-up';
import { callout } from '../callout';
import { Undo2 } from 'lucide';
import { el } from '../dom';
import { tFormatted } from '../formatted-text';
import { formCheck, formField, formGrid } from './form-layout';
import { dialogButton, helpDetails, openDialog, submitOnEnter } from './shared';

/** How long typing pauses before the count is taken again. */
const TYPING_DELAY_MS = 200;

/** A value longer than this shows its start and an ellipsis; its tooltip has all of it. */
const VALUE_PREVIEW_CHARS = 200;

const number = (n: number): string => n.toLocaleString('en-US');

/** A tool's own fields, and how to read the options they describe. */
interface ToolFields {
  nodes: HTMLElement[];
  /** The first field, focused when the dialog opens. */
  first: HTMLElement | null;
  /** Fields typed into: the count waits for a pause. */
  typed: HTMLInputElement[];
  /** Fields chosen from: the count is taken at once. */
  chosen: HTMLElement[];
  options(): CleanUpOptions;
}

function select(options: Array<[string, string]>, value: string): HTMLSelectElement {
  const node = el('select');
  for (const [optionValue, key] of options) {
    node.append(el('option', { text: t(key), attrs: { value: optionValue } }));
  }
  node.value = value;
  return node;
}

function checkbox(): HTMLInputElement {
  return el('input', { attrs: { type: 'checkbox' } });
}

const WIDTH_CHOICES = (first: WidthChange, second: WidthChange): Array<[string, string]> => [
  [first, `cleanUp.width.${first}`],
  [second, `cleanUp.width.${second}`],
  ['keep', 'cleanUp.width.keep'],
];

function toolFields(input: CleanUpDialogInput): ToolFields {
  switch (input.tool) {
    case 'trim':
      return { nodes: [], first: null, typed: [], chosen: [], options: () => ({ tool: 'trim' }) };
    case 'width': {
      const alphanumeric = select(WIDTH_CHOICES('half', 'full'), 'half');
      const katakana = select(WIDTH_CHOICES('full', 'half'), 'full');
      return {
        nodes: [
          formGrid([
            formField(t('cleanUp.width.alphanumeric'), alphanumeric),
            formField(t('cleanUp.width.katakana'), katakana),
          ]),
        ],
        first: alphanumeric,
        typed: [],
        chosen: [alphanumeric, katakana],
        options: () => ({
          tool: 'width',
          alphanumeric: alphanumeric.value as WidthChange,
          katakana: katakana.value as WidthChange,
        }),
      };
    }
    case 'case': {
      const to = select(
        [
          ['upper', 'cleanUp.case.upper'],
          ['lower', 'cleanUp.case.lower'],
        ],
        'upper',
      );
      return {
        nodes: [formField(t('cleanUp.case.to'), to)],
        first: to,
        typed: [],
        chosen: [to],
        options: () => ({ tool: 'case', to: to.value === 'lower' ? 'lower' : 'upper' }),
      };
    }
    case 'lineBreaks': {
      const joinWith = select(
        [
          ['space', 'cleanUp.lineBreaks.space'],
          ['none', 'cleanUp.lineBreaks.none'],
        ],
        'space',
      );
      return {
        nodes: [formField(t('cleanUp.lineBreaks.joinWith'), joinWith)],
        first: joinWith,
        typed: [],
        chosen: [joinWith],
        options: () => ({ tool: 'lineBreaks', joinWith: joinWith.value === 'none' ? 'none' : 'space' }),
      };
    }
    case 'zeroPad': {
      const digits = el('input', {
        attrs: {
          type: 'number',
          min: String(MIN_PAD_DIGITS),
          max: String(MAX_PAD_DIGITS),
          step: '1',
          inputmode: 'numeric',
        },
      });
      digits.value = String(input.defaultDigits);
      return {
        nodes: [
          formField(
            t('cleanUp.zeroPad.digits'),
            digits,
            t('cleanUp.zeroPad.digitsHint', { min: MIN_PAD_DIGITS, max: MAX_PAD_DIGITS }),
          ),
          callout('warning', tFormatted('cleanUp.zeroPad.warning')),
        ],
        first: digits,
        typed: [digits],
        chosen: [],
        options: () => ({ tool: 'zeroPad', digits: digits.value.trim() === '' ? NaN : Number(digits.value) }),
      };
    }
    case 'replace': {
      const find = el('input', { attrs: { type: 'text' } });
      const replacement = el('input', { attrs: { type: 'text' } });
      const matchCase = checkbox();
      const regex = checkbox();
      return {
        nodes: [
          formField(t('cleanUp.replace.find'), find),
          formField(t('cleanUp.replace.with'), replacement),
          formCheck(matchCase, t('find.matchCase')),
          formCheck(regex, t('find.regex')),
        ],
        first: find,
        typed: [find, replacement],
        chosen: [matchCase, regex],
        options: () => ({
          tool: 'replace',
          find: find.value,
          replacement: replacement.value,
          matchCase: matchCase.checked,
          regex: regex.checked,
        }),
      };
    }
  }
}

/** Why the options cannot run, in words. */
function errorText(preview: Extract<CleanUpPreview, { ok: false }>): string {
  switch (preview.error) {
    case 'emptyFind':
      return t('cleanUp.error.emptyFind');
    case 'findTooLong':
      return t('find.tooLong', { max: preview.detail });
    case 'invalidPattern':
      return t('find.invalidRegex', { error: preview.detail });
    case 'patternTooSlow':
      return t('find.replaceTooSlow');
    case 'digitsOutOfRange':
      return t('cleanUp.error.digitsOutOfRange', { min: MIN_PAD_DIGITS, max: MAX_PAD_DIGITS });
  }
}

/**
 * One value as stored, with any spaces before or after it marked, since
 * those are what trimming removes and are otherwise invisible.
 */
function valueCell(value: string): { cell: HTMLElement; marked: boolean } {
  if (value === '') {
    return {
      cell: el('td', {}, [el('span', { className: 'csv-changes-empty', text: t('csvChanges.empty') })]),
      marked: false,
    };
  }
  const chars = Array.from(value);
  const shown =
    chars.length > VALUE_PREVIEW_CHARS ? `${chars.slice(0, VALUE_PREVIEW_CHARS).join('')}…` : value;
  const cell = el('td', {
    className: 'csv-changes-value',
    attrs: shown === value ? {} : { 'data-tooltip': value },
  });
  const [, lead, middle, trail] = /^(\s*)([\s\S]*?)(\s*)$/.exec(shown)!;
  const space = (text: string): HTMLElement => el('span', { className: 'clean-up-space', text });
  if (lead) cell.append(space(lead));
  if (middle) cell.append(middle);
  if (trail) cell.append(space(trail));
  return { cell, marked: lead !== '' || trail !== '' };
}

/** The words of the dialog that name what it counts. */
function wordsFor(
  counts: CleanUpDialogInput['counts'],
): (name: string, values?: Record<string, string | number>) => string {
  const group = counts === 'lines' ? 'cleanUp.lines' : 'cleanUp';
  return (name, values) => t(`${group}.${name}`, values);
}

/**
 * The first cells a change makes (on a text, lines), before and after, with a
 * note on the rest and on the shading of spaces; Fix Cells shows its examples
 * this way too.
 */
export function sampleTable(
  sample: ReadonlyArray<{ cell: string; before: string; after: string }>,
  changes: number,
  counts: CleanUpDialogInput['counts'] = 'cells',
): HTMLElement[] {
  const words = wordsFor(counts);
  const body = el('tbody');
  let marked = false;
  for (const change of sample) {
    const before = valueCell(change.before);
    const after = valueCell(change.after);
    marked ||= before.marked || after.marked;
    body.append(
      el('tr', {}, [el('th', { text: change.cell, attrs: { scope: 'row' } }), before.cell, after.cell]),
    );
  }
  const caption = words('sampleCaption', { n: sample.length });
  const nodes: HTMLElement[] = [
    el(
      'div',
      {
        className: 'table-frame csv-changes-list',
        attrs: { tabindex: '0', role: 'region', 'aria-label': caption },
      },
      [
        el('table', { className: 'data-table csv-changes-table' }, [
          el('caption', { className: 'visually-hidden', text: caption }),
          el('thead', {}, [
            el('tr', {}, [
              el('th', {
                text: t(counts === 'lines' ? 'cleanUp.lines.line' : 'csvChanges.cell'),
                attrs: { scope: 'col' },
              }),
              el('th', { text: t('csvChanges.before'), attrs: { scope: 'col' } }),
              el('th', { text: t('csvChanges.after'), attrs: { scope: 'col' } }),
            ]),
          ]),
          body,
        ]),
      ],
    ),
  ];
  if (changes > sample.length) {
    nodes.push(
      el('p', {
        className: 'dialog-note',
        text: words('sampleMore', { n: number(changes - sample.length) }),
      }),
    );
  }
  if (marked) {
    nodes.push(el('p', { className: 'dialog-note', text: words('spaceLegend') }));
  }
  return nodes;
}

/**
 * A Clean Up Values dialog. Resolves with the confirmed options, or null
 * when cancelled. The count is taken again whenever an option changes (after
 * a pause in typing), and the button that applies stays off until the count
 * for the options on screen is in and something would change.
 */
export function chooseCleanUp(input: CleanUpDialogInput): Promise<CleanUpChoice | null> {
  const { tool, counts } = input;
  const words = wordsFor(counts);
  return openDialog<CleanUpChoice | null>(
    t(`cleanUp.${tool}.title`),
    null,
    (body, buttons, close) => {
      const fields = toolFields(input);
      const keepFirstRow = checkbox();
      keepFirstRow.checked = input.offerKeepFirstRow;
      const status = el('p', { attrs: { role: 'status', 'aria-live': 'polite' } });
      const notes = el('div');
      const sample = el('div');
      const apply = dialogButton(words('applyIdle'), true, false, () => commit());
      apply.disabled = true;

      body.append(
        el('p', { text: t(`cleanUp.${tool}.intro`) }),
        el('p', {
          text: counts === 'lines' ? input.targetLabel : t('cleanUp.target', { target: input.targetLabel }),
        }),
      );
      if (input.offerKeepFirstRow) {
        body.append(formCheck(keepFirstRow, t('cleanUp.keepFirstRow')));
      }
      body.append(...fields.nodes, status, notes, sample);
      body.append(callout('tip', tFormatted('cleanUp.undoNote'), Undo2));
      body.append(
        helpDetails(
          tFormatted(`cleanUp.${tool}.help`),
          tFormatted(counts === 'lines' ? 'cleanUp.lines.help' : 'cleanUp.help.common'),
        ),
      );

      let ready: CleanUpChoice | null = null;
      let sequence = 0;
      let timer: ReturnType<typeof setTimeout> | null = null;

      const show = (preview: CleanUpPreview): void => {
        notes.replaceChildren();
        sample.replaceChildren();
        if (!preview.ok) {
          // An empty Find field is where Replace in Column starts, not a mistake: it asks in plain text.
          status.className = preview.error === 'emptyFind' ? '' : 'dialog-error';
          status.textContent = errorText(preview);
          return;
        }
        status.className = '';
        status.textContent =
          preview.changes === 0
            ? words('none')
            : words('summary', { n: number(preview.changes), cells: number(preview.cells) });
        const note = (text: string): void => void notes.append(el('p', { className: 'dialog-note', text }));
        if (input.hiddenRows > 0) note(t('cleanUp.hiddenRows', { n: number(input.hiddenRows) }));
        if (preview.formulas > 0) note(t('cleanUp.formulas', { n: number(preview.formulas) }));
        if (preview.notDigits > 0) note(t('cleanUp.notDigits', { n: number(preview.notDigits) }));
        if (preview.changes > 0) sample.append(...sampleTable(preview.sample, preview.changes, counts));
      };

      /** Take the count for the options on screen; the newest call wins. */
      const refresh = async (): Promise<void> => {
        if (timer !== null) {
          clearTimeout(timer);
          timer = null;
        }
        const mine = ++sequence;
        const choice: CleanUpChoice = { options: fields.options(), keepFirstRow: keepFirstRow.checked };
        ready = null;
        apply.disabled = true;
        apply.textContent = words('applyIdle');
        status.className = '';
        status.textContent = words('counting');
        const preview = await input.preview(choice.options, choice.keepFirstRow);
        if (mine !== sequence || preview === null) {
          return;
        }
        show(preview);
        if (preview.ok && preview.changes > 0) {
          ready = choice;
          apply.disabled = false;
          apply.textContent = words('apply', { n: number(preview.changes) });
        }
      };

      /** Typing: the count waits for a pause, and nothing can be applied until it is in. */
      const typed = (): void => {
        sequence += 1;
        ready = null;
        apply.disabled = true;
        apply.textContent = words('applyIdle');
        if (timer !== null) clearTimeout(timer);
        timer = setTimeout(() => void refresh(), TYPING_DELAY_MS);
      };

      const commit = (): void => {
        if (ready) {
          if (timer !== null) clearTimeout(timer);
          close(ready);
        }
      };

      for (const field of fields.typed) {
        field.addEventListener('input', typed);
        submitOnEnter(field, commit);
      }
      for (const field of [...fields.chosen, keepFirstRow]) {
        field.addEventListener('change', () => void refresh());
      }
      const focus = fields.first ?? (input.offerKeepFirstRow ? keepFirstRow : null);
      focus?.setAttribute('data-autofocus', 'true');
      buttons.append(
        dialogButton(t('cleanUp.cancel'), false, focus === null, () => {
          if (timer !== null) clearTimeout(timer);
          sequence += 1;
          close(null);
        }),
        apply,
      );
      void refresh();
    },
    'lg',
  );
}
