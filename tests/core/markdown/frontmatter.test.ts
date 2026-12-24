// SPDX-License-Identifier: MIT
/**
 * YAML frontmatter at the top of a Markdown document (`src/core/markdown/frontmatter.ts`):
 * what counts as one, what the parser leaves out of the body, and that a block
 * moved in the formatted editor never goes above it.
 */
import { describe, expect, it } from 'vitest';
import { frontmatterOf, readFrontmatter } from '../../../src/core/markdown/frontmatter';
import { parseMarkdown, parseMarkdownRanges } from '../../../src/core/markdown';
import { moveMarkdownBlock } from '../../../src/core/markdown/blocks';

describe('readFrontmatter', () => {
  it('reads the YAML between two --- lines at the top, and where the body starts', () => {
    expect(readFrontmatter('---\ntitle: Hello\ntags: [a, b]\n---\n\n# Body')).toEqual({
      yaml: 'title: Hello\ntags: [a, b]',
      end: 4,
    });
  });

  it('keeps the YAML exactly as written, blank lines and comments included', () => {
    const yaml = 'a:   1\n# a comment\nb: |\n  keep  this\n\nc: "x"';
    expect(readFrontmatter(`---\n${yaml}\n---\nBody`)?.yaml).toBe(yaml);
  });

  it('reads CRLF line endings as LF', () => {
    expect(readFrontmatter('---\r\ntitle: A\r\n---\r\nBody')).toEqual({ yaml: 'title: A', end: 3 });
  });

  it('accepts an empty block, and spaces or tabs after either delimiter', () => {
    expect(readFrontmatter('---\n---\nBody')).toEqual({ yaml: '', end: 2 });
    expect(readFrontmatter('---  \na: 1\n---\t')).toEqual({ yaml: 'a: 1', end: 3 });
  });

  it('closes only on a line that is exactly ---', () => {
    expect(readFrontmatter('---\na: 1\n----\nb: 2\n---')).toEqual({ yaml: 'a: 1\n----\nb: 2', end: 5 });
    expect(readFrontmatter('---\na: |\n   ---\n---')).toEqual({ yaml: 'a: |\n   ---', end: 4 });
  });

  it('needs the document to open with the block and a closing line', () => {
    expect(readFrontmatter('# Title\n---\na: 1\n---')).toBeNull();
    expect(readFrontmatter('\n---\na: 1\n---')).toBeNull();
    expect(readFrontmatter('---\ntitle: never closed\n\n# Body')).toBeNull();
    expect(readFrontmatter('---')).toBeNull();
    expect(readFrontmatter('')).toBeNull();
  });

  it('works on source lines the caller has already split', () => {
    expect(frontmatterOf(['---', 'a: 1', '---', 'Body'])).toEqual({ yaml: 'a: 1', end: 3 });
    expect(frontmatterOf(['Body', '---'])).toBeNull();
  });
});

describe('parseMarkdown with frontmatter', () => {
  it('leaves the frontmatter out of the body', () => {
    expect(parseMarkdown('---\ntitle: Hello\n---\n\n# Body')).toEqual([
      { type: 'heading', level: 1, children: [{ type: 'text', text: 'Body' }] },
    ]);
  });

  it('does not read the frontmatter delimiters as horizontal rules', () => {
    expect(parseMarkdown('---\ntitle: Hello\ndate: 2026-11-30\n---')).toEqual([]);
  });

  it('reads a --- that is never closed as a horizontal rule, as before', () => {
    expect(parseMarkdown('---\ntitle: Hello')).toEqual([
      { type: 'hr' },
      { type: 'paragraph', children: [{ type: 'text', text: 'title: Hello' }] },
    ]);
  });

  it('counts block line ranges from the top of the whole source', () => {
    const source = '---\ntitle: Hello\n---\n\n# Body\n\nText';
    expect(parseMarkdownRanges(source).map(({ start, end }) => [start, end])).toEqual([
      [4, 5],
      [6, 7],
    ]);
  });

  it('has no blocks for a document that is only frontmatter', () => {
    expect(parseMarkdownRanges('---\na: 1\n---')).toEqual([]);
  });
});

describe('moving blocks in a document with frontmatter', () => {
  const move = (source: string, from: number, to: number): string =>
    moveMarkdownBlock(source.split('\n'), parseMarkdownRanges(source), from, to).join('\n');

  it('keeps the frontmatter on top when a block moves up into the first place', () => {
    expect(move('---\nt: 1\n---\n\nA\n\nB', 1, 0)).toBe('---\nt: 1\n---\n\nB\n\nA');
  });

  it('keeps the frontmatter on top when the first block moves down', () => {
    expect(move('---\nt: 1\n---\n\nA\n\nB', 0, 1)).toBe('---\nt: 1\n---\n\nB\n\nA');
  });

  it('still reads as frontmatter after a block has moved to the top without a blank line', () => {
    expect(readFrontmatter(move('---\nt: 1\n---\nA\n\nB', 1, 0))?.yaml).toBe('t: 1');
  });
});
