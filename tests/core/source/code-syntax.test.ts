// SPDX-License-Identifier: MIT
/**
 * The colours of code (`tokenizeCodeLine`), read back as the text with each
 * token in brackets: `keyword[SELECT] x`.
 */
import { describe, expect, it } from 'vitest';
import { tokenizeCodeLine, type CodeLanguage } from '../../../src/core/source/code-syntax';
import { START_STATE } from '../../../src/core/source/data-syntax';

function read(language: CodeLanguage, text: string): string[] {
  let state = START_STATE;
  return text.split('\n').map((line) => {
    const result = tokenizeCodeLine(language, line, state);
    state = result.state;
    let shown = '';
    let at = 0;
    for (const { kind, from, to } of result.tokens) {
      expect(from).toBeGreaterThanOrEqual(at);
      expect(to).toBeGreaterThan(from);
      shown += `${line.slice(at, from)}${kind}[${line.slice(from, to)}]`;
      at = to;
    }
    return shown + line.slice(at);
  });
}

describe('tokenizeCodeLine', () => {
  it('reads SQL whatever its case, with doubled quotes and comments over several lines', () => {
    expect(read('sql', "Select 名前 FROM t WHERE a = 'x''y' -- c\n/* a\nb */ limit 10")).toEqual([
      "keyword[Select] 名前 keyword[FROM] t keyword[WHERE] a = string['x''y'] comment[-- c]",
      'comment[/* a]',
      'comment[b */] keyword[limit] number[10]',
    ]);
  });

  it('finds no keyword or number inside a word, also in Japanese', () => {
    expect(read('sql', '売上and order_by t2')).toEqual(['売上and order_by t2']);
  });

  it('runs a string on to the next line only where the language lets it', () => {
    expect(read('python', 'a = \'open\nb = """x\ny""" + 1')).toEqual([
      "a = string['open]",
      'b = string["""x]',
      'string[y"""] + number[1]',
    ]);
    expect(read('javascript', 'const a = `x\ny`;\nb = "open\nc')).toEqual([
      'keyword[const] a = string[`x]',
      'string[y`];',
      'b = string["open]',
      'c',
    ]);
  });

  it('takes a # in a shell script for a comment only after a space', () => {
    expect(read('bash', 'if [ $# -gt 0 ]; then echo a#b ${x#y} # c')).toEqual([
      'keyword[if] [ variable[$#] -gt number[0] ]; keyword[then] keyword[echo] a#b variable[${x#y}] comment[# c]',
    ]);
  });

  it('reads PowerShell: variables, operators, block comments and here-strings', () => {
    expect(
      read('powershell', '<# a\nb #>\nIf ($env:X -eq "a`"b") { Sort-In -Filter 1 }\n$t = @"\n"q"\n"@'),
    ).toEqual([
      'comment[<# a]',
      'comment[b #>]',
      'keyword[If] (variable[$env:X] keyword[-eq] string["a`"b"]) { Sort-In plain[-Filter] number[1] }',
      'variable[$t] = string[@"]',
      'string["q"]',
      'string["@]',
    ]);
  });

  it('reads batch files: rem and :: where a command starts, and variables', () => {
    expect(read('batch', '@echo off & rem x\n  :: y\nset A=%~dp0b %A:~0,2% remark\nREMOVE rem')).toEqual([
      '@keyword[echo] keyword[off] & comment[rem x]',
      '  comment[:: y]',
      'keyword[set] A=variable[%~dp0]b variable[%A:~0,2%] remark',
      'REMOVE rem',
    ]);
  });

  it('reads VBA: an apostrophe starts a comment and doubled quotes stay in a string', () => {
    expect(read('vba', 'Dim s As String: s = "a""b" & &HFF \' it\'s')).toEqual([
      'keyword[Dim] s keyword[As] keyword[String]: s = string["a""b"] & number[&HFF] comment[\' it\'s]',
    ]);
  });

  it('reads an INI file: a # or ; after a value belongs to the value', () => {
    expect(read('ini', '; c\n[入力]\n色 = #FF0000\nn = 12\nuse=yes\npath = C:\\a;b\nlisten 80')).toEqual([
      'comment[; c]',
      'keyword[[入力]]',
      'key[色] = #FF0000',
      'key[n] = number[12]',
      'key[use]=literal[yes]',
      'key[path] = C:\\a;b',
      'listen 80',
    ]);
  });

  it('reads TOML: comments after a value, and strings over several lines', () => {
    expect(read('toml', '[[a.b]] # c\nk = "x # y" # c\nm = """\n[z]\n"""\nl = [1, true]\n["a", 2],')).toEqual(
      [
        'keyword[[[a.b]]] comment[# c]',
        'key[k] = string["x # y"] comment[# c]',
        'key[m] = string["""]',
        'string[[z]]',
        'string["""]',
        'key[l] = [number[1], literal[true]]',
        '[string["a"], number[2]],',
      ],
    );
  });

  it('reads markup: tags over several lines, and no string or tag in the text or a script', () => {
    expect(
      read(
        'html',
        '<a href="x"\n title=\'it\ns\'>don\'t &amp; 1 < 2</a>\n<script>\nif (a<b) "</b>"\n</script><br/>',
      ),
    ).toEqual([
      'punct[<]keyword[a] variable[href]=string["x"]',
      " variable[title]=string['it]",
      "string[s']punct[>]don't literal[&amp;] 1 < 2punct[</]keyword[a]punct[>]",
      'punct[<]keyword[script]punct[>]',
      'if (a<b) "</b>"',
      'punct[</]keyword[script]punct[>]punct[<]keyword[br]/punct[>]',
    ]);
    expect(read('html', '<!-- a\n<b> --><![CDATA[ <c>\n]]>x')).toEqual([
      'comment[<!-- a]',
      'comment[<b> -->]punct[<![CDATA[] <c>',
      'punct[]]>]x',
    ]);
  });

  it('marks only the levels in a log, where an apostrophe opens nothing', () => {
    expect(read('log', "10:00 ERROR can't open 2 [warn] errors 警告: x")).toEqual([
      "10:00 alert[ERROR] can't open 2 [number[warn]] errors number[警告]: x",
    ]);
  });

  it('reads CSS, Rust and Go', () => {
    expect(read('css', '@media x { a:hover { font-size: 1.5rem } }')).toEqual([
      'keyword[@media] x { a:hover { key[font-size]: number[1.5]rem } }',
    ]);
    expect(read('rust', "fn f<'a>(x: &'a str) { 'x' }")).toEqual([
      "keyword[fn] f<variable['a]>(x: &variable['a] str) { string['x'] }",
    ]);
    expect(read('go', 'func f() { s := `a\n"b` }')).toEqual([
      'keyword[func] f() { s := string[`a]',
      'string["b`] }',
    ]);
  });

  it('reads a very long line in time that grows with its length', () => {
    const started = performance.now();
    for (const language of ['sql', 'ini', 'toml', 'html', 'bash', 'batch'] as const) {
      for (const piece of ['a ', '# ', '<a ', "'", '%a', '= ', '$']) {
        tokenizeCodeLine(language, piece.repeat(50_000), START_STATE);
      }
    }
    expect(performance.now() - started).toBeLessThan(10_000);
  });
});
