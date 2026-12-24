// SPDX-License-Identifier: MIT
import { describe, expect, it } from 'vitest';
import { isSafeMarkdownUrl, parseMarkdown, type MarkdownInline } from '../../../src/core/markdown';
import { blockToMarkdown } from '../../../src/core/markdown/serialize';

function text(t: string): MarkdownInline {
  return { type: 'text', text: t };
}

describe('parseMarkdown', () => {
  it('parses headings of every level', () => {
    for (let level = 1; level <= 6; level++) {
      const blocks = parseMarkdown(`${'#'.repeat(level)} Title ${level}`);
      expect(blocks).toEqual([{ type: 'heading', level, children: [text(`Title ${level}`)] }]);
    }
  });

  it('does not treat a 7th "#" as a heading', () => {
    const blocks = parseMarkdown('####### not a heading');
    expect(blocks).toEqual([{ type: 'paragraph', children: [text('####### not a heading')] }]);
  });

  it('parses a plain paragraph', () => {
    expect(parseMarkdown('hello world')).toEqual([{ type: 'paragraph', children: [text('hello world')] }]);
  });

  it('treats a single newline inside a paragraph as a line break', () => {
    expect(parseMarkdown('line one\nline two')).toEqual([
      {
        type: 'paragraph',
        children: [text('line one'), { type: 'break' }, text('line two')],
      },
    ]);
  });

  it('splits paragraphs on a blank line', () => {
    expect(parseMarkdown('first\n\nsecond')).toEqual([
      { type: 'paragraph', children: [text('first')] },
      { type: 'paragraph', children: [text('second')] },
    ]);
  });

  it('parses bold with ** and __', () => {
    expect(parseMarkdown('**bold**')).toEqual([
      { type: 'paragraph', children: [{ type: 'strong', children: [text('bold')] }] },
    ]);
    expect(parseMarkdown('__bold__')).toEqual([
      { type: 'paragraph', children: [{ type: 'strong', children: [text('bold')] }] },
    ]);
  });

  it('parses italic with * and _', () => {
    expect(parseMarkdown('*em*')).toEqual([
      { type: 'paragraph', children: [{ type: 'em', children: [text('em')] }] },
    ]);
    expect(parseMarkdown('_em_')).toEqual([
      { type: 'paragraph', children: [{ type: 'em', children: [text('em')] }] },
    ]);
  });

  it('parses inline code', () => {
    expect(parseMarkdown('here is `code`')).toEqual([
      {
        type: 'paragraph',
        children: [text('here is '), { type: 'code', text: 'code' }],
      },
    ]);
  });

  it('parses a mix of inline styles in one paragraph', () => {
    expect(parseMarkdown('a **b** c *d* e `f`')).toEqual([
      {
        type: 'paragraph',
        children: [
          text('a '),
          { type: 'strong', children: [text('b')] },
          text(' c '),
          { type: 'em', children: [text('d')] },
          text(' e '),
          { type: 'code', text: 'f' },
        ],
      },
    ]);
  });

  it('parses a link with an allow-listed scheme', () => {
    expect(parseMarkdown('[docs](https://example.com/page)')).toEqual([
      {
        type: 'paragraph',
        children: [{ type: 'link', href: 'https://example.com/page', children: [text('docs')] }],
      },
    ]);
  });

  it('parses a relative link and an anchor link', () => {
    expect(parseMarkdown('[rel](./page.md)')).toEqual([
      { type: 'paragraph', children: [{ type: 'link', href: './page.md', children: [text('rel')] }] },
    ]);
    expect(parseMarkdown('[anchor](#section)')).toEqual([
      { type: 'paragraph', children: [{ type: 'link', href: '#section', children: [text('anchor')] }] },
    ]);
  });

  it('degrades a javascript: link to literal text instead of rendering it as a link', () => {
    expect(parseMarkdown('[click me](javascript:alert(1))')).toEqual([
      { type: 'paragraph', children: [text('[click me](javascript:alert(1))')] },
    ]);
  });

  it('degrades a data: link to literal text', () => {
    const blocks = parseMarkdown('[x](data:text/html,<script>alert(1)</script>)');
    expect(blocks).toHaveLength(1);
    expect(blocks[0]).toMatchObject({ type: 'paragraph' });
  });

  it('parses an unordered list', () => {
    expect(parseMarkdown('- one\n- two\n- three')).toEqual([
      {
        type: 'list',
        ordered: false,
        items: [[text('one')], [text('two')], [text('three')]],
      },
    ]);
  });

  it('parses an ordered list', () => {
    expect(parseMarkdown('1. one\n2. two')).toEqual([
      { type: 'list', ordered: true, items: [[text('one')], [text('two')]] },
    ]);
  });

  it('starts a new list when the marker style switches between ordered and unordered', () => {
    const blocks = parseMarkdown('- one\n1. two');
    expect(blocks).toEqual([
      { type: 'list', ordered: false, items: [[text('one')]] },
      { type: 'list', ordered: true, items: [[text('two')]] },
    ]);
  });

  it('parses a checklist: each item’s box, ticked with x or X, and null for an item with none', () => {
    expect(parseMarkdown('- [ ] buy milk\n- [x] call Ana\n- [X] pay\n- plain\n- [ ]')).toEqual([
      {
        type: 'list',
        ordered: false,
        items: [[text('buy milk')], [text('call Ana')], [text('pay')], [text('plain')], []],
        tasks: [false, true, true, null, false],
      },
    ]);
    expect(parseMarkdown('1. [x] first')).toEqual([
      { type: 'list', ordered: true, items: [[text('first')]], tasks: [true] },
    ]);
  });

  it('reads brackets that are not a box as text, and adds no tasks to a list without one', () => {
    const blocks = parseMarkdown('- [y] maybe\n- [x]no space\n- [ ]');
    expect(blocks).toEqual([
      {
        type: 'list',
        ordered: false,
        items: [[text('[y] maybe')], [text('[x]no space')], []],
        tasks: [null, null, false],
      },
    ]);
    expect(parseMarkdown('- [y] maybe')[0]).not.toHaveProperty('tasks');
  });

  it('parses a blockquote', () => {
    expect(parseMarkdown('> quoted line')).toEqual([
      {
        type: 'blockquote',
        children: [{ type: 'paragraph', children: [text('quoted line')] }],
      },
    ]);
  });

  it('parses a blockquote spanning multiple lines with a blank line inside as two paragraphs', () => {
    expect(parseMarkdown('> first\n>\n> second')).toEqual([
      {
        type: 'blockquote',
        children: [
          { type: 'paragraph', children: [text('first')] },
          { type: 'paragraph', children: [text('second')] },
        ],
      },
    ]);
  });

  it('parses horizontal rules made of -, *, or _', () => {
    for (const rule of ['---', '***', '___', '- - -']) {
      expect(parseMarkdown(rule)).toEqual([{ type: 'hr' }]);
    }
  });

  it('does not treat a short "--" as a horizontal rule', () => {
    expect(parseMarkdown('--')).toEqual([{ type: 'paragraph', children: [text('--')] }]);
  });

  it('parses a fenced code block, verbatim, without interpreting inline markup inside it', () => {
    expect(parseMarkdown('```js\nconst a = **not bold**;\n```')).toEqual([
      { type: 'codeBlock', text: 'const a = **not bold**;', lang: 'js' },
    ]);
  });

  it('parses a fenced code block with no language', () => {
    expect(parseMarkdown('```\nplain\n```')).toEqual([{ type: 'codeBlock', text: 'plain', lang: null }]);
  });

  it('closes an unterminated fence at end of input rather than hanging', () => {
    expect(parseMarkdown('```\nunterminated')).toEqual([
      { type: 'codeBlock', text: 'unterminated', lang: null },
    ]);
  });

  it('accepts a fence indented up to three spaces and strips that indent from its lines', () => {
    expect(parseMarkdown('  ```text\n  a\n   b\n  ```')).toEqual([
      { type: 'codeBlock', text: 'a\n b', lang: 'text' },
    ]);
  });

  it('parses an indented code block verbatim, with its four columns of indent removed', () => {
    expect(parseMarkdown('Intro\n\n    ┌──┐\n    │ a  *b* │\n    └──┘\n\nAfter')).toEqual([
      { type: 'paragraph', children: [text('Intro')] },
      { type: 'codeBlock', text: '┌──┐\n│ a  *b* │\n└──┘', lang: null },
      { type: 'paragraph', children: [text('After')] },
    ]);
  });

  it('counts a tab as the indent of an indented code line', () => {
    expect(parseMarkdown('\tcode')).toEqual([{ type: 'codeBlock', text: 'code', lang: null }]);
  });

  it('keeps blank lines inside an indented code block but leaves trailing ones out of it', () => {
    expect(parseMarkdown('    a\n\n    b\n\n')).toEqual([{ type: 'codeBlock', text: 'a\n\nb', lang: null }]);
  });

  it('reads a four-space indented fence line as code text, not as a fence', () => {
    expect(parseMarkdown('    ```\n    x\n    ```')).toEqual([
      { type: 'codeBlock', text: '```\nx\n```', lang: null },
    ]);
  });

  it('opens an indented code block right after a heading line', () => {
    expect(parseMarkdown('# Art\n    ┌┐')).toEqual([
      { type: 'heading', level: 1, children: [text('Art')] },
      { type: 'codeBlock', text: '┌┐', lang: null },
    ]);
  });

  it('keeps an indented line after a paragraph line in that paragraph', () => {
    expect(parseMarkdown('line one\n    line two').map((block) => block.type)).toEqual(['paragraph']);
  });

  it('keeps an indented line after a list in the list, not in a code block', () => {
    expect(parseMarkdown('- one\n\n    two').map((block) => block.type)).not.toContain('codeBlock');
  });

  it('never renders an embedded HTML/script tag as anything but literal text in the AST', () => {
    const blocks = parseMarkdown('<script>alert(1)</script>');
    expect(blocks).toEqual([{ type: 'paragraph', children: [text('<script>alert(1)</script>')] }]);
  });

  it('returns an empty block list for empty input', () => {
    expect(parseMarkdown('')).toEqual([]);
    expect(parseMarkdown('   \n\n  ')).toEqual([]);
  });

  it('normalizes CRLF and CR line endings like LF', () => {
    expect(parseMarkdown('a\r\nb')).toEqual(parseMarkdown('a\nb'));
    expect(parseMarkdown('a\rb')).toEqual(parseMarkdown('a\nb'));
  });

  it('parses a GFM table with default (unspecified) alignment', () => {
    expect(parseMarkdown('| A | B |\n| --- | --- |\n| 1 | 2 |')).toEqual([
      {
        type: 'table',
        align: [null, null],
        header: [[text('A')], [text('B')]],
        rows: [[[text('1')], [text('2')]]],
      },
    ]);
  });

  it('parses per-column alignment from delimiter-row colons', () => {
    const blocks = parseMarkdown('| L | C | R |\n| :-- | :-: | --: |\n| a | b | c |');
    expect(blocks).toEqual([
      {
        type: 'table',
        align: ['left', 'center', 'right'],
        header: [[text('L')], [text('C')], [text('R')]],
        rows: [[[text('a')], [text('b')], [text('c')]]],
      },
    ]);
  });

  it('parses inline styles inside table cells', () => {
    expect(parseMarkdown('| A |\n| --- |\n| **bold** |')).toEqual([
      {
        type: 'table',
        align: [null],
        header: [[text('A')]],
        rows: [[[{ type: 'strong', children: [text('bold')] }]]],
      },
    ]);
  });

  it('supports a leading/trailing-pipe-free row and an escaped pipe inside a cell', () => {
    expect(parseMarkdown('A | B\n--- | ---\n1 | 2\\|3')).toEqual([
      {
        type: 'table',
        align: [null, null],
        header: [[text('A')], [text('B')]],
        rows: [[[text('1')], [text('2|3')]]],
      },
    ]);
  });

  it('ends a table at the first blank line or non-table-row line', () => {
    const blocks = parseMarkdown('| A |\n| --- |\n| 1 |\n\nnot a table row');
    expect(blocks).toEqual([
      { type: 'table', align: [null], header: [[text('A')]], rows: [[[text('1')]]] },
      { type: 'paragraph', children: [text('not a table row')] },
    ]);
  });

  it('does not treat a paragraph line containing "|" as a table without a valid delimiter row after it', () => {
    expect(parseMarkdown('a | b\nnot a delimiter row')).toEqual([
      { type: 'paragraph', children: [text('a | b'), { type: 'break' }, text('not a delimiter row')] },
    ]);
  });
});

describe('parseMarkdown: a <br> tag', () => {
  it('reads a <br> tag as a line break that keeps its text', () => {
    const [block] = parseMarkdown('one<br>two');
    expect(block).toEqual({
      type: 'paragraph',
      children: [text('one'), { type: 'htmlBreak', raw: '<br>' }, text('two')],
    });
  });

  it('accepts the other spellings of the tag, in any case', () => {
    for (const raw of ['<BR>', '<br/>', '<br />']) {
      const [block] = parseMarkdown(`a${raw}b`);
      expect(block).toEqual({
        type: 'paragraph',
        children: [text('a'), { type: 'htmlBreak', raw }, text('b')],
      });
    }
  });

  it('writes the tag back exactly as typed', () => {
    for (const source of ['one<br>two', 'one<BR />two']) {
      expect(parseMarkdown(source).map(blockToMarkdown).join('\n\n')).toBe(source);
    }
    // A table keeps the tag inside its cell; its delimiter row is written in the serializer's own form.
    const [table] = parseMarkdown('| a<br>b | c |\n|---|---|\n| 1 | 2 |');
    expect(blockToMarkdown(table)).toContain('| a<br>b | c |');
  });

  it('keeps other HTML, and a <br> inside code, as literal text', () => {
    const [block] = parseMarkdown('<span>x</span> `<br>`');
    expect(block).toEqual({
      type: 'paragraph',
      children: [text('<span>x</span> '), { type: 'code', text: '<br>' }],
    });
  });
});

describe('isSafeMarkdownUrl', () => {
  it('allows http, https, mailto, relative, and anchor links', () => {
    expect(isSafeMarkdownUrl('https://example.com')).toBe(true);
    expect(isSafeMarkdownUrl('http://example.com')).toBe(true);
    expect(isSafeMarkdownUrl('mailto:a@example.com')).toBe(true);
    expect(isSafeMarkdownUrl('./relative.md')).toBe(true);
    expect(isSafeMarkdownUrl('../up.md')).toBe(true);
    expect(isSafeMarkdownUrl('#anchor')).toBe(true);
  });

  it('rejects javascript:, data:, vbscript:, file:, and blank hrefs', () => {
    expect(isSafeMarkdownUrl('javascript:alert(1)')).toBe(false);
    expect(isSafeMarkdownUrl('JavaScript:alert(1)')).toBe(false);
    expect(isSafeMarkdownUrl('data:text/html,evil')).toBe(false);
    expect(isSafeMarkdownUrl('vbscript:msgbox(1)')).toBe(false);
    expect(isSafeMarkdownUrl('file:///etc/passwd')).toBe(false);
    expect(isSafeMarkdownUrl('')).toBe(false);
    expect(isSafeMarkdownUrl('   ')).toBe(false);
  });

  it('rejects a scheme behind the characters a browser leaves out of a link', () => {
    const urls = [
      '\u0001javascript:alert(1)',
      '\u0000javascript:alert(1)',
      ' \u001f\u0008javascript:alert(1)',
      'java\tscript:alert(1)',
      'java\nscript:alert(1)',
      'javascript\r:alert(1)',
      '\u001fdata:text/html,evil',
      '\u0001',
    ];
    for (const url of urls) {
      expect(isSafeMarkdownUrl(url), JSON.stringify(url)).toBe(false);
    }
    // A browser reads these as the safe links they look like.
    for (const url of ['\u0001https://example.com', 'my file: notes', 'a\tb', '\u0001a']) {
      expect(isSafeMarkdownUrl(url), JSON.stringify(url)).toBe(true);
    }
  });

  it('keeps a link with a control character before its scheme as plain text', () => {
    const source = '[x](\u0001javascript:alert(1))';
    expect(parseMarkdown(source)).toEqual([{ type: 'paragraph', children: [text(source)] }]);
  });
});
