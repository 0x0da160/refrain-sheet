// SPDX-License-Identifier: MIT
/**
 * Markdown typed at the start of a line in the Markdown sheet's Formatted
 * editor (`src/ui/markdown/visual.ts`) that turns the line into the block it
 * stands for, the way the Markdown text would show it. Pure: blocks in,
 * blocks out.
 */
import type { MarkdownBlock, MarkdownInline } from './index';

/** The plain text of inline content. */
function plain(line: MarkdownInline[]): string {
  return line
    .map((node) => ('text' in node ? node.text : 'children' in node ? plain(node.children) : ''))
    .join('');
}

/**
 * Markdown typed at the start of a paragraph that turns it into another
 * kind of block as you type, like the Markdown text would show it: `# ` to
 * `###### ` a heading, `- ` / `* ` / `+ ` a bulleted list, `1. ` / `1) ` a
 * numbered list (either followed by `[ ] ` or `[x] `, a checklist) and `> `
 * a quote. The full-width forms a Japanese input
 * method types (`＃`, `－`, `１．`, `＞`, and a full-width space after them) count too.
 */
const TYPED_BLOCK_MARKERS: ReadonlyArray<{
  pattern: RegExp;
  kind: (match: RegExpMatchArray) => MarkdownBlock;
}> = [
  {
    pattern: /^([#＃]{1,6})[ \u3000]/,
    kind: (m) => ({ type: 'heading', level: m[1].length as 1 | 2 | 3 | 4 | 5 | 6, children: [] }),
  },
  { pattern: /^[-*+－＊＋・][ \u3000]/, kind: () => ({ type: 'list', ordered: false, items: [[]] }) },
  {
    pattern: /^[0-9０-９]{1,9}[.)．）][ \u3000]/,
    kind: () => ({ type: 'list', ordered: true, items: [[]] }),
  },
  { pattern: /^[>＞][ \u3000]/, kind: () => ({ type: 'blockquote', children: [] }) },
];

/** A checkbox typed at the start of a list item: `[ ] ` or `[x] `, in half- or full-width (`［ ］`, `ｘ`). */
const TYPED_TASK = /^[[［]([ xXｘＸ\u3000])[\]］][ \u3000]/;

/**
 * Whether `text` starts with a typed checkbox (see {@link TYPED_TASK}):
 * ticked or not, and how many characters it took; null when it does not.
 */
export function typedTask(text: string): { checked: boolean; marker: number } | null {
  const match = TYPED_TASK.exec(text);
  return match ? { checked: !/[ \u3000]/.test(match[1]), marker: match[0].length } : null;
}

/** `rest` as one list item: a checklist item when it starts with a typed checkbox. */
function itemOf(
  shell: MarkdownBlock & { type: 'list' },
  rest: MarkdownInline[],
): { block: MarkdownBlock; marker: number } {
  const first = rest[0];
  const task = first?.type === 'text' ? typedTask(first.text) : null;
  if (!task || first?.type !== 'text') {
    return { block: { ...shell, items: [rest] }, marker: 0 };
  }
  const text = first.text.slice(task.marker);
  const item: MarkdownInline[] = [
    ...(text === '' ? [] : [{ type: 'text' as const, text }]),
    ...rest.slice(1),
  ];
  return { block: { ...shell, items: [item], tasks: [task.checked] }, marker: task.marker };
}

/**
 * The block a one-line paragraph becomes when it starts with a typed block
 * marker (see {@link TYPED_BLOCK_MARKERS}), and how many characters the
 * marker took; null when it does not start with one.
 */
export function typedBlock(block: MarkdownBlock): { block: MarkdownBlock; marker: number } | null {
  if (block.type !== 'paragraph' || block.children.some((node) => node.type === 'break')) {
    return null;
  }
  const first = block.children[0];
  if (first?.type !== 'text') {
    return null;
  }
  for (const { pattern, kind } of TYPED_BLOCK_MARKERS) {
    const match = first.text.match(pattern);
    if (!match) {
      continue;
    }
    const rest: MarkdownInline[] = [
      ...(first.text.length > match[0].length
        ? [{ type: 'text' as const, text: first.text.slice(match[0].length) }]
        : []),
      ...block.children.slice(1),
    ];
    const shell = kind(match);
    if (shell.type === 'list') {
      const item = itemOf(shell, rest);
      return { block: item.block, marker: match[0].length + item.marker };
    }
    const next: MarkdownBlock =
      shell.type === 'heading'
        ? { ...shell, children: rest }
        : { type: 'blockquote', children: [{ type: 'paragraph', children: rest }] };
    return { block: next, marker: match[0].length };
  }
  return null;
}

/** A paragraph that is only a code fence (```` ``` ```` or `~~~`, maybe with a language): Enter makes it a code block. */
export function typedCodeFence(block: MarkdownBlock): MarkdownBlock | null {
  if (block.type !== 'paragraph') {
    return null;
  }
  const match = plain(block.children)
    .trim()
    .match(/^(?:```|~~~|｀｀｀)([A-Za-z0-9_+-]*)$/);
  return match ? { type: 'codeBlock', text: '', lang: match[1] || null } : null;
}
