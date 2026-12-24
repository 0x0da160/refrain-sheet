// SPDX-License-Identifier: MIT
/**
 * The kinds of block the Markdown editor can turn a block into (Format >
 * Markdown > Paragraph Type…): a paragraph, a heading of level 1 to 3, a
 * bulleted or numbered list, a checklist, a quote, or a code block. Shared by
 * the command layer, which offers them, and the formatted editor, which
 * converts a block.
 */
export type MarkdownBlockKind =
  'paragraph' | 'h1' | 'h2' | 'h3' | 'bullets' | 'numbers' | 'tasks' | 'quote' | 'code';

export const MARKDOWN_BLOCK_KINDS: readonly MarkdownBlockKind[] = [
  'paragraph',
  'h1',
  'h2',
  'h3',
  'bullets',
  'numbers',
  'tasks',
  'quote',
  'code',
];
