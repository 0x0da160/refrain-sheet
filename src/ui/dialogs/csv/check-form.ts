// SPDX-License-Identifier: MIT
/**
 * Check Import > Edit… and Make by Hand…: a check sheet in a form
 * (knowledge/formats/csv-check-sheets.md, decision 6). Every rule of the
 * format (`src/core/csv/check.ts`) has a field; an empty field leaves its
 * rule out. What the form makes is read back through the same checks as a
 * check sheet file, so the form can never keep a check sheet a file could
 * not hold, and the first problem is named with its column.
 */
import { t } from '../../../app/i18n';
import {
  CSV_CHECK_FILE_MAX_BYTES,
  CSV_CHECK_MAX_COLUMNS,
  CSV_CHECK_MAX_DECIMALS,
  CSV_CHECK_MAX_KEY_COLUMNS,
  CSV_CHECK_MAX_VALUES,
  CSV_CHECK_VALUE_MAX,
  readCsvCheckSheet,
  serializeCsvCheckSheet,
  type CheckColumnRule,
  type CheckFormat,
  type CsvCheckSheet,
} from '../../../core/csv/check';
import { cleanStepsName, CSV_STEPS_NAME_MAX, stepColumnKey, type StepColumn } from '../../../core/csv/steps';
import { CHAR_ISSUE_KINDS, type CharIssueKind } from '../../../core/csv/char-check';
import { ENCODING_IDS } from '../../../core/csv/encoding';
import { columnIndex, columnLabel } from '../../../core/formula';
import { compileQuery } from '../../../core/search';
import { callout } from '../../callout';
import { el } from '../../dom';
import { tFormatted } from '../../formatted-text';
import { formField, formGrid, formSection } from '../form-layout';
import { atStart, dialogButton, helpDetails, openDialog, submitOnEnter } from '../shared';
import { textButton } from '../../components/button';
import { Plus } from 'lucide';

/** What the form starts from. */
export interface CheckFormInput {
  /** The check sheet to edit, or null for a new one. */
  sheet: CsvCheckSheet | null;
  /** Row 1 of the open file, offered when a column is named by heading. */
  headings: readonly string[];
  defaultName: string;
  savedNames: readonly string[];
  /** False when a kept check sheet lasts only until the app is closed. */
  keptOnDevice: boolean;
}

/** The check sheet the form made, and where to keep it. */
export interface CheckFormChoice {
  to: 'device' | 'file';
  sheet: CsvCheckSheet;
}

/** The most a count field takes, as the format allows. */
const MAX_COUNT = 1_000_000_000;
const DATE_PATTERNS = ['yyyy/mm/dd', 'yyyy/m/d', 'yyyy-mm-dd', 'yyyymmdd'] as const;
/** The rules of a column besides required and unique. */
const RULE_KEYS = ['maxChars', 'maxWidth', 'maxBytes', 'refuse', 'format', 'allowed', 'regex'] as const;
let datalistSeq = 0;

function select(options: readonly [string, string][], value: string): HTMLSelectElement {
  const element = el(
    'select',
    {},
    options.map(([v, text]) => el('option', { text, attrs: { value: v } })),
  ) as HTMLSelectElement;
  element.value = value;
  return element;
}

function textInput(value: string, attrs: Record<string, string> = {}): HTMLInputElement {
  const input = el('input', { attrs: { type: 'text', autocomplete: 'off', ...attrs } }) as HTMLInputElement;
  input.value = value;
  return input;
}

function countInput(value: number | undefined): HTMLInputElement {
  return textInput(value === undefined ? '' : String(value), { inputmode: 'numeric' });
}

function checkbox(checked: boolean, label: string): { input: HTMLInputElement; element: HTMLElement } {
  const input = el('input', { attrs: { type: 'checkbox' } }) as HTMLInputElement;
  input.checked = checked;
  return { input, element: el('label', { className: 'form-check' }, [input, el('span', { text: label })]) };
}

function textArea(lines: readonly string[] | undefined): HTMLTextAreaElement {
  const area = el('textarea', { attrs: { rows: '3', spellcheck: 'false' } }) as HTMLTextAreaElement;
  area.value = (lines ?? []).join('\n');
  return area;
}

/** The non-empty lines of a text area, each once, in order. */
function linesOf(area: HTMLTextAreaElement, trim: boolean): string[] {
  const lines = area.value.split(/\r\n|\r|\n/).map((line) => (trim ? line.trim() : line));
  return [...new Set(lines.filter((line) => line.trim() !== ''))];
}

/** A whole-number field: undefined when empty, the number, or the problem with it. */
function countOf(
  input: HTMLInputElement,
  field: string,
  min: number,
  max = MAX_COUNT,
): number | undefined | Problem {
  const text = input.value.trim();
  if (text === '') {
    return undefined;
  }
  const n = /^[0-9]+$/.test(text) ? Number(text) : NaN;
  return Number.isInteger(n) && n >= min && n <= max
    ? n
    : { problem: t('checkForm.problem.number', { field, min, max }) };
}

interface Problem {
  problem: string;
}

function isProblem(value: unknown): value is Problem {
  return typeof value === 'object' && value !== null && 'problem' in value;
}

/** One column's fields: how it is found, and each of its rules. */
class ColumnCard {
  readonly element: HTMLElement;
  private readonly by: HTMLSelectElement;
  private readonly name: HTMLInputElement;
  private readonly required: HTMLInputElement;
  private readonly unique: HTMLInputElement;
  private readonly key: HTMLInputElement;
  private readonly maxChars: HTMLInputElement;
  private readonly maxWidth: HTMLInputElement;
  private readonly maxBytes: HTMLInputElement;
  private readonly refuse = new Map<CharIssueKind, HTMLInputElement>();
  private readonly format: FormatFields;
  private readonly allowed: HTMLTextAreaElement;
  private readonly regex: HTMLInputElement;

  constructor(
    rule: CheckColumnRule | null,
    column: StepColumn | null,
    keyed: boolean,
    datalistId: string,
    onRemove: (card: ColumnCard) => void,
  ) {
    const named = column ?? rule?.column ?? null;
    this.by = select(
      [
        ['heading', t('checkForm.column.byHeading')],
        ['letter', t('checkForm.column.byLetter')],
      ],
      named && 'index' in named ? 'letter' : 'heading',
    );
    this.name = textInput(named ? ('index' in named ? columnLabel(named.index) : named.heading) : '', {
      list: datalistId,
    });
    const required = checkbox(rule?.required ?? false, t('checkForm.required'));
    const unique = checkbox(rule?.unique ?? false, t('checkForm.unique'));
    const key = checkbox(keyed, t('checkForm.key'));
    [this.required, this.unique, this.key] = [required.input, unique.input, key.input];
    this.maxChars = countInput(rule?.maxChars);
    this.maxWidth = countInput(rule?.maxWidth);
    this.maxBytes = countInput(rule?.maxBytes);
    const refuseBoxes = CHAR_ISSUE_KINDS.map((kind) => {
      const box = checkbox(rule?.refuse?.includes(kind) ?? false, t(`panel.checkChars.kind.${kind}`));
      this.refuse.set(kind, box.input);
      return box.element;
    });
    this.format = new FormatFields(rule?.format);
    this.allowed = textArea(rule?.allowed);
    this.regex = textInput(rule?.regex ?? '', { spellcheck: 'false' });
    const remove = textButton({ label: t('checkForm.removeColumn') });
    remove.addEventListener('click', () => onRemove(this));
    this.element = el('li', { className: 'form-card' }, [
      formGrid([
        formField(t('checkForm.column.by'), this.by),
        formField(t('checkForm.column.name'), this.name),
      ]),
      el('div', { className: 'form-choices form-choices-inline' }, [
        required.element,
        unique.element,
        key.element,
      ]),
      formGrid([
        formField(t('checkForm.maxChars'), this.maxChars),
        formField(t('checkForm.maxWidth'), this.maxWidth),
        formField(t('checkForm.maxBytes'), this.maxBytes),
      ]),
      formField(
        t('checkForm.refuse'),
        el('div', { className: 'form-choices form-choices-inline' }, refuseBoxes),
      ),
      this.format.element,
      formField(t('checkForm.allowed'), this.allowed, t('checkForm.allowedHint')),
      formField(t('checkForm.regex'), this.regex, t('checkForm.regexHint')),
      remove,
    ]);
  }

  /** Without a header row, columns are named by letter only. */
  setHeaderRow(headerRow: boolean): void {
    if (!headerRow) {
      this.by.value = 'letter';
    }
    this.by.disabled = !headerRow;
  }

  /** The column, its rules, and whether it is in the key; or the first problem. */
  read(): { column: StepColumn; rule: CheckColumnRule; key: boolean } | Problem {
    const name = this.name.value.trim();
    let column: StepColumn;
    if (this.by.value === 'letter') {
      if (!/^[A-Za-z]{1,3}$/.test(name)) {
        return { problem: t('checkForm.problem.columnLetter') };
      }
      column = { index: columnIndex(name) };
    } else {
      if (name === '') {
        return { problem: t('checkForm.problem.columnName') };
      }
      column = { heading: this.name.value };
    }
    const counts = {
      maxChars: countOf(this.maxChars, t('checkForm.maxChars'), 1),
      maxWidth: countOf(this.maxWidth, t('checkForm.maxWidth'), 1),
      maxBytes: countOf(this.maxBytes, t('checkForm.maxBytes'), 1),
    };
    for (const value of Object.values(counts)) {
      if (isProblem(value)) {
        return value;
      }
    }
    const format = this.format.read();
    if (isProblem(format)) {
      return format;
    }
    const allowed = linesOf(this.allowed, false);
    if (
      allowed.length > CSV_CHECK_MAX_VALUES ||
      allowed.some((value) => value.length > CSV_CHECK_VALUE_MAX)
    ) {
      return {
        problem: t('checkForm.problem.allowed', { max: CSV_CHECK_MAX_VALUES, length: CSV_CHECK_VALUE_MAX }),
      };
    }
    const regex = this.regex.value;
    if (regex !== '' && !compileQuery({ text: regex, matchCase: true, regex: true }).ok) {
      return { problem: t('checkForm.problem.regex') };
    }
    const refuse = CHAR_ISSUE_KINDS.filter((kind) => this.refuse.get(kind)!.checked);
    const rule: CheckColumnRule = {
      column,
      required: this.required.checked,
      unique: this.unique.checked,
      ...(counts.maxChars === undefined ? {} : { maxChars: counts.maxChars as number }),
      ...(counts.maxWidth === undefined ? {} : { maxWidth: counts.maxWidth as number }),
      ...(counts.maxBytes === undefined ? {} : { maxBytes: counts.maxBytes as number }),
      ...(refuse.length > 0 ? { refuse } : {}),
      ...(format ? { format } : {}),
      ...(allowed.length > 0 ? { allowed } : {}),
      ...(regex !== '' ? { regex } : {}),
    };
    return { column, rule, key: this.key.checked };
  }
}

/** A column's format: none, digits, a number or a date, with what each needs. */
class FormatFields {
  readonly element: HTMLElement;
  private readonly kind: HTMLSelectElement;
  private readonly digitsMode: HTMLSelectElement;
  private readonly digits: HTMLInputElement;
  private readonly decimals: HTMLInputElement;
  private readonly negative: HTMLInputElement;
  private readonly pattern: HTMLSelectElement;

  constructor(format: CheckFormat | undefined) {
    this.kind = select(
      [
        ['', t('checkForm.format.none')],
        ['digits', t('checkForm.format.digits')],
        ['number', t('checkForm.format.number')],
        ['date', t('checkForm.format.date')],
      ],
      format?.kind ?? '',
    );
    const digitsFormat = format?.kind === 'digits' ? format : null;
    this.digitsMode = select(
      [
        ['any', t('checkForm.digits.any')],
        ['length', t('checkForm.digits.length')],
        ['max', t('checkForm.digits.max')],
      ],
      digitsFormat?.length !== undefined ? 'length' : digitsFormat?.maxLength !== undefined ? 'max' : 'any',
    );
    this.digits = countInput(digitsFormat?.length ?? digitsFormat?.maxLength);
    const numberFormat = format?.kind === 'number' ? format : null;
    this.decimals = countInput(numberFormat?.decimals ?? 0);
    const negative = checkbox(numberFormat?.negative ?? false, t('checkForm.negative'));
    this.negative = negative.input;
    this.pattern = select(
      DATE_PATTERNS.map((pattern) => [pattern, pattern]),
      format?.kind === 'date' ? format.pattern : DATE_PATTERNS[0],
    );
    const digitsRow = formGrid([
      formField(t('checkForm.digits.mode'), this.digitsMode),
      formField(t('checkForm.digits.count'), this.digits),
    ]);
    const numberRow = formGrid([formField(t('checkForm.decimals'), this.decimals), negative.element]);
    const dateRow = formField(t('checkForm.datePattern'), this.pattern);
    const show = (): void => {
      digitsRow.hidden = this.kind.value !== 'digits';
      this.digits.disabled = this.digitsMode.value === 'any';
      numberRow.hidden = this.kind.value !== 'number';
      dateRow.hidden = this.kind.value !== 'date';
    };
    this.kind.addEventListener('change', show);
    this.digitsMode.addEventListener('change', show);
    this.element = el('div', { className: 'form-section' }, [
      formField(t('checkForm.format'), this.kind),
      digitsRow,
      numberRow,
      dateRow,
    ]);
    show();
  }

  read(): CheckFormat | null | Problem {
    switch (this.kind.value) {
      case 'digits': {
        if (this.digitsMode.value === 'any') {
          return { kind: 'digits' };
        }
        const field = t('checkForm.digits.count');
        const n = countOf(this.digits, field, 1);
        if (isProblem(n)) {
          return n;
        }
        if (n === undefined) {
          return { problem: t('checkForm.problem.number', { field, min: 1, max: MAX_COUNT }) };
        }
        return this.digitsMode.value === 'length'
          ? { kind: 'digits', length: n }
          : { kind: 'digits', maxLength: n };
      }
      case 'number': {
        const decimals = countOf(this.decimals, t('checkForm.decimals'), 0, CSV_CHECK_MAX_DECIMALS);
        if (isProblem(decimals)) {
          return decimals;
        }
        return { kind: 'number', decimals: decimals ?? 0, negative: this.negative.checked };
      }
      case 'date':
        return { kind: 'date', pattern: this.pattern.value as (typeof DATE_PATTERNS)[number] };
      default:
        return null;
    }
  }
}

/** The whole-file rules' fields. */
class FileFields {
  readonly element: HTMLElement;
  private readonly encoding: HTMLSelectElement;
  private readonly bom: HTMLSelectElement;
  private readonly lineEndings: HTMLSelectElement;
  private readonly delimiter: HTMLSelectElement;
  private readonly headings: HTMLTextAreaElement;
  private readonly match: HTMLSelectElement;
  private readonly headingsField: HTMLElement;
  private readonly columnCount: HTMLInputElement;
  private readonly rowsMin: HTMLInputElement;
  private readonly rowsMax: HTMLInputElement;

  constructor(file: CsvCheckSheet['file']) {
    const any: [string, string] = ['', t('checkForm.any')];
    this.encoding = select(
      [any, ...ENCODING_IDS.map((e): [string, string] => [e, t(`encoding.${e}`)])],
      file.encoding ?? '',
    );
    this.bom = select(
      [any, ['true', t('checkLearn.bom')], ['false', t('checkLearn.noBom')]],
      file.bom === undefined ? '' : String(file.bom),
    );
    this.lineEndings = select([any, ['crlf', 'CRLF'], ['lf', 'LF'], ['cr', 'CR']], file.lineEndings ?? '');
    this.delimiter = select(
      [
        any,
        [',', t('status.delimiter.comma')],
        [';', t('status.delimiter.semicolon')],
        ['\t', t('status.delimiter.tab')],
      ],
      file.delimiter ?? '',
    );
    this.headings = textArea(file.headings?.names);
    this.match = select(
      [
        ['exact', t('checkForm.match.exact')],
        ['anyOrder', t('checkForm.match.anyOrder')],
        ['subset', t('checkForm.match.subset')],
      ],
      file.headings?.match ?? 'exact',
    );
    this.columnCount = countInput(file.columnCount);
    this.rowsMin = countInput(file.rows?.min);
    this.rowsMax = countInput(file.rows?.max);
    this.headingsField = el('div', { className: 'form-section' }, [
      formField(t('checkForm.headings'), this.headings, t('checkForm.headingsHint')),
      formField(t('checkForm.match'), this.match),
    ]);
    this.element = formSection(t('checkLearn.file'), [
      formGrid([
        formField(t('checkForm.encoding'), this.encoding),
        formField(t('checkForm.bom'), this.bom),
        formField(t('checkForm.lineEndings'), this.lineEndings),
        formField(t('checkForm.delimiter'), this.delimiter),
      ]),
      this.headingsField,
      formGrid([
        formField(t('checkForm.columnCount'), this.columnCount),
        formField(t('checkForm.rowsMin'), this.rowsMin),
        formField(t('checkForm.rowsMax'), this.rowsMax),
      ]),
    ]);
  }

  setHeaderRow(headerRow: boolean): void {
    this.headingsField.hidden = !headerRow;
  }

  read(headerRow: boolean): CsvCheckSheet['file'] | Problem {
    const file: CsvCheckSheet['file'] = {};
    if (this.encoding.value !== '') {
      file.encoding = this.encoding.value as NonNullable<CsvCheckSheet['file']['encoding']>;
    }
    if (this.bom.value !== '') {
      file.bom = this.bom.value === 'true';
      if (file.bom && file.encoding !== undefined && file.encoding !== 'utf-8') {
        return { problem: t('checkForm.problem.bom') };
      }
    }
    if (this.lineEndings.value !== '') {
      file.lineEndings = this.lineEndings.value as NonNullable<CsvCheckSheet['file']['lineEndings']>;
    }
    if (this.delimiter.value !== '') {
      file.delimiter = this.delimiter.value as NonNullable<CsvCheckSheet['file']['delimiter']>;
    }
    const names = headerRow ? linesOf(this.headings, true) : [];
    if (names.length > CSV_CHECK_MAX_COLUMNS) {
      return { problem: t('checkForm.problem.tooManyColumns', { max: CSV_CHECK_MAX_COLUMNS }) };
    }
    if (names.length > 0) {
      file.headings = { names, match: this.match.value as 'exact' | 'anyOrder' | 'subset' };
    }
    const columnCount = countOf(this.columnCount, t('checkForm.columnCount'), 1);
    const min = countOf(this.rowsMin, t('checkForm.rowsMin'), 0);
    const max = countOf(this.rowsMax, t('checkForm.rowsMax'), 0);
    for (const value of [columnCount, min, max]) {
      if (isProblem(value)) {
        return value;
      }
    }
    if (columnCount !== undefined) {
      file.columnCount = columnCount as number;
      const headings = file.headings;
      if (
        headings &&
        (headings.match === 'subset'
          ? file.columnCount > headings.names.length
          : file.columnCount !== headings.names.length)
      ) {
        return { problem: t('checkForm.problem.headingsCount') };
      }
    }
    if (min !== undefined || max !== undefined) {
      if (min !== undefined && max !== undefined && (min as number) > (max as number)) {
        return { problem: t('checkForm.problem.rowsOrder') };
      }
      file.rows = {
        ...(min === undefined ? {} : { min: min as number }),
        ...(max === undefined ? {} : { max: max as number }),
      };
    }
    return file;
  }
}

/** The check sheet the form makes, or the first problem with it in a sentence. */
function sheetOf(
  name: string,
  headerRow: boolean,
  fileFields: FileFields,
  cards: readonly ColumnCard[],
): CsvCheckSheet | string {
  if (name === '') {
    return t('checkLearn.noName');
  }
  const file = fileFields.read(headerRow);
  if (isProblem(file)) {
    return file.problem;
  }
  const key: StepColumn[] = [];
  const columns: CheckColumnRule[] = [];
  const seen = new Set<string>();
  for (const [index, card] of cards.entries()) {
    const read = card.read();
    const inColumn = (problem: string) => t('checkForm.problem.inColumn', { n: index + 1, problem });
    if (isProblem(read)) {
      return inColumn(read.problem);
    }
    if (seen.has(stepColumnKey(read.column))) {
      return inColumn(t('checkForm.problem.columnTwice'));
    }
    seen.add(stepColumnKey(read.column));
    if (read.key) {
      key.push(read.column);
    }
    const rule = read.rule;
    if (rule.required || rule.unique || RULE_KEYS.some((ruleKey) => rule[ruleKey] !== undefined)) {
      if ((rule.maxBytes !== undefined || rule.refuse?.includes('unrepresentable')) && !file.encoding) {
        return inColumn(t('checkForm.problem.needsEncoding'));
      }
      columns.push(rule);
    } else if (!read.key) {
      return inColumn(t('checkForm.problem.noColumnRule'));
    }
  }
  if (key.length > CSV_CHECK_MAX_KEY_COLUMNS) {
    return t('checkForm.problem.tooManyKey', { max: CSV_CHECK_MAX_KEY_COLUMNS });
  }
  if (columns.length === 0 && key.length === 0 && Object.keys(file).length === 0) {
    return t('checkLearn.noRules');
  }
  const candidate: CsvCheckSheet = { name, headerRow, file, ...(key.length > 0 ? { key } : {}), columns };
  if (new TextEncoder().encode(serializeCsvCheckSheet(candidate)).length > CSV_CHECK_FILE_MAX_BYTES) {
    return t('checkForm.problem.tooLarge');
  }
  // The same checks as a file: the form never keeps what a file could not hold.
  const read = readCsvCheckSheet(JSON.parse(serializeCsvCheckSheet(candidate)));
  if ('problem' in read) {
    return read.problem.column === null
      ? t('checkForm.problem.invalid')
      : t('checkForm.problem.inColumn', {
          n: read.problem.column + 1,
          problem: t('checkForm.problem.invalidRule'),
        });
  }
  return read.sheet;
}

/**
 * Edit… or Make by Hand…: every rule of a check sheet in a form. Resolves
 * with the check sheet and where to keep it, or null when cancelled.
 */
export function editCheckSheet(input: CheckFormInput): Promise<CheckFormChoice | null> {
  const { sheet } = input;
  return openDialog<CheckFormChoice | null>(
    t(sheet ? 'checkForm.title.edit' : 'checkForm.title.new'),
    null,
    (body, buttons, close) => {
      const name = textInput(cleanStepsName(sheet?.name ?? input.defaultName), {
        maxlength: String(CSV_STEPS_NAME_MAX),
      });
      const headerRow = checkbox(sheet?.headerRow ?? true, t('checkLearn.headerRow'));
      const fileFields = new FileFields(sheet?.file ?? {});
      const datalistId = `check-form-headings-${++datalistSeq}`;
      const datalist = el(
        'datalist',
        { attrs: { id: datalistId } },
        input.headings
          .filter((heading) => heading.trim() !== '')
          .map((heading) => el('option', { attrs: { value: heading } })),
      );
      const list = el('ol', { className: 'check-form-columns' });
      const cards: ColumnCard[] = [];
      const status = el('p', {
        className: 'form-status csv-steps-status',
        attrs: { role: 'status', 'aria-live': 'polite' },
      });
      const toDevice = dialogButton(t('checkLearn.toDevice'), true, false, () => commit('device'));
      const toFile = atStart(dialogButton(t('checkLearn.toFile'), false, false, () => commit('file')));
      const addButton = textButton({ label: t('checkForm.addColumn'), icon: Plus });

      const refresh = (): void => {
        const result = sheetOf(cleanStepsName(name.value), headerRow.input.checked, fileFields, cards);
        const problem = typeof result === 'string' ? result : null;
        toDevice.disabled = problem !== null;
        toFile.disabled = problem !== null;
        addButton.disabled = cards.length >= CSV_CHECK_MAX_COLUMNS;
        status.classList.toggle('dialog-error', problem !== null);
        const replaces =
          cleanStepsName(name.value) !== sheet?.name && input.savedNames.includes(cleanStepsName(name.value));
        status.textContent = problem ?? (replaces ? t('checkLearn.replaces') : '');
      };
      const add = (rule: CheckColumnRule | null, column: StepColumn | null, keyed: boolean): ColumnCard => {
        const card = new ColumnCard(rule, column, keyed, datalistId, (removed) => {
          cards.splice(cards.indexOf(removed), 1);
          removed.element.remove();
          refresh();
        });
        card.setHeaderRow(headerRow.input.checked);
        cards.push(card);
        list.append(card.element);
        return card;
      };
      const keyKeys = new Set((sheet?.key ?? []).map(stepColumnKey));
      for (const rule of sheet?.columns ?? []) {
        add(rule, null, keyKeys.delete(stepColumnKey(rule.column)));
      }
      for (const column of sheet?.key ?? []) {
        if (keyKeys.has(stepColumnKey(column))) {
          add(null, column, true);
        }
      }
      addButton.addEventListener('click', () => {
        add(null, null, false);
        refresh();
      });
      const setHeaderRow = (): void => {
        fileFields.setHeaderRow(headerRow.input.checked);
        for (const card of cards) {
          card.setHeaderRow(headerRow.input.checked);
        }
        refresh();
      };
      const commit = (to: 'device' | 'file'): void => {
        const result = sheetOf(cleanStepsName(name.value), headerRow.input.checked, fileFields, cards);
        if (typeof result !== 'string') {
          close({ to, sheet: result });
        }
      };

      body.append(el('p', { text: t('checkForm.intro') }));
      if (!input.keptOnDevice) {
        body.append(callout('warning', tFormatted('checkLearn.notKept')));
      }
      body.append(
        formField(t('checkLearn.name'), name),
        headerRow.element,
        fileFields.element,
        formSection(t('checkLearn.columns'), [list, addButton, datalist]),
        status,
        el('p', { className: 'dialog-note', text: t('checkLearn.private') }),
        helpDetails(tFormatted('checkForm.help')),
      );
      // Any change anywhere in the form may change what it makes.
      body.addEventListener('input', refresh);
      body.addEventListener('change', refresh);
      headerRow.input.addEventListener('change', setHeaderRow);
      submitOnEnter(name, () => commit('device'));
      name.setAttribute('data-autofocus', 'true');
      buttons.append(
        toFile,
        dialogButton(t('checkLearn.cancel'), false, false, () => close(null)),
        toDevice,
      );
      setHeaderRow();
    },
    'lg',
  );
}
