// SPDX-License-Identifier: MIT
/** Going past an element, which has a way of its own through its tags, ends where reading each of them does. */
import { describe, expect, it } from 'vitest';
import { XmlScanner } from '../../../../src/core/interchange/xlsx/xml';
import { pick, seededRandom } from '../../../support/workbook-values';

/** The tag a scanner is at, the text before it, and all that follow. */
function rest(scan: XmlScanner): string[] {
  const out: string[] = [];
  do {
    const { name, closing, empty, from, to, truncated } = scan;
    out.push(JSON.stringify([name, closing, empty, from, to, truncated, scan.text(), scan.attr('a')]));
  } while (scan.next());
  return [...out, String(scan.truncated)];
}

function skipped(xml: string, tags: number, skip: (scan: XmlScanner) => void): string[] {
  const scan = new XmlScanner(xml);
  for (let i = 0; i < tags; i++) scan.next();
  skip(scan);
  return rest(scan);
}

function tagByTag(scan: XmlScanner): void {
  let depth = scan.empty || scan.closing ? 0 : 1;
  while (depth > 0 && scan.next()) {
    depth += scan.closing ? -1 : scan.empty ? 0 : 1;
  }
}

const same = (xml: string, tags = 1): void =>
  expect(
    skipped(xml, tags, (scan) => scan.skipElement()),
    xml,
  ).toEqual(skipped(xml, tags, tagByTag));

describe('going past an element', () => {
  it('ends at its closing tag', () => {
    const scan = new XmlScanner('<r><x:a b="1"><a><a/></a>text</x:a><b/></r>');
    scan.next();
    scan.next();
    scan.skipElement();
    expect([scan.name, scan.closing, scan.text()]).toEqual(['a', true, 'text']);
    scan.next();
    expect([scan.name, scan.empty]).toEqual(['b', true]);
  });

  it('takes no tag from an attribute, a comment or a CDATA section', () => {
    same(`<a><b c="</a>" d='>"'/><!-- </a> --><![CDATA[</a>]]>x<?p </a> ?></a><c/>`);
    same('<a><b c = "</a>"  d="/"/ ></b ></a ><c/>');
  });

  it('ends where reading each tag does, whatever the text', () => {
    const rand = seededRandom(7);
    const pieces = [
      ...[
        '<',
        '>',
        '/',
        '/>',
        '</',
        '"',
        "'",
        '=',
        ' ',
        '\n',
        '\t',
        '\u0001',
        ':',
        'a',
        'b',
        'x:a',
        'text',
        '&lt;',
      ],
      ...[
        '<a>',
        '</a>',
        '<a/>',
        '<b>',
        '</b>',
        '<x:a a="1">',
        "<b a='>' x:b=\"'\">",
        '<a a="</a>"/>',
        '<b a=1 >',
      ],
      ...[
        '<!-- <a> -->',
        '<!--',
        '-->',
        '<![CDATA[</a>]]>',
        '<![CDATA[',
        ']]>',
        '<?p <a> ?>',
        '<?',
        '?>',
        '<!x>',
      ],
      ...['<a>', '</a>', '<b>', '</b>', '<c d="1" e="2"/>', '<c d="1"\n e="2" />'],
    ];
    for (let i = 0; i < 20_000; i++) {
      const xml = Array.from({ length: 1 + Math.floor(rand() * 14) }, () => pick(rand, pieces)).join('');
      same(`<a>${xml}`, 1 + Math.floor(rand() * 3));
    }
  });
});
