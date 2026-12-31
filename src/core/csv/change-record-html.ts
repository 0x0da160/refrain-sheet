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
  type ChangeRecordDeletedRow,
  type ChangeRecordFile,
  type ChangeRecordLineEndings,
} from './change-record';
import { CHANGE_RECORD_SCRIPT, CHANGE_RECORD_STYLE } from './change-record-page';

/** The catalog keys (`src/locales/*.json`) a record's page reads its text from. */
export const CHANGE_RECORD_TEXT_KEYS = [
  'changeRecord.title',
  'changeRecord.made',
  'changeRecord.note',
  'changeRecord.files',
  'changeRecord.fileBefore',
  'changeRecord.fileAfter',
  'changeRecord.source',
  'changeRecord.source.opened',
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
  'changeRecord.verify.failed',
  'changeRecord.verify.noCrypto',
  'changeRecord.valuesLeftOut',
  'changeRecord.editedCells',
  'changeRecord.cellsAfter',
  'changeRecord.deletedRows',
  'changeRecord.none',
  'changeRecord.cell',
  'changeRecord.heading',
  'changeRecord.before',
  'changeRecord.after',
  'changeRecord.empty',
  'changeRecord.rowBefore',
  'changeRecord.values',
  'changeRecord.steps',
  'changeRecord.checkImport',
  'changeRecord.checkSheet',
  'changeRecord.checkPassed',
  'changeRecord.checkFailed',
  'changeRecord.proofTitle',
  'changeRecord.proof',
  'encoding.utf-8',
  'encoding.shift_jis',
  'encoding.euc-jp',
  'encoding.utf-16le',
  'encoding.utf-16be',
] as const;

type ChangeRecordTextKey = (typeof CHANGE_RECORD_TEXT_KEYS)[number];

/**
 * What the hashes of the record's two files were worked out from, which the page says and the JSON does not
 * (its version 1 has no key for it):
 *
 * - `opened`: the file as it was opened or last saved;
 * - `checked`: the saved file, read again and found to hold what was written;
 * - `unchecked`: what was written to a file that could not be read again;
 * - `downloaded`: what the browser was given to download, saved or not.
 */
export interface ChangeRecordSources {
  before: 'opened' | 'downloaded';
  after: 'checked' | 'unchecked' | 'downloaded';
}

/** What the page needs from the app besides the record. */
export interface ChangeRecordPageText {
  /** The page's language, for `<html lang>` and number formatting. */
  lang: string;
  /** A catalog lookup, as the app's `t`: `{name}`-style parameters filled in, unknown ones left as they are. */
  t: (key: ChangeRecordTextKey, params?: Record<string, string | number>) => string;
  /** One line per step of the record, in its order, as the app words it. */
  stepLines: readonly string[];
  sources: ChangeRecordSources;
}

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

function filesSection(record: ChangeRecord, text: ChangeRecordPageText, count: (n: number) => string): Html {
  const { t, sources } = text;
  const row = (label: string, before: Html | string, after: Html | string): Html =>
    h('tr', null, h('th', { scope: 'row' }, label), h('td', null, before), h('td', null, after));
  const fact = (label: string, cell: (file: ChangeRecordFile) => Html | string): Html =>
    row(label, cell(record.before), cell(record.after));
  return join([
    h('h2', { id: 'files' }, t('changeRecord.files')),
    h(
      'table',
      { 'aria-labelledby': 'files' },
      h(
        'thead',
        null,
        h(
          'tr',
          null,
          h('td', null),
          h('th', { scope: 'col' }, t('changeRecord.fileBefore')),
          h('th', { scope: 'col' }, t('changeRecord.fileAfter')),
        ),
      ),
      h(
        'tbody',
        null,
        row(
          t('changeRecord.source'),
          t(`changeRecord.source.${sources.before}`),
          t(`changeRecord.source.${sources.after}`),
        ),
        fact(t('changeRecord.sha256'), (file) => h('span', { class: 'hash' }, file.sha256)),
        fact(t('changeRecord.size'), (file) => t('changeRecord.sizeValue', { n: count(file.bytes) })),
        fact(t('changeRecord.encoding'), (file) => t(`encoding.${file.encoding}`)),
        fact(t('changeRecord.bom'), (file) => t(file.bom ? 'changeRecord.bomYes' : 'changeRecord.bomNo')),
        fact(t('changeRecord.lineEndings'), (file) => lineEndingsText(file.lineEndings, t)),
        fact(t('changeRecord.rows'), (file) => count(file.rows)),
      ),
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

function cellsSection(
  record: ChangeRecord,
  t: ChangeRecordPageText['t'],
  count: (n: number) => string,
): Html {
  const title = h('h2', { id: 'cells' }, t('changeRecord.editedCells', { n: count(record.cells.length) }));
  if (record.cells.length === 0) {
    return join([title, h('p', null, t('changeRecord.none'))]);
  }
  const headings = record.values && record.cells.some((cell) => cell.heading !== undefined);
  const head = [h('th', { scope: 'col' }, t('changeRecord.cell'))];
  if (headings) head.push(h('th', { scope: 'col' }, t('changeRecord.heading')));
  if (record.values) {
    head.push(
      h('th', { scope: 'col' }, t('changeRecord.before')),
      h('th', { scope: 'col' }, t('changeRecord.after')),
    );
  }
  const rows = record.cells.map((cell) => {
    const cells = [h('th', { scope: 'row' }, `${columnLabel(cell.col)}${cell.row + 1}`)];
    if (headings) cells.push(h('td', null, cell.heading === undefined ? '' : valueHtml(cell.heading, t)));
    if (record.values) {
      cells.push(
        h('td', null, valueHtml(cell.before ?? '', t)),
        h('td', null, valueHtml(cell.after ?? '', t)),
      );
    }
    return h('tr', null, ...cells);
  });
  return join([
    title,
    record.deletedRows.length > 0 ? h('p', null, t('changeRecord.cellsAfter')) : join([]),
    h(
      'table',
      { 'aria-labelledby': 'cells' },
      h('thead', null, h('tr', null, ...head)),
      h('tbody', null, ...rows),
    ),
  ]);
}

function deletedSection(
  record: ChangeRecord,
  t: ChangeRecordPageText['t'],
  count: (n: number) => string,
): Html {
  const title = h(
    'h2',
    { id: 'deleted' },
    t('changeRecord.deletedRows', { n: count(record.deletedRows.length) }),
  );
  if (record.deletedRows.length === 0) {
    return join([title, h('p', null, t('changeRecord.none'))]);
  }
  const head = [h('th', { scope: 'col' }, t('changeRecord.rowBefore'))];
  if (record.values) head.push(h('th', { scope: 'col' }, t('changeRecord.values')));
  const rows = record.deletedRows.map((deleted: ChangeRecordDeletedRow) => {
    const cells = [h('th', { scope: 'row' }, count(deleted.row + 1))];
    if (record.values) {
      cells.push(
        h('td', null, h('div', { class: 'values' }, ...(deleted.values ?? []).map((v) => valueHtml(v, t)))),
      );
    }
    return h('tr', null, ...cells);
  });
  return join([
    title,
    h(
      'table',
      { 'aria-labelledby': 'deleted' },
      h('thead', null, h('tr', null, ...head)),
      h('tbody', null, ...rows),
    ),
  ]);
}

function stepsAndCheck(record: ChangeRecord, text: ChangeRecordPageText, count: (n: number) => string): Html {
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
function verifierText(t: ChangeRecordPageText['t']): Record<string, string> {
  return {
    checking: t('changeRecord.verify.checking'),
    before: t('changeRecord.verify.before'),
    after: t('changeRecord.verify.after'),
    both: t('changeRecord.verify.both'),
    neither: t('changeRecord.verify.neither'),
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
  const numbers = new Intl.NumberFormat(text.lang);
  const count = (n: number): string => numbers.format(n);
  const title = t('changeRecord.title', { name: visibleName(record.file) });
  const body = join([
    h('h1', null, title),
    h('p', null, t('changeRecord.made', { time: madeText(record.made), version: record.app })),
    record.note === ''
      ? join([])
      : join([h('h2', null, t('changeRecord.note')), h('p', { class: 'note' }, record.note)]),
    filesSection(record, text, count),
    checkerSection(t),
    record.values ? join([]) : h('p', null, t('changeRecord.valuesLeftOut')),
    cellsSection(record, t, count),
    deletedSection(record, t, count),
    stepsAndCheck(record, text, count),
    h('h2', null, t('changeRecord.proofTitle')),
    h('p', null, t('changeRecord.proof')),
  ]);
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
    `<script type="application/json" id="change-record-text">${jsonForScript(verifierText(t))}</script>`,
    `<script>${CHANGE_RECORD_SCRIPT}</script>`,
    '</body>',
    '</html>',
    '',
  ]
    .join('\n')
    .replace(LONE_SURROGATE, '\ufffd');
}
