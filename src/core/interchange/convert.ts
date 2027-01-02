// SPDX-License-Identifier: MIT
/**
 * Turning one format into another (Sheet > Convert): JSON and YAML into each
 * other, either of them, or the first table of a Markdown document, into rows,
 * and rows into a Markdown table. Values go through JSON records, which keep
 * what is a number and what is text; `json-export.ts`, `jsonl-export.ts` and
 * `csv-export.ts` write the files.
 */
import { Document, parseDocument, visit } from 'yaml';
import { LosslessDocument } from '../csv/lossless-document';
import { parseMarkdown, type MarkdownBlock, type MarkdownInline } from '../markdown';
import { readYaml } from '../source/yaml-documents';
import { parseJsonWorkbook } from './json-import';

type Json = null | boolean | number | bigint | string | Json[] | { [key: string]: Json };

/** As `JSON.stringify(value, null, 2)`, but a whole number of any length keeps its digits. */
function jsonText(value: Json, indent = ''): string {
  if (typeof value === 'bigint') {
    return value.toString();
  }
  if (typeof value !== 'object' || value === null) {
    return JSON.stringify(value) ?? 'null';
  }
  const inner = `${indent}  `;
  const [open, close] = Array.isArray(value) ? ['[', ']'] : ['{', '}'];
  const items = Array.isArray(value)
    ? value.map((item) => jsonText(item, inner))
    : Object.entries(value).map(([key, item]) => `${JSON.stringify(key)}: ${jsonText(item, inner)}`);
  return items.length === 0
    ? open + close
    : `${open}\n${items.map((item) => inner + item).join(',\n')}\n${indent}${close}`;
}

/** YAML as JSON, several documents as one array, or null when it cannot be read. */
export function yamlToJson(text: string): string | null {
  const read = readYaml(text, { intAsBigInt: true });
  if (!('documents' in read) || read.errors.length > 0 || read.documents.length === 0) {
    return null;
  }
  try {
    const values = read.documents.map((doc) => doc.toJS() as Json);
    return `${jsonText(values.length === 1 ? values[0] : values)}\n`;
  } catch {
    return null; // an alias to nothing, or too many of them
  }
}

/** JSON as YAML, every number as the text writes it, or null when it is not JSON. */
export function jsonToYaml(text: string): string | null {
  try {
    JSON.parse(text);
  } catch {
    return null;
  }
  const doc = parseDocument(text, { intAsBigInt: true });
  if (doc.errors.length > 0) {
    return null;
  }
  visit(doc, {
    Collection: (_, node) => {
      node.flow = false;
    },
    // Without the quotes JSON needs; those YAML needs are put back as it is written.
    Scalar: (_, node) => {
      delete node.type;
    },
  });
  // A new document, so nothing of how the JSON was laid out is left in it.
  const out = new Document();
  out.contents = doc.contents as typeof out.contents;
  return out.toString({ lineWidth: 0 });
}

const plain = (nodes: readonly MarkdownInline[]): string =>
  nodes
    .map((node) => ('children' in node ? plain(node.children) : 'text' in node ? node.text : '\n'))
    .join('');

function tablesIn(blocks: readonly MarkdownBlock[]): Array<Extract<MarkdownBlock, { type: 'table' }>> {
  return blocks.flatMap((block) =>
    block.type === 'table' ? [block] : block.type === 'blockquote' ? tablesIn(block.children) : [],
  );
}

/** The tables of a Markdown document, each as its rows with the headings first. */
export function markdownTables(source: string): string[][][] {
  return tablesIn(parseMarkdown(source)).map(({ header, rows }) =>
    [header, ...rows].map((row) => row.map((cell) => plain(cell).trim())),
  );
}

/** `json` as the rows of a table, the keys first, or null when it is not an array of objects. */
export function jsonRows(json: string): string[][] | null {
  const read = LosslessDocument.fromRecords(new TextEncoder().encode(json), 'json');
  if (!read.ok) {
    return null;
  }
  const { doc } = read;
  return Array.from({ length: doc.rowCount }, (_, row) =>
    Array.from({ length: doc.columnCount }, (_, col) => doc.getDisplayValue(row, col)),
  );
}

/** The same rows as the inputs of a spreadsheet's cells, where a text that looks like a number stays text. */
export function jsonInputs(json: string): string[][] | null {
  const flat = parseJsonWorkbook(new TextEncoder().encode(json));
  return flat.ok ? flat.rows : jsonRows(json);
}

/** Whether `text` is JSON that {@link jsonRows} can show; a long text is only looked at from its start. */
export function looksTabular(text: string): boolean {
  const LONG = 2_000_000;
  if (!/^\s*\[\s*\{/.test(text.slice(0, 1000))) {
    return false;
  }
  return text.length > LONG || LosslessDocument.fromRecords(new TextEncoder().encode(text), 'json').ok;
}

/** `rows` without the empty ones at the end, and without the empty columns on the right. */
export function usedRows(rows: readonly string[][]): string[][] {
  let width = 0;
  let height = 0;
  rows.forEach((row, index) => {
    row.forEach((text, col) => {
      if (text !== '') {
        width = Math.max(width, col + 1);
        height = index + 1;
      }
    });
  });
  return rows.slice(0, height).map((row) => Array.from({ length: width }, (_, col) => row[col] ?? ''));
}
