// SPDX-License-Identifier: MIT
/** Functions of regular expressions. */
import { describe, expect, it } from 'vitest';
import { RsfDocument } from '../../../../src/core/rsf/document';
import { givesValues } from '../../../support/formula-values';

const resultOf = (formula: string): string => {
  const doc = RsfDocument.empty('t.rsf', 1, 1);
  doc.setCell(0, 0, formula);
  return doc.getDisplayValue(0, 0);
};

describe('regular expressions', () => {
  givesValues(String.raw`
    REGEXTEST("alfalfa","^[a-z]+$") → TRUE
    REGEXTEST("Alfalfa","^[a-z]+$") → FALSE
    REGEXTEST("Alfalfa","^[a-z]+$",1) → TRUE
    REGEXTEST("Alfalfa","(?i)^[a-z]+$") → TRUE
    REGEXTEST("a","a",2) → #VALUE!
    REGEXTEST("a","(") → #VALUE!
    REGEXTEST(1234,"^\d{4}$") → TRUE
    REGEXTEST(1/0,"a") → #DIV/0!
    SUM(--REGEXTEST({"a1","b","c3"},"\d")) → 2
    REGEXEXTRACT("Order 15 units of 3","[0-9]+") → "15"
    REGEXEXTRACT("no number","[0-9]+") → #N/A
    IFNA(REGEXEXTRACT("no number","[0-9]+"),"none") → "none"
    TEXTJOIN("|",FALSE,REGEXEXTRACT("a1b22c333","\d+",1)) → "1|22|333"
    COLUMNS(REGEXEXTRACT("a1b22c333","\d+",1)) → 3
    TEXTJOIN("|",FALSE,REGEXEXTRACT("9183-Green-M","(\d{4})-(\w+)-(\w+)(x)?",2)) → "9183|Green|M|"
    REGEXEXTRACT("abc","b",2) → #VALUE!
    REGEXEXTRACT("abc","b",3) → #VALUE!
    REGEXEXTRACT("inv-1 INV-2","INV-\d",,1) → "inv-1"
    TEXTJOIN("|",FALSE,REGEXEXTRACT({"a1","b2 b3"},"\d",1)) → "1|2"
    REGEXREPLACE("555-1234 and 555-9876","[0-9]+-","***-") → "***-1234 and ***-9876"
    REGEXREPLACE("SoniaBrown","([A-Z][a-z]+)([A-Z][a-z]+)","$2, $1") → "Brown, Sonia"
    REGEXREPLACE("a-b-c-d","-","+",2) → "a-b+c-d"
    REGEXREPLACE("a-b-c-d","-","+",-1) → "a-b-c+d"
    REGEXREPLACE("a-b","-","+",-5) → "a-b"
    REGEXREPLACE("a-b","-","+",9) → "a-b"
    REGEXREPLACE("Ab","B","x",,1) → "Ax"
    XLOOKUP("^P.*n$",G2:G7,J2:J7,,3) → 1.5
    XLOOKUP("^P.*n$",G2:G7,J2:J7,,3,-1) → 1.75
    XLOOKUP("c",G1:G7,J1:J7,"none",3) → 0.5
    XLOOKUP("^C",G1:G7,H1:H7,"none",3) → 9
    XLOOKUP("^c",G1:G7,H1:H7,"none",3) → "none"
    XLOOKUP("(?i)^c",G1:G7,H1:H7,"none",3) → 9
    XLOOKUP("(",G1:G7,H1:H7,"none",3) → #VALUE!
    XLOOKUP("a",G1:G7,H1:H7,"none",3,2) → #VALUE!
    XMATCH("^.{3}$",G1:G7,3) → 2
    XMATCH("^.{3}$",G1:G7,3,-1) → 7
    XMATCH("\d",A1:A10,3) → #N/A
    SUM(XMATCH({"nc","^Ca"},G1:G7,3)) → 11
    REGEXREPLACE("12 kg","(?<n>\d+) (?P<u>\w+)",CHAR(36)&"{u} $n $0 $$") → "kg 12 12 kg $"
    REGEXREPLACE("abc","b","$1") → #VALUE!
    REGEXREPLACE("abc","","-") → "-a-b-c-"
  `);

  givesValues(String.raw`
    REGEXEXTRACT("x]y","[]]") → "]"
    REGEXEXTRACT("ab  12","[[:digit:][:space:]]+") → "  12"
    REGEXTEST("a"&CHAR(10)&"b","a.b") → FALSE
    REGEXTEST("a"&CHAR(10)&"b","(?s)a.b") → TRUE
    REGEXTEST("a"&CHAR(10)&"b","^b$") → FALSE
    REGEXTEST("a"&CHAR(10)&"b","(?m)^b$") → TRUE
    REGEXTEST("a"&CHAR(10)&"b","(?m)\Ab") → FALSE
    REGEXTEST("a"&CHAR(10)&"b","b\z") → TRUE
    REGEXREPLACE("a"&CHAR(13)&CHAR(10)&"b"&CHAR(10)&"c","\R","/") → "a/b/c"
    REGEXREPLACE("a"&CHAR(9)&UNICHAR(12288)&"b","\h+","_") → "a_b"
    REGEXEXTRACT("東京タワーtower","\p{Katakana}+") → "タワ"
    REGEXEXTRACT("東京タワーtower","[\p{Katakana}ー]+") → "タワー"
    REGEXEXTRACT("東京タワーtower","\p{Han}+") → "東京"
    REGEXEXTRACT("éa1","\p{L}+") → "éa"
    REGEXEXTRACT("a1","\P{L}+") → "1"
    REGEXTEST("a","\p{Nothing}") → #VALUE!
    REGEXEXTRACT("1.5*2","\Q.5*\E") → ".5*"
    REGEXEXTRACT("abab","(ab)\g{1}") → "abab"
    REGEXEXTRACT("abcabc","(?P<x>abc)(?P=x)") → "abcabc"
    REGEXEXTRACT("あい","\x{3042}") → "あ"
    REGEXEXTRACT("a b","a(?# a space ) b") → "a b"
    REGEXTEST("a","a\2") → #VALUE!
    REGEXTEST("aaa","a++a") → #VALUE!
    REGEXTEST("aaa","(?>a+)") → #VALUE!
    REGEXTEST("a","\u0061") → #VALUE!
    REGEXTEST("a","a(?i)B") → #VALUE!
  `);

  it('takes its time from no pattern', () => {
    const began = performance.now();
    expect(resultOf('=REGEXTEST(REPT("a",20000),"(a+)+b")')).toBe('FALSE');
    expect(resultOf('=REGEXTEST(REPT("a",3000)&"b","(a*)*\\1c")')).toBe('#NUM!');
    expect(resultOf('=SUM(--REGEXTEST(REPT("a",20000)&SEQUENCE(400),"(a|aa)+$"))')).toBe('#NUM!');
    // About a second each. Without a limit they would not end at all, so a busy machine changes nothing.
    expect(performance.now() - began).toBeLessThan(40_000);
  }, 60_000);
});
