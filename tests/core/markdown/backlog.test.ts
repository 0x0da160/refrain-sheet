// SPDX-License-Identifier: MIT
/** Markdown blocks in Backlog's own notation (`blocksToBacklog`). */
import { describe, expect, it } from 'vitest';
import { parseMarkdown } from '../../../src/core/markdown';
import { blocksToBacklog } from '../../../src/core/markdown/backlog';

const backlog = (source: string): string => blocksToBacklog(parseMarkdown(source));

describe('blocksToBacklog', () => {
  it('writes headings, lists, quotes and code', () => {
    expect(backlog('# One\n\n### Three')).toBe('* One\n\n*** Three');
    expect(backlog('- a\n- b')).toBe('- a\n- b');
    expect(backlog('1. a\n2. b')).toBe('+ a\n+ b');
    expect(backlog('- [x] done\n- [ ] open')).toBe('- [x] done\n- [ ] open');
    expect(backlog('> said')).toBe('{quote}\nsaid\n{/quote}');
    expect(backlog('```js\nlet a = 1;\n```')).toBe('{code:js}\nlet a = 1;\n{/code}');
  });

  it('writes a table with its first row as the header', () => {
    expect(backlog('| Item | Qty |\n| --- | ---: |\n| りんご | 30 |\n| a<br>b |  |')).toBe(
      ['| Item | Qty |h', '| りんご | 30 |', '| a&br;b |  |'].join('\n'),
    );
  });

  it('keeps the columns of a cell with a bar in it, which the notation cannot escape', () => {
    expect(backlog('| a |\n| --- |\n| x \\| y |')).toBe('| a |h\n| x ｜ y |');
  });

  it('writes bold, italic and links, one mark at a time', () => {
    expect(backlog('**bold** and *italic*')).toBe("''bold'' and '''italic'''");
    const both = [
      { type: 'text' as const, text: 'a ' },
      { type: 'em' as const, children: [{ type: 'text' as const, text: 'b' }] },
    ];
    expect(blocksToBacklog([{ type: 'paragraph', children: [{ type: 'strong', children: both }] }])).toBe(
      "''a b''",
    );
    expect(backlog('[guide](https://example.com/a)')).toBe('[[guide>https://example.com/a]]');
    expect(backlog('[notes](notes.md)')).toBe('notes');
  });

  it('escapes text that would be read as notation', () => {
    expect(backlog('+1 for this\n-5 degrees')).toBe('\\\\+1 for this\n\\\\-5 degrees');
    expect(backlog("it''s [[x]] {quote}")).not.toContain("''s");
    expect(backlog('a {code} b')).toBe('a \\\\{code} b');
  });

  it('leaves out a horizontal rule, for which there is no sign', () => {
    expect(backlog('a\n\n---\n\nb')).toBe('a\n\nb');
  });
});
