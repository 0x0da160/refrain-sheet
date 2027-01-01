// SPDX-License-Identifier: MIT
/**
 * A change record as the HTML file a person opens (decisions 1, 4, 5 and 7
 * of knowledge/formats/csv-change-record.md). Its tables are written into the
 * HTML, so it reads and prints with scripts off; its one script checks
 * dropped files against the two hashes (`change-record-page.ts`).
 *
 * Every value from the file, the note and the labels goes through
 * {@link escapeHtml} and is never written as markup: markup comes only from
 * the fixed strings in this module. The JSON blocks are written by
 * {@link jsonForScript}, which escapes `<`, `>` and `&`, so no value can end
 * its block. A Content-Security-Policy allows the page's own style and
 * script, by their hashes, and nothing else: no network, no forms, no base
 * URL. The text is passed in already translated, so the core stays free of
 * the app's catalogs.
 */
import { columnLabel } from '../formula/refs';
import { escapeHtml } from '../html-escape';
import {
  changeRecordJson,
  subtleCrypto,
  type ChangeRecord,
  type ChangeRecordCell,
  type ChangeRecordFile,
  type ChangeRecordLineEndings,
  type ChangeRecordRow,
} from './change-record';
import { CHANGE_RECORD_SCRIPT, CHANGE_RECORD_STYLE } from './change-record-page';

/** The catalog keys (`src/locales/*.json`) a record's page reads its text from. */
export const CHANGE_RECORD_TEXT_KEYS = [
  'changeRecord.title',
  'changeRecord.titleTwo',
  'changeRecord.made',
  'changeRecord.note',
  'changeRecord.summary',
  'changeRecord.files',
  'changeRecord.fileBefore',
  'changeRecord.fileAfter',
  'changeRecord.name',
  'changeRecord.sheet',
  'changeRecord.source',
  'changeRecord.source.opened',
  'changeRecord.source.read',
  'changeRecord.source.open',
  'changeRecord.source.checked',
  'changeRecord.source.unchecked',
  'changeRecord.source.downloaded',
  'changeRecord.sha256',
  'changeRecord.size',
  'changeRecord.sizeValue',
  'changeRecord.encoding',
  'changeRecord.bom',
  'changeRecord.bomYes',
  'changeRecord.bomNo',
  'changeRecord.lineEndings',
  'changeRecord.lineEndingsMixed',
  'changeRecord.lineEndingsNone',
  'changeRecord.rows',
  'changeRecord.unknown',
  'changeRecord.check',
  'changeRecord.checkLead',
  'changeRecord.choose',
  'changeRecord.dropHere',
  'changeRecord.noScript',
  'changeRecord.verify.checking',
  'changeRecord.verify.before',
  'changeRecord.verify.after',
  'changeRecord.verify.both',
  'changeRecord.verify.neither',
  'changeRecord.verify.notBefore',
  'changeRecord.verify.notAfter',
  'changeRecord.verify.failed',
  'changeRecord.verify.noCrypto',
  'changeRecord.valuesLeftOut',
  'changeRecord.changedCells',
  'changeRecord.restyledCells',
  'changeRecord.addedRows',
  'changeRecord.deletedRows',
  'changeRecord.listed',
  'changeRecord.cell',
  'changeRecord.cellBefore',
  'changeRecord.cellAfter',
  'changeRecord.heading',
  'changeRecord.before',
  'changeRecord.after',
  'changeRecord.difference',
  'changeRecord.empty',
  'changeRecord.rowBefore',
  'changeRecord.rowAfter',
  'changeRecord.values',
  'changeRecord.steps',
  'changeRecord.checkImport',
  'changeRecord.checkSheet',
  'changeRecord.checkPassed',
  'changeRecord.checkFailed',
  'changeRecord.proofTitle',
  'changeRecord.proof',
  'compare.columnNoName',
  'compare.reason.spaces',
  'compare.reason.invisible',
  'compare.reason.width',
  'compare.reason.case',
  'compare.reason.date',
  'compare.reason.separators',
  'compare.reason.fraction',
  'encoding.utf-8',
  'encoding.shift_jis',
  'encoding.euc-jp',
  'encoding.utf-16le',
  'encoding.utf-16be',
] as const;

type ChangeRecordTextKey = (typeof CHANGE_RECORD_TEXT_KEYS)[number];

/**
 * What is known of one of the two files, which the page says and the JSON does not:
 *
 * - `opened`: the file as it was opened or last saved;
 * - `read`: a file that was read only to compare it;
 * - `open`: a workbook as it is open, whose file was not looked at;
 * - `checked`: the saved file, read again and found to hold what was written;
 * - `unchecked`: what was written to a file that could not be read again;
 * - `downloaded`: what the browser was given to download, saved or not.
 */
export type ChangeRecordSource = 'opened' | 'read' | 'open' | 'checked' | 'unchecked' | 'downloaded';

export interface ChangeRecordSources {
  before: ChangeRecordSource;
  after: ChangeRecordSource;
}

/** What the page needs from the app besides the record. */
export interface ChangeRecordPageText {
  /** The page's language, for `<html lang>` and number formatting. */
  lang: string;
  /** A catalog lookup, as the app's `t`: `{name}`-style parameters filled in, unknown ones left as they are. */
  t: (key: ChangeRecordTextKey, params?: Record<string, string | number>) => string;
  /** How the rows of two files were matched, in a sentence, or empty for a save. */
  lead: string;
  /** What changed, a line for each thing, as the app words it. */
  summary: readonly string[];
  /** One line per step of the record, in its order, as the app words it. */
  stepLines: readonly string[];
  sources: ChangeRecordSources;
}

type Count = (n: number) => string;

/** Markup built here from fixed strings and escaped text, never from a raw value. */
interface Html {
  readonly html: string;
}

/** `value` as the text of a `<script type="application/json">` block: `<`, `>` and `&` as JSON escapes, so nothing in it ends the block. */
export function jsonForScript(value: unknown): string {
  return JSON.stringify(value).replace(
    /[<>&\u2028\u2029]/g,
    (ch) => `\\u${ch.charCodeAt(0).toString(16).padStart(4, '0')}`,
  );
}

/** An element: `tag` and the attribute names are fixed strings; attribute values and string children are escaped. */
function h(
  tag: string,
  attrs: Record<string, string | boolean> | null,
  ...children: Array<Html | string>
): Html {
  let open = `<${tag}`;
  for (const [name, value] of Object.entries(attrs ?? {})) {
    if (value === true) open += ` ${name}`;
    else if (value !== false) open += ` ${name}="${escapeHtml(value)}"`;
  }
  if (tag === 'input') {
    return { html: `${open}>` };
  }
  const inner = children
    .map((child) => (typeof child === 'string' ? escapeHtml(child) : child.html))
    .join('');
  return { html: `${open}>${inner}</${tag}>` };
}

function join(parts: readonly Html[]): Html {
  return { html: parts.map((part) => part.html).join('') };
}

/**
 * Characters shown as a visible mark instead of themselves: controls (a tab
 * or a carriage return would vanish, a NUL is dropped by the parser),
 * direction controls (which could reorder the text around them), zero-width
 * characters, and a lone surrogate (which no file can hold). A line feed
 * stays a line break.
 */
const SPECIAL =
  // eslint-disable-next-line no-control-regex -- the control characters are what it finds
  /[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u061c\u200b-\u200f\u202a-\u202e\u2060\u2066-\u2069\ufeff]|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g;

/** A surrogate without its other half, which UTF-8 cannot hold. */
const LONE_SURROGATE = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g;

/** The mark a special character is shown as: its control picture, or its code point. */
function markFor(ch: string): string {
  const code = ch.charCodeAt(0);
  if (code < 0x20) return String.fromCharCode(0x2400 + code);
  if (code === 0x7f) return '\u2421';
  return `U+${code.toString(16).toUpperCase().padStart(4, '0')}`;
}

/** A name (the file's, the check sheet's) with its special characters as marks, so none can reorder or hide the text. */
function visibleName(name: string): string {
  return name.replace(SPECIAL, markFor);
}

/** A value as shown in a table: its extent marked, its special characters visible, an empty value named. */
function valueHtml(value: string, t: ChangeRecordPageText['t']): Html {
  if (value === '') {
    return h('span', { class: 'empty' }, t('changeRecord.empty'));
  }
  const parts: Array<Html | string> = [];
  let last = 0;
  for (const match of value.matchAll(SPECIAL)) {
    parts.push(value.slice(last, match.index));
    parts.push(h('span', { class: 'cc' }, markFor(match[0])));
    last = match.index + match[0].length;
  }
  parts.push(value.slice(last));
  return h('span', { class: 'v' }, ...parts);
}

/** `made` (`2026-12-16T17:40:00+09:00`) as `2026-12-16 17:40:00 (UTC+09:00)`. */
function madeText(made: string): string {
  return `${made.slice(0, 10)} ${made.slice(11, 19)} (UTC${made.slice(19)})`;
}

function lineEndingsText(kind: ChangeRecordLineEndings, t: ChangeRecordPageText['t']): string {
  if (kind === 'mixed') return t('changeRecord.lineEndingsMixed');
  if (kind === 'none') return t('changeRecord.lineEndingsNone');
  return kind.toUpperCase();
}

/** A table under the heading `id`, its first row the headings. */
const table = (id: string, head: readonly Html[], rows: readonly Html[]): Html =>
  h('table', { 'aria-labelledby': id }, h('thead', null, h('tr', null, ...head)), h('tbody', null, ...rows));

const columnHead = (text: Html | string): Html => h('th', { scope: 'col' }, text);

function filesSection(record: ChangeRecord, text: ChangeRecordPageText, count: Count): Html {
  const { t, sources } = text;
  const { before, after } = record;
  const row = (label: string, a: Html | string, b: Html | string): Html =>
    h('tr', null, h('th', { scope: 'row' }, label), h('td', null, a), h('td', null, b));
  /** A fact of both files; no row at all when neither is known. */
  const fact = <K extends keyof ChangeRecordFile>(
    label: string,
    key: K,
    say: (value: NonNullable<ChangeRecordFile[K]>) => Html | string,
  ): Html => {
    const a: ChangeRecordFile[K] = before[key];
    const b: ChangeRecordFile[K] = after[key];
    const cell = (value: ChangeRecordFile[K]): Html | string =>
      value === null || value === undefined ? t('changeRecord.unknown') : say(value);
    return (a ?? b ?? null) === null ? join([]) : row(label, cell(a), cell(b));
  };
  return join([
    h('h2', { id: 'files' }, t('changeRecord.files')),
    table(
      'files',
      [h('td', null), columnHead(t('changeRecord.fileBefore')), columnHead(t('changeRecord.fileAfter'))],
      [
        fact(t('changeRecord.name'), 'name', visibleName),
        fact(t('changeRecord.sheet'), 'sheet', visibleName),
        row(
          t('changeRecord.source'),
          t(`changeRecord.source.${sources.before}`),
          t(`changeRecord.source.${sources.after}`),
        ),
        fact(t('changeRecord.sha256'), 'sha256', (hash) => h('span', { class: 'hash' }, hash)),
        fact(t('changeRecord.size'), 'bytes', (n) => t('changeRecord.sizeValue', { n: count(n) })),
        fact(t('changeRecord.encoding'), 'encoding', (encoding) => t(`encoding.${encoding}`)),
        fact(t('changeRecord.bom'), 'bom', (has) => t(has ? 'changeRecord.bomYes' : 'changeRecord.bomNo')),
        fact(t('changeRecord.lineEndings'), 'lineEndings', (ends) => lineEndingsText(ends, t)),
        fact(t('changeRecord.rows'), 'rows', count),
      ],
    ),
  ]);
}

function checkerSection(t: ChangeRecordPageText['t']): Html {
  return join([
    h('h2', { id: 'check' }, t('changeRecord.check')),
    h('p', null, t('changeRecord.checkLead')),
    h(
      'div',
      { id: 'checker', hidden: true },
      h(
        'div',
        { id: 'drop' },
        h('p', null, t('changeRecord.dropHere')),
        h(
          'label',
          null,
          `${t('changeRecord.choose')} `,
          h('input', { id: 'pick', type: 'file', multiple: true }),
        ),
      ),
      h('ul', { id: 'results', 'aria-live': 'polite' }),
    ),
    h('noscript', null, h('p', null, t('changeRecord.noScript'))),
  ]);
}

/** The title of one list, and below it a word when it is not all of them. */
function listTitle(id: string, title: string, listed: number, total: number, text: ListText): Html {
  const { t, count } = text;
  return join([
    h('h2', { id }, title),
    listed < total
      ? h('p', null, t('changeRecord.listed', { n: count(listed), total: count(total) }))
      : join([]),
  ]);
}

interface ListText {
  t: ChangeRecordPageText['t'];
  count: Count;
}

const cellName = (row: number, col: number): string => `${columnLabel(col)}${row + 1}`;

/** The cells of one kind: with another value, or with another writing of it. */
function cellsSection(record: ChangeRecord, kind: 'changed' | 'restyled', text: ListText): Html {
  const { t, count } = text;
  const isStyle = kind === 'restyled';
  const total = isStyle ? record.counts.restyledCells : record.counts.cells;
  if (total === 0) {
    return join([]);
  }
  const cells = record.cells.filter(({ style }) => (style !== undefined) === isStyle);
  const isElsewhere = cells.some(
    ({ row, col, beforeRow, beforeCol }) => row !== beforeRow || col !== beforeCol,
  );
  const hasHeadings = cells.some(({ heading }) => heading !== undefined);
  const keys = record.values ? (record.matching?.columns ?? []) : [];
  const head = isElsewhere
    ? [columnHead(t('changeRecord.cellBefore')), columnHead(t('changeRecord.cellAfter'))]
    : [columnHead(t('changeRecord.cell'))];
  for (const { heading, col } of keys) {
    head.push(
      columnHead(
        heading === '' ? t('compare.columnNoName', { col: columnLabel(col) }) : visibleName(heading),
      ),
    );
  }
  if (hasHeadings) head.push(columnHead(t('changeRecord.heading')));
  if (record.values) head.push(columnHead(t('changeRecord.before')), columnHead(t('changeRecord.after')));
  if (isStyle) head.push(columnHead(t('changeRecord.difference')));
  const value = (of: string | undefined): Html => h('td', null, valueHtml(of ?? '', t));
  const rows = cells.map((cell: ChangeRecordCell) => {
    const { row, col, beforeRow, beforeCol, heading, style } = cell;
    const line = [h('th', { scope: 'row' }, cellName(row, col))];
    if (isElsewhere) line.unshift(h('td', null, cellName(beforeRow, beforeCol)));
    line.push(...keys.map((_, i) => value(cell.key?.[i])));
    if (hasHeadings) line.push(heading === undefined ? h('td', null) : value(heading));
    if (record.values) line.push(value(cell.before), value(cell.after));
    if (style) line.push(h('td', null, t(`compare.reason.${style}`)));
    return h('tr', null, ...line);
  });
  const title = t(isStyle ? 'changeRecord.restyledCells' : 'changeRecord.changedCells', { n: count(total) });
  return join([
    listTitle(kind, title, cells.length, total, text),
    rows.length > 0 ? table(kind, head, rows) : join([]),
  ]);
}

function rowsSection(record: ChangeRecord, kind: 'added' | 'deleted', text: ListText): Html {
  const { t, count } = text;
  const isAdded = kind === 'added';
  const total = isAdded ? record.counts.addedRows : record.counts.deletedRows;
  if (total === 0) {
    return join([]);
  }
  const listed = isAdded ? record.addedRows : record.deletedRows;
  const head = [columnHead(t(isAdded ? 'changeRecord.rowAfter' : 'changeRecord.rowBefore'))];
  if (record.values) head.push(columnHead(t('changeRecord.values')));
  const rows = listed.map(({ row, values }: ChangeRecordRow) => {
    const cells = [h('th', { scope: 'row' }, count(row + 1))];
    if (record.values) {
      const all = (values ?? []).map((value) => valueHtml(value, t));
      cells.push(h('td', null, h('div', { class: 'values' }, ...all)));
    }
    return h('tr', null, ...cells);
  });
  const title = t(isAdded ? 'changeRecord.addedRows' : 'changeRecord.deletedRows', { n: count(total) });
  return join([
    listTitle(kind, title, listed.length, total, text),
    rows.length > 0 ? table(kind, head, rows) : join([]),
  ]);
}

function stepsAndCheck(record: ChangeRecord, text: ChangeRecordPageText, count: Count): Html {
  const { t } = text;
  const parts: Html[] = [];
  if (record.steps.length > 0) {
    parts.push(
      h('h2', null, t('changeRecord.steps')),
      h('ol', null, ...record.steps.map((step, i) => h('li', null, text.stepLines[i] ?? step.tool))),
    );
  }
  if (record.check) {
    const { sheet, rules, cells } = record.check;
    parts.push(
      h('h2', null, t('changeRecord.checkImport')),
      h('p', null, t('changeRecord.checkSheet', { sheet: visibleName(sheet) })),
      h(
        'p',
        null,
        rules === 0
          ? t('changeRecord.checkPassed')
          : t('changeRecord.checkFailed', { rules: count(rules), cells: count(cells) }),
      ),
    );
  }
  return join(parts);
}

/** The messages the page's script shows, its `{name}` and `{hash}` left for the script to fill in. */
function verifierText({ before, after }: ChangeRecord, t: ChangeRecordPageText['t']): Record<string, string> {
  // Nothing is said of a file whose hash is not known.
  const neither = before.sha256 === null ? 'notAfter' : after.sha256 === null ? 'notBefore' : 'neither';
  return {
    checking: t('changeRecord.verify.checking'),
    before: t('changeRecord.verify.before'),
    after: t('changeRecord.verify.after'),
    both: t('changeRecord.verify.both'),
    neither: t(`changeRecord.verify.${neither}`),
    failed: t('changeRecord.verify.failed'),
    noCrypto: t('changeRecord.verify.noCrypto'),
  };
}

/** `'sha256-…'`: a CSP source allowing exactly `text`. */
async function cspHash(text: string, subtle: SubtleCrypto): Promise<string> {
  const digest = new Uint8Array(await subtle.digest('SHA-256', new TextEncoder().encode(text)));
  return `'sha256-${btoa(String.fromCharCode(...digest))}'`;
}

/** The page's Content-Security-Policy: its own style and script by their hashes, nothing else. */
export async function changeRecordPolicy(subtle?: SubtleCrypto | null): Promise<string> {
  const api = subtleCrypto(subtle);
  const script = await cspHash(CHANGE_RECORD_SCRIPT, api);
  const style = await cspHash(CHANGE_RECORD_STYLE, api);
  return `default-src 'none'; script-src ${script}; style-src ${style}; form-action 'none'; base-uri 'none'`;
}

/**
 * The record as a complete HTML page. A lone surrogate left in the note
 * or a step's line becomes U+FFFD, as writing the page as UTF-8 would make
 * it; the values show one as a mark, and the JSON escapes it. Throws
 * `needs-webcrypto` when the page has no `crypto.subtle`, which the
 * policy's hashes need.
 */
export async function buildChangeRecordHtml(
  record: ChangeRecord,
  text: ChangeRecordPageText,
  subtle?: SubtleCrypto | null,
): Promise<string> {
  const { t } = text;
  const { before, after } = record;
  const numbers = new Intl.NumberFormat(text.lang);
  const count = (n: number): string => numbers.format(n);
  const lists = { t, count };
  const [from, to] = [visibleName(before.name), visibleName(after.name)];
  const title =
    record.of === 'save'
      ? t('changeRecord.title', { name: to })
      : t('changeRecord.titleTwo', { before: from, after: to });
  const isKnown = before.sha256 !== null || after.sha256 !== null;
  const body = join([
    h('h1', null, title),
    h('p', null, t('changeRecord.made', { time: madeText(record.made), version: record.app })),
    record.note === ''
      ? join([])
      : join([h('h2', null, t('changeRecord.note')), h('p', { class: 'note' }, record.note)]),
    h('h2', null, t('changeRecord.summary')),
    text.lead === '' ? join([]) : h('p', null, text.lead),
    text.summary.length === 0 ? join([]) : h('ul', null, ...text.summary.map((line) => h('li', null, line))),
    filesSection(record, text, count),
    isKnown ? checkerSection(t) : join([]),
    record.values ? join([]) : h('p', null, t('changeRecord.valuesLeftOut')),
    cellsSection(record, 'changed', lists),
    rowsSection(record, 'added', lists),
    rowsSection(record, 'deleted', lists),
    cellsSection(record, 'restyled', lists),
    stepsAndCheck(record, text, count),
    isKnown ? h('h2', null, t('changeRecord.proofTitle')) : join([]),
    isKnown ? h('p', null, t('changeRecord.proof')) : join([]),
  ]);
  const script = isKnown
    ? [
        `<script type="application/json" id="change-record-text">${jsonForScript(verifierText(record, t))}</script>`,
        `<script>${CHANGE_RECORD_SCRIPT}</script>`,
      ]
    : [];
  return [
    '<!doctype html>',
    `<html lang="${escapeHtml(text.lang)}">`,
    '<head>',
    '<meta charset="utf-8">',
    `<meta http-equiv="Content-Security-Policy" content="${escapeHtml(await changeRecordPolicy(subtle))}">`,
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    '<meta name="referrer" content="no-referrer">',
    h('title', null, title).html,
    `<style>${CHANGE_RECORD_STYLE}</style>`,
    '</head>',
    '<body>',
    body.html,
    `<script type="application/json" id="change-record">${jsonForScript(changeRecordJson(record))}</script>`,
    ...script,
    '</body>',
    '</html>',
    '',
  ]
    .join('\n')
    .replace(LONE_SURROGATE, '\ufffd');
}
