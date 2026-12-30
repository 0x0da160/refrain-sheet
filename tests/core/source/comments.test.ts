// SPDX-License-Identifier: MIT
import { describe, expect, it } from 'vitest';
import {
  commentStyleOf,
  MARKDOWN_COMMENTS,
  toggleComment,
  YAML_COMMENTS,
  type CommentStyle,
} from '../../../src/core/source/comments';

/** `text` with its comments toggled the way a file with this name writes them. */
function toggled(name: string | CommentStyle, text: string): string {
  const style = typeof name === 'string' ? commentStyleOf(name)! : name;
  return toggleComment(text.split('\n'), style).reduceRight(
    (left, { from, to, insert }) => left.slice(0, from) + insert + left.slice(to),
    text,
  );
}

describe('comments up to the end of the line', () => {
  it.each([
    ['a.sql', 'select 1', '-- select 1'],
    ['a.ini', 'name=1', '; name=1'],
    ['a.reg', 'name=1', '; name=1'],
    ['.env', 'NAME=1', '# NAME=1'],
    ['httpd.conf', 'Listen 80', '# Listen 80'],
    ['a.toml', 'a = 1', '# a = 1'],
    ['a.py', 'x = 1', '# x = 1'],
    ['a.ts', 'let x', '// let x'],
    ['a.rs', 'let x;', '// let x;'],
    ['a.sh', 'ls', '# ls'],
    ['a.ps1', 'dir', '# dir'],
    ['a.bat', 'echo 1', 'REM echo 1'],
    ['a.bas', 'x = 1', "' x = 1"],
    [YAML_COMMENTS, 'a: 1', '# a: 1'],
  ])('%j: %j', (name, plain, comment) => {
    expect(toggled(name, plain)).toBe(comment);
    expect(toggled(name, comment)).toBe(plain);
  });

  it('puts the marks in one column, that of the line indented least, and passes over blank lines', () => {
    const plain = '  if x:\n\n      y = 1\n    z = 2\n ';
    const comments = '  # if x:\n\n  #     y = 1\n  #   z = 2\n ';
    expect(toggled('a.py', plain)).toBe(comments);
    expect(toggled('a.py', comments)).toBe(plain);
  });

  it('comments all of them again when only some are comments, so that toggling twice changes nothing', () => {
    const some = '# a note\nx = 1';
    const all = '# # a note\n# x = 1';
    expect(toggled('a.py', some)).toBe(all);
    expect(toggled('a.py', all)).toBe(some);
  });

  it('starts a comment on a blank line of its own', () => {
    expect(toggled('a.sql', '')).toBe('-- ');
    expect(toggled('a.sql', '  ')).toBe('  -- ');
    expect(toggled('a.sql', '-- ')).toBe('');
  });

  it('takes off comments written without a space or in another way the language knows', () => {
    expect(toggled('a.sql', '--select 1')).toBe('select 1');
    expect(toggled('a.ini', '#a=1\n; b=2')).toBe('a=1\nb=2');
    expect(toggled('a.conf', ';a 1\n# b 2')).toBe('a 1\nb 2');
    expect(toggled('a.bat', 'rem a\n::b\nREM')).toBe('a\nb\n');
    expect(toggled('a.vbs', "Rem a\n'b")).toBe('a\nb');
  });

  it('does not take a word that begins like the mark for a comment', () => {
    expect(toggled('a.bat', 'REMOTE.EXE')).toBe('REM REMOTE.EXE');
    expect(toggled('a.bas', 'remaining = 1')).toBe("' remaining = 1");
  });
});

describe('comments between two marks', () => {
  it.each([
    ['a.css', '  a {\n    b: c;\n  }', '  /* a {\n    b: c;\n  } */'],
    ['a.html', '<p>', '<!-- <p> -->'],
    ['a.xml', '<a>\n</a>\n', '<!-- <a>\n</a> -->\n'],
    [MARKDOWN_COMMENTS, 'one\ntwo', '<!-- one\ntwo -->'],
  ])('%j: %j', (name, plain, comment) => {
    expect(toggled(name, plain)).toBe(comment);
    expect(toggled(name, comment)).toBe(plain);
  });

  it('takes off marks written without spaces', () => {
    expect(toggled('a.css', '/*a*/')).toBe('a');
    expect(toggled('a.css', '/**/')).toBe('');
    expect(toggled('a.css', '/* */')).toBe('');
  });

  it('does not take what only begins and ends like a comment for one', () => {
    expect(toggled('a.css', '/* a */ b /* c */')).toBe('/* /* a */ b /* c */ */');
    expect(toggled('a.css', '/*/')).toBe('/* /*/ */');
  });

  it('gives back a text with a comment inside it', () => {
    const rule = 'a {\n  /* b */\n  c: d;\n}';
    expect(toggled('a.css', toggled('a.css', rule))).toBe(rule);
  });
});

it('knows no comments in a log or in a text whose name tells no language', () => {
  expect(commentStyleOf('a.log')).toBeNull();
  expect(commentStyleOf('a.txt')).toBeNull();
  expect(commentStyleOf('')).toBeNull();
});
