// SPDX-License-Identifier: MIT
/**
 * The JSON and YAML editor's syntax colours (`src/core/source/data-syntax.ts`): each
 * line split into kinds of token, with what a line leaves open (a YAML block
 * scalar, quoted string or flow collection) carried to the next.
 */
import { describe, expect, it } from 'vitest';
import {
  matchBracket,
  tokenizeData,
  tokenizeDataLine,
  START_STATE,
  type DataBracket,
  type DataLanguage,
} from '../../../src/core/source/data-syntax';

/** Each line as `[kind, text]` pairs, for readable expectations. */
function kinds(language: DataLanguage, text: string): Array<Array<[string, string]>> {
  const lines = text.split('\n');
  return tokenizeData(language, text).map((tokens, i) =>
    tokens.map((token) => [token.kind, lines[i].slice(token.from, token.to)]),
  );
}

describe('JSON tokens', () => {
  it('tells keys from string values, and colours numbers, literals and punctuation', () => {
    expect(kinds('json', '{"a": 1.5e3, "b": "x", "c": [true, null, -2]}')).toEqual([
      [
        ['punct', '{'],
        ['key', '"a"'],
        ['punct', ':'],
        ['number', '1.5e3'],
        ['punct', ','],
        ['key', '"b"'],
        ['punct', ':'],
        ['string', '"x"'],
        ['punct', ','],
        ['key', '"c"'],
        ['punct', ':'],
        ['punct', '['],
        ['literal', 'true'],
        ['punct', ','],
        ['literal', 'null'],
        ['punct', ','],
        ['number', '-2'],
        ['punct', ']'],
        ['punct', '}'],
      ],
    ]);
  });

  it('keeps an escaped quote inside its string, and a key whose colon is after spaces', () => {
    expect(kinds('json', '  "say \\"hi\\""  : "a\\\\"')).toEqual([
      [
        ['key', '"say \\"hi\\""'],
        ['punct', ':'],
        ['string', '"a\\\\"'],
      ],
    ]);
  });

  it('reads text that is not JSON without failing: an open string runs to the line end', () => {
    expect(kinds('json', '{ "open\n  bad, word }')).toEqual([
      [
        ['punct', '{'],
        ['string', '"open'],
      ],
      [
        ['plain', 'bad'],
        ['punct', ','],
        ['plain', 'word'],
        ['punct', '}'],
      ],
    ]);
  });

  it('treats a carriage return before the line break as space', () => {
    expect(kinds('json', '{\r\n  "a": 1\r\n}')).toEqual([
      [['punct', '{']],
      [
        ['key', '"a"'],
        ['punct', ':'],
        ['number', '1'],
      ],
      [['punct', '}']],
    ]);
  });
});

describe('YAML tokens', () => {
  it('colours keys, plain values by what YAML reads them as, comments and list entries', () => {
    expect(
      kinds(
        'yaml',
        [
          '# settings',
          'name: refrain # the app',
          'count: 3',
          'ratio: .5',
          'on: true',
          'none: ~',
          'hex: 0x1F',
          'url: http://example.com/a#b',
          'list:',
          '  - one',
          '  - key: value',
        ].join('\n'),
      ),
    ).toEqual([
      [['comment', '# settings']],
      [
        ['key', 'name'],
        ['punct', ':'],
        ['string', 'refrain'],
        ['comment', '# the app'],
      ],
      [
        ['key', 'count'],
        ['punct', ':'],
        ['number', '3'],
      ],
      [
        ['key', 'ratio'],
        ['punct', ':'],
        ['number', '.5'],
      ],
      [
        ['key', 'on'],
        ['punct', ':'],
        ['literal', 'true'],
      ],
      [
        ['key', 'none'],
        ['punct', ':'],
        ['literal', '~'],
      ],
      [
        ['key', 'hex'],
        ['punct', ':'],
        ['number', '0x1F'],
      ],
      [
        ['key', 'url'],
        ['punct', ':'],
        ['string', 'http://example.com/a#b'],
      ],
      [
        ['key', 'list'],
        ['punct', ':'],
      ],
      [
        ['punct', '-'],
        ['string', 'one'],
      ],
      [
        ['punct', '-'],
        ['key', 'key'],
        ['punct', ':'],
        ['string', 'value'],
      ],
    ]);
  });

  it('colours anchors, aliases, tags, document markers and directives', () => {
    expect(kinds('yaml', '%YAML 1.2\n---\nbase: &b !!map\n  x: 1\nother:\n  <<: *b\n...')).toEqual([
      [['marker', '%YAML 1.2']],
      [['marker', '---']],
      [
        ['key', 'base'],
        ['punct', ':'],
        ['anchor', '&b'],
        ['tag', '!!map'],
      ],
      [
        ['key', 'x'],
        ['punct', ':'],
        ['number', '1'],
      ],
      [
        ['key', 'other'],
        ['punct', ':'],
      ],
      [
        ['key', '<<'],
        ['punct', ':'],
        ['anchor', '*b'],
      ],
      [['marker', '...']],
    ]);
  });

  it('reads a block scalar as text while its lines are indented past its key', () => {
    expect(kinds('yaml', 'notes: |\n  key: not a key\n\n  # not a comment\nnext: 1')).toEqual([
      [
        ['key', 'notes'],
        ['punct', ':'],
        ['punct', '|'],
      ],
      [['string', 'key: not a key']],
      [],
      [['string', '# not a comment']],
      [
        ['key', 'next'],
        ['punct', ':'],
        ['number', '1'],
      ],
    ]);
  });

  it('ends a block scalar in a list item at the item key’s own column', () => {
    expect(kinds('yaml', 'steps:\n  - run: >-\n      npm test\n    name: x')).toEqual([
      [
        ['key', 'steps'],
        ['punct', ':'],
      ],
      [
        ['punct', '-'],
        ['key', 'run'],
        ['punct', ':'],
        ['punct', '>-'],
      ],
      [['string', 'npm test']],
      [
        ['key', 'name'],
        ['punct', ':'],
        ['string', 'x'],
      ],
    ]);
  });

  it('carries a quoted string and a flow collection over to the next line', () => {
    expect(kinds('yaml', "a: \"one\n  two\" # c\nb: [1,\n  x: y]\nc: 'it''s'")).toEqual([
      [
        ['key', 'a'],
        ['punct', ':'],
        ['string', '"one'],
      ],
      [
        ['string', '  two"'],
        ['comment', '# c'],
      ],
      [
        ['key', 'b'],
        ['punct', ':'],
        ['punct', '['],
        ['number', '1'],
        ['punct', ','],
      ],
      [
        ['key', 'x'],
        ['punct', ':'],
        ['string', 'y'],
        ['punct', ']'],
      ],
      [
        ['key', 'c'],
        ['punct', ':'],
        ['string', "'it''s'"],
      ],
    ]);
  });

  it('reads quoted keys and flow mappings', () => {
    expect(kinds('yaml', '"a b": {c: 1, d: "x"}')).toEqual([
      [
        ['key', '"a b"'],
        ['punct', ':'],
        ['punct', '{'],
        ['key', 'c'],
        ['punct', ':'],
        ['number', '1'],
        ['punct', ','],
        ['key', 'd'],
        ['punct', ':'],
        ['string', '"x"'],
        ['punct', '}'],
      ],
    ]);
  });

  it('leaves a line with nothing open in the start state, so an edit can stop re-reading there', () => {
    expect(tokenizeDataLine('yaml', 'a: 1', START_STATE).state).toBe(START_STATE);
    expect(tokenizeDataLine('yaml', 'a: |', START_STATE).state).not.toBe(START_STATE);
    expect(tokenizeDataLine('json', '"open', START_STATE).state).toBe(START_STATE);
  });
});

describe('matchBracket', () => {
  const brackets: DataBracket[] = [
    { offset: 0, char: '{' },
    { offset: 5, char: '[' },
    { offset: 9, char: ']' },
    { offset: 12, char: '}' },
  ];

  it('pairs the bracket after the caret first, then the one before it', () => {
    expect(matchBracket(brackets, 0)).toEqual({ at: 0, partner: 12 });
    expect(matchBracket(brackets, 13)).toEqual({ at: 12, partner: 0 });
    expect(matchBracket(brackets, 6)).toEqual({ at: 5, partner: 9 });
    expect(matchBracket(brackets, 9)).toEqual({ at: 9, partner: 5 });
  });

  it('finds no pair away from a bracket, or for an unbalanced or mismatched one', () => {
    expect(matchBracket(brackets, 3)).toBeNull();
    expect(matchBracket([{ offset: 0, char: '{' }], 0)).toBeNull();
    expect(
      matchBracket(
        [
          { offset: 0, char: '{' },
          { offset: 1, char: ']' },
        ],
        0,
      ),
    ).toBeNull();
  });
});
