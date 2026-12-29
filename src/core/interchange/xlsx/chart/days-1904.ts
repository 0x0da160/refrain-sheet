// SPDX-License-Identifier: MIT
/**
 * The chart parts of a file that counts its days from 1904. A chart keeps the
 * numbers of its cells and the ends of its axes as the file counts them; what
 * reads and changes charts has them as the app does, from 1900.
 */
import { readNumberFormat } from '../number-format';
import { attrOf, innerText, mapElements, onTag, withText } from '../move/xml';
import { serialFrom1904, serialIn1904, showsDay } from '../days-1904';
import { pieceOf, withAttr } from '../raw-xml';
import { numAttr } from '../xml';

type Count = (day: number) => number;

const isDay = (code: string | null): boolean =>
  code !== null && showsDay(readNumberFormat(code, 'en').format);

/** `text` as `count` has it, when it is a number. */
function counted(text: string, count: Count): string {
  const day = text.trim() === '' ? null : numAttr(text);
  return day === null ? text : String(count(day));
}

/** The numbers kept of cells whose format shows the day. */
const store =
  (count: Count) =>
  (xml: string): string => {
    const code = pieceOf(xml, 'formatCode');
    return code !== null && isDay(innerText(code))
      ? mapElements(xml, new Map([['v', (own) => withText(own, counted(innerText(own), count))]]))
      : xml;
  };

/** An axis whose numbers are days, with its ends. */
const axis =
  (count: Count) =>
  (xml: string): string => {
    const format = pieceOf(xml, 'numFmt');
    const end = (own: string): string =>
      onTag(own, (tag) => withAttr(tag, 'val', counted(attrOf(tag, 'val') ?? '', count)));
    const ends = new Map(['min', 'max'].map((name) => [name, end]));
    return format !== null && isDay(attrOf(format, 'formatCode'))
      ? mapElements(xml, new Map([['scaling', (own) => mapElements(own, ends)]]))
      : xml;
  };

const recounted = (xml: string, count: Count): string =>
  mapElements(
    xml,
    new Map([
      ...['numCache', 'numLit'].map((name) => [name, store(count)] as const),
      ...['valAx', 'dateAx'].map((name) => [name, axis(count)] as const),
    ]),
  );

/** The chart part `xml` of such a file as if it counted from 1900. */
export const chartFrom1904 = (xml: string): string => recounted(xml, serialFrom1904);

/** The chart part `xml` as such a file has it. */
export const chartIn1904 = (xml: string): string => recounted(xml, serialIn1904);

/** The same for a new chart, which says so itself: the first element of the part tells how it counts. */
export const newChartIn1904 = (xml: string): string =>
  chartIn1904(xml).replace('<c:roundedCorners', '<c:date1904 val="1"/><c:roundedCorners');

/** What `change` makes of the chart part `xml` of such a file, which it is given as if it counted from 1900. */
export function changedIn1904(xml: string, change: (xml: string) => string): string {
  const own = chartFrom1904(xml);
  const now = change(own);
  return now === own ? xml : chartIn1904(now);
}
