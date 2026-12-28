// SPDX-License-Identifier: MIT
/**
 * The text a formatted Markdown document shows (`shown-text.ts`), which Find
 * searches in the formatted view, and replacements in it written back into the
 * source without touching anything else there.
 */
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  parseMarkdown,
  shownMarkdown,
  type MarkdownBlock,
  type MarkdownInline,
} from '../../../src/core/markdown';
import {
  replaceAllInShownMarkdown,
  replaceMatchInShownMarkdown,
} from '../../../src/core/markdown/shown-text';
import { compileQuery, matchesInValue } from '../../../src/core/search';

const find = (text: string, regex = false) => compileQuery({ text, matchCase: true, regex });

function replaceAll(source: string, text: string, replacement: string, regex = false): string {
  return replaceAllInShownMarkdown(shownMarkdown(source), find(text, regex), replacement).value;
}

/** The text a block tree shows, read from the tree alone. */
function inlineText(nodes: readonly MarkdownInline[]): string {
  return nodes
    .map((node) => ('text' in node ? node.text : 'children' in node ? inlineText(node.children) : '\n'))
    .join('');
}

function blockLines(block: MarkdownBlock): string[] {
  switch (block.type) {
    case 'heading':
    case 'paragraph':
      return [inlineText(block.children)];
    case 'list':
      return block.items.map(inlineText);
    case 'blockquote':
      return block.children.flatMap(blockLines);
    case 'codeBlock':
      return block.text === '' ? [] : [block.text];
    case 'table':
      return [block.header, ...block.rows].map((row) => row.map(inlineText).join('\t'));
    case 'hr':
      return [];
  }
}

describe('shownMarkdown', () => {
  it('is the text as read, without its markup', () => {
    const source = [
      '# 計画 **v2**',
      '',
      '本文の*強調*と`code`と[リンク](https://example.com)。',
      '次の行<br>その次',
      '',
      '* 一つ目',
      '3. 三つ目',
      '- [x] 済み',
      '',
      '> 引用',
      '> - 中のリスト',
      '',
      '---',
      '',
      '```js',
      'const a = "**b**";',
      '',
      '  c',
      '```',
      '',
      '| 名前 | 値 |',
      '| --- | ---: |',
      '| a \\| b | **1** |',
    ].join('\n');

    expect(shownMarkdown(source).text).toBe(
      [
        '計画 v2',
        '本文の強調とcodeとリンク。',
        '次の行',
        'その次',
        '一つ目',
        '三つ目',
        '済み',
        '引用',
        '中のリスト',
        'const a = "**b**";',
        '',
        '  c',
        '名前\t値',
        'a | b\t1',
      ].join('\n'),
    );
  });

  it('starts with the frontmatter, without its delimiters', () => {
    expect(shownMarkdown('---\ntitle: 計画\ntags: [a]\n---\n# 見出し').text).toBe(
      'title: 計画\ntags: [a]\n見出し',
    );
    expect(shownMarkdown('---\n---\nbody').text).toBe('body');
  });

  it('shows a link with no text by its address, as the page does', () => {
    expect(shownMarkdown('see [](https://a.test) now').text).toBe('see https://a.test now');
    expect(replaceAll('see [](https://a.test) now', 'a.test', 'b.test')).toBe('see [](https://b.test) now');
    // The same address as text and as target: only the text shown changes.
    expect(replaceAll('[a.md](a.md)', 'a.md', 'b.md')).toBe('[b.md](a.md)');
  });
});

describe('replacing shown text', () => {
  it('changes only the matched characters, whatever the lines around them look like', () => {
    const source = '* one cat\n  * nested cat\n+ plus\n\n7. seven\n8. cat\n\n~~~\n  cat\n~~~\n\nCat   \n';
    expect(replaceAll(source, 'cat', 'dog')).toBe(
      '* one dog\n  * nested dog\n+ plus\n\n7. seven\n8. dog\n\n~~~\n  dog\n~~~\n\nCat   \n',
    );
  });

  it('leaves markup and link addresses alone', () => {
    expect(replaceAll('**a** [a](https://a.test/a) `a` #a', 'a', 'b')).toBe(
      '**b** [b](https://a.test/a) `b` #b',
    );
  });

  it('finds text that runs across a mark, and puts the new text where the match starts', () => {
    expect(replaceAll('**太字**の文と普通の文', '太字の文', '太い文')).toBe('**太い文**と普通の文');
    expect(replaceAll('前の**太字**の文', 'の太字', 'X')).toBe('前Xの文');
  });

  it('takes a mark or link away with the last of its text', () => {
    expect(replaceAll('a **bb** c', 'b', '')).toBe('a  c');
    expect(replaceAll('a [bb](https://b.test) c', 'bb', '')).toBe('a  c');
    expect(replaceAll('a **bc** d', 'b', '')).toBe('a **c** d');
  });

  it('keeps a table a table', () => {
    const table = '| a \\| b | c |\n| --- | --- |\n| x |  y |';
    expect(replaceAll(table, '|', '/')).toBe('| a / b | c |\n| --- | --- |\n| x |  y |');
    expect(replaceAll(table, 'x', 'p|q')).toBe('| a \\| b | c |\n| --- | --- |\n| p\\|q |  y |');
    expect(replaceAll(table, 'a \\| b\\tc', '$&!', true)).toBe(
      '| a \\| b c! |  |\n| --- | --- |\n| x |  y |',
    );
  });

  it('keeps the cells apart when the new text brings a backslash to the end of one', () => {
    const table = '|old|**x**|\n|---|---|\n|\\**x**|old|';
    for (const [text, replacement, cells] of [
      ['old', 'C:\\', ['C:\\\tx', '\\x\tC:\\']],
      ['x', '', ['old\t', '\\\told']],
      ['old', 'a\\|b', ['a\\|b\tx', '\\x\ta\\|b']],
    ] as const) {
      expect(shownMarkdown(replaceAll(table, text, replacement)).text.split('\n')).toEqual(cells);
    }
  });

  it('keeps an emptied cell at the edge of a row that has no outer pipes', () => {
    const table = 'a|b\n---|---\nb|a';
    expect(replaceAll(table, 'a', '')).toBe('||b\n---|---\nb||');
    expect(replaceAll(`> ${table.replaceAll('\n', '\n> ')}`, 'a', '')).toBe('> ||b\n> ---|---\n> b||');
  });

  it('keeps a row whose only pipe was in the text replaced', () => {
    const table = '|h|\n|---|\na\\|b\n\\|';
    expect(replaceAll(table, '|', '/')).toBe('|h|\n|---|\n|a/b\n|/');
    expect(replaceAll(table, '|', '')).toBe('|h|\n|---|\n|ab\n|');
  });

  it('takes a ">" in a row of a table that is not quoted for the text of its first cell', () => {
    const table = '| h | h |\n| --- | --- |\n> | a |\n> a | b |';
    expect(shownMarkdown(table).text).toBe('h\th\n>\ta\n> a\tb');
    expect(replaceAll(table, '>', '>')).toBe(table);
    expect(replaceAll(table, 'a', '')).toBe('| h | h |\n| --- | --- |\n> |  |\n>  | b |');
    expect(replaceAll('|h|\n|---|\n> a\\|b', '|', '/')).toBe('|h|\n|---|\n|> a/b');
    // In a quote the first ">" is its mark, and only the next one is text.
    const quote = '> | h | h |\n> | --- | --- |\n> > | a |';
    expect(replaceAll(quote, '>', '>')).toBe(quote);
    expect(replaceAll(quote, '>', '')).toBe('> | h | h |\n> | --- | --- |\n> | | a |');
  });

  it('never joins the lines a match runs over', () => {
    expect(replaceAll('# one\n\n- two', 'one\\ntwo', 'both', true)).toBe('# both\n\n- ');
    expect(replaceAll('one\n\ntwo', '\\n', '!', true)).toBe('one!\n\ntwo');
  });

  it('adds text at an empty match', () => {
    expect(replaceAll('**ab** c', '(?=b)', '-', true)).toBe('**a-b** c');
    expect(replaceAll('- \n- a', '^', '>', true)).toBe('- >\n- a');
  });

  it('replaces a line break written as a tag', () => {
    expect(replaceAll('a<br/>b', 'a\\nb', 'c', true)).toBe('c');
    expect(replaceAll('a<br/>b', 'b', 'c')).toBe('a<br/>c');
  });

  it('replaces the one match it is given', () => {
    const shown = shownMarkdown('**x1** x2');
    const [, second] = matchesInValue(shown.text, find('x(\\d)', true));
    expect(replaceMatchInShownMarkdown(shown, second, 'y$1')).toBe('**x1** y2');
  });

  it('returns the source as it is when nothing matches', () => {
    for (const source of ['a\n*b*', '']) {
      expect(replaceAllInShownMarkdown(shownMarkdown(source), find('z'), 'y')).toEqual({
        value: source,
        count: 0,
      });
    }
  });
});

/** Lines made of the pieces Markdown gives a meaning to, so most of them parse as something. */
const line = fc
  .array(
    fc.constantFrom(
      ...['# ', '## ', '- ', '* ', '1. ', '> ', '>', '[ ] ', '[x] ', '    ', '\t', ' ', '---', '```', '~~~'],
      ...['**', '__', '*', '_', '`', '[', ']', '(', ')', '](u)', '[t](u)', '[](u)', '<br>', '<BR />'],
      ...['|', '\\|', '| --- |', '|--|:-:|', '\\', 'a', 'b', '漢字', '😀'],
    ),
    { maxLength: 8 },
  )
  .map((parts) => parts.join(''));
const markdown = fc.array(line, { maxLength: 10 }).map((lines) => lines.join('\n'));

describe('shown text of any source', () => {
  it('is what the parsed document says', async () => {
    await fc.assert(
      fc.property(markdown, (source) => {
        const shown = shownMarkdown(source);
        const body = parseMarkdown(source).flatMap(blockLines).join('\n');
        const frontmatter = /^---[ \t]*\n(?:([\s\S]*?)\n)??---[ \t]*(?:\n|$)/.exec(source)?.[1] ?? '';
        expect(shown.text).toBe([frontmatter, body].filter((part) => part !== '').join('\n'));
      }),
      { numRuns: 3000 },
    );
  });

  it('knows the source characters of each of its pieces', async () => {
    await fc.assert(
      fc.property(markdown, (source) => {
        const shown = shownMarkdown(source);
        let end = 0;
        for (const piece of shown.pieces) {
          const written = source.slice(piece.at, piece.at + piece.size);
          expect(shown.text.slice(piece.from, piece.from + piece.text.length)).toBe(piece.text);
          if (piece.text === '\n') {
            expect(written).toMatch(/^<br\s*\/?>$/i);
          } else {
            expect(written).toBe(piece.row !== undefined && piece.text === '|' ? '\\|' : piece.text);
          }
          expect(piece.at).toBeGreaterThanOrEqual(end);
          end = piece.at + piece.size;
          if (piece.whole) {
            expect(piece.whole.at).toBeLessThan(piece.at);
            expect(piece.whole.at + piece.whole.size).toBeGreaterThan(end);
          }
        }
      }),
      { numRuns: 3000 },
    );
  });

  it('keeps every cell of a table, whatever takes the place of the text in them', async () => {
    const cell = fc
      .array(fc.constantFrom('a', 'b', '\\', '\\|', ' ', '**a**', '`a`', '[a](u)'), { maxLength: 4 })
      .map((parts) => parts.join(''));
    const row = fc
      .tuple(
        fc.array(cell, { minLength: 2, maxLength: 3 }),
        fc.constantFrom('|', ' | '),
        fc.constantFrom('', '|'),
        fc.constantFrom('', '|'),
        fc.constantFrom('', '>', '> '), // the text of the first cell here, not a quote mark
      )
      .map(([cells, between, start, end, sign]) => sign + start + cells.join(between) + end);
    const quote = fc.constantFrom('', '> ');
    const text = fc
      .array(fc.constantFrom('\\', '|', ' ', '\n', '\t', 'c'), { maxLength: 3 })
      .map((parts) => parts.join(''));
    const columns = (source: string): number[] =>
      shownMarkdown(source)
        .text.split('\n')
        .map((shown) => shown.split('\t').length);
    await fc.assert(
      fc.property(
        quote,
        row,
        text,
        fc.constantFrom('a', '>', '\\', '|', '[^\\t\\n]+'),
        (mark, cells, replacement, pattern) => {
          const table = `${mark}| h | h |\n${mark}|---|---|\n${mark}${cells}`;
          const regex = pattern.length > 1;
          expect(columns(replaceAll(table, pattern, replacement, regex))).toEqual(columns(table));
        },
      ),
      { numRuns: 5000 },
    );
  });

  it('puts the source back when each character is replaced by itself', async () => {
    await fc.assert(
      fc.property(markdown, fc.constantFrom('a', 'b', '漢', '[^\\n\\t]'), (source, pattern) => {
        fc.pre(!/<br/i.test(source));
        expect(replaceAllInShownMarkdown(shownMarkdown(source), find(pattern, true), '$&').value).toBe(
          source,
        );
      }),
      { numRuns: 3000 },
    );
  });
});
