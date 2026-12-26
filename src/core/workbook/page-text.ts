// SPDX-License-Identifier: MIT
/**
 * The texts above and below the cells of a printed page. One text holds what
 * stands on the left, in the center and on the right, told apart by codes, as
 * it is written in `.xlsx` files: `&L`, `&C` and `&R` begin a part, `&P` is
 * the page number, `&N` the number of pages, `&D` and `&T` today's date and
 * the time, `&F` the name of the file, `&A` that of the sheet, `&G` a picture
 * (`page-pictures.ts`), and `&&` an ampersand. Others change how the text after them looks: `&B` bold, `&14`
 * its size in points, `&"Arial,Bold"` its font, `&KFF0000` its color.
 */

export type PagePart = 'left' | 'center' | 'right';
export const PAGE_PARTS: readonly PagePart[] = ['left', 'center', 'right'];
const PART_CODES: Readonly<Record<PagePart, string>> = { left: '&L', center: '&C', right: '&R' };

/** What is only known when the page is printed. */
export type PageField = 'page' | 'pages' | 'date' | 'time' | 'file' | 'sheet' | 'picture';

interface PageTextLook {
  readonly font?: string;
  /** Points. */
  readonly size?: number;
  readonly bold?: boolean;
  readonly italic?: boolean;
  readonly underline?: 'single' | 'double';
  readonly strike?: boolean;
  readonly script?: 'super' | 'sub';
  /** `#rrggbb`. */
  readonly color?: string;
}

export interface PageTextRun extends PageTextLook {
  readonly text: string | { readonly field: PageField; readonly plus: number };
}

/** A code with everything that belongs to it, or the text up to the next one. */
const TOKEN = /&(?:"([^"]*)"|K([0-9A-Fa-f]{6}|\d\d[+-]\d{3})|(\d{1,3})|([\s\S]))|[^&]+|&/g;
const FIELDS: Readonly<Record<string, PageField>> = {
  P: 'page',
  N: 'pages',
  D: 'date',
  T: 'time',
  F: 'file',
  A: 'sheet',
  G: 'picture',
};
/** A number right after a page number is added to it. */
const ADDED = /^([+-])(\d+)/;

/** What stands in each part of `text`, codes and all; text before the first code of a part is in the center. */
export function partsOfPageText(text: string): Record<PagePart, string> {
  const out = { left: '', center: '', right: '' };
  let part: PagePart = 'center';
  for (const [token, , , , code] of text.matchAll(TOKEN)) {
    const next = PAGE_PARTS.find((name) => PART_CODES[name] === `&${code?.toUpperCase()}`);
    if (next) {
      part = next;
    } else {
      out[part] += token;
    }
  }
  return out;
}

/** One text of what stands in each part. */
export const pageTextOf = (parts: Readonly<Record<PagePart, string>>): string =>
  PAGE_PARTS.map((part) => (parts[part] === '' ? '' : PART_CODES[part] + parts[part])).join('');

/** The look the code `letter` changes, or null for a code that is none. */
function lookAfter(look: PageTextLook, letter: string): PageTextLook | null {
  switch (letter) {
    case 'B':
      return { ...look, bold: !look.bold };
    case 'I':
      return { ...look, italic: !look.italic };
    case 'U':
      return { ...look, underline: look.underline === 'single' ? undefined : 'single' };
    case 'E':
      return { ...look, underline: look.underline === 'double' ? undefined : 'double' };
    case 'S':
      return { ...look, strike: !look.strike };
    case 'X':
      return { ...look, script: look.script === 'super' ? undefined : 'super' };
    case 'Y':
      return { ...look, script: look.script === 'sub' ? undefined : 'sub' };
    default:
      return null;
  }
}

/** The look after `&"font,style"`; `-` keeps the font. */
function lookOfFont(look: PageTextLook, text: string): PageTextLook {
  const [font, style = ''] = text.split(',');
  return {
    ...look,
    font: font === '-' || font.trim() === '' ? look.font : font.trim(),
    bold: /bold|太字/i.test(style),
    italic: /italic|oblique|斜体/i.test(style),
  };
}

/** The pieces of one part of a text, each with one look. Codes without a meaning are left out. */
export function readPageText(part: string): PageTextRun[] {
  const runs: PageTextRun[] = [];
  let look: PageTextLook = {};
  let counted = false;
  for (const [token, font, color, size, code] of part.matchAll(TOKEN)) {
    const letter = code?.toUpperCase();
    const field = letter === undefined ? undefined : FIELDS[letter];
    const last = runs[runs.length - 1];
    const added = counted ? ADDED.exec(token) : null;
    counted = field === 'page';
    if (field) {
      runs.push({ ...look, text: { field, plus: 0 } });
    } else if (added && last) {
      runs[runs.length - 1] = { ...last, text: { field: 'page', plus: Number(added[0]) } };
      runs.push({ ...look, text: token.slice(added[0].length) });
    } else if (font !== undefined) {
      look = lookOfFont(look, font);
    } else if (color !== undefined) {
      // A place in the colors of a theme, which only the file's own name, is the color of text.
      look = { ...look, color: /[+-]/.test(color) ? undefined : `#${color.toLowerCase()}` };
    } else if (size !== undefined) {
      look = { ...look, size: Number(size) || undefined };
    } else if (letter === undefined || code === '&') {
      runs.push({ ...look, text: letter === undefined ? token : '&' });
    } else {
      look = lookAfter(look, letter) ?? look;
    }
  }
  return runs.filter(({ text }) => text !== '');
}
