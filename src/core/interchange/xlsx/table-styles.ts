// SPDX-License-Identifier: MIT
/**
 * The looks an `.xlsx` file gives its tables: those the format itself names
 * (ECMA-376 lists what each is made of), in the colors of the file's theme,
 * and those the file's styles part describes.
 */
import type { CellStyle } from '../../workbook/cell/style';
import { partStyle } from '../../rsf/tables';
import { MAX_BAND_SIZE, type TableLook, type TablePart, type TablePartName } from '../../workbook/table/look';
import { type Palette, sheetColor, themeColor } from './color';
import { flagElement } from './package';
import { LINES, readBorders, readFont } from './read/styles';
import { child, childrenOf, numAttr, type XmlNode } from './xml';

/** The parts of a look by the names the format has for them, each over the ones before it. */
export const PART_TYPES: ReadonlyArray<readonly [name: TablePartName, type: string]> = [
  ['whole', 'wholeTable'],
  ['columnBand', 'firstColumnStripe'],
  ['columnBandNext', 'secondColumnStripe'],
  ['rowBand', 'firstRowStripe'],
  ['rowBandNext', 'secondRowStripe'],
  ['lastColumn', 'lastColumn'],
  ['firstColumn', 'firstColumn'],
  ['header', 'headerRow'],
  ['totals', 'totalRow'],
  ['headerFirst', 'firstHeaderCell'],
  ['headerLast', 'lastHeaderCell'],
  ['totalsFirst', 'firstTotalCell'],
  ['totalsLast', 'lastTotalCell'],
];

/** A look, and whether the app shows everything the file says about it. */
export interface ReadLook {
  readonly look: TableLook;
  readonly exact: boolean;
}

// ----- The looks the format names -----

/**
 * What one part of a look is made of, as words: `bold`, `text:0`, `fill:A`,
 * and lines as `tb:thin:A`, where `t`, `r`, `b` and `l` are the sides of the
 * part, and `h` and `v` the lines between its rows and between its columns.
 *
 * The colors are `0` and `1` for the theme's light and dark one, `A` for the
 * look's own, `H` for the one of its header, and `P` and `Q` for a pale and a
 * less pale fill of its own color. `1+45` is tinted by 45 %.
 */
type Recipe = Partial<Record<TablePartName, string>>;

const bands = (part: string): Recipe => ({ rowBand: part, columnBand: part });
const sides = (part: string): Recipe => ({ firstColumn: part, lastColumn: part });

const LINED: Recipe = {
  whole: 'text:A-25 tb:thin:A',
  header: 'bold text:A-25 b:thin:A',
  totals: 'bold text:A-25 t:thin:A',
  ...sides('bold text:A-25'),
  ...bands('fill:P'),
};
const FRAMED: Recipe = {
  whole: 'text:1 trbl:thin:A',
  header: 'bold text:0 fill:A',
  totals: 'bold text:1 t:double:A',
  ...sides('bold text:1'),
  rowBand: 't:thin:A',
  rowBandNext: 't:thin:A',
  columnBand: 'l:thin:A',
  columnBandNext: 'l:thin:A',
};
const RULED: Recipe = {
  whole: 'text:1 trblhv:thin:A',
  header: 'bold text:1 b:medium:A',
  totals: 'bold text:1 t:double:A',
  ...sides('bold text:1'),
  ...bands('fill:P'),
};
const HEADED: Recipe = {
  whole: 'text:1 trblh:thin:A+40',
  header: 'bold text:0 fill:A',
  totals: 'bold text:1 t:double:A',
  ...sides('bold text:1'),
  ...bands('fill:P'),
};
const FILLED: Recipe = {
  whole: 'text:1 fill:P hv:thin:0',
  header: 'bold text:0 fill:A b:thick:0',
  totals: 'bold text:0 fill:A t:thick:0',
  ...sides('bold text:0 fill:A'),
  ...bands('fill:Q'),
};
const EDGED: Recipe = {
  whole: 'text:1 tb:medium:1',
  header: 'bold text:0 fill:A b:medium:1',
  totals: 't:double:1',
  ...sides('bold text:0 fill:A'),
  ...bands('fill:0-15'),
};
const GRIDDED: Recipe = {
  whole: 'text:1 fill:P trblhv:thin:A+40',
  header: 'bold text:1',
  totals: 'bold text:1 t:medium:A',
  ...sides('bold text:1'),
  ...bands('fill:Q'),
};
/** `shade` turns the look's own color darker or paler: a black one can only get paler. */
const dark = (whole: string, sums: string, shade: string): Recipe => ({
  whole: `text:0 fill:${whole}`,
  header: 'bold text:0 fill:1 b:medium:0',
  totals: `bold text:0 fill:${sums} t:medium:0`,
  firstColumn: `bold text:0 fill:${shade} r:medium:0`,
  lastColumn: `bold text:0 fill:${shade} l:medium:0`,
  ...bands(`fill:${shade}`),
});
const PAIRED: Recipe = {
  whole: 'fill:P',
  header: 'text:0 fill:H',
  totals: 'bold text:1 t:double:1',
  ...sides('bold text:1'),
  ...bands('fill:Q'),
};

/** The families of seven looks: a black one, and one for each accent color of the theme. */
const FAMILIES: Readonly<Record<string, readonly Recipe[]>> = {
  light: [LINED, FRAMED, RULED],
  medium: [HEADED, FILLED, EDGED, GRIDDED],
  dark: [dark('A', 'A-50', 'A-25'), PAIRED],
};

/** The first accent color of a theme. */
const ACCENT = 4;

/** A look's recipe, and the places of its own color and its header's in the theme (1 is the black one's). */
function recipeOf(kind: string, number: number): { recipe: Recipe; own: number; header: number } | null {
  const [family, member] = [Math.floor((number - 1) / 7), (number - 1) % 7];
  const recipe = FAMILIES[kind]?.[family];
  if (number < 1 || !recipe || (recipe === PAIRED && member > 3)) {
    return null;
  }
  if (member === 0) {
    const black =
      kind === 'dark' && family === 0
        ? dark('1+45', '1+15', '1+25')
        : recipe === EDGED
          ? { ...EDGED, whole: 'text:1 tb:medium:1 lrhv:thin:1' }
          : recipe;
    return { recipe: black, own: 1, header: 1 };
  }
  // The last family has two accents a look.
  const own = recipe === PAIRED ? ACCENT + 2 * (member - 1) : ACCENT + member - 1;
  return { recipe, own, header: own + 1 };
}

/** The names of the looks the format has, in its order. */
export const STANDARD_LOOKS: readonly string[] = Object.entries({ Light: 21, Medium: 28, Dark: 11 }).flatMap(
  ([kind, count]) => Array.from({ length: count }, (_, i) => `TableStyle${kind}${i + 1}`),
);

/** The look the format names `name`, or null when it names none so. */
function builtInLook(name: string, palette: Palette): TableLook | null {
  const [, kind, number] = /^TableStyle(Light|Medium|Dark)(\d{1,2})$/i.exec(name) ?? [];
  const found = kind === undefined ? null : recipeOf(kind.toLowerCase(), Number(number));
  if (!found) {
    return null;
  }
  const { recipe, own, header } = found;
  const colorOf = (ink: string): string => {
    const [, base, tint] = /^([01AHPQ])([+-]\d+)?$/.exec(ink)!;
    const share = Number(tint ?? 0) / 100;
    const isBlack = own === 1;
    switch (base) {
      case 'P':
        return isBlack ? themeColor(palette, 0, -0.15) : themeColor(palette, own, 0.8);
      case 'Q':
        return isBlack ? themeColor(palette, 0, -0.35) : themeColor(palette, own, 0.6);
      case 'H':
        return themeColor(palette, header);
      case 'A':
        return themeColor(palette, own, isBlack ? 0 : share);
      default:
        return themeColor(palette, Number(base), share);
    }
  };
  const parts = Object.entries(recipe).map(([part, words]): [string, RawPart] => {
    const style: CellStyle = {};
    const inside: CellStyle = {};
    for (const word of words.split(' ')) {
      const [what, line, ink] = word.split(':');
      if (what === 'bold') {
        style.bold = true;
      } else if (what === 'text') {
        style.textColor = colorOf(line);
      } else if (what === 'fill') {
        style.backgroundColor = colorOf(line);
      } else {
        for (const side of what) {
          const [target, key] = LINE_ENDS[side];
          putLine(target === 'inside' ? inside : style, key, line, colorOf(ink));
        }
      }
    }
    return [part, { style, inside, plainText: style.textColor === '#000000' }];
  });
  return lookFrom(new Map(parts));
}

const LINE_ENDS: Readonly<
  Record<string, readonly ['style' | 'inside', 'Top' | 'Right' | 'Bottom' | 'Left']>
> = {
  t: ['style', 'Top'],
  r: ['style', 'Right'],
  b: ['style', 'Bottom'],
  l: ['style', 'Left'],
  h: ['inside', 'Top'],
  v: ['inside', 'Left'],
};

function putLine(
  style: CellStyle,
  side: 'Top' | 'Right' | 'Bottom' | 'Left',
  name: string,
  color: string,
): void {
  const [line, width] = LINES[name];
  style[`border${side}`] = color;
  if (line !== 'solid') style[`border${side}Style`] = line;
  if (width !== 'thin') style[`border${side}Width`] = width;
}

/** One part as it was read. */
interface RawPart {
  style: CellStyle;
  inside: CellStyle;
  size?: number;
  /** Whether its text color is only the window's own. */
  plainText: boolean;
}

/**
 * The look made of `parts`. Text in the window's own color says so only
 * where a part under it has another one: elsewhere it goes on following the
 * app's light or dark look, as a cell's does.
 */
function lookFrom(parts: ReadonlyMap<string, RawPart>): TableLook {
  const look: Partial<Record<TablePartName, TablePart>> = {};
  let isColored = false;
  for (const [name] of PART_TYPES) {
    const raw = parts.get(name);
    if (!raw) {
      continue;
    }
    const style = partStyle(raw.style);
    if (raw.plainText && !isColored) {
      delete style.textColor;
    }
    isColored ||= style.textColor !== undefined;
    const inside = partStyle(raw.inside);
    if (Object.keys(style).length > 0 || Object.keys(inside).length > 0) {
      look[name] = {
        style,
        ...(Object.keys(inside).length > 0 ? { inside } : {}),
        ...((raw.size ?? 1) > 1 ? { size: raw.size } : {}),
      };
    }
  }
  return look;
}

// ----- The looks of the file -----

/** A differential format as a part of a look, and whether the app shows all of it. */
function readPart(dxf: XmlNode, palette: Palette): { part: RawPart; exact: boolean } {
  const fontNode = child(dxf, 'font');
  const font = readFont(fontNode, palette);
  const color = child(fontNode, 'color');
  const textColor = sheetColor(color, palette);
  const style: CellStyle = { ...partStyle(font.format), ...(textColor ? { textColor } : {}) };
  const fill = child(dxf, 'fill');
  const pattern = child(fill, 'patternFill');
  const type = pattern?.attrs.patternType ?? 'solid';
  const background =
    pattern && type !== 'none'
      ? (sheetColor(child(pattern, 'bgColor'), palette) ?? sheetColor(child(pattern, 'fgColor'), palette))
      : null;
  if (background) style.backgroundColor = background;
  const borders = child(dxf, 'border');
  readBorders(borders, palette, style);
  const inside: CellStyle = {};
  // Read as the lines on top and on the left, which is where a look has them.
  const between = [
    ['horizontal', 'top'],
    ['vertical', 'left'],
  ].flatMap(([from, to]) => {
    const line = child(borders, from);
    return line ? [{ ...line, name: to }] : [];
  });
  readBorders({ name: 'border', attrs: {}, children: between, text: '' }, palette, inside);
  const plainText = color !== undefined && textColor !== null && font.format.textColor === undefined;
  const exact =
    !font.format.strike &&
    !font.format.script &&
    !child(fill, 'gradientFill') &&
    (type === 'solid' || type === 'none') &&
    !unbold(fontNode);
  return { part: { style, inside, plainText }, exact };
}

/** Whether a font takes away what a part under it adds, which a part of the app's looks cannot. */
const unbold = (font: XmlNode | undefined): boolean =>
  ['b', 'i'].some((name) => {
    const flag = child(font, name);
    return flag !== undefined && !flagElement(flag);
  });

/** What gives the look of the name a table has for it; null for a name that is not known. */
export function tableLooks(root: XmlNode | null, palette: Palette): (name: string) => ReadLook | null {
  const node = root ?? undefined;
  const dxfs = childrenOf(child(node, 'dxfs'), 'dxf');
  const own = new Map(
    childrenOf(child(node, 'tableStyles'), 'tableStyle').map((style) => [
      (style.attrs.name ?? '').toLowerCase(),
      style,
    ]),
  );
  /** Each differential format once, since any number of elements may name the same one. */
  const readParts = new Map<XmlNode, ReturnType<typeof readPart>>();
  const partOf = (dxf: XmlNode): ReturnType<typeof readPart> => {
    const found = readParts.get(dxf) ?? readPart(dxf, palette);
    readParts.set(dxf, found);
    return found;
  };
  const read = (style: XmlNode): ReadLook => {
    const parts = new Map<string, RawPart>();
    let exact = true;
    for (const { attrs } of childrenOf(style, 'tableStyleElement')) {
      const [name] = PART_TYPES.find(([, type]) => type === attrs.type) ?? [];
      const dxf = dxfs[numAttr(attrs.dxfId) ?? -1];
      if (name && dxf) {
        const found = partOf(dxf);
        const size = Math.max(1, Math.min(MAX_BAND_SIZE, Math.round(numAttr(attrs.size) ?? 1)));
        parts.set(name, { ...found.part, size });
        exact &&= found.exact;
      }
    }
    return { look: lookFrom(parts), exact };
  };
  const known = new Map<string, ReadLook | null>();
  return (name) => {
    const key = name.toLowerCase();
    let found = known.get(key);
    if (found === undefined) {
      const style = own.get(key);
      const look = style ? null : builtInLook(name, palette);
      found = style ? read(style) : look && { look, exact: true };
      known.set(key, found);
    }
    return found;
  };
}
