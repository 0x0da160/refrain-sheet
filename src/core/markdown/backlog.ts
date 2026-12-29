// SPDX-License-Identifier: MIT
/**
 * Markdown blocks in Backlog's own notation (Backlog 記法), for pasting into
 * an issue or a wiki page of a project that uses it rather than Markdown. The
 * rules are those of Backlog's help, "Rules to formatting texts (Backlog)":
 * `*` headings, `-` and `+` lists, `''bold''`, `'''italic'''`,
 * `[[text>address]]`, `{quote}`, `{code}` and `| a |h` tables.
 *
 * What the notation has no sign for degrades to plain text: code inside a
 * line, a column's alignment, a horizontal rule. Text that would be read as a
 * sign is escaped with `\\`.
 */
import type { MarkdownBlock, MarkdownInline } from './index';

/** What a line break becomes where a line must stay one line: in a cell, an item or a heading. */
const LINE_BREAK = '&br;';

/** Pairs that open a mark, and the block tags, anywhere in a line. */
const MARKS = /'{2,}|%{2,}|\[{2,}|\{(?=\/?(?:quote|code)\b)|&(?=br;|color\()/g;

/** `text` with whatever Backlog would read as notation escaped. */
function escapeText(text: string): string {
  return text.replace(MARKS, (mark) => mark.replace(/./g, '\\\\$&'));
}

/** Only an address on the web can be opened from Backlog; a path beside the file cannot. */
const WEB_ADDRESS = /^(?:https?:|mailto:)[^\s\]>]+$/i;

/** Inline content; `marked` is true inside bold or italic text, where Backlog takes no second mark. */
function inline(nodes: readonly MarkdownInline[], lineBreak: string, marked = false): string {
  const inner = (children: readonly MarkdownInline[]): string => inline(children, lineBreak, true);
  return nodes
    .map((node) => {
      switch (node.type) {
        case 'text':
          return escapeText(node.text).replace(/\n/g, lineBreak);
        case 'break':
        case 'htmlBreak':
          return lineBreak;
        case 'code':
          return escapeText(node.text);
        case 'strong':
          return marked ? inner(node.children) : `''${inner(node.children)}''`;
        case 'em':
          return marked ? inner(node.children) : `'''${inner(node.children)}'''`;
        case 'link': {
          const label = inner(node.children);
          if (!WEB_ADDRESS.test(node.href)) {
            return label;
          }
          return label === node.href ? node.href : `[[${label.replace(/[>\]]/g, ' ').trim()}>${node.href}]]`;
        }
      }
    })
    .join('');
}

/** Lines of running text; one that starts like a heading, a list, a quote or a table is escaped. */
function paragraph(nodes: readonly MarkdownInline[]): string {
  return inline(nodes, '\n').replace(/^(?=[*+>|-])/gm, '\\\\');
}

/** A table row. The notation has no escape for `|` in a cell, so it becomes the full-width one, as in Copy As. */
function tableRow(cells: ReadonlyArray<readonly MarkdownInline[]>): string {
  return `| ${cells.map((cell) => inline(cell, LINE_BREAK).replace(/\|/g, '｜')).join(' | ')} |`;
}

function blockToBacklog(block: MarkdownBlock): string {
  switch (block.type) {
    case 'heading':
      return `${'*'.repeat(block.level)} ${inline(block.children, LINE_BREAK).trim()}`;
    case 'paragraph':
      return paragraph(block.children);
    case 'blockquote':
      return `{quote}\n${blocksToBacklog(block.children)}\n{/quote}`;
    case 'list':
      return block.items
        .map((item, i) => {
          const done = block.tasks?.[i] ?? null;
          const box = done === null ? '' : done ? '[x] ' : '[ ] ';
          return `${block.ordered ? '+' : '-'} ${box}${inline(item, LINE_BREAK).trim()}`;
        })
        .join('\n');
    case 'codeBlock': {
      const lang = block.lang !== null && /^[a-z0-9+#-]+$/i.test(block.lang) ? `:${block.lang}` : '';
      return `{code${lang}}\n${block.text}\n{/code}`;
    }
    case 'hr':
      return '';
    case 'table':
      return [`${tableRow(block.header)}h`, ...block.rows.map(tableRow)].join('\n');
  }
}

/** `blocks` in Backlog's notation, a blank line between them. */
export function blocksToBacklog(blocks: readonly MarkdownBlock[]): string {
  return blocks
    .map(blockToBacklog)
    .filter((text) => text !== '')
    .join('\n\n');
}
