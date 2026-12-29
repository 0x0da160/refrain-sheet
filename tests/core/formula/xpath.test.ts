// SPDX-License-Identifier: MIT
/** What `FILTERXML` reads: XML texts, and XPath 1.0 expressions over them. */
import { describe, expect, it } from 'vitest';
import { readXml } from '../../../src/core/formula/xpath/document';
import { Evaluation } from '../../../src/core/formula/xpath/evaluate';
import { readXPath } from '../../../src/core/formula/xpath/parser';

const ORDERS = `<?xml version="1.0"?>
<!-- two orders -->
<orders xmlns:x="urn:x" xml:lang="en-GB">
  <order id="1" x:kind="new"><item qty="2">Pen</item><item qty="10">Ink</item></order>
  <order id="2"><x:item qty="3">Cap</x:item><item>A <b>big</b> &amp; <![CDATA[<red>]]> one</item><?print now?></order>
  <total>15</total>
</orders>`;

/** What the nodes say that `xpath` finds, `null` when it is no expression, or why there are none. */
function find(xpath: string, xml = ORDERS): readonly string[] | string | null {
  const document = readXml(xml);
  expect(document).not.toBeNull();
  const expression = readXPath(xpath);
  if (!document || !expression) {
    return null;
  }
  const evaluation = new Evaluation(document);
  const found = evaluation.find(expression);
  return typeof found === 'string' ? found : found.map((node) => evaluation.textOf(node));
}

describe('XPath', () => {
  // Checked against libxml2.
  it.each<[string, string[]]>([
    ['/orders/order/item', ['Pen', 'Ink', 'A big & <red> one']],
    ['orders/total', ['15']],
    ['//item[1]', ['Pen', 'A big & <red> one']],
    ['(//item)[last()]', ['A big & <red> one']],
    ['//@qty', ['2', '10', '3']],
    ['//item[@qty > 5]', ['Ink']],
    ['//item[not(@qty)]/b', ['big']],
    ['//order[@id="2"]/*', ['Cap', 'A big & <red> one']],
    ['//x:item', ['Cap']],
    ['//x:*/@*', ['3']],
    ['//order[@x:kind]/@id', ['1']],
    ['//*[local-name()="item"][position() mod 2 = 1]', ['Pen', 'Cap']],
    ['//item[.="Ink"]/preceding-sibling::item', ['Pen']],
    ['//b/ancestor::order/@id', ['2']],
    ['//total/preceding::item[1]', ['A big & <red> one']],
    ['//item[contains(., "n") and string-length() = 3]', ['Pen', 'Ink']],
    ['//item[starts-with(translate(., "PI", "pi"), "i")] | //total', ['Ink', '15']],
    ['//item[substring(., 2, 2) = "en" or substring-before(., "k") = "In"]', ['Pen', 'Ink']],
    ['//order[count(item) = 2]/@id', ['1']],
    ['//order[sum(item/@qty) = 12]/@id', ['1']],
    ['//total[. div 5 = 3 and . - 1 = 14 and -. < 0 and round(. div 2) = 8]', ['15']],
    ['//item[lang("en")][1]', ['Pen', 'A big & <red> one']],
    ['//text()[normalize-space() = "one"]', []],
    ['//item[2]/text()', ['Ink']],
    ['//comment()', [' two orders ']],
    ['//processing-instruction("print")', ['now']],
    ['//nothing', []],
    ['//item[@qty = //item/@qty][@qty != //item/@qty]', ['Pen', 'Ink']],
    ['//order[2]/following-sibling::node()[self::total]', ['15']],
    ['//item[1]/..//item[2]/self::item', ['Ink']],
  ])('%s', (xpath, wanted) => {
    expect(find(xpath)).toEqual(wanted);
  });

  it.each(['', '//', '//item[', 'item]', '//item[@]', 'a b', '//1', 'foo::a', '"a', 'a,b', 'node(1)', '!a'])(
    '%s is no expression',
    (xpath) => {
      expect(find(xpath)).toBeNull();
    },
  );

  it.each([
    ['count(//item)', 'a number'],
    ['"a"', 'a text'],
    ['//y:item', 'a prefix that nothing declares'],
    ['//item[upper-case(.)="PEN"]', 'a function of a later version'],
    ['//item[contains(.)]', 'too few arguments'],
    ['(1)/a', 'a step from a number'],
  ])('%s finds nothing: %s', (xpath) => {
    expect(find(xpath)).toBe('none');
  });

  it('finds names in the default namespace by their local name only', () => {
    const xml = '<a xmlns="urn:a"><b k="1">x</b></a>';
    expect(find('//b', xml)).toEqual([]);
    expect(find('//*[local-name()="b"]', xml)).toEqual(['x']);
    expect(find('//@k', xml)).toEqual(['1']);
  });

  it('gives up on what would take too long', () => {
    const xml = `<r>${'<a/>'.repeat(8_000)}</r>`;
    expect(find('//a[//a[//a]]', xml)).toBe('too-long');
    expect(find('//a[last()]/preceding-sibling::a', xml)).toHaveLength(7_999);
  });

  it('reads elements inside one another however deep, but not such expressions', () => {
    const depth = 20_000;
    const xml = `${'<a>'.repeat(depth)}x${'</a>'.repeat(depth)}`;
    expect(find('/a/a/a', xml)).toEqual(['x']);
    expect(find(`${'('.repeat(depth)}a${')'.repeat(depth)}`, '<a/>')).toBeNull();
    expect(find(`a${'+1'.repeat(depth)}`, '<a/>')).toBeNull();
  });
});

describe('XML', () => {
  it.each([
    '',
    'text',
    '<a>',
    '<a></b>',
    '<a/><b/>',
    '<a/>text',
    '<a k=1/>',
    '<a k="1" k="2"/>',
    '<a k="<"/>',
    '<a>&nbsp;</a>',
    '<a>& b</a>',
    '<a>]]></a>',
    '<a>&#0;</a>',
    '<a>&#xD800;</a>',
    '<x:a/>',
    '< a/>',
    '<a><!-- </a>',
    '<!DOCTYPE a [<!ENTITY b "bb">]><a>&b;</a>',
  ])('%s is not taken', (xml) => {
    expect(readXml(xml)).toBeNull();
  });

  it('leaves out white space between elements, and keeps it in a text', () => {
    expect(find('//text()', '<a>\n <b> x\r\ny </b>\n <c><![CDATA[ ]]></c></a>')).toEqual([' x\ny ', ' ']);
  });

  it('reads characters by their number', () => {
    expect(find('/a', '<a>&#65;&#x1F600;&lt;</a>')).toEqual(['A😀<']);
  });
});
