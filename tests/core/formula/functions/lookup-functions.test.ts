// SPDX-License-Identifier: MIT
/** Functions of cells, texts, dates, and tables. */
import { describe } from 'vitest';
import { givesValues } from '../../../support/formula-values';

describe('cells and references', () => {
  givesValues(String.raw`
    SUM(INDIRECT("A2:A4")) → 15.8
    SUM(INDIRECT("R1C3:R4C3",FALSE)) → 17
    INDIRECT("nothing here") → #REF!
    SUM(OFFSET(A1,1,1,3,2)) → 29.3
    SUM(OFFSET(A1:B2,2,0)) → 22.3
    OFFSET(A1,-1,0) → #REF!
    AREAS((A1:B2,C3,D4:E5)) → 3
    SUM((A1:A3,B2:B4)) → 26.3
    SUM(A1:C5 B2:E3) → 15.9
    A1:A3 B5:B6 → #NULL!
    CELL("address",B3) → "$B$3"
    CELL("row",B3) → 3
    CELL("col",B3) → 2
    CELL("contents",C3) → 7
    CELL("type",D2) → "l"
    CELL("type",D1) → "v"
    CELL("type",D4) → "b"
    TYPE(1) → 1
    TYPE("a") → 2
    TYPE(TRUE) → 4
    TYPE(1/0) → 16
    TYPE({1,2}) → 64
    ERROR.TYPE(1/0) → 2
    ERROR.TYPE(NA()) → 7
    ERROR.TYPE(#NULL!) → 1
    ERROR.TYPE(1) → #N/A
    ISREF(A1) → TRUE
    ISREF("A1") → FALSE
    FORMULATEXT(A1) → #N/A
    SHEET() → 1
    SHEETS() → 1
    INFO("numfile") → 1
    INFO("System") → "pcdos"
    INFO("release") → "16.0"
    INFO("recalc") → "Automatic"
    INFO("directory") → #N/A
    INFO("name") → #VALUE!
    INFO(1/0) → #DIV/0!
    SUM(INDEX(A1:C10,0,2)) → 55
    SUM(INDEX((A1:A3,B1:B4),0,0,2)) → 19.2
    SUM(A1:INDEX(A1:A10,3)) → 10
    SUM(CHOOSE(2,A1:A10,B1:B10)) → 55
    ADDRESS(3,28,4) → "AB3"
    ADDRESS(3,2,1,FALSE,"My sheet") → "'My sheet'!R3C2"
    LOOKUP(5,{1,4,6},{"a","b","c"}) → "b"
    HLOOKUP(4,{1,4,6;"a","b","c"},2,FALSE) → "b"
    MATCH(5,{9,7,5,3},-1) → 3
    MATCH(6,{9,7,5,3},-1) → 2
    MATCH(6,{1,3,5,7}) → 3
    VLOOKUP("B",{"a",1;"b",2},2,FALSE) → 2
  `);
});

describe('texts', () => {
  givesValues(String.raw`
    CONCATENATE("a",1,TRUE) → "a1TRUE"
    DOLLAR(-1234.567) → "($1,234.57)"
    DOLLAR(1234.567,-2) → "$1,200"
    FIXED(1234.567,1) → "1,234.6"
    FIXED(1234.567,-1,TRUE) → "1230"
    FIXED(1234.567,,TRUE) → "1235"
    LENB("aあ") → 3
    LEFTB("あいう",4) → "あい"
    MIDB("あいう",3,2) → "い"
    RIGHTB("あいう",2) → "う"
    FINDB("う","あいう") → 5
    SEARCHB("I","あi") → 3
    REPLACEB("あいう",3,2,"xy") → "あxyう"
    UNICODE("あ") → 12354
    UNICHAR(12354) → "あ"
    UNICHAR(0) → #VALUE!
    CODE("A") → 65
    NUMBERVALUE("2.500,27",",",".") → 2500.27
    NUMBERVALUE("9%%") → 0.0009
    NUMBERVALUE("1 2 3") → 123
    NUMBERVALUE("") → 0
    T(5) → ""
    T("x") → "x"
    N(TRUE) → 1
    N("7") → 0
    EXACT("a","A") → FALSE
    PROPER("mary o'neil 2nd") → "Mary O'Neil 2Nd"
    ENCODEURL("a/b c+é") → "a%2Fb%20c%2B%C3%A9"
    SUM(FILTERXML("<a><b>1</b><b> 2.5 </b></a>","//b")) → 3.5
    ROWS(FILTERXML("<a><b>1</b><b> 2.5 </b></a>","//b")) → 2
    FILTERXML("<a k='x y'/>","//@k") → "x y"
    FILTERXML("<a>2024-02-01</a>","/a") → 45323
    FILTERXML("<a/>","/a") → ""
    TEXTJOIN("|",FALSE,FILTERXML("<t><s>"&SUBSTITUTE("b,10,c",",","</s><s>")&"</s></t>","//s[.*0=0 or position()=1]")) → "b|10"
    FILTERXML("<a>1</a>","//b") → #VALUE!
    FILTERXML("<a>1</a>","count(//a)") → #VALUE!
    FILTERXML("<a>1</a>","//a[") → #VALUE!
    FILTERXML("<a>1<a>","//a") → #VALUE!
    FILTERXML(1/0,"//a") → #DIV/0!
    SUM(FILTERXML({"<a>1</a>","<a>2</a>"},"/a")) → 3
    SUBSTITUTE("aaa","a","b",2) → "aba"
    REPT("ab",3) → "ababab"
    TEXTJOIN({",",";"},TRUE,"a","b","c") → "a,b;c"
    CHAR(65) → "A"
    CLEAN("a"&CHAR(7)&"b") → "ab"
  `);
});

describe('dates', () => {
  givesValues(String.raw`
    DATEDIF(DATE(2020,1,31),DATE(2021,3,1),"D") → 395
    DATEDIF(DATE(2020,1,31),DATE(2021,3,1),"M") → 13
    DATEDIF(DATE(2020,1,15),DATE(2021,3,1),"MD") → 14
    DATEDIF(DATE(2020,5,1),DATE(2021,3,1),"YD") → 304
    DATEDIF(DATE(2020,5,1),DATE(2021,3,1),"YM") → 10
    DAYS360(DATE(2020,1,31),DATE(2020,3,31)) → 60
    DAYS360(DATE(2020,2,29),DATE(2020,8,31),TRUE) → 181
    WEEKNUM(DATE(2021,1,3),21) → 53
    WEEKNUM(DATE(2021,1,3),2) → 1
    ISOWEEKNUM(DATE(2021,1,3)) → 53
    NETWORKDAYS.INTL(DATE(2021,1,1),DATE(2021,1,31),7) → 21
    NETWORKDAYS.INTL(DATE(2021,1,1),DATE(2021,1,31),"0000011",DATE(2021,1,4)) → 20
    WORKDAY.INTL(DATE(2021,1,1),30,17) → 44232
    WORKDAY(DATE(2021,1,1),-5) → 44190
    EDATE(DATE(2021,1,31),1) → 44255
    EOMONTH(DATE(2021,1,31),-2) → 44165
    TIMEVALUE("6:35 PM") → 0.77430555555556
    WEEKDAY(DATE(2021,1,3),2) → 7
    WEEKDAY(DATE(2021,1,3),11) → 7
    WEEKDAY(DATE(2021,1,3),3) → 6
    DATE(2021,14,35) → 44627
    TIME(25,61,61) → 0.084733796296296
  `);
});

describe('a table with criteria', () => {
  givesValues(String.raw`
    DSUM(G1:J7,"Qty",G12:G13) → 37
    DSUM(G1:J7,"Qty",G12:G14) → 51
    DSUM(G1:J7,3,G12:J13) → 25
    DCOUNT(G1:J7,"Qty",G12:G13) → 3
    DCOUNT(G1:J7,"Item",H12:H13) → 0
    DCOUNTA(G1:J7,"Item",H12:H13) → 5
    DCOUNT(G1:J7,,H12:H13) → 5
    DAVERAGE(G1:J7,"Price",H12:H13) → 1.75
    DMAX(G1:J7,"Price",G12:G13) → 1.75
    DMIN(G1:J7,"Price",G12:G13) → 0.5
    DPRODUCT(G1:J7,"Size",G12:H13) → 378
    DSTDEV(G1:J7,"Price",H12:H13) → 0.901387818866
    DSTDEVP(G1:J7,"Price",H12:H13) → 0.80622577482986
    DVAR(G1:J7,"Price",H12:H13) → 0.8125
    DVARP(G1:J7,"Price",H12:H13) → 0.65
    DGET(G1:J7,"Price",G12:J13) → #NUM!
    DGET(G1:J7,"Price",H12:H13) → #NUM!
    DGET(G1:J7,"Price",I12:I15) → #NUM!
    DSUM(G1:J7,"Nothing",G12:G13) → #VALUE!
    DSUM(G1:J7,"Qty",H12:I13) → 44
    DSUM(G1:J7,"Qty",G12:I15) → 51
    SUMIF(G2:G7,"Pen*",I2:I7) → 37
    COUNTIFS(G2:G7,"Ink",H2:H7,">4") → 1
    AVERAGEIFS(J2:J7,H2:H7,9,G2:G7,"<>Cap") → 2.25
  `);
});
