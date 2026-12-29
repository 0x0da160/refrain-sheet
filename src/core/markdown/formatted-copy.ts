// SPDX-License-Identifier: MIT
/**
 * Markdown blocks as they are copied to other apps: plain text, and HTML for
 * the apps that take formatting (a word processor, a mail, a spreadsheet).
 *
 * A table is tab-separated text, the form every spreadsheet reads, and an HTML
 * table beside it. A spreadsheet prefers the HTML when it is there, and it is
 * the only one of the two that can say that a cell is text: "007" stays 007
 * and "=A1" is no formula. That is written twice, in the style Excel reads
 * (`mso-number-format`) and in the attribute Google Sheets writes and
 * LibreOffice reads too (`data-sheets-value`). A line break inside a cell needs
 * `mso-data-placement:same-cell`, or Excel starts a new row at it.
 */
import { tsvCell } from '../clipboard';
import { escapeHtml } from '../html-escape';
import type { MarkdownBlock, MarkdownInline } from './index';
import type { MarkdownTable } from './table-edit';

/** What goes on the clipboard: `html` for apps that take formatting, `text` for all others. */
export interface CopiedText {
  text: string;
  html: string;
}

/** Inline content as plain text, line breaks as `\n`. */
function plainText(nodes: readonly MarkdownInline[]): string {
  return nodes
    .map((node) => {
      switch (node.type) {
        case 'text':
        case 'code':
          return node.text;
        case 'break':
        case 'htmlBreak':
          return '\n';
        default:
          return plainText(node.children);
      }
    })
    .join('');
}

/** An address another app can open: a path beside the Markdown file cannot be. */
const WEB_ADDRESS = /^(?:https?|mailto):/i;

function inlineHtml(nodes: readonly MarkdownInline[], lineBreak = '<br>'): string {
  return nodes
    .map((node) => {
      switch (node.type) {
        case 'text':
          return escapeHtml(node.text).replace(/\n/g, lineBreak);
        case 'break':
        case 'htmlBreak':
          return lineBreak;
        case 'code':
          return `<code>${escapeHtml(node.text)}</code>`;
        case 'strong':
        case 'em':
          return `<${node.type}>${inlineHtml(node.children, lineBreak)}</${node.type}>`;
        case 'link': {
          const inner = inlineHtml(node.children, lineBreak);
          return WEB_ADDRESS.test(node.href) ? `<a href="${escapeHtml(node.href)}">${inner}</a>` : inner;
        }
      }
    })
    .join('');
}

const PLAIN_NUMBER = /^[+-]?(?:\d[\d,]*)?(?:\.\d+)?%?$/;

/**
 * Whether a spreadsheet would change `text` by reading it as something else: a
 * code that starts with zeros, more digits than a number keeps, or a formula.
 * Numbers and dates are left for it to read as such.
 */
function mustStayText(text: string): boolean {
  return /^0\d+$/.test(text) || /^\d{16,}$/.test(text) || (/^[=+@-]./.test(text) && !PLAIN_NUMBER.test(text));
}

function tableCellHtml(tag: 'th' | 'td', cell: readonly MarkdownInline[], align: string | null): string {
  const text = plainText(cell);
  const asText = mustStayText(text);
  const style = [
    ...(align === null ? [] : [`text-align:${align}`]),
    ...(asText ? [`mso-number-format:'\\@'`] : []),
  ].join(';');
  const attributes = [
    // Fixed words only, with the quotes as Excel writes them.
    ...(style === '' ? [] : [` style="${style}"`]),
    // 2 is Google Sheets' number for a text value.
    ...(asText ? [` data-sheets-value="${escapeHtml(JSON.stringify({ 1: 2, 2: text }))}"`] : []),
  ].join('');
  const content = inlineHtml(cell, '<br style="mso-data-placement:same-cell">');
  return `<${tag}${attributes}>${content}</${tag}>`;
}

function tableHtml({ header, align, rows }: MarkdownTable): string {
  const row = (tag: 'th' | 'td', cells: ReadonlyArray<readonly MarkdownInline[]>): string =>
    `<tr>${cells.map((cell, i) => tableCellHtml(tag, cell, align[i] ?? null)).join('')}</tr>`;
  return [
    '<table>',
    `<thead>${row('th', header)}</thead>`,
    `<tbody>${rows.map((cells) => row('td', cells)).join('')}</tbody>`,
    '</table>',
  ].join('');
}

function tableText({ header, rows }: MarkdownTable): string {
  return [header, ...rows]
    .map((cells) => cells.map((cell) => tsvCell(plainText(cell))).join('\t'))
    .join('\n');
}

function blockHtml(block: MarkdownBlock): string {
  switch (block.type) {
    case 'heading':
      return `<h${block.level}>${inlineHtml(block.children)}</h${block.level}>`;
    case 'paragraph':
      return `<p>${inlineHtml(block.children)}</p>`;
    case 'blockquote':
      return `<blockquote>${block.children.map(blockHtml).join('')}</blockquote>`;
    case 'list': {
      const tag = block.ordered ? 'ol' : 'ul';
      const items = block.items.map((item, i) => `<li>${boxText(block.tasks?.[i])}${inlineHtml(item)}</li>`);
      return `<${tag}>${items.join('')}</${tag}>`;
    }
    case 'codeBlock':
      return `<pre><code>${escapeHtml(block.text)}</code></pre>`;
    case 'hr':
      return '<hr>';
    case 'table':
      return tableHtml(block);
  }
}

/** A checklist item's box as a character, which every app shows. */
function boxText(done: boolean | null | undefined): string {
  return done === true ? '☑ ' : done === false ? '☐ ' : '';
}

function blockText(block: MarkdownBlock): string {
  switch (block.type) {
    case 'heading':
    case 'paragraph':
      return plainText(block.children);
    case 'blockquote':
      return blocksText(block.children);
    case 'list':
      return block.items
        .map((item, i) => {
          const box = boxText(block.tasks?.[i]);
          return `${block.ordered ? `${i + 1}. ` : box === '' ? '- ' : ''}${box}${plainText(item)}`;
        })
        .join('\n');
    case 'codeBlock':
      return block.text;
    case 'hr':
      return '';
    case 'table':
      return tableText(block);
  }
}

function blocksText(blocks: readonly MarkdownBlock[]): string {
  return blocks
    .map(blockText)
    .filter((text) => text !== '')
    .join('\n\n');
}

/** `blocks` as they look when formatted, for the clipboard. */
export function copiedAsFormatted(blocks: readonly MarkdownBlock[]): CopiedText {
  // The encoding is said because some apps read clipboard HTML without it as something else.
  return { text: blocksText(blocks), html: `<meta charset="utf-8">${blocks.map(blockHtml).join('')}` };
}
