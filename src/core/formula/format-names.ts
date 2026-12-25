// SPDX-License-Identifier: MIT
/**
 * The words a format code writes instead of digits: months, weekdays and
 * halves of the day in a language, Japanese eras, and numbers in kanji.
 *
 * Hardcoded or from `Intl` rather than drawn from `src/locales/`: those
 * catalogs belong to the application's UI chrome (`src/app/i18n.ts`), a layer
 * `src/core/` never imports from, and are keyed to the *live* UI language.
 */
import type { DisplayLanguageId } from '../workbook/display-language';
import type { DateParts } from './date';

/**
 * Weekday names for `dddd` (full) and `ddd` (abbreviated), indexed `0`
 * (Sunday) … `6` (Saturday) — matching `weekdayOf` of `date.ts`.
 */
export const WEEKDAY_NAMES: Record<DisplayLanguageId, { long: readonly string[]; short: readonly string[] }> =
  {
    en: {
      long: ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'],
      short: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
    },
    ja: {
      long: ['日曜日', '月曜日', '火曜日', '水曜日', '木曜日', '金曜日', '土曜日'],
      short: ['日', '月', '火', '水', '木', '金', '土'],
    },
  };

export const MONTH_NAMES: readonly string[] = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

/** The Japanese eras a serial can fall in, newest first, each with its first day as `yyyymmdd`. */
export const ERAS: ReadonlyArray<{ from: number; year: number; names: readonly [string, string, string] }> = [
  { from: 20190501, year: 2019, names: ['R', '令', '令和'] },
  { from: 19890108, year: 1989, names: ['H', '平', '平成'] },
  { from: 19261225, year: 1926, names: ['S', '昭', '昭和'] },
  { from: 19120730, year: 1912, names: ['T', '大', '大正'] },
  { from: 18680125, year: 1868, names: ['M', '明', '明治'] },
];

export function eraOf(parts: DateParts): (typeof ERAS)[number] {
  const day = parts.year * 10_000 + parts.month * 100 + parts.day;
  return ERAS.find((era) => day >= era.from) ?? ERAS[ERAS.length - 1];
}

// ----- Languages -----

/** The words of dates in one language. */
export interface DateNames {
  months: { long: readonly string[]; short: readonly string[] };
  weekdays: { long: readonly string[]; short: readonly string[] };
  /** Before noon and after it. */
  halves: readonly [string, string];
}

const ENGLISH: DateNames = {
  months: { long: MONTH_NAMES, short: MONTH_NAMES.map((name) => name.slice(0, 3)) },
  weekdays: WEEKDAY_NAMES.en,
  halves: ['AM', 'PM'],
};

const JAPANESE_MONTHS = MONTH_NAMES.map((_, i) => `${i + 1}月`);

/** The names a code in no language of its own is drawn with: English, with weekdays in `language`. */
export const plainNames = (language: DisplayLanguageId): DateNames => PLAIN_NAMES[language];

const PLAIN_NAMES: Readonly<Record<DisplayLanguageId, DateNames>> = {
  en: ENGLISH,
  ja: { ...ENGLISH, weekdays: WEEKDAY_NAMES.ja },
};

const HALVES: Readonly<Record<string, readonly [string, string]>> = {
  ja: ['午前', '午後'],
  ko: ['오전', '오후'],
  zh: ['上午', '下午'],
};

/** The languages of format codes, by the low digits of the number a code names them with (`[$-407]`). */
const LANGUAGE_IDS: ReadonlyMap<number, string> = new Map(
  (
    '401:ar 402:bg 403:ca 404:zh-TW 405:cs 406:da 407:de 408:el 409:en 40a:es 40b:fi 40c:fr 40d:he ' +
    '40e:hu 40f:is 410:it 411:ja 412:ko 413:nl 414:nb 415:pl 416:pt-BR 418:ro 419:ru 41a:hr 41b:sk ' +
    '41c:sq 41d:sv 41e:th 41f:tr 421:id 422:uk 423:be 424:sl 425:et 426:lv 427:lt 42a:vi 42b:hy ' +
    '42c:az 42d:eu 42f:mk 436:af 437:ka 439:hi 43e:ms 43f:kk 445:bn 449:ta 44a:te 44e:mr 456:gl ' +
    '804:zh-CN 816:pt-PT'
  )
    .split(' ')
    .map((entry) => {
      const [id, tag] = entry.split(':');
      return [parseInt(id, 16), tag];
    }),
);

/** Added to a language whose months are written as they are beside a day (`1 января`, not `январь`). */
const BESIDE_DAY = '-x-day';

/** The language a number names; `und` (no language) when it is not one of the table's. */
export function languageOfId(id: number): string {
  // The low ten bits are the language, the ones above them its country.
  const tag = LANGUAGE_IDS.get(id) ?? LANGUAGE_IDS.get((id & 0x3ff) | 0x400) ?? 'und';
  return id >>> 8 === 0xfc ? tag + BESIDE_DAY : tag;
}

const namesByLanguage = new Map<string, DateNames | null>([['en', ENGLISH]]);

/** The names a language (`de`, `pt-BR`) writes dates with; null when this browser does not have it. */
export function namesOf(tag: string): DateNames | null {
  const known = namesByLanguage.get(tag);
  if (known !== undefined) {
    return known;
  }
  const names = tag.startsWith('en') ? ENGLISH : readNames(tag);
  namesByLanguage.set(tag, names);
  return names;
}

function readNames(tag: string): DateNames | null {
  const [language] = tag.toLowerCase().split('-');
  if (language === 'ja') {
    return {
      months: { long: JAPANESE_MONTHS, short: JAPANESE_MONTHS },
      weekdays: WEEKDAY_NAMES.ja,
      halves: HALVES.ja,
    };
  }
  try {
    if (Intl.DateTimeFormat.supportedLocalesOf(tag).length === 0) {
      return null;
    }
    const list = (
      count: number,
      day: (i: number) => number,
      options: Intl.DateTimeFormatOptions,
    ): string[] => {
      const format = new Intl.DateTimeFormat(tag, { ...options, calendar: 'gregory', timeZone: 'UTC' });
      const [name] = Object.keys(options);
      return Array.from(
        { length: count },
        (_, i) => format.formatToParts(day(i)).find((part) => part.type === name)?.value ?? '',
      );
    };
    const beside: Intl.DateTimeFormatOptions = tag.endsWith(BESIDE_DAY) ? { day: 'numeric' } : {};
    const month = (i: number): number => Date.UTC(2023, i, 1);
    const weekday = (i: number): number => Date.UTC(2023, 0, 1 + i); // 2023-01-01 was a Sunday
    return {
      months: {
        long: list(12, month, { month: 'long', ...beside }),
        short: list(12, month, { month: 'short', ...beside }),
      },
      weekdays: {
        long: list(7, weekday, { weekday: 'long' }),
        short: list(7, weekday, { weekday: 'short' }),
      },
      halves: HALVES[language] ?? ENGLISH.halves,
    };
  } catch {
    return null; // not a language tag
  }
}

// ----- Kanji numbers -----

/** How `[DBNum1]`, `[DBNum2]` and `[DBNum3]` write digits: 一二三, 壱弐参 and full-width. 0 is plain. */
export type DigitStyle = 0 | 1 | 2 | 3;

const DIGITS: Readonly<Record<1 | 2 | 3, string>> = {
  1: '〇一二三四五六七八九',
  2: '零壱弐参四伍六七八九',
  3: '０１２３４５６７８９',
};
/** Ten, a hundred and a thousand, then ten thousand and its powers. */
const UNITS: Readonly<Record<1 | 2, { small: readonly string[]; large: readonly string[] }>> = {
  1: { small: ['', '十', '百', '千'], large: ['', '万', '億', '兆'] },
  2: { small: ['', '拾', '百', '阡'], large: ['', '萬', '億', '兆'] },
};
const FULL_WIDTH_MARKS: Readonly<Record<string, string>> = { '.': '．', ',': '，', '-': '－' };

/** `text` with every digit in the style's own characters. */
export function restyleDigits(text: string, style: DigitStyle): string {
  if (style === 0) {
    return text;
  }
  const digits = DIGITS[style];
  return text.replace(/[0-9.,-]/g, (ch) =>
    ch >= '0' && ch <= '9' ? digits[Number(ch)] : style === 3 ? FULL_WIDTH_MARKS[ch] : ch,
  );
}

/** A number written as text (`1234.5`) read aloud: 千二百三十四・五. Exponents and 17 digits or more stay digits. */
export function kanjiNumber(text: string, style: DigitStyle): string {
  const match = /^(-?)(\d{1,16})(?:\.(\d+))?$/.exec(text);
  if (style === 0 || style === 3 || !match) {
    return restyleDigits(text, style);
  }
  const [, sign, whole, fraction] = match;
  const words = kanjiWhole(whole, style);
  return `${sign}${words}${fraction === undefined ? '' : `・${restyleDigits(fraction, style)}`}`;
}

function kanjiWhole(whole: string, style: 1 | 2): string {
  const digits = DIGITS[style];
  const { small, large } = UNITS[style];
  let out = '';
  for (let group = Math.ceil(whole.length / 4) - 1; group >= 0; group--) {
    const four = whole.slice(Math.max(0, whole.length - 4 * (group + 1)), whole.length - 4 * group);
    let words = '';
    [...four].forEach((digit, i) => {
      const unit = four.length - 1 - i;
      if (digit === '0') {
        return;
      }
      // 百 and not 一百, but 一千万; the formal digits write every 壱.
      const silent = style === 1 && digit === '1' && unit > 0 && !(unit === 3 && group > 0);
      words += (silent ? '' : digits[Number(digit)]) + small[unit];
    });
    out += words === '' ? '' : words + large[group];
  }
  return out === '' ? digits[0] : out;
}
